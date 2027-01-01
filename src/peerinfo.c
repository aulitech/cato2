/*
 * SPDX-License-Identifier: MIT
 *
 * What a paired device says of itself (firmware 0.33.2): all that its Device
 * Information Service offers, such as its maker, model and software version.
 * It is read a few seconds after the device has paired, and kept with the bond
 * until that goes ("bonds info", bonds.c). A device that paired before this
 * firmware, or left before it was read, is read when it next connects.
 *
 * A device without the service is noted as that, and not asked again. One that
 * has it, but refused something in it or had nothing in it, is asked for what is
 * missing each time it connects, until there is none missing.
 *
 * One thing is asked at a time, of one device at a time, and only over its
 * encrypted link. Should a device want more security than pairing with a Cato
 * gives, that one thing is left out: the stack does not ask for a better
 * pairing (CONFIG_BT_ATT_RETRY_ON_SEC_ERR is off, prj.conf).
 *
 * Kept in the settings as "app/info/<slot>": the device's address; OFFERED if it
 * has the service, and a bit for each of ITEMS that is missing (2, LE); then for
 * each thing it gave the characteristic's number (2, LE), a length with CUT if
 * there was more, and that many bytes, as the device gave them. An online backup
 * has it with the rest (backup.c).
 */

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/atomic.h>
#include <zephyr/sys/byteorder.h>

#include "app.h"

LOG_MODULE_REGISTER(peerinfo, LOG_LEVEL_INF);

#define START_MS  3000 /* after pairing or connecting: the device's own start comes first */
#define RETRY_MS  500  /* the stack had no buffer free */
#define TRIES     10
#define VALUE_MAX 96   /* of one thing; fits below CUT */
#define DATA_MAX  384  /* of all */
#define CUT       0x80
#define HEAD      3    /* before each value: number, length */
#define OFFERED   BIT(15)

enum kind { TEXT, HEX, PNP };

/* All there is in the Device Information Service 1.2, in the order shown. Stored by their place: new ones go last. */
static const struct item {
	uint16_t uuid;
	enum kind kind;
	const char *name;
} ITEMS[] = {
	{ 0x2a29, TEXT, "Manufacturer" },
	{ 0x2a24, TEXT, "Model" },
	{ 0x2a50, PNP, "Product ID" },
	{ 0x2a25, TEXT, "Serial number" },
	{ 0x2a27, TEXT, "Hardware" },
	{ 0x2a26, TEXT, "Firmware" },
	{ 0x2a28, TEXT, "Software" },
	{ 0x2a23, HEX, "System ID" },
	{ 0x2a2a, HEX, "Regulatory data" },
	{ 0x2bff, HEX, "Medical device ID" },
};

BUILD_ASSERT(ARRAY_SIZE(ITEMS) < 15);
#define ALL_ITEMS BIT_MASK(ARRAY_SIZE(ITEMS))

struct record {
	bt_addr_le_t addr;
	uint8_t state[2]; /* OFFERED, and what is missing */
	uint8_t data[DATA_MAX];
} __packed;

/* Whose record each slot has, and its state. */
static K_MUTEX_DEFINE(lock); /* slots, and what is stored for them; never held while printing */
static struct {
	bt_addr_le_t addr;
	uint16_t state;
	bool used;
} slots[CONFIG_BT_MAX_PAIRED];

/* The connections still to be read, by index; and those of them that just paired: read in any case. */
static ATOMIC_DEFINE(wanted, CONFIG_BT_MAX_CONN);
static ATOMIC_DEFINE(afresh, CONFIG_BT_MAX_CONN);

/*
 * The one being read. Only step() touches it, and while it waits for an answer
 * only answered(), which hands it back with has_answer. step() also runs when
 * another device is to be read: then it leaves the one waited for alone.
 */
static atomic_t has_answer;
static struct {
	struct bt_conn *conn; /* a reference; NULL: none */
	bool found;           /* the service: what is missing in it is asked for, one by one */
	uint16_t start;       /* its handles; 0: it has none */
	uint16_t end;
	uint16_t missing;     /* of ITEMS: still to be asked for, or not given */
	uint16_t stored;      /* the state this began with; 0: nothing stored */
	uint8_t at;           /* in ITEMS */
	uint8_t tries;
	bool afresh;          /* just paired: nothing stored counts */
	bool asked;           /* an answer is waited for, or has come */
	bool whole;           /* the value is long: the rest of it is being read, by its handle */
	uint8_t len;          /* of this value, in record after HEAD */
	bool cut;
	bool absent;          /* the service has no such thing */
	bool failed;          /* it has, but did not give it, or not all of it */
	uint16_t used;        /* of record.data, by the values before this one */
	struct record record;
	struct bt_uuid_16 uuid;
	struct bt_gatt_read_params params;
	struct bt_gatt_discover_params look;
} job;

