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
 * be told, and the Cato forgotten there and paired again. Each try is
 * refused, and no more: the usual identity goes on advertising, so other
 * devices can still find and pair with the Cato meanwhile. Only an old key is
 * refused, so the device itself pairs as new once the Cato is forgotten there.
 *
 * The devices are listed for "bonds broken" (MyCato's Broken links) until
 * one encrypts after all or has not tried for ten minutes.
 *
 * Not every device says its name to one it cannot encrypt with (a Mac does
 * not). So the board remembers the address and name of the last KNOWN
 * devices whose links were encrypted, from when they were: the name given
 * on MyCato's Connections tab, else the one the device gives (bonds.c). A
 * device that fails from one of those addresses is named from it. The list
 * is kept in a file of the firmware's own (KNOWN_FILE, files.c); a factory
 * reset erases it with everything else (reset.c), so the devices paired
 * before one stay unnamed if they don't say their name. The list finds
 * computers and TVs, which come back from their fixed (public or static)
 * address; a phone comes back from a private address that changes, which
 * only the lost bond's keys could tell, so it stays unnamed, and its private
 * addresses are not kept.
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
#define NAME_WAIT_MS  800   /* for the device's name before it is dropped anyway */
#define FORGET_MS     (10 * 60 * 1000) /* off the list once not seen for this long */

struct stale {
	bt_addr_le_t addr;
	int64_t last_ms;
	uint16_t tries;  /* in all, for "bonds broken"; 0: a free entry */
	char name[NAME_MAX + 1];
};

/* A device once linked, most recently linked first: what it was called. */
#define KNOWN         16
#define KNOWN_NAME    14 /* as long as a bond's name (bonds.c) */
#define KNOWN_FILE    ".links"
#define KNOWN_FORMAT  1  /* the file's first byte; then the entries */
struct known {
	bt_addr_le_t addr;
	char name[KNOWN_NAME + 1];
} __packed;

static K_MUTEX_DEFINE(lock);
static struct stale seen[TRACKED];
static struct known known[KNOWN]; /* lock */
static int known_count;           /* lock */
/* lock: firmware before 0.18.3 kept the removed bonds' names in the settings. */
static struct known migrated[10];
static int migrated_count;

/* The one name read at a time: its connection, and where the name goes. */
static struct bt_conn *reading;  /* lock */
static bt_addr_le_t reading_addr; /* lock */
/* The stack holds read_params until name_read() is called, on a disconnect too. */
static bool read_pending;         /* lock */
static struct bt_gatt_read_params read_params;

/* ------------------------------------------------- known devices --- */

static int known_save(void)
{
	uint8_t buf[1 + sizeof(known)];
	size_t len;
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	buf[0] = KNOWN_FORMAT;
	memcpy(&buf[1], known, known_count * sizeof(known[0]));
	len = 1 + known_count * sizeof(known[0]);
	k_mutex_unlock(&lock);

	/* Whole or not at all (files.c). One save at a time: a work item never runs twice at once. */
	err = files_write(KNOWN_FILE, buf, len);
	if (err) {
		LOG_WRN("Could not save the names of known devices (err %d)", err);
	}
	return err;
}

static void known_save_handler(struct k_work *work)
{
	(void)known_save();
}

/* Not where the name arrives: that is the Bluetooth thread. */
static K_WORK_DEFINE(known_save_work, known_save_handler);

/* lock held: puts a device first, named so; whether the list changed other than in order. */
static bool known_put(const bt_addr_le_t *addr, const char *name)
{
	struct known entry = { 0 };
	bool changed = true;

	bt_addr_le_copy(&entry.addr, addr);
	strncpy(entry.name, name, KNOWN_NAME);
	for (int i = 0; i < known_count; i++) {
		if (bt_addr_le_eq(&known[i].addr, addr)) {
			changed = strcmp(known[i].name, entry.name) != 0;
			memmove(&known[i], &known[i + 1], (known_count - i - 1) * sizeof(known[0]));
			known_count--;
			break;
		}
	}
	/* The newest goes first; when full, the one linked longest ago drops off the end. */
	memmove(&known[1], &known[0], MIN(known_count, KNOWN - 1) * sizeof(known[0]));
	known_count = MIN(known_count + 1, KNOWN);
	known[0] = entry;
	return changed;
}

void stale_remember(const bt_addr_le_t *addr, const char *name)
{
	bool changed;

	/* No name, nothing to keep; a private address will not be seen again. */
	if (name == NULL || name[0] == '\0' || bt_addr_le_is_rpa(addr)) {
		return;
	}
	k_mutex_lock(&lock, K_FOREVER);
	changed = known_put(addr, name);
	k_mutex_unlock(&lock);
	/* Only a new device or a new name is written: not each connection. */
	if (changed) {
		k_work_submit(&known_save_work);
	}
}

/* lock held: the name a device at this address had, if any. */
static const char *known_name(const bt_addr_le_t *addr)
{
	for (int i = 0; i < known_count; i++) {
		if (bt_addr_le_eq(&known[i].addr, addr)) {
			return known[i].name;
		}
	}
	return NULL;
}

/* Firmware before 0.18.3: the names of removed bonds, in the settings. Taken over by stale_init(). */
static int removed_set(const char *key, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	ssize_t rc;

	if ((key && key[0]) || len % sizeof(migrated[0]) || len > sizeof(migrated)) {
		return 0; /* not ours, or not as saved */
	}
	k_mutex_lock(&lock, K_FOREVER);
	rc = read_cb(cb_arg, migrated, len);
	migrated_count = rc < 0 ? 0 : len / sizeof(migrated[0]);
	for (int i = 0; i < migrated_count; i++) {
		migrated[i].name[KNOWN_NAME] = '\0';
	}
	k_mutex_unlock(&lock);
	return rc < 0 ? rc : 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(stale_removed, "app/removed", NULL, removed_set, NULL, NULL);

void stale_init(void)
{
	uint8_t buf[1 + sizeof(known)];
	size_t len = 0;
	bool save = false;
	int err;

	err = files_read(KNOWN_FILE, buf, sizeof(buf), &len);
	if (err && err != -ENOENT) {
		LOG_WRN("Could not read the names of known devices (err %d)", err);
	}

	k_mutex_lock(&lock, K_FOREVER);
	if (!err && len >= 1 && buf[0] == KNOWN_FORMAT && (len - 1) % sizeof(known[0]) == 0) {
		known_count = (len - 1) / sizeof(known[0]);
		memcpy(known, &buf[1], known_count * sizeof(known[0]));
		for (int i = 0; i < known_count; i++) {
			known[i].name[KNOWN_NAME] = '\0';
		}
	}
	/* Older than any in the file: at the end, oldest last, without pushing any out. */
	for (int i = 0; i < migrated_count && known_count < KNOWN; i++) {
		if (migrated[i].name[0] && !bt_addr_le_is_rpa(&migrated[i].addr) &&
		    !known_name(&migrated[i].addr)) {
			known[known_count++] = migrated[i];
			save = true;
		}
	}
	save |= migrated_count > 0;
	migrated_count = 0;
	k_mutex_unlock(&lock);

	if (save) {
		/* In the file first, then gone from the settings. */
		if (known_save() == 0) {
			(void)settings_delete("app/removed");
		}
	}
}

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
	bool listed;
	char name[NAME_MAX + 1];

	bt_addr_le_to_str(dst, addr, sizeof(addr));

	k_mutex_lock(&lock, K_FOREVER);
	listed = expire(now);
	entry = entry_for(dst);
	entry->tries = MIN(entry->tries + 1, UINT16_MAX);
	/* A device new on the list (not each try: those come twice a second). */
	listed |= entry->tries == 1;
	entry->last_ms = now;
	/* A device whose bond was removed here: named as it was then. */
	if (!entry->name[0]) {
		const char *was = known_name(dst);

		if (was) {
			strncpy(entry->name, was, NAME_MAX);
		}
	}
	strcpy(name, entry->name);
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
		"Cato is gone; forget the Cato on that device and pair again",
		name[0] ? "\"" : "A device", name, name[0] ? "\"" : "", addr, err);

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
