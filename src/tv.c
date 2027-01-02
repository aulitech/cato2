/*
 * SPDX-License-Identifier: MIT
 *
 * TV remote: the board pairs with a TV as a Bluetooth keyboard and remote
 * (HID over GATT), and passes on what MyCato, or anything else that has the
 * shell, asks it to press: any consumer control usage (volume, play/pause,
 * home, back, power...) or keyboard key. The TV is one of the bonds, chosen
 * with "tv peer" or by pairing it with "tv pair", and is sent keys on its own
 * connection while MyCato stays connected on another.
 *
 *   tv                           which TV, whether it is connected, pairing
 *   tv peer <number|none>        choose the TV among the bonds ("bonds")
 *   tv pair [seconds|stop]       open pairing for a TV, 120 s by default
 *   tv brand [<name|none> [number|next]]
 *                                the brand of TV that each paired device is
 *   tv tap <usage> [ms]          press and release a consumer control
 *   tv tap key <key> [ms]        ... or a keyboard key ("hid key" names)
 *   tv press <usage>|key <key>   press and hold
 *   tv repeat <usage>|key <key> [arrows|volume|channel [<delay ms> [<most>]]]
 *                                press again and again, faster and faster
 *   tv release                   let go, or stop repeating
 *
 * A usage is a name ("volup", "home", see hid.c) or a number up to 0x3ff.
 *
 * Pairing: "tv pair" puts
 * the board's HID service and appearance (keyboard) in its advertising, where
 * TVs that do not ask for more look, and closes when the first device pairs,
 * which becomes the TV, or when its time is up. In the TV, open the Bluetooth
 * keyboard / remote / accessory pairing menu while it is open.
 *
 * A key that is held lets go by itself HOLD_MAX_MS after the last "tv press",
 * so that a page that goes away mid-press cannot leave the TV with a key
 * stuck down: hold longer by repeating the press.
 *
 * "tv repeat" presses at once, again after the delay, and then as fast as that
 * kind of key does (repeat.c). It goes on by itself, and so at an even pace
 * however slow the link to MyCato is, but only REPEAT_KEEP_MS after the last
 * "tv repeat" of the same key: say it again to go on. After <most> presses it
 * is over, and saying it again answers "repeat over", or why it stopped.
 *
 * Which key does what depends on the TV's brand, so MyCato's remote has to know
 * it. The Cato only keeps it: one word for each paired device.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>

#include "app.h"

LOG_MODULE_REGISTER(tv, LOG_LEVEL_INF);

#define TAP_MS_DEFAULT   60
#define TAP_MS_MAX       2000
#define HOLD_MAX_MS      3000
#define REPEAT_KEEP_MS   1500
#define REPEAT_DELAY_MAX 5000
#define REPEAT_MOST_MAX  1000
#define PAIR_S_DEFAULT   120
#define PAIR_S_MIN       10
#define PAIR_S_MAX       600
/* How soon a release the link could not take is tried again. */
#define RETRY_MS         20

/*
 * The TV's address. Read anywhere, from Bluetooth callbacks too, so a spin
 * lock guards it; it is saved under "tv/peer".
 */
static struct k_spinlock tv_spin;
static bt_addr_le_t tv_addr;
static bool tv_set;

/*
 * What is held down, and the sending of reports, under a mutex: the two
 * shells (USB and Bluetooth) each run commands on a thread of their own, and
 * the release timer runs on the system work queue.
 */
enum held_kind { HELD_NONE, HELD_CONSUMER, HELD_KEY };

static K_MUTEX_DEFINE(tv_lock);
static struct {
	enum held_kind kind;
	uint16_t usage;
	uint8_t modifiers;
	bt_addr_le_t to; /* the TV it was pressed on */
} held;

