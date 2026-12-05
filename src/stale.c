/*
 * SPDX-License-Identifier: MIT
 *
 * Devices whose pairing with this board is gone, though they still have
 * theirs: the board's bonds were erased (a factory reset, "bonds remove", the
 * move from the legacy firmware) and the computer was not told. Such a device
 * connects, asks to encrypt with its old key, is refused, and is dropped
 * (main.c); then it connects again, twice a second, for as long as it is in
 * range. That ties up a connection and radio time, and slows everything else
 * the board does over Bluetooth, upgrades and file transfers above all.
 *
 * So each failure is logged with the device's address and, read from the
 * device itself before it is dropped, its name: which device it is can then
 * be told, and the Cato forgotten there and paired again. One that fails
 * again and again has the usual identity stop advertising for a while (30 s,
 * doubling while it goes on, at most 5 minutes), which ends its loop.
 * Devices connected already, and MyCato's Admin Link, which advertises on its
 * own (control.c), go on as before.
 *
 * The devices are listed for "bonds broken" (MyCato's Broken links) until
 * one encrypts after all or has not tried for ten minutes.
 *
 * Not every device says its name to one it cannot encrypt with (a Mac does
 * not). So the board remembers the address and name of the last REMEMBERED
 * bonds removed ("app/removed", kept across restarts, not across a factory
 * reset), and names a device that fails from one of those addresses. That
 * finds computers, which come back from their fixed (public) address; phones
 * come back from a private address that changes, which only the removed
 * bond's keys could tell, so they stay unnamed.
 */

#include <string.h>

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/hci.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>

#include "app.h"

LOG_MODULE_REGISTER(stale, LOG_LEVEL_INF);

#define TRACKED       4
#define NAME_MAX      32
#define WINDOW_MS     10000 /* failures this close together count as a loop */
#define LOOP_COUNT    3     /* failures in a row that make one */
#define PAUSE_MIN_MS  30000
#define PAUSE_MAX_MS  (5 * 60 * 1000)
#define NAME_WAIT_MS  800   /* for the device's name before it is dropped anyway */
#define FORGET_MS     (10 * 60 * 1000) /* off the list once not seen for this long */

struct stale {
	bt_addr_le_t addr;
	int64_t last_ms;
	uint8_t count;   /* in the current loop */
	uint16_t tries;  /* in all, for "bonds broken"; 0: a free entry */
	char name[NAME_MAX + 1];
};

/* A removed bond, newest first: what a device failing from its address was called. */
#define REMEMBERED        10
#define REMEMBERED_NAME   14 /* as long as a bond's name (bonds.c) */
struct removed {
	bt_addr_le_t addr;
	char name[REMEMBERED_NAME + 1]; /* empty: none was known */
} __packed;

static K_MUTEX_DEFINE(lock);
static struct stale seen[TRACKED];
static struct removed removed[REMEMBERED]; /* lock */
static int removed_count;                  /* lock */
static int64_t paused_until;  /* lock: no advertising on the usual identity before this */
static int32_t pause_ms = PAUSE_MIN_MS; /* lock: the next pause, doubling while loops go on */

/* The one name read at a time: its connection, and where the name goes. */
static struct bt_conn *reading;  /* lock */
static bt_addr_le_t reading_addr; /* lock */
/* The stack holds read_params until name_read() is called, on a disconnect too. */
static bool read_pending;         /* lock */
static struct bt_gatt_read_params read_params;

static void resume_handler(struct k_work *work)
{
	LOG_INF("Advertising again");
	app_advertising_update();
}

static K_WORK_DELAYABLE_DEFINE(resume_work, resume_handler);

/* ------------------------------------------------- removed bonds --- */

static void removed_save_handler(struct k_work *work)
{
	struct removed copy[REMEMBERED];
	int count;
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	memcpy(copy, removed, sizeof(copy));
	count = removed_count;
	k_mutex_unlock(&lock);

	err = count ? settings_save_one("app/removed", copy, count * sizeof(copy[0]))
		    : settings_delete("app/removed");
	if (err) {
		LOG_WRN("Could not save the removed bonds (err %d)", err);
	}
}

/* Not where the bond was removed: that may be the Bluetooth thread. */
static K_WORK_DEFINE(removed_save_work, removed_save_handler);

void stale_remember(const bt_addr_le_t *addr, const char *name)
{
	k_mutex_lock(&lock, K_FOREVER);
	/* Once each: the newest goes first, the oldest drops off the end. */
	for (int i = 0; i < removed_count; i++) {
		if (bt_addr_le_eq(&removed[i].addr, addr)) {
			memmove(&removed[i], &removed[i + 1], (removed_count - i - 1) * sizeof(removed[0]));
			removed_count--;
			break;
		}
	}
	memmove(&removed[1], &removed[0], MIN(removed_count, REMEMBERED - 1) * sizeof(removed[0]));
	removed_count = MIN(removed_count + 1, REMEMBERED);
	memset(&removed[0], 0, sizeof(removed[0]));
	bt_addr_le_copy(&removed[0].addr, addr);
	strncpy(removed[0].name, name ? name : "", REMEMBERED_NAME);
	k_mutex_unlock(&lock);
	k_work_submit(&removed_save_work);
}

