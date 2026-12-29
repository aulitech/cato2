/*
 * SPDX-License-Identifier: MIT
 *
 * Profiles (firmware 0.29.1): named sets of paired devices, for MyCato's
 * Profiles tab. One is in use, or none, which is every device. A paired device
 * that is not in the profile in use gets no HID report: no pointer, keys, game
 * controller or sensors, no TV button, tap or gesture (hid.c asks
 * profile_allows() for each report). It stays paired, and connected if there is
 * room: of the HOSTS_MAX places there are, the profile in use has one kept for
 * each of its devices, there or not (firmware 0.30.2). If the others have more
 * than what is left, those used least recently are disconnected, and a paired
 * one that comes back is turned away as it connects (profile_refuses()). A
 * device that is not paired yet is not: it is let in to pair, and then joins.
 *
 * A device that pairs while a profile is in use joins it: it is paired to be
 * used, and one paired again, to mend a broken link, would else stay silent.
 *
 * Kept in the settings: "profile/<slot>" is struct profile, "profile/on" the
 * number of the one in use. A profile keeps its number when another is removed.
 */

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/hci.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/util.h>

#include "app.h"

LOG_MODULE_REGISTER(profile, LOG_LEVEL_INF);

#define PROFILES         8
#define PROFILE_NAME_MAX 31 /* bytes, UTF-8 */

/* As stored. who[] is last: firmware with room for more devices reads what this one stored. */
struct profile {
	uint8_t used;
	uint8_t count;                             /* of who[] */
	char name[PROFILE_NAME_MAX + 1];
	bt_addr_le_t who[CONFIG_BT_MAX_PAIRED];
} __packed;

/* Held while profiles[] or in_use is changed or stored. */
static K_MUTEX_DEFINE(lock);
static struct profile profiles[PROFILES];
static uint8_t in_use; /* 0: every device; else a profile's number */

/*
 * What profile_allows() goes by: a copy of the profile in use, changed in one
 * go, so that a report meets the old set or the new one, never a mixture.
 */
static struct k_spinlock allowed_lock;
static bool only; /* a profile is in use */
static uint8_t allowed_count;
static bt_addr_le_t allowed[CONFIG_BT_MAX_PAIRED];

bool profile_allows(const bt_addr_le_t *addr)
{
	k_spinlock_key_t key = k_spin_lock(&allowed_lock);
	bool yes = !only;

	for (int i = 0; !yes && i < allowed_count; i++) {
		yes = bt_addr_le_eq(&allowed[i], addr);
	}
	k_spin_unlock(&allowed_lock, key);
	return yes;
}

/* With lock held: the profile with this number, or NULL. */
static struct profile *profile_at(int number)
{
	return number >= 1 && number <= PROFILES && profiles[number - 1].used
		? &profiles[number - 1] : NULL;
}

/* With lock held, after any change: what counts from now on. */
static void allowed_update(void)
{
	const struct profile *now = profile_at(in_use);
	k_spinlock_key_t key = k_spin_lock(&allowed_lock);

	only = now != NULL;
	allowed_count = 0;
	if (now) {
		allowed_count = now->count;
		memcpy(allowed, now->who, sizeof(allowed));
	}
	k_spin_unlock(&allowed_lock, key);
}

/* ------------------------------------------ places for the profile in use --- */

#define ROOM_WAIT_MS  500  /* what a device holds down is let go first (hid.c) */
#define ROOM_RETRY_MS 5000 /* an upgrade or a file is under way: looked at again */
#define REFUSED_LOG_MS (60 * 1000)

/* How many devices that are not in the profile in use may be connected. */
static int others_max(void)
{
	k_spinlock_key_t key = k_spin_lock(&allowed_lock);
	int room = only ? HOSTS_MAX - MIN(allowed_count, HOSTS_MAX) : HOSTS_MAX;

	k_spin_unlock(&allowed_lock, key);
	return room;
}