static void release_expired(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(release_work, release_expired);

/* What is repeated ("tv repeat"), under tv_lock too; while it is down it is held as well. */
static struct {
	enum { REP_NONE, REP_GOING, REP_ENDED } state; /* ended: until it is asked about no more */
	int err;       /* why it ended, or 0: it was over */
	int64_t until; /* unless it is asked for again */
	enum held_kind kind;
	uint16_t usage;
	uint8_t modifiers;
	bt_addr_le_t to;
	enum repeat_kind curve;
	struct repeat timing;
} rep;

static void repeat_handler(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(repeat_work, repeat_handler);

/* Pairing for a TV: open until pair_end_work runs, or the first bond. */
static atomic_t pair_open;
static int64_t pair_until;
static void pair_end(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(pair_end_work, pair_end);

/* A device that paired while pairing was open, to become the TV. */
static bt_addr_le_t adopted;
static bool adopt_pending;
static void adopt(struct k_work *work);
static K_WORK_DEFINE(adopt_work, adopt);

/*
 * The brand of TV that a paired device is, as MyCato calls it ("samsung"),
 * saved under "tv/brand/<slot>" and gone with the bond. next_brand is that of
 * the TV to come: the one that pairs while pairing is open or, while there is
 * no TV, the next to be one. It is not saved.
 *
 * coming: from "tv pair" until the device that paired is the TV, or pairing has
 * closed without one. last_paired: the TV that the last "tv pair" brought.
 *
 * All under brand_lock, and so is the TV's address when it changes because one
 * paired: "tv" never shows half of that. The lock is taken last, and not held
 * while printing: a shell over Bluetooth may have to wait for the very thread
 * that runs bond_deleted().
 */
#define BRAND_LEN 16 /* with the 0 at its end */

struct tv_brand {
	bt_addr_le_t addr;
	char name[BRAND_LEN]; /* "" in a free slot */
} __packed;

static K_MUTEX_DEFINE(brand_lock);
static struct tv_brand brands[CONFIG_BT_MAX_PAIRED];
static char next_brand[BRAND_LEN];
static bool coming;
static bt_addr_le_t last_paired;

static bool tv_get(bt_addr_le_t *addr)
{
	k_spinlock_key_t key = k_spin_lock(&tv_spin);
	bool set = tv_set;

	if (set) {
		bt_addr_le_copy(addr, &tv_addr);
	}
	k_spin_unlock(&tv_spin, key);
	return set;
}

static void tv_put(const bt_addr_le_t *addr)
{
	k_spinlock_key_t key = k_spin_lock(&tv_spin);

	tv_set = addr != NULL;
	if (tv_set) {
		bt_addr_le_copy(&tv_addr, addr);
	}
	k_spin_unlock(&tv_spin, key);
}

/* Saves which device is the TV, and says that it changed. */
static int tv_save(const bt_addr_le_t *addr)
{
	control_changed(CHANGED_TV);

	return addr != NULL ? settings_save_one("tv/peer", addr, sizeof(*addr))
			    : settings_delete("tv/peer");
}

/* ------------------------------------------------------------- brands --- */

/* A word of up to BRAND_LEN - 1 letters (a to z), digits and hyphens. */
static bool brand_ok(const char *name)
{
	size_t len = 0;

	for (; name[len] != '\0'; len++) {
		const char c = name[len];

		if (len == BRAND_LEN - 1 || !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-')) {
			return false;
		}
	}
	return len > 0;
}

/* brand_lock held */
static struct tv_brand *brand_find(const bt_addr_le_t *addr)
{
	ARRAY_FOR_EACH_PTR(brands, brand) {
		if (brand->name[0] != '\0' && bt_addr_le_eq(&brand->addr, addr)) {
			return brand;
		}
	}
	return NULL;
}

/* brand_lock held: a device's brand, or "". */
static void brand_copy(char name[BRAND_LEN], const bt_addr_le_t *addr)
{
	const struct tv_brand *brand = brand_find(addr);

	strcpy(name, brand != NULL ? brand->name : "");
}

/* brand_lock held: keeps a device's brand; "" forgets it. */
static int brand_store(const bt_addr_le_t *addr, const char *name)
{
	struct tv_brand *brand = brand_find(addr);
	const bool keep = name[0] != '\0';
	char key[sizeof("tv/brand/") + 3];

	ARRAY_FOR_EACH_PTR(brands, slot) {
		if (brand == NULL && keep && slot->name[0] == '\0') {
			brand = slot;
		}
	}
	if (brand == NULL) {
		return keep ? -ENOMEM : 0; /* there is a slot for each bond */
	}
	memset(brand, 0, sizeof(*brand));
	if (keep) {
		bt_addr_le_copy(&brand->addr, addr);
		strcpy(brand->name, name);
	}
	snprintf(key, sizeof(key), "tv/brand/%u", (unsigned int)(brand - brands) & 0xff);
	return keep ? settings_save_one(key, brand, sizeof(*brand)) : settings_delete(key);
}

static int brand_loaded(const char *slot, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	const unsigned long i = strtoul(slot, NULL, 10);
	struct tv_brand loaded;
	ssize_t rc;

	if (i >= ARRAY_SIZE(brands) || len != sizeof(loaded)) {
		return 0; /* not as saved */
	}
	rc = read_cb(cb_arg, &loaded, sizeof(loaded));
	if (rc < 0) {
		return rc;
	}
	loaded.name[BRAND_LEN - 1] = '\0';
	if (brand_ok(loaded.name)) {
		k_mutex_lock(&brand_lock, K_FOREVER);
		brands[i] = loaded;
		k_mutex_unlock(&brand_lock);
	}
	return 0;
}

bool tv_pairing_open(void)
{
	return atomic_get(&pair_open) != 0;
}

/* The TV's connection, referenced, if it is connected. */
static struct bt_conn *tv_conn(const bt_addr_le_t *addr)
{
	struct bt_conn *conn = bt_conn_lookup_addr_le(BT_ID_DEFAULT, addr);
	struct bt_conn_info info;

	if (conn != NULL && (bt_conn_get_info(conn, &info) != 0 ||
			     info.state != BT_CONN_STATE_CONNECTED)) {
		bt_conn_unref(conn);
		conn = NULL;
	}
	return conn;
}

/* Sends what is held now (or that nothing is) to the TV. Call with tv_lock held. */
static int send_held(void)
{
	struct bt_conn *conn = tv_conn(&held.to);
	int err = -ENOTCONN;

	if (conn != NULL) {
		switch (held.kind) {
		case HELD_CONSUMER:
			err = hid_send_consumer(conn, held.usage);
			break;
		case HELD_KEY:
			err = hid_send_key(conn, held.modifiers, held.usage);
			break;
		default:
			break;
		}
		bt_conn_unref(conn);
	}
	return err;
}

/* Lets go of whatever is held, and repeats nothing. Call with tv_lock held. */
static int release_held(void)
{
	int err = 0;

	rep.state = REP_NONE;
	(void)k_work_cancel_delayable(&repeat_work);
	if (held.kind == HELD_NONE) {
		return 0;
	}
	(void)k_work_cancel_delayable(&release_work);
	if (held.kind == HELD_CONSUMER) {
		held.usage = 0;
	} else {
		held.usage = 0;
		held.modifiers = 0;
	}
	err = send_held();
	held.kind = HELD_NONE;
	return err == -ENOTCONN ? 0 : err; /* a TV that has gone needs no release */
}

/* No buffer was free: the same again soon. */
static bool link_busy(int err)
{
	return err == -ENOMEM || err == -ENOBUFS || err == -EAGAIN;
}

/* Lets go of what is held without waiting: false if there was no buffer. Call with tv_lock held. */
static bool let_go(void)
{
	struct bt_conn *conn;
	int err = 0;

	if (held.kind != HELD_NONE) {
		conn = tv_conn(&held.to);
		if (conn != NULL) {
			err = held.kind == HELD_CONSUMER ? hid_send_consumer(conn, 0)
							 : hid_send_key(conn, 0, 0);
			bt_conn_unref(conn);
		}
		if (link_busy(err)) {
			return false;
		}
		held.kind = HELD_NONE;
	}
	return true;
}

/*
 * On the system work queue, which must not wait: neither for the lock (a
 * shell may hold it through a tap) nor for a buffer. Either way, again soon.
 */
static void release_expired(struct k_work *work)
{
	if (k_mutex_lock(&tv_lock, K_NO_WAIT) != 0) {
		k_work_reschedule(&release_work, K_MSEC(RETRY_MS));
		return;
	}
	/* What is down for a repeat is let go by that. */
	if (held.kind != HELD_NONE && rep.state != REP_GOING) {
		if (let_go()) {
			LOG_INF("Key let go: not pressed again within %d ms", HOLD_MAX_MS);
		} else {
			k_work_reschedule(&release_work, K_MSEC(RETRY_MS));
		}
	}
	k_mutex_unlock(&tv_lock);
}

/* Does what is due of the repeat, and sees to it that the rest follows. Call with tv_lock held. */
static void repeat_run(void)
{
	int32_t wait;
	bool down;

	while (rep.state == REP_GOING) {
		wait = repeat_wait(&rep.timing, k_uptime_get(), &down);
		if (wait == REPEAT_OVER) {
			rep.state = REP_ENDED;
			rep.err = 0;
			return;
		}
		if (wait > 0) {
			k_work_reschedule(&repeat_work, K_MSEC(wait));
			return;
		}
		if (!down) {
			if (!let_go()) {
				k_work_reschedule(&repeat_work, K_MSEC(RETRY_MS));
				return;
			}
		} else if (k_uptime_get() > rep.until) {
			rep.state = REP_NONE;
			LOG_INF("Repeating stopped: not asked for again within %d ms", REPEAT_KEEP_MS);
			return;
		} else {
			int err;

			held.kind = rep.kind;
			held.usage = rep.usage;
			held.modifiers = rep.modifiers;
			bt_addr_le_copy(&held.to, &rep.to);
			err = send_held();
			if (err) {
				held.kind = HELD_NONE;
			}
			if (link_busy(err)) {
				k_work_reschedule(&repeat_work, K_MSEC(RETRY_MS));
				return;
			}
			if (err) {
				rep.state = REP_ENDED;
				rep.err = err;
				return;
			}
		}
		repeat_done(&rep.timing, k_uptime_get());
	}
}

/* On the system work queue: as release_expired(). */
static void repeat_handler(struct k_work *work)
{
	if (k_mutex_lock(&tv_lock, K_NO_WAIT) != 0) {
		k_work_reschedule(&repeat_work, K_MSEC(RETRY_MS));
		return;
	}
	repeat_run();
	k_mutex_unlock(&tv_lock);
}

/* ----------------------------------------------------------- pairing --- */

static void pair_close(void)
{
	bt_addr_le_t addr;

	if (!atomic_cas(&pair_open, 1, 0)) {
		return;
	}
	k_mutex_lock(&brand_lock, K_FOREVER);
	coming = false;
	if (tv_get(&addr)) {
		next_brand[0] = '\0'; /* none came: the TV stays, with its own */
	}
	k_mutex_unlock(&brand_lock);
	app_advertising_update();
}

static void pair_end(struct k_work *work)
{
	pair_close();
}

static void adopt(struct k_work *work)
{
	bt_addr_le_t addr;
	k_spinlock_key_t key = k_spin_lock(&tv_spin);
	bool pending = adopt_pending;
	int brand_err;
	int err;

	adopt_pending = false;
	bt_addr_le_copy(&addr, &adopted);
	k_spin_unlock(&tv_spin, key);

	if (!pending) {
		return;
	}
	/* With the brand chosen for it, whatever it had: it was chosen as it paired. */
	k_mutex_lock(&brand_lock, K_FOREVER);
	brand_err = next_brand[0] != '\0' ? brand_store(&addr, next_brand) : 0;
	next_brand[0] = '\0';
	coming = false;
	bt_addr_le_copy(&last_paired, &addr);
	tv_put(&addr);
	k_mutex_unlock(&brand_lock);

	err = tv_save(&addr);
	if (!err) {
		err = hid_tv_reports_on(&addr);
	}
	err = err ? err : brand_err;
	if (err) {
		LOG_WRN("TV paired, but not saved (err %d)", err);
	} else {
		LOG_INF("Paired with the TV");
	}
}

static void pairing_complete(struct bt_conn *conn, bool bonded)
{
	k_spinlock_key_t key;

	if (!bonded || !atomic_cas(&pair_open, 1, 0)) {
		return;
	}
	key = k_spin_lock(&tv_spin);
	bt_addr_le_copy(&adopted, bt_conn_get_dst(conn));
	adopt_pending = true;
	k_spin_unlock(&tv_spin, key);

	k_work_submit(&adopt_work);
	(void)k_work_cancel_delayable(&pair_end_work);
	app_advertising_update();
}

/* A forgotten TV is no longer the TV, and its brand goes with it. */
static void bond_deleted(uint8_t id, const bt_addr_le_t *peer)
{
	k_spinlock_key_t key = k_spin_lock(&tv_spin);
	bool was_tv = tv_set && bt_addr_le_eq(&tv_addr, peer);

	if (was_tv) {
		tv_set = false;
	}
	k_spin_unlock(&tv_spin, key);
	if (was_tv) {
		(void)settings_delete("tv/peer");
		control_changed(CHANGED_TV);
	}
	k_mutex_lock(&brand_lock, K_FOREVER);
	(void)brand_store(peer, "");
	k_mutex_unlock(&brand_lock);
}

static struct bt_conn_auth_info_cb auth_info = {
	.pairing_complete = pairing_complete,
	.bond_deleted = bond_deleted,
};

static int tv_init(void)
{
	return bt_conn_auth_info_cb_register(&auth_info);
}

SYS_INIT(tv_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);

static int tv_settings_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	bt_addr_le_t addr;
	const char *slot;
	ssize_t rc;

	if (settings_name_steq(name, "brand", &slot) && slot != NULL) {
		return brand_loaded(slot, len, read_cb, cb_arg);
	}
	if (!settings_name_steq(name, "peer", NULL)) {
		return -ENOENT;
	}
	if (len != sizeof(addr)) {
		return 0;
	}
	rc = read_cb(cb_arg, &addr, sizeof(addr));
	if (rc < 0) {
		return rc;
	}
	bt_addr_le_copy(&tv_addr, &addr);
	tv_set = true;
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(tv, "tv", NULL, tv_settings_set, NULL, NULL);

/* ------------------------------------------------------------- shell --- */

struct bond_find {
	int index;
	int wanted;               /* number to find, or 0 to find addr */
	const bt_addr_le_t *addr;
	bt_addr_le_t found;
	int found_index;
	int count;
};

static void find_bond(const struct bt_bond_info *info, void *user_data)
{
	struct bond_find *find = user_data;

	find->index++;
	if (find->wanted != 0 ? find->index == find->wanted
			      : find->addr != NULL && bt_addr_le_eq(&info->addr, find->addr)) {
		bt_addr_le_copy(&find->found, &info->addr);
		find->found_index = find->index;
	}
}

static int cmd_tv(const struct shell *sh, size_t argc, char **argv)
{
	bt_addr_le_t addr;
	struct bond_find find = { 0 };
	char text[BT_ADDR_LE_STR_LEN];
	char brand[BRAND_LEN] = "";
	char next[BRAND_LEN];
	struct bt_conn *conn;
	bool any;
	bool open;

	k_mutex_lock(&brand_lock, K_FOREVER);
	any = tv_get(&addr);
	if (any) {
		brand_copy(brand, &addr);
	}
	strcpy(next, next_brand);
	open = coming || tv_pairing_open(); /* also while the one that paired becomes the TV */
	k_mutex_unlock(&brand_lock);

	if (!any) {
		shell_print(sh, "tv none");
	} else {
		const char *name = bonds_name(&addr);

		find.addr = &addr;
		bt_foreach_bond(BT_ID_DEFAULT, find_bond, &find);
		bt_addr_le_to_str(&addr, text, sizeof(text));
		conn = tv_conn(&addr);
		shell_print(sh, "tv %d  %s%s%s%s  %s", find.found_index, text,
			    name ? "  \"" : "", name ? name : "", name ? "\"" : "",
			    conn == NULL ? "not connected"
			    : hid_consumer_listening(conn) ? "connected, listening"
			    : "connected");
		if (conn != NULL) {
			bt_conn_unref(conn);
		}
		shell_print(sh, "brand %s", brand[0] != '\0' ? brand : "none");
	}

	if (open) {
		int64_t left = pair_until - k_uptime_get();

		shell_print(sh, "pairing open, %d s left", (int)MAX(0, (left + 999) / 1000));
	} else {
		shell_print(sh, "pairing closed");
	}
	if (open || !any) {
		shell_print(sh, "next brand %s", next[0] != '\0' ? next : "none");
	}

	k_mutex_lock(&tv_lock, K_FOREVER);
	if (held.kind == HELD_CONSUMER) {
		shell_print(sh, "held consumer 0x%03x", held.usage);
	} else if (held.kind == HELD_KEY) {
		shell_print(sh, "held key 0x%02x modifiers 0x%02x", held.usage, held.modifiers);
	} else {
		shell_print(sh, "held none");
	}
	k_mutex_unlock(&tv_lock);
	return 0;
}

static int cmd_peer(const struct shell *sh, size_t argc, char **argv)
{
	struct bond_find find = { 0 };
	bt_addr_le_t before;
	int brand_err = 0;
	int err = 0;

	if (strcmp(argv[1], "none") == 0) {
		k_mutex_lock(&tv_lock, K_FOREVER);
		(void)release_held();
		k_mutex_unlock(&tv_lock);
		tv_put(NULL);
		err = tv_save(NULL);
		if (err) {
			shell_error(sh, "Applied, but not saved (err %d)", err);
		}
		return err;
	}

	find.wanted = shell_strtol(argv[1], 10, &err);
	if (err || find.wanted < 1) {
		shell_error(sh, "Give a bond number from the \"bonds\" list, or none");
		return -EINVAL;
	}
	bt_foreach_bond(BT_ID_DEFAULT, find_bond, &find);
	if (find.found_index == 0) {
		shell_error(sh, "No bond %d", find.wanted);
		return -ENOENT;
	}

	k_mutex_lock(&tv_lock, K_FOREVER);
	(void)release_held();
	k_mutex_unlock(&tv_lock);

	k_mutex_lock(&brand_lock, K_FOREVER);
	/* The brand chosen while there was no TV is for this one, unless it has its own. */
	if (!tv_get(&before) && !coming) {
		if (next_brand[0] != '\0' && brand_find(&find.found) == NULL) {
			brand_err = brand_store(&find.found, next_brand);
		}
		next_brand[0] = '\0';
	}
	tv_put(&find.found);
	k_mutex_unlock(&brand_lock);

	err = tv_save(&find.found);
	if (!err) {
		/* A TV is sent consumer controls and keys, and nothing else unasked. */
		err = hid_tv_reports_on(&find.found);
	}
	err = err ? err : brand_err;
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	return err;
}

static void count_bond(const struct bt_bond_info *info, void *user_data)
{
	(*(int *)user_data)++;
}

static int cmd_pair(const struct shell *sh, size_t argc, char **argv)
{
	unsigned long seconds = PAIR_S_DEFAULT;
	bt_addr_le_t addr;
	int bonds = 0;
	int err = 0;

	if (argc == 2 && strcmp(argv[1], "stop") == 0) {
		(void)k_work_cancel_delayable(&pair_end_work);
		pair_close();
		return 0;
	}
	if (argc == 2) {
		seconds = shell_strtoul(argv[1], 10, &err);
		if (err || seconds < PAIR_S_MIN || seconds > PAIR_S_MAX) {
			shell_error(sh, "Give how long to stay open, %d to %d seconds, or stop",
				    PAIR_S_MIN, PAIR_S_MAX);
			return -EINVAL;
		}
	}

	bt_foreach_bond(BT_ID_DEFAULT, count_bond, &bonds);
	if (bonds >= CONFIG_BT_MAX_PAIRED) {
		shell_error(sh, "All %d bonds are in use. Remove one first (bonds remove <number>)",
			    CONFIG_BT_MAX_PAIRED);
		return -ENOMEM;
	}
	if (hosts_connected() >= HOSTS_MAX && !profile_can_make_room()) {
		shell_error(sh, "%d devices are connected, the most at a time. Turn Bluetooth off on "
				"one of them first", HOSTS_MAX);
		return -EBUSY;
	}

	k_mutex_lock(&brand_lock, K_FOREVER);
	if (!coming && tv_get(&addr)) {
		brand_copy(next_brand, &addr); /* until another is chosen for the TV to come */
	}
	coming = true;
	bt_addr_le_copy(&last_paired, BT_ADDR_LE_ANY);
	k_mutex_unlock(&brand_lock);

	pair_until = k_uptime_get() + seconds * 1000;
	k_work_reschedule(&pair_end_work, K_SECONDS(seconds));
	profile_pairing_opened();
	atomic_set(&pair_open, 1);
	app_advertising_update();
	shell_print(sh, "Pairing open for %lu s: pair from the TV's Bluetooth menu now", seconds);
	return 0;
}

/*
 * "tv brand": the brand of each paired device that has one:
 *   3  E4:5F:01:AA:BB:CC (public)  samsung
 * or "none". MyCato's Cato settings tab reads it (tv.js, parseBrands()).
 */
static int list_brands(const struct shell *sh)
{
	char text[BT_ADDR_LE_STR_LEN];
	char name[BRAND_LEN];
	bt_addr_le_t addr;
	bool any = false;

	for (int number = 1; bonds_address(number, &addr); number++) {
		k_mutex_lock(&brand_lock, K_FOREVER);
		brand_copy(name, &addr);
		k_mutex_unlock(&brand_lock);
		if (name[0] != '\0') {
			any = true;
			bt_addr_le_to_str(&addr, text, sizeof(text));
			shell_print(sh, "%d  %s  %s", number, text, name);
		}
	}
	if (!any) {
		shell_print(sh, "none");
	}
	return 0;
}

/*
 * tv brand <name|none> [number|next]: without the last, for the TV, or for the
 * one to come while there is none. "next" just after that one has paired is for
 * it all the same: it was chosen while pairing was open.
 */
static int cmd_brand(const struct shell *sh, size_t argc, char **argv)
{
	const bool next = argc == 3 && strcmp(argv[2], "next") == 0;
	const char *name = argc > 1 && strcmp(argv[1], "none") != 0 ? argv[1] : "";
	bt_addr_le_t addr;
	bool any;
	int err = 0;

	if (argc == 1) {
		return list_brands(sh);
	}
	if (name[0] != '\0' && !brand_ok(name)) {
		shell_error(sh, "Give a brand of up to %d letters (a to z), digits and hyphens, or none",
			    BRAND_LEN - 1);
		return -EINVAL;
	}
	if (argc == 3 && !next && !bonds_address(atoi(argv[2]), &addr)) {
		shell_error(sh, "No bond %s (see \"bonds\")", argv[2]);
		return -ENOENT;
	}

	k_mutex_lock(&brand_lock, K_FOREVER);
	if (argc == 3 && !next) {
		err = brand_store(&addr, name);
	} else {
		any = tv_get(&addr);
		if (!any || (next && (coming || tv_pairing_open()))) {
			strcpy(next_brand, name);
		} else if (!next || bt_addr_le_eq(&addr, &last_paired)) {
			err = brand_store(&addr, name);
		} else {
			err = -EAGAIN;
		}
	}
	k_mutex_unlock(&brand_lock);
	control_changed(CHANGED_TV);

	if (err == -EAGAIN) {
		shell_error(sh, "Pairing for a TV is not open (tv pair)");
	} else if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	return err;
}

/*
 * Parses "<usage>" or "key <key>" at argv[first]. Returns the number of
 * arguments it took, or 0 after telling the user what is wrong.
 */
static int parse_target(const struct shell *sh, size_t argc, char **argv, size_t first,
			enum held_kind *kind, uint16_t *usage, uint8_t *modifiers)
{
	if (strcmp(argv[first], "key") == 0) {
		uint8_t key;

		if (first + 1 >= argc || !hid_parse_key(argv[first + 1], modifiers, &key)) {
			shell_error(sh, "Give a key, such as enter, esc, up, f5, a, or "
				    "ctrl/shift/alt/gui joined with +");
			return 0;
		}
		*kind = HELD_KEY;
		*usage = key;
		return 2;
	}
	if (!hid_parse_consumer(argv[first], usage)) {
		shell_error(sh, "Give a name such as volup, voldown, mute, power, home, back, "
			    "up, select, playpause, or a usage number from 1 to 0x3ff, "
			    "or key <key>");
		return 0;
	}
	*kind = HELD_CONSUMER;
	*modifiers = 0;
	return 1;
}

static int report_error(const struct shell *sh, int err)
{
	bt_addr_le_t addr;

	switch (err) {
	case 0:
		return 0;
	case -ENOENT:
		shell_error(sh, "No TV chosen: tv peer <number>, or pair one with tv pair");
		break;
	case -ENOTCONN:
		shell_error(sh, "The TV is not connected");
		break;
	case -EACCES:
		shell_error(sh, "The TV is connected but not listening to the Cato's keys yet");
		break;
	case -EPERM:
		if (tv_get(&addr) && !profile_allows(&addr)) {
			shell_error(sh, "The TV is not in the profile in use (see \"profile\")");
			break;
		}
		shell_error(sh, "The consumer or keyboard report is off for the TV: "
			    "choose it again with tv peer <number>");
		break;
	default:
		shell_error(sh, "Not sent (err %d)", err);
		break;
	}
	return err;
}

/* Presses (and holds) a target on the TV. Call with tv_lock held. */
static int press(enum held_kind kind, uint16_t usage, uint8_t modifiers)
{
	bt_addr_le_t addr;
	int err;

	if (!tv_get(&addr)) {
		return -ENOENT;
	}
	/* Something else held, or on another TV, or repeated, is let go first. */
	if (rep.state != REP_NONE) {
		(void)release_held();
	}
	if (held.kind != HELD_NONE &&
	    (held.kind != kind || held.usage != usage || held.modifiers != modifiers ||
	     !bt_addr_le_eq(&held.to, &addr))) {
		(void)release_held();
	}
	held.kind = kind;
	held.usage = usage;
	held.modifiers = modifiers;
	bt_addr_le_copy(&held.to, &addr);
	err = send_held();
	if (err) {
		held.kind = HELD_NONE;
	}
	return err;
}

static int cmd_tap(const struct shell *sh, size_t argc, char **argv)
{
	enum held_kind kind;
	uint16_t usage;
	uint8_t modifiers;
	unsigned long ms = TAP_MS_DEFAULT;
	int used = parse_target(sh, argc, argv, 1, &kind, &usage, &modifiers);
	int err = 0;

	if (used == 0) {
		return -EINVAL;
	}
	if (argc > 1 + used) {
		ms = shell_strtoul(argv[1 + used], 10, &err);
		if (err || ms < 1 || ms > TAP_MS_MAX || argc > 2 + used) {
			shell_error(sh, "Give how long to hold it, 1 to %d ms", TAP_MS_MAX);
			return -EINVAL;
		}
	}

	k_mutex_lock(&tv_lock, K_FOREVER);
	err = press(kind, usage, modifiers);
	if (!err) {
		k_msleep(ms);
		err = release_held();
	}
	k_mutex_unlock(&tv_lock);
	return report_error(sh, err);
}

static int cmd_press(const struct shell *sh, size_t argc, char **argv)
{
	enum held_kind kind;
	uint16_t usage;
	uint8_t modifiers;
	int used = parse_target(sh, argc, argv, 1, &kind, &usage, &modifiers);
	int err;

	if (used == 0 || argc > 1 + used) {
		if (used != 0) {
			shell_error(sh, "One key at a time");
		}
		return -EINVAL;
	}

	k_mutex_lock(&tv_lock, K_FOREVER);
	err = press(kind, usage, modifiers);
	if (!err) {
		k_work_reschedule(&release_work, K_MSEC(HOLD_MAX_MS));
	}
	k_mutex_unlock(&tv_lock);
	return report_error(sh, err);
}

/* tv repeat <usage>|key <key> [<curve> [<delay ms> [<most>]]] */
static int cmd_repeat(const struct shell *sh, size_t argc, char **argv)
{
	enum held_kind kind;
	uint16_t usage;
	uint8_t modifiers;
	enum repeat_kind curve = REPEAT_ARROWS;
	unsigned long delay_ms = 0;
	unsigned long most = 0;
	struct repeat_curve how;
	bt_addr_le_t addr;
	int64_t now;
	bool over;
	int err = 0;
	size_t at = parse_target(sh, argc, argv, 1, &kind, &usage, &modifiers);

	if (at == 0) {
		return -EINVAL;
	}
	at++;
	if (argc > at && !repeat_kind(argv[at], &curve)) {
		shell_error(sh, "Give arrows, volume or channel for how fast (see \"repeat\")");
		return -EINVAL;
	}
	if (argc > at + 1) {
		delay_ms = shell_strtoul(argv[at + 1], 10, &err);
	}
	if (argc > at + 2) {
		most = shell_strtoul(argv[at + 2], 10, &err);
	}
	if (err || argc > at + 3 || delay_ms > REPEAT_DELAY_MAX || most > REPEAT_MOST_MAX) {
		shell_error(sh, "Give a delay of up to %d ms, then how many presses, up to %d (0: no end)",
			    REPEAT_DELAY_MAX, REPEAT_MOST_MAX);
		return -EINVAL;
	}
	if (!tv_get(&addr)) {
		return report_error(sh, -ENOENT);
	}
	how = repeat_curve(curve);

	k_mutex_lock(&tv_lock, K_FOREVER);
	now = k_uptime_get();
	if (rep.state == REP_NONE || now > rep.until || rep.kind != kind || rep.usage != usage ||
	    rep.modifiers != modifiers || rep.curve != curve || !bt_addr_le_eq(&rep.to, &addr)) {
		/* A new one. */
		(void)release_held();
		rep.kind = kind;
		rep.usage = usage;
		rep.modifiers = modifiers;
		rep.curve = curve;
		bt_addr_le_copy(&rep.to, &addr);
		rep.until = now + REPEAT_KEEP_MS;
		rep.state = REP_GOING;
		repeat_begin(&rep.timing, &how, delay_ms, most, now);
		repeat_run();
	}
	rep.until = now + REPEAT_KEEP_MS;
	over = rep.state == REP_ENDED;
	err = over ? rep.err : 0;
	k_mutex_unlock(&tv_lock);
	if (over && !err) {
		shell_print(sh, "repeat over");
	}
	return report_error(sh, err);
}

static int cmd_release(const struct shell *sh, size_t argc, char **argv)
{
	int err;

	k_mutex_lock(&tv_lock, K_FOREVER);
	err = release_held();
	k_mutex_unlock(&tv_lock);
	return report_error(sh, err);
}

SHELL_STATIC_SUBCMD_SET_CREATE(tv_cmds,
	SHELL_CMD_ARG(peer, NULL, "<number|none>  Choose the TV among the bonds (\"bonds\")",
		      cmd_peer, 2, 0),
	SHELL_CMD_ARG(pair, NULL, "[seconds|stop]  Let a TV pair, 120 s by default; the first "
		      "device that pairs becomes the TV", cmd_pair, 1, 1),
	SHELL_CMD_ARG(brand, NULL, "[<name|none> [number|next]]  The brand of TV that each paired "
		      "device is, for MyCato's remote; next: the TV that pairs next",
		      cmd_brand, 1, 2),
	SHELL_CMD_ARG(tap, NULL, "<usage> [ms] | key <key> [ms]  Press and release a consumer "
		      "control (volup, home, back, power, 0xe9...) or a key", cmd_tap, 2, 2),
	SHELL_CMD_ARG(press, NULL, "<usage> | key <key>  Press and hold; it lets go by itself "
		      "3 s after the last press", cmd_press, 2, 1),
	SHELL_CMD_ARG(repeat, NULL, "<usage> | key <key>, [arrows|volume|channel [<delay ms> "
		      "[<most>]]]  Press again and again, faster and faster (\"repeat\"); it stops "
		      "by itself 1.5 s after this was last said", cmd_repeat, 2, 4),
	SHELL_CMD(release, NULL, "Let go of what is held, or stop repeating", cmd_release),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(tv, &tv_cmds, "TV remote: keys and consumer controls to a paired TV", cmd_tv);