/* lock held: the name a removed bond at this address had, if any. */
static const char *removed_name(const bt_addr_le_t *addr)
{
	for (int i = 0; i < removed_count; i++) {
		if (bt_addr_le_eq(&removed[i].addr, addr) && removed[i].name[0]) {
			return removed[i].name;
		}
	}
	return NULL;
}

static int removed_set(const char *key, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	struct removed loaded[REMEMBERED];
	ssize_t rc;

	if ((key && key[0]) || len % sizeof(loaded[0]) || len > sizeof(loaded)) {
		return 0; /* not ours, or not as saved */
	}
	rc = read_cb(cb_arg, loaded, len);
	if (rc < 0) {
		return rc;
	}
	k_mutex_lock(&lock, K_FOREVER);
	memcpy(removed, loaded, len);
	removed_count = len / sizeof(loaded[0]);
	for (int i = 0; i < removed_count; i++) {
		removed[i].name[REMEMBERED_NAME] = '\0';
	}
	k_mutex_unlock(&lock);
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(stale_removed, "app/removed", NULL, removed_set, NULL, NULL);

/* lock held: devices not seen for FORGET_MS are gone, or have been fixed. */
static bool expire(int64_t now)
{
	bool any = false;

	ARRAY_FOR_EACH(seen, i) {
		if (seen[i].tries && now - seen[i].last_ms >= FORGET_MS) {
			memset(&seen[i], 0, sizeof(seen[i]));
			any = true;
		}
	}
	return any;
}

/* lock held */
static struct stale *entry_for(const bt_addr_le_t *addr)
{
	struct stale *oldest = &seen[0];

	ARRAY_FOR_EACH(seen, i) {
		if (bt_addr_le_eq(&seen[i].addr, addr)) {
			return &seen[i];
		}
		if (seen[i].last_ms < oldest->last_ms) {
			oldest = &seen[i];
		}
	}
	memset(oldest, 0, sizeof(*oldest));
	bt_addr_le_copy(&oldest->addr, addr);
	return oldest;
}

/* lock held; the caller unrefs what it returns, outside the lock */
static struct bt_conn *drop_reading(void)
{
	struct bt_conn *conn = reading;

	reading = NULL;
	if (conn) {
		bt_conn_disconnect(conn, BT_HCI_ERR_AUTH_FAIL);
	}
	return conn;
}

static void name_wait_handler(struct k_work *work)
{
	struct bt_conn *conn;

	k_mutex_lock(&lock, K_FOREVER);
	conn = drop_reading();
	k_mutex_unlock(&lock);
	if (conn) {
		bt_conn_unref(conn);
	}
}

static K_WORK_DELAYABLE_DEFINE(name_wait_work, name_wait_handler);

static uint8_t name_read(struct bt_conn *conn, uint8_t err,
			 struct bt_gatt_read_params *params, const void *data, uint16_t length)
{
	char addr[BT_ADDR_LE_STR_LEN];
	struct bt_conn *done = NULL;

	k_mutex_lock(&lock, K_FOREVER);
	read_pending = false;
	if (conn == reading) {
		struct stale *entry = entry_for(&reading_addr);

		if (!err && data && length) {
			length = MIN(length, NAME_MAX);
			memcpy(entry->name, data, length);
			entry->name[length] = '\0';
			bt_addr_le_to_str(&reading_addr, addr, sizeof(addr));
			LOG_WRN("The device at %s is \"%s\"", addr, entry->name);
		}
		(void)k_work_cancel_delayable(&name_wait_work);
		done = drop_reading();
	}
	k_mutex_unlock(&lock);
	if (done) {
		bt_conn_unref(done);
	}
	return BT_GATT_ITER_STOP;
}

void stale_failed(struct bt_conn *conn, enum bt_security_err err)
{
	const bt_addr_le_t *dst = bt_conn_get_dst(conn);
	char addr[BT_ADDR_LE_STR_LEN];
	int64_t now = k_uptime_get();
	struct stale *entry;
	bool read = false;
	bool pause = false;
	bool listed;
	char name[NAME_MAX + 1];
	int32_t pause_for = 0;

	bt_addr_le_to_str(dst, addr, sizeof(addr));

	k_mutex_lock(&lock, K_FOREVER);
	listed = expire(now);
	entry = entry_for(dst);
	entry->count = now - entry->last_ms <= WINDOW_MS ? entry->count + 1 : 1;
	entry->tries = MIN(entry->tries + 1, UINT16_MAX);
	/* A device new on the list (not each try: those come twice a second). */
	listed |= entry->tries == 1;
	entry->last_ms = now;
	/* A device whose bond was removed here: named as it was then. */
	if (!entry->name[0]) {
		const char *was = removed_name(dst);

		if (was) {
			strncpy(entry->name, was, NAME_MAX);
		}
	}
	strcpy(name, entry->name);
	if (entry->count >= LOOP_COUNT && now >= paused_until) {
		/* After a long quiet spell, the pauses start short again. */
		if (paused_until && now - paused_until > PAUSE_MAX_MS) {
			pause_ms = PAUSE_MIN_MS;
		}
		pause = true;
		pause_for = pause_ms;
		paused_until = now + pause_ms;
		pause_ms = MIN(pause_ms * 2, PAUSE_MAX_MS);
		entry->count = 0;
	}
	/* Its name, unless known already or another is being read. */
	if (!name[0] && !reading && !read_pending) {
		reading = bt_conn_ref(conn);
		bt_addr_le_copy(&reading_addr, dst);
		read_pending = true;
		read = true;
	}
	k_mutex_unlock(&lock);
	if (listed) {
		control_changed(CHANGED_BROKEN);
	}

	LOG_WRN("%s%s%s at %s could not encrypt (security error %d): its pairing with this "
		"board is gone; forget the board on that device and pair again",
		name[0] ? "\"" : "A device", name, name[0] ? "\"" : "", addr, err);

	if (pause) {
		LOG_WRN("It keeps trying: not advertising to devices for %d s", pause_for / 1000);
		app_advertising_update();
		k_work_reschedule(&resume_work, K_MSEC(pause_for));
	}

	if (!read) {
		bt_conn_disconnect(conn, BT_HCI_ERR_AUTH_FAIL);
		return;
	}
	read_params = (struct bt_gatt_read_params){
		.func = name_read,
		.handle_count = 0,
		.by_uuid = {
			.start_handle = BT_ATT_FIRST_ATTRIBUTE_HANDLE,
			.end_handle = BT_ATT_LAST_ATTRIBUTE_HANDLE,
			.uuid = BT_UUID_GAP_DEVICE_NAME,
		},
	};
	if (bt_gatt_read(conn, &read_params) == 0) {
		k_work_reschedule(&name_wait_work, K_MSEC(NAME_WAIT_MS));
		return;
	}
	/* No read: dropped now. */
	k_mutex_lock(&lock, K_FOREVER);
	read_pending = false;
	conn = drop_reading();
	k_mutex_unlock(&lock);
	if (conn) {
		bt_conn_unref(conn);
	}
}

void stale_secured(struct bt_conn *conn)
{
	const bt_addr_le_t *dst = bt_conn_get_dst(conn);

	bool any = false;

	/* Paired again, or never broken: off the list. */
	k_mutex_lock(&lock, K_FOREVER);
	ARRAY_FOR_EACH(seen, i) {
		if (seen[i].tries && bt_addr_le_eq(&seen[i].addr, dst)) {
			memset(&seen[i], 0, sizeof(seen[i]));
			any = true;
		}
	}
	k_mutex_unlock(&lock);
	if (any) {
		control_changed(CHANGED_BROKEN);
	}
}

/*
 * "bonds broken": one line each, newest first, then the count:
 *   1  4F:21:9C:0A:77:E3 (random)  12 tries, last 5 s ago  "Office Mac"
 *   1 broken link
 * MyCato's Connections tab reads it (shell.js, parseBroken()).
 */
void stale_print(const struct shell *sh)
{
	struct stale copy[TRACKED];
	int64_t now = k_uptime_get();
	int shown = 0;

	k_mutex_lock(&lock, K_FOREVER);
	expire(now);
	memcpy(copy, seen, sizeof(copy));
	k_mutex_unlock(&lock);

	for (;;) {
		struct stale *next = NULL;
		char addr[BT_ADDR_LE_STR_LEN];

		ARRAY_FOR_EACH(copy, i) {
			if (copy[i].tries && (!next || copy[i].last_ms > next->last_ms)) {
				next = &copy[i];
			}
		}
		if (!next) {
			break;
		}
		bt_addr_le_to_str(&next->addr, addr, sizeof(addr));
		shell_print(sh, "%d  %s  %u %s, last %d s ago%s%s%s", ++shown, addr, next->tries,
			    next->tries == 1 ? "try" : "tries", (int)((now - next->last_ms) / 1000),
			    next->name[0] ? "  \"" : "", next->name, next->name[0] ? "\"" : "");
		next->tries = 0;
	}
	shell_print(sh, "%d broken link%s", shown, shown == 1 ? "" : "s");
}

void stale_clear(void)
{
	k_mutex_lock(&lock, K_FOREVER);
	memset(seen, 0, sizeof(seen));
	k_mutex_unlock(&lock);
	control_changed(CHANGED_BROKEN);
}

bool stale_paused(void)
{
	bool paused;

	k_mutex_lock(&lock, K_FOREVER);
	paused = k_uptime_get() < paused_until;
	k_mutex_unlock(&lock);
	return paused;
}