static void step(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(step_work, step);

/* ------------------------------------------------------------ stored --- */

struct stored {
	struct record record;
	size_t len; /* of record; 0: none */
};

static void key_of(int slot, char *key, size_t size)
{
	snprintf(key, size, "app/info/%u", (unsigned int)slot & 0xff);
}

/* lock held */
static int slot_of(const bt_addr_le_t *addr)
{
	ARRAY_FOR_EACH(slots, i) {
		if (slots[i].used && bt_addr_le_eq(&slots[i].addr, addr)) {
			return i;
		}
	}
	return -1;
}

static int load(const char *key, size_t len, settings_read_cb read_cb, void *cb_arg, void *param)
{
	struct stored *stored = param;
	ssize_t rc = read_cb(cb_arg, &stored->record, sizeof(stored->record));

	stored->len = rc > 0 ? rc : 0;
	return 0;
}

/* What is stored of this device: whether there is anything. */
static bool stored_of(const bt_addr_le_t *addr, struct stored *stored)
{
	char key[sizeof("app/info/") + 3];
	int slot;

	stored->len = 0;
	k_mutex_lock(&lock, K_FOREVER);
	slot = slot_of(addr);
	if (slot >= 0) {
		key_of(slot, key, sizeof(key));
		(void)settings_load_subtree_direct(key, load, stored);
	}
	k_mutex_unlock(&lock);
	return stored->len >= offsetof(struct record, data) && bt_addr_le_eq(&stored->record.addr, addr);
}

/* Whether there is something to ask this device: never read, or something missing. */
static bool incomplete(const bt_addr_le_t *addr)
{
	bool wanting;
	int slot;

	k_mutex_lock(&lock, K_FOREVER);
	slot = slot_of(addr);
	wanting = slot < 0 || (slots[slot].state & ALL_ITEMS) != 0;
	k_mutex_unlock(&lock);
	return wanting;
}

/* lock held */
static void clear_slot(int slot)
{
	char key[sizeof("app/info/") + 3];

	key_of(slot, key, sizeof(key));
	slots[slot].used = false;
	(void)settings_delete(key);
}

void peerinfo_forget(const bt_addr_le_t *addr)
{
	int slot;

	k_mutex_lock(&lock, K_FOREVER);
	slot = slot_of(addr);
	if (slot >= 0) {
		clear_slot(slot);
	}
	k_mutex_unlock(&lock);
}

/*
 * Keeps what was read. The bond may have been removed meanwhile, from a console:
 * the stack drops it first and then calls peerinfo_forget(), which waits for the
 * lock. So either it is seen to be gone here, or this is forgotten right after.
 */
static void keep(const struct record *record, size_t used)
{
	char key[sizeof("app/info/") + 3];
	int slot;
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	/* What is kept of devices no longer paired: after a backup was put back. */
	ARRAY_FOR_EACH(slots, i) {
		if (slots[i].used && !bonds_paired(&slots[i].addr)) {
			clear_slot(i);
		}
	}
	slot = slot_of(&record->addr);
	for (int i = 0; slot < 0 && i < ARRAY_SIZE(slots); i++) {
		if (!slots[i].used) {
			slot = i;
		}
	}
	if (slot >= 0 && bonds_paired(&record->addr)) {
		key_of(slot, key, sizeof(key));
		err = settings_save_one(key, record, offsetof(struct record, data) + used);
		if (err) {
			LOG_WRN("Could not keep what a device says of itself (err %d)", err);
		} else {
			bt_addr_le_copy(&slots[slot].addr, &record->addr);
			slots[slot].state = sys_get_le16(record->state);
			slots[slot].used = true;
		}
	}
	k_mutex_unlock(&lock);
}

/* At the start, before Bluetooth: no lock needed. */
static int info_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	uint8_t head[offsetof(struct record, data)];
	int slot = name ? atoi(name) : -1;

	if (slot < 0 || slot >= ARRAY_SIZE(slots) || len < sizeof(head) || len > sizeof(struct record)) {
		return 0;
	}
	if (read_cb(cb_arg, head, sizeof(head)) == sizeof(head)) {
		memcpy(&slots[slot].addr, head, sizeof(bt_addr_le_t));
		slots[slot].state = sys_get_le16(&head[offsetof(struct record, state)]);
		slots[slot].used = true;
	}
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(peerinfo, "app/info", NULL, info_set, NULL, NULL);

/* ----------------------------------------------------------- reading --- */

static bool is_connected(struct bt_conn *conn)
{
	struct bt_conn_info info;

	return bt_conn_get_info(conn, &info) == 0 && info.state == BT_CONN_STATE_CONNECTED;
}

/* Puts some of the value behind what there is of it, as much as fits. */
static void add(const uint8_t *bytes, uint16_t length)
{
	size_t at = job.used + HEAD + job.len;
	size_t room = MIN(VALUE_MAX - job.len, at < DATA_MAX ? DATA_MAX - at : 0);
	size_t take = MIN(length, room);

	memcpy(&job.record.data[at], bytes, take);
	job.len += take;
	job.cut |= take < length;
}

static uint8_t answered(struct bt_conn *conn, uint8_t err, struct bt_gatt_read_params *params,
			const void *data, uint16_t length)
{
	if (!err && data != NULL) {
		add(data, length);
		if (job.whole && !job.cut) {
			return BT_GATT_ITER_CONTINUE; /* the rest, or that this was all */
		}
		if (!job.whole && !job.cut && length + 4 >= bt_gatt_get_mtu(conn)) {
			/* As much as such an answer can hold: there may be more. Read on, by its handle. */
			const uint16_t handle = params->by_uuid.start_handle;

			job.whole = true;
			*params = (struct bt_gatt_read_params){
				.func = answered,
				.handle_count = 1,
				.single = { .handle = handle, .offset = length },
			};
			if (bt_gatt_read(conn, params) == 0) {
				return BT_GATT_ITER_STOP;
			}
			job.failed = true;
		}
	} else if (job.whole) {
		/* The rest did not come; but these two say that there is none. */
		job.failed = err && err != BT_ATT_ERR_INVALID_OFFSET && err != BT_ATT_ERR_ATTRIBUTE_NOT_LONG;
	} else if (err == BT_ATT_ERR_ATTRIBUTE_NOT_FOUND) {
		job.absent = true;
	} else {
		job.failed = true;
	}
	atomic_set(&has_answer, 1);
	(void)k_work_reschedule(&step_work, K_NO_WAIT);
	return BT_GATT_ITER_STOP;
}

/* The service itself, or that there is none. */
static uint8_t discovered(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			  struct bt_gatt_discover_params *params)
{
	if (attr != NULL) {
		job.start = attr->handle;
		job.end = ((const struct bt_gatt_service_val *)attr->user_data)->end_handle;
	}
	atomic_set(&has_answer, 1);
	(void)k_work_reschedule(&step_work, K_NO_WAIT);
	return BT_GATT_ITER_STOP;
}

/* What came of the value asked for, put in order. */
static void close_value(void)
{
	uint8_t *at = &job.record.data[job.used];

	if (ITEMS[job.at].kind == TEXT) {
		/* Some end their text as C does, or fill it up. */
		while (job.len > 0 && (at[HEAD + job.len - 1] == '\0' || at[HEAD + job.len - 1] == ' ')) {
			job.len--;
		}
	}
	if (job.len > 0 && !job.failed) {
		sys_put_le16(ITEMS[job.at].uuid, at);
		at[2] = job.len | (job.cut ? CUT : 0);
		job.used += HEAD + job.len;
		job.missing &= ~BIT(job.at);
	} else if (job.absent) {
		job.missing &= ~BIT(job.at);
	} /* else refused or empty: missing */
	job.len = 0;
	job.at++;
}

/* The job for this connection, from what is stored of the device. */
static void begin(void)
{
	static struct stored stored; /* too large for this stack */
	const bt_addr_le_t *addr = bt_conn_get_dst(job.conn);

	job.found = job.asked = false;
	job.start = job.end = 0;
	job.at = job.tries = job.len = 0;
	job.used = 0;
	job.stored = 0;
	job.missing = ALL_ITEMS;
	if (!job.afresh && stored_of(addr, &stored)) {
		job.record = stored.record;
		job.used = stored.len - offsetof(struct record, data);
		job.stored = sys_get_le16(stored.record.state);
		job.missing = job.stored & ALL_ITEMS;
	}
	bt_addr_le_copy(&job.record.addr, addr);
}

/* All was asked for: what there is now, if that is anything new. */
static void finish(void)
{
	uint16_t state = 0;

	if (job.start != 0) {
		/* The service with nothing in it: perhaps not yet. */
		state = OFFERED | (job.used > 0 ? job.missing : ALL_ITEMS);
	}
	if (job.stored != 0 && (state == job.stored || job.start == 0)) {
		return; /* still missing; and what was had before is not dropped */
	}
	sys_put_le16(state, job.record.state);
	keep(&job.record, job.used);
	LOG_INF("A paired device %s (\"bonds info\")", state == 0 ? "offers no device information"
		: state == OFFERED ? "said what it is" : "has not given all its device information");
}

/* Asks for the service, or for the next thing missing in it. */
static int ask(void)
{
	if (!job.found) {
		job.uuid = (struct bt_uuid_16)BT_UUID_INIT_16(BT_UUID_DIS_VAL);
		job.look = (struct bt_gatt_discover_params){
			.func = discovered,
			.uuid = &job.uuid.uuid,
			.type = BT_GATT_DISCOVER_PRIMARY,
			.start_handle = BT_ATT_FIRST_ATTRIBUTE_HANDLE,
			.end_handle = BT_ATT_LAST_ATTRIBUTE_HANDLE,
		};
		return bt_gatt_discover(job.conn, &job.look);
	}
	job.cut = job.whole = job.absent = job.failed = false;
	job.uuid = (struct bt_uuid_16)BT_UUID_INIT_16(ITEMS[job.at].uuid);
	job.params = (struct bt_gatt_read_params){
		.func = answered,
		.handle_count = 0,
		.by_uuid = {
			.start_handle = job.start,
			.end_handle = job.end,
			.uuid = &job.uuid.uuid,
		},
	};
	return bt_gatt_read(job.conn, &job.params);
}

/* Whether there is more to ask for: then job.at is what. */
static bool more(void)
{
	if (!job.found) {
		return true;
	}
	if (job.start == 0) {
		return false;
	}
	for (; job.at < ARRAY_SIZE(ITEMS); job.at++) {
		if ((job.missing & BIT(job.at)) == 0) {
			continue;
		}
		if (job.used + HEAD < DATA_MAX) {
			return true;
		}
		job.missing &= ~BIT(job.at); /* no room for it, next time neither */
	}
	return false;
}

static void pick(struct bt_conn *conn, void *user_data)
{
	const uint8_t index = bt_conn_index(conn);
	const bt_addr_le_t *addr = bt_conn_get_dst(conn);

	if (job.conn == NULL && atomic_test_and_clear_bit(wanted, index)) {
		const bool paired_now = atomic_test_and_clear_bit(afresh, index);

		if (is_connected(conn) && bonds_paired(addr) && (paired_now || incomplete(addr))) {
			job.conn = bt_conn_ref(conn);
			job.afresh = paired_now;
		}
	}
}

/* In the system work queue, where the stack does not wait for a buffer. */
static void step(struct k_work *work)
{
	int err;

	if (job.conn == NULL) {
		bt_conn_foreach(BT_CONN_TYPE_LE, pick, NULL);
		if (job.conn == NULL) {
			return;
		}
		begin();
	}
	if (job.asked) {
		if (!atomic_cas(&has_answer, 1, 0)) {
			return; /* answered() has this run again */
		}
		job.asked = false;
		job.tries = 0;
		if (job.found) {
			close_value();
		} else {
			job.found = true;
		}
	}
	if (!is_connected(job.conn)) {
		LOG_INF("A device left before it said what it is: asked again when it is back");
	} else if (more()) {
		job.asked = true; /* before: the answer may come first */
		atomic_set(&has_answer, 0);
		err = ask();
		if (err == 0) {
			return;
		}
		job.asked = false;
		if (++job.tries < TRIES) {
			(void)k_work_reschedule(&step_work, K_MSEC(RETRY_MS));
			return;
		}
		LOG_WRN("Could not ask a device what it is (err %d): again when it is back", err);
	} else {
		finish();
	}
	bt_conn_unref(job.conn);
	job.conn = NULL;
	(void)k_work_reschedule(&step_work, K_NO_WAIT); /* another may be waiting */
}

static void want(struct bt_conn *conn)
{
	atomic_set_bit(wanted, bt_conn_index(conn));
	/* One being read goes on; once it is done, this one's turn comes. */
	(void)k_work_schedule(&step_work, K_MSEC(START_MS));
}

void peerinfo_paired(struct bt_conn *conn)
{
	atomic_set_bit(afresh, bt_conn_index(conn));
	want(conn);
}

void peerinfo_secured(struct bt_conn *conn)
{
	/* Whether it is paired and something is missing is looked up later: not in the Bluetooth thread. */
	if (!control_owns(conn)) {
		want(conn);
	}
}

static void disconnected(struct bt_conn *conn, uint8_t reason)
{
	/* The next with this index is another. */
	atomic_clear_bit(wanted, bt_conn_index(conn));
	atomic_clear_bit(afresh, bt_conn_index(conn));
	/*
	 * The stack has answered what was still open by now, but it never does for an
	 * answer that makes no sense: then this ends the waiting.
	 */
	if (job.conn == conn) {
		atomic_set(&has_answer, 1);
		(void)k_work_reschedule(&step_work, K_NO_WAIT);
	}
}

BT_CONN_CB_DEFINE(peerinfo_conn_callbacks) = {
	.disconnected = disconnected,
};

/* ------------------------------------------------------------- shown --- */

static void print_value(const struct shell *sh, const struct item *item, const uint8_t *bytes,
			size_t len, bool cut)
{
	char text[2 * VALUE_MAX + 1];
	size_t at = 0;

	if (item->kind == PNP && len == 7) {
		const uint16_t version = sys_get_le16(&bytes[5]);

		shell_print(sh, "   %s: vendor 0x%04x (%s), product 0x%04x, version %x.%x.%x", item->name,
			    sys_get_le16(&bytes[1]), bytes[0] == 1 ? "Bluetooth" : bytes[0] == 2 ? "USB" : "?",
			    sys_get_le16(&bytes[3]), version >> 8, (version >> 4) & 0xf, version & 0xf);
		return;
	}
	for (size_t i = 0; i < len; i++) {
		if (item->kind == TEXT) {
			/* As the list of bonds: what a console can show, and nothing that steers it. */
			text[at++] = bytes[i] >= ' ' && bytes[i] < 0x7f ? bytes[i] : '?';
		} else {
			at += snprintf(&text[at], sizeof(text) - at, "%02x", bytes[i]);
		}
	}
	text[at] = '\0';
	shell_print(sh, "   %s: %s%s", item->name, text, cut ? " (and more)" : "");
}

void peerinfo_print(const struct shell *sh, const bt_addr_le_t *addr)
{
	struct stored stored; /* a copy: printing can take long, and the lock is not for that */
	char missing[160] = "";
	uint16_t state;
	size_t used;

	if (!stored_of(addr, &stored)) {
		shell_print(sh, "   Not read yet: a few seconds after it next connects");
		return;
	}
	state = sys_get_le16(stored.record.state);
	used = stored.len - offsetof(struct record, data);
	if ((state & OFFERED) == 0) {
		shell_print(sh, "   Does not offer device information");
		return;
	}
	ARRAY_FOR_EACH(ITEMS, i) {
		/* Not as they are stored: what was missing at first came last. */
		for (size_t at = 0; at + HEAD <= used;) {
			const uint8_t *bytes = &stored.record.data[at];
			const size_t len = bytes[2] & ~CUT;

			if (len > VALUE_MAX || at + HEAD + len > used) {
				break; /* not as stored here */
			}
			if (ITEMS[i].uuid == sys_get_le16(bytes)) {
				print_value(sh, &ITEMS[i], &bytes[HEAD], len, bytes[2] & CUT);
			}
			at += HEAD + len;
		}
		if (state & BIT(i)) {
			const size_t at = strlen(missing);

			snprintf(&missing[at], sizeof(missing) - at, "%s%s", at ? ", " : "", ITEMS[i].name);
		}
	}
	if (used == 0) {
		shell_print(sh, "   Offers device information, but gave none: asked again when it next connects");
	} else if (missing[0] != '\0') {
		shell_print(sh, "   Missing: %s: asked again when it next connects", missing);
	}
}