/* Connected and paired, but not in the profile in use; not MyCato's Admin Link. */
static bool is_other(struct bt_conn *conn)
{
	struct bt_conn_info info;

	return !control_owns(conn) && bt_conn_get_info(conn, &info) == 0 &&
	       info.state == BT_CONN_STATE_CONNECTED && !profile_allows(info.le.dst) &&
	       bt_le_bond_exists(info.id, info.le.dst);
}

struct others {
	int count;
	struct bt_conn *idle; /* the one used least recently, with a reference */
};

static void look_at(struct bt_conn *conn, void *data)
{
	struct others *others = data;

	if (!is_other(conn)) {
		return;
	}
	others->count++;
	if (others->idle == NULL || hid_unused_ms(conn) > hid_unused_ms(others->idle)) {
		if (others->idle != NULL) {
			bt_conn_unref(others->idle);
		}
		others->idle = bt_conn_ref(conn);
	}
}

static void room_handler(struct k_work *work)
{
	if (link_mcumgr_active()) {
		k_work_reschedule(k_work_delayable_from_work(work), K_MSEC(ROOM_RETRY_MS));
		return;
	}
	/* One at a time, each by how things are by then: one that is let go is no longer counted. */
	for (int i = 0; i < CONFIG_BT_MAX_CONN; i++) {
		struct others others = { 0 };
		bool drop;

		bt_conn_foreach(BT_CONN_TYPE_LE, look_at, &others);
		if (others.idle == NULL) {
			return;
		}
		drop = others.count > others_max();
		if (drop) {
			LOG_INF("Disconnecting a device: its place is for the profile in use");
			(void)bt_conn_disconnect(others.idle, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		}
		bt_conn_unref(others.idle);
		if (!drop) {
			return;
		}
	}
}

static K_WORK_DELAYABLE_DEFINE(room_work, room_handler);

/* In the connected callback only: one connection at a time. */
bool profile_refuses(struct bt_conn *conn)
{
	static int64_t said = -REFUSED_LOG_MS;
	struct others others = { 0 };

	if (!is_other(conn)) {
		return false;
	}
	bt_conn_foreach(BT_CONN_TYPE_LE, look_at, &others); /* this one too */
	if (others.idle != NULL) {
		bt_conn_unref(others.idle);
	}
	if (others.count <= others_max()) {
		return false;
	}
	/* It tries again at once, for as long as it is near. */
	if (k_uptime_get() - said >= REFUSED_LOG_MS) {
		said = k_uptime_get();
		LOG_INF("Turned a device away: its place is for the profile in use");
	}
	return true;
}

/* A change that may be to who gets reports: what goes by it looks again. */
static void changed(void)
{
	k_work_reschedule(&room_work, K_MSEC(ROOM_WAIT_MS));
	hid_profile_changed();
	tap_detection_update();
	gesture_acting_update();
	control_changed(CHANGED_PROFILES);
}

/* With lock held. */
static int store(const struct profile *profile)
{
	char key[sizeof("profile/00")];

	snprintf(key, sizeof(key), "profile/%d", (int)(profile - profiles));
	return profile->used ? settings_save_one(key, profile, sizeof(*profile))
			     : settings_delete(key);
}

/* With lock held. */
static int store_in_use(void)
{
	return in_use ? settings_save_one("profile/on", &in_use, sizeof(in_use))
		      : settings_delete("profile/on");
}

static int find(const struct profile *profile, const bt_addr_le_t *addr)
{
	for (int i = 0; i < profile->count; i++) {
		if (bt_addr_le_eq(&profile->who[i], addr)) {
			return i;
		}
	}
	return -1;
}

/* With lock held. -ENOSPC if it is full: it holds as many as can be paired. */
static int join(struct profile *profile, const bt_addr_le_t *addr)
{
	if (find(profile, addr) >= 0) {
		return 0;
	}
	if (profile->count >= ARRAY_SIZE(profile->who)) {
		return -ENOSPC;
	}
	bt_addr_le_copy(&profile->who[profile->count++], addr);
	return store(profile);
}

/* With lock held. */
static int leave(struct profile *profile, const bt_addr_le_t *addr)
{
	int at = find(profile, addr);

	if (at < 0) {
		return 0;
	}
	profile->count--;
	for (int i = at; i < profile->count; i++) {
		bt_addr_le_copy(&profile->who[i], &profile->who[i + 1]);
	}
	memset(&profile->who[profile->count], 0, sizeof(profile->who[0]));
	return store(profile);
}

/* ----------------------------------------------------------- settings --- */

static int profile_settings_set(const char *name, size_t len, settings_read_cb read_cb,
				void *cb_arg)
{
	struct profile loaded = { 0 };
	ssize_t rc;
	int slot;

	if (settings_name_steq(name, "on", NULL)) {
		uint8_t value;

		if (len != sizeof(value)) {
			return -EINVAL;
		}
		rc = read_cb(cb_arg, &value, sizeof(value));
		if (rc < 0) {
			return rc;
		}
		k_mutex_lock(&lock, K_FOREVER);
		in_use = value <= PROFILES ? value : 0;
		allowed_update();
		k_mutex_unlock(&lock);
		return 0;
	}
	if (name[0] < '0' || name[0] >= '0' + PROFILES || name[1] != '\0') {
		return -ENOENT;
	}
	slot = name[0] - '0';
	if (len < offsetof(struct profile, who) || len > sizeof(loaded)) {
		return -EINVAL;
	}
	rc = read_cb(cb_arg, &loaded, len);
	if (rc < 0) {
		return rc;
	}
	if (rc != len || loaded.used != 1 ||
	    loaded.count > (len - offsetof(struct profile, who)) / sizeof(loaded.who[0])) {
		return -EINVAL;
	}
	loaded.name[PROFILE_NAME_MAX] = '\0';
	k_mutex_lock(&lock, K_FOREVER);
	profiles[slot] = loaded;
	allowed_update(); /* "on" may have come before it */
	k_mutex_unlock(&lock);
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(profile, "profile", NULL, profile_settings_set, NULL, NULL);

/* ------------------------------------------------- paired and forgotten --- */

/* Devices that have just paired, to join the profile in use: by the work queue, as it is stored. */
K_MSGQ_DEFINE(profile_paired, sizeof(bt_addr_le_t), CONFIG_BT_MAX_PAIRED, 1);

static void paired_handler(struct k_work *work)
{
	bt_addr_le_t addr;

	while (k_msgq_get(&profile_paired, &addr, K_NO_WAIT) == 0) {
		struct profile *now;
		int err = 0;

		k_mutex_lock(&lock, K_FOREVER);
		now = profile_at(in_use);
		if (now && bt_le_bond_exists(BT_ID_DEFAULT, &addr)) { /* not forgotten again since */
			err = join(now, &addr);
			allowed_update();
		}
		k_mutex_unlock(&lock);
		if (err) {
			LOG_WRN("Could not add the new device to the profile in use (err %d)", err);
		}
		changed();
	}
}

static K_WORK_DEFINE(paired_work, paired_handler);

static void pairing_complete(struct bt_conn *conn, bool bonded)
{
	if (bonded && k_msgq_put(&profile_paired, bt_conn_get_dst(conn), K_NO_WAIT) == 0) {
		k_work_submit(&paired_work);
	}
}

/* A forgotten device leaves every profile. */
static void bond_deleted(uint8_t id, const bt_addr_le_t *addr)
{
	k_mutex_lock(&lock, K_FOREVER);
	ARRAY_FOR_EACH_PTR(profiles, profile) {
		if (profile->used) {
			(void)leave(profile, addr);
		}
	}
	allowed_update();
	k_mutex_unlock(&lock);
	changed();
}

static struct bt_conn_auth_info_cb auth_info = {
	.pairing_complete = pairing_complete,
	.bond_deleted = bond_deleted,
};

static int profile_init(void)
{
	return bt_conn_auth_info_cb_register(&auth_info);
}

SYS_INIT(profile_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);

/* -------------------------------------------------------------- shell --- */

static int cmd_profile(const struct shell *sh, size_t argc, char **argv)
{
	/* Printed from a copy: a shell may wait for its reader. */
	struct profile one;
	uint8_t on;

	k_mutex_lock(&lock, K_FOREVER);
	on = profile_at(in_use) ? in_use : 0;
	k_mutex_unlock(&lock);

	if (on) {
		shell_print(sh, "in use %d", on);
	} else {
		shell_print(sh, "in use all");
	}
	for (int i = 0; i < PROFILES; i++) {
		k_mutex_lock(&lock, K_FOREVER);
		one = profiles[i];
		k_mutex_unlock(&lock);
		if (!one.used) {
			continue;
		}
		shell_fprintf(sh, SHELL_NORMAL, "%d  \"%s\"", i + 1, one.name);
		for (int j = 0; j < one.count; j++) {
			char text[BT_ADDR_LE_STR_LEN];

			bt_addr_le_to_str(&one.who[j], text, sizeof(text));
			shell_fprintf(sh, SHELL_NORMAL, "  %s", text);
		}
		shell_fprintf(sh, SHELL_NORMAL, "%s\n", one.count ? "" : "  none");
	}
	shell_print(sh, "room for %d", PROFILES);
	return 0;
}

static int no_such(const struct shell *sh, const char *number)
{
	shell_error(sh, "No profile %s (see \"profile\")", number);
	return -ENOENT;
}

/* A profile's number as typed, or 0. */
static int number_of(const char *text)
{
	char *end;
	long number = strtol(text, &end, 10);

	return end != text && *end == '\0' && number >= 1 && number <= PROFILES ? (int)number : 0;
}

static int saved(const struct shell *sh, int err)
{
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	return err;
}

static bool name_ok(const struct shell *sh, const char *in, char name[PROFILE_NAME_MAX + 1])
{
	if (!name_decode(in, name, PROFILE_NAME_MAX) || name[0] == '\0') {
		shell_error(sh, "A name is 1 to %d bytes (characters beyond ASCII as %%XX), without "
				"quotes, backslashes or control characters", PROFILE_NAME_MAX);
		return false;
	}
	return true;
}

/* With lock held: whether another profile has this name. */
static bool name_taken(const char *name, const struct profile *but)
{
	ARRAY_FOR_EACH_PTR(profiles, profile) {
		if (profile->used && profile != but && strcmp(profile->name, name) == 0) {
			return true;
		}
	}
	return false;
}

static int cmd_add(const struct shell *sh, size_t argc, char **argv)
{
	char name[PROFILE_NAME_MAX + 1];
	int number = 0;
	bool taken;
	int err = 0;

	if (!name_ok(sh, argv[1], name)) {
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	taken = name_taken(name, NULL);
	for (int i = 0; !taken && i < PROFILES; i++) {
		if (!profiles[i].used) {
			memset(&profiles[i], 0, sizeof(profiles[i]));
			profiles[i].used = 1;
			strcpy(profiles[i].name, name);
			number = i + 1;
			err = store(&profiles[i]);
			break;
		}
	}
	k_mutex_unlock(&lock);
	if (taken) {
		shell_error(sh, "There is already a profile with that name");
		return -EEXIST;
	}
	if (!number) {
		shell_error(sh, "There is room for %d profiles. Remove one first", PROFILES);
		return -ENOSPC;
	}
	control_changed(CHANGED_PROFILES);
	shell_print(sh, "added %d", number);
	return saved(sh, err);
}

static int cmd_name(const struct shell *sh, size_t argc, char **argv)
{
	char name[PROFILE_NAME_MAX + 1];
	struct profile *profile;
	bool taken;
	int err = 0;

	if (!name_ok(sh, argv[2], name)) {
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	profile = profile_at(number_of(argv[1]));
	taken = profile && name_taken(name, profile);
	if (profile && !taken) {
		memset(profile->name, 0, sizeof(profile->name));
		strcpy(profile->name, name);
		err = store(profile);
	}
	k_mutex_unlock(&lock);
	if (!profile) {
		return no_such(sh, argv[1]);
	}
	if (taken) {
		shell_error(sh, "There is already a profile with that name");
		return -EEXIST;
	}
	control_changed(CHANGED_PROFILES);
	return saved(sh, err);
}

/* A paired device as typed: its number in the "bonds" list, or its address and "public" or "random". */
static bool device_of(const struct shell *sh, size_t argc, char **argv, bt_addr_le_t *addr)
{
	if (argc > 1) {
		if (bt_addr_le_from_str(argv[0], argv[1], addr) == 0 &&
		    bt_le_bond_exists(BT_ID_DEFAULT, addr)) {
			return true;
		}
	} else if (strchr(argv[0], ':') == NULL && bonds_address(atoi(argv[0]), addr)) {
		return true;
	}
	shell_error(sh, "No such paired device (see \"bonds\")");
	return false;
}

static int set_device(const struct shell *sh, size_t argc, char **argv, bool in)
{
	struct profile *profile;
	bt_addr_le_t addr;
	int err = 0;

	if (!device_of(sh, argc - 2, &argv[2], &addr)) {
		return -ENOENT;
	}
	k_mutex_lock(&lock, K_FOREVER);
	profile = profile_at(number_of(argv[1]));
	if (profile) {
		err = in ? join(profile, &addr) : leave(profile, &addr);
		allowed_update();
	}
	k_mutex_unlock(&lock);
	if (!profile) {
		return no_such(sh, argv[1]);
	}
	changed();
	return saved(sh, err);
}

static int cmd_with(const struct shell *sh, size_t argc, char **argv)
{
	return set_device(sh, argc, argv, true);
}

static int cmd_without(const struct shell *sh, size_t argc, char **argv)
{
	return set_device(sh, argc, argv, false);
}

static int cmd_use(const struct shell *sh, size_t argc, char **argv)
{
	const int number = number_of(argv[1]);
	const bool all = strcmp(argv[1], "all") == 0;
	bool found;
	int err = 0;

	k_mutex_lock(&lock, K_FOREVER);
	found = all || profile_at(number);
	if (found) {
		in_use = all ? 0 : number;
		allowed_update();
		err = store_in_use();
	}
	k_mutex_unlock(&lock);
	if (!found) {
		return no_such(sh, argv[1]);
	}
	changed();
	return saved(sh, err);
}

static int cmd_remove(const struct shell *sh, size_t argc, char **argv)
{
	const int number = number_of(argv[1]);
	struct profile *profile;
	int err = 0;

	k_mutex_lock(&lock, K_FOREVER);
	profile = profile_at(number);
	if (profile) {
		if (in_use == number) {
			/* Every device again; this first, or a restart in between would find it gone. */
			in_use = 0;
			err = store_in_use();
		}
		memset(profile, 0, sizeof(*profile));
		allowed_update();
		err = store(profile) ?: err;
	}
	k_mutex_unlock(&lock);
	if (!profile) {
		return no_such(sh, argv[1]);
	}
	changed();
	return saved(sh, err);
}

SHELL_STATIC_SUBCMD_SET_CREATE(profile_cmds,
	SHELL_CMD_ARG(use, NULL, "<number | all>: only its devices get HID reports; all: every device",
		      cmd_use, 2, 0),
	SHELL_CMD_ARG(add, NULL, "<name>: a new one, with no devices yet", cmd_add, 2, 0),
	SHELL_CMD_ARG(name, NULL, "<number> <name>", cmd_name, 3, 0),
	SHELL_CMD_ARG(with, NULL, "<number> <device>: adds a device, by its number in \"bonds\"",
		      cmd_with, 3, 1),
	SHELL_CMD_ARG(without, NULL, "<number> <device>: takes a device out", cmd_without, 3, 1),
	SHELL_CMD_ARG(remove, NULL, "<number>: if it was in use, every device gets reports again",
		      cmd_remove, 2, 0),
	SHELL_SUBCMD_SET_END);

SHELL_CMD_ARG_REGISTER(profile, &profile_cmds,
		       "Profiles: which paired devices get HID reports. Alone: lists them", cmd_profile, 1, 0);
