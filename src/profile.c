/*
 * SPDX-License-Identifier: MIT
 *
 * Profiles (firmware 0.29.1): named sets of paired devices, for MyCato's
 * Profiles tab. One is in use, or none, which is every device. A paired device
 * that is not in the profile in use gets no HID report: no pointer, keys, game
 * controller or sensors, no TV button, tap or gesture (hid.c asks
 * profile_allows() for each report). It stays paired, and connected while there
 * is room (firmware 0.30.3): of the HOSTS_MAX places there are, one is kept free
 * for as long as a device of the profile is missing. When it is taken and one is
 * still missing, the other that was used least recently is let go. And while
 * only that place is left, the radio answers the profile's missing devices and
 * nobody else (profile_answers(), main.c): the others get no answer, as if the
 * Cato were out of reach, and go on waiting. To be connected and let go at once,
 * again and again, as in 0.30.2, made a TV give up. A new device pairs then with
 * "bonds pair". One that was let go is called by name once it is wanted again.
 *
 * A profile takes HOSTS_MAX devices, as many as are connected at once.
 *
 * With every device in use nobody goes first, and a fifth waits for a place. One
 * that the user chooses gets it with "bonds call" (firmware 0.30.4), in the place
 * of a device the user agreed to let go: for WANT_MS only the chosen one is
 * answered, or the other would be back first. If it doesn't come, that one is
 * called back.
 *
 * A device that pairs while a profile is in use joins it, if it has room: it is paired to be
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

/* "bonds call": the device that is to connect, and the one let go for it. Under allowed_lock. */
static struct {
	bool on;
	bool called;       /* by name; then it is waited for */
	bool letting;      /* drop is about to be disconnected: it gets nothing any more */
	uint8_t turn;      /* which call it is */
	bt_addr_le_t addr;
	bt_addr_le_t drop;
	int64_t until;
} want;

bool profile_allows(const bt_addr_le_t *addr)
{
	k_spinlock_key_t key = k_spin_lock(&allowed_lock);
	bool yes = !only;

	for (int i = 0; !yes && i < allowed_count; i++) {
		yes = bt_addr_le_eq(&allowed[i], addr);
	}
	yes = yes && !(want.letting && bt_addr_le_eq(&want.drop, addr));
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
#define SETTLE_MS     1000 /* a device is still encrypting its link: looked at again */
/* Between two that are let go while anyone may connect: they come straight back. */
#define OPEN_GAP_MS   6000
#define OPEN_DROPS    4    /* at most, while pairing is open */
#define WANT_MS       30000 /* how long the place is kept for a device the user chose */

/* Who is connected on the usual identity, by the profile in use. */
struct census {
	bool only;            /* a profile is in use */
	int hosts;            /* all of them, MyCato not among them */
	int settling;         /* of those, with a link that isn't encrypted yet */
	int others;           /* paired, and not in the profile */
	struct bt_conn *idle; /* of the others, the one used least recently, with a reference */
	int bonds;
	uint8_t count;        /* of who[]: the profile's devices, then those of them not connected */
	bt_addr_le_t who[CONFIG_BT_MAX_PAIRED];
};

/* The devices let go to make room, to be called back once they are wanted again. Under allowed_lock. */
static uint8_t gone_count;
static bt_addr_le_t gone[CONFIG_BT_MAX_PAIRED];

/* Of the time that pairing is open: how many were let go. And when the last one was, at any time. */
static atomic_t open_drops;
static int64_t dropped_at = -OPEN_GAP_MS; /* on the system work queue */

/* With allowed_lock held. */
static void gone_forget(const bt_addr_le_t *addr)
{
	for (int i = 0; i < gone_count; i++) {
		if (bt_addr_le_eq(&gone[i], addr)) {
			gone[i] = gone[--gone_count];
			return;
		}
	}
}

static void count_one(struct bt_conn *conn, void *data)
{
	struct census *census = data;
	struct bt_conn_info info;
	k_spinlock_key_t key;

	if (control_owns(conn) || bt_conn_get_info(conn, &info) != 0 ||
	    info.state != BT_CONN_STATE_CONNECTED) {
		return;
	}
	census->hosts++;
	census->settling += bt_conn_get_security(conn) < BT_SECURITY_L2;
	key = k_spin_lock(&allowed_lock);
	gone_forget(info.le.dst);
	if (want.on && bt_addr_le_eq(&want.addr, info.le.dst)) {
		want.on = false; /* it has come */
	}
	k_spin_unlock(&allowed_lock, key);

	for (int i = 0; i < census->count; i++) {
		if (bt_addr_le_eq(&census->who[i], info.le.dst)) {
			census->who[i] = census->who[--census->count];
			return;
		}
	}
	if (!census->only || !bt_le_bond_exists(info.id, info.le.dst)) {
		return;
	}
	census->others++;
	if (census->idle == NULL || hid_unused_ms(conn) > hid_unused_ms(census->idle)) {
		if (census->idle != NULL) {
			bt_conn_unref(census->idle);
		}
		census->idle = bt_conn_ref(conn);
	}
}

static void count_bond(const struct bt_bond_info *info, void *data)
{
	(*(int *)data)++;
}

/* Ends with who[] being the profile's devices that are missing. To be released. */
static void take_census(struct census *census)
{
	k_spinlock_key_t key;

	memset(census, 0, sizeof(*census));
	key = k_spin_lock(&allowed_lock);
	census->only = only;
	census->count = allowed_count;
	memcpy(census->who, allowed, sizeof(census->who));
	k_spin_unlock(&allowed_lock, key);

	bt_conn_foreach(BT_CONN_TYPE_LE, count_one, census);
	for (int i = 0; i < census->count;) {
		if (bt_le_bond_exists(BT_ID_DEFAULT, &census->who[i])) {
			i++;
		} else {
			census->who[i] = census->who[--census->count];
		}
	}
	bt_foreach_bond(BT_ID_DEFAULT, count_bond, &census->bonds);
}

static void release_census(struct census *census)
{
	if (census->idle != NULL) {
		bt_conn_unref(census->idle);
		census->idle = NULL;
	}
}

/*
 * Whether the radio can tell the listed devices from others. It knows a device
 * that changes its address by its key, and has room for BT_CTLR_RL_SIZE of
 * those keys; with more bonds than that the stack does it, after connecting.
 */
static bool can_list(const struct census *census)
{
	return census->bonds <= CONFIG_BT_CTLR_RL_SIZE && census->count <= CONFIG_BT_CTLR_FAL_SIZE;
}

/* A place is to be made: all are taken, and a device of the profile, or a new one, has none. */
static bool needs_place(const struct census *census)
{
	return census->others > 0 && census->hosts >= HOSTS_MAX &&
	       (census->count > 0 || pairing_open());
}

/* The last place is kept for those of the profile that are missing: only they are answered. */
static bool keeps_place(const struct census *census)
{
	return census->only && census->count > 0 && census->hosts == HOSTS_MAX - 1 &&
	       !pairing_open() && can_list(census);
}

/* Disconnects a device to make room. It is called back once it is wanted again. */
static bool let_go(struct bt_conn *conn)
{
	const bt_addr_le_t *addr = bt_conn_get_dst(conn);
	k_spinlock_key_t key;

	if (bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN) != 0) {
		return false;
	}
	key = k_spin_lock(&allowed_lock);
	gone_forget(addr);
	if (gone_count < ARRAY_SIZE(gone)) {
		gone[gone_count++] = *addr;
	}
	k_spin_unlock(&allowed_lock, key);
	dropped_at = k_uptime_get();
	return true;
}

int profile_reconnect(struct bt_conn *conn)
{
	return let_go(conn) ? 0 : -EIO;
}

static void room_handler(struct k_work *work)
{
	struct k_work_delayable *again = k_work_delayable_from_work(work);
	struct census census;
	int64_t left = 0;

	take_census(&census);
	if (!needs_place(&census)) {
		goto out;
	}
	if (link_mcumgr_active()) {
		k_work_reschedule(again, K_MSEC(ROOM_RETRY_MS));
		goto out;
	}
	/* A new device may be pairing, and one of the profile's may yet fail: not for nothing. */
	if (census.settling > 0) {
		k_work_reschedule(again, K_MSEC(SETTLE_MS));
		goto out;
	}
	if (pairing_open() || !can_list(&census)) {
		left = dropped_at + OPEN_GAP_MS - k_uptime_get();
		if (pairing_open() && atomic_get(&open_drops) >= OPEN_DROPS) {
			goto out;
		}
	}
	if (left > 0) {
		k_work_reschedule(again, K_MSEC(left));
		goto out;
	}
	LOG_INF("Disconnecting a device: its place is for %s",
		pairing_open() ? "a new one" : "the profile in use");
	if (let_go(census.idle)) {
		atomic_inc(&open_drops);
	}
	/* The next one, if another place is needed, goes once this one is taken. */
out:
	release_census(&census);
}

static K_WORK_DELAYABLE_DEFINE(room_work, room_handler);

/* "bonds call": ROOM_WAIT_MS after it the other is let go; and its time is up. */
static void want_handler(struct k_work *work)
{
	struct k_work_delayable *again = k_work_delayable_from_work(work);
	struct census census;
	struct bt_conn *conn = NULL;
	bool on;
	bool letting;
	uint8_t turn;
	bt_addr_le_t drop;
	int64_t left;
	k_spinlock_key_t key;

	take_census(&census);
	key = k_spin_lock(&allowed_lock);
	left = want.until - k_uptime_get();
	want.on = want.on && left > 0;
	on = want.on;
	letting = want.letting;
	turn = want.turn;
	drop = want.drop;
	k_spin_unlock(&allowed_lock, key);

	if (letting) {
		/* Not if a place has come free, or an upgrade has begun: it stays, and gets reports again. */
		if (on && census.hosts >= HOSTS_MAX && !link_mcumgr_active()) {
			conn = bt_conn_lookup_addr_le(BT_ID_DEFAULT, &drop);
		}
		if (conn != NULL) {
			LOG_INF("Disconnecting a device: its place is for one that was chosen");
			(void)let_go(conn);
			bt_conn_unref(conn);
		}
		key = k_spin_lock(&allowed_lock);
		if (want.turn == turn) {
			want.letting = false;
		}
		k_spin_unlock(&allowed_lock, key);
		hid_profile_changed();
	}
	if (on) {
		k_work_schedule(again, K_MSEC(left)); /* a new call has its own time already */
	}
	release_census(&census);
	app_advertising_update();
}

static K_WORK_DELAYABLE_DEFINE(want_work, want_handler);

/* Whether the place is for the device that was chosen, and how it is reached. */
static bool answers_wanted(const struct census *census, struct answers *to)
{
	k_spinlock_key_t key = k_spin_lock(&allowed_lock);
	const bool on = want.on && k_uptime_get() < want.until;
	const bool called = want.called;
	const bt_addr_le_t addr = want.addr;

	k_spin_unlock(&allowed_lock, key);
	if (!on || !profile_allows(&addr) || !bt_le_bond_exists(BT_ID_DEFAULT, &addr)) {
		return false;
	}
	/* Called by name nobody else is answered either: over and over, where there is no list. */
	to->call = !called || !can_list(census);
	if (!to->call && census->hosts < HOSTS_MAX - 1) {
		return false; /* there is room for the others too */
	}
	to->count = 1;
	to->who[0] = addr;
	return true;
}

int profile_call(const bt_addr_le_t *addr, const bt_addr_le_t *drop)
{
	struct room room;
	bool full;
	k_spinlock_key_t key;

	if (!profile_allows(addr)) {
		return -EPERM;
	}
	if (hosts_has(addr)) {
		return -EALREADY;
	}
	if (pairing_open()) {
		return -EBUSY;
	}
	profile_room(&room);
	full = room.hosts >= HOSTS_MAX;
	if (full && (drop == NULL || !hosts_has(drop))) {
		return -ENOSPC;
	}
	if (full && link_mcumgr_active()) {
		return -EAGAIN;
	}
	key = k_spin_lock(&allowed_lock);
	want.turn++;
	want.on = true;
	want.called = false;
	want.letting = full;
	want.addr = *addr;
	if (full) {
		want.drop = *drop;
	}
	want.until = k_uptime_get() + WANT_MS;
	k_spin_unlock(&allowed_lock, key);

	hid_profile_changed(); /* what it holds down is let go first */
	k_work_reschedule(&want_work, K_MSEC(full ? ROOM_WAIT_MS : 0));
	return 0;
}

/* Puts a device in its place in who[], by how long ago it was used. */
static void rank_one(struct bt_conn *conn, void *data)
{
	struct room *room = data;
	struct bt_conn_info info;
	uint32_t unused_ms;
	int at;

	if (control_owns(conn) || bt_conn_get_info(conn, &info) != 0 ||
	    info.state != BT_CONN_STATE_CONNECTED || bt_conn_get_security(conn) < BT_SECURITY_L2 ||
	    !bt_le_bond_exists(info.id, info.le.dst) || room->count >= ARRAY_SIZE(room->who)) {
		return;
	}
	unused_ms = hid_unused_ms(conn);
	for (at = room->count++; at > 0 && room->who[at - 1].unused_ms < unused_ms; at--) {
		room->who[at] = room->who[at - 1];
	}
	room->who[at].addr = *info.le.dst;
	room->who[at].unused_ms = unused_ms;
}

void profile_room(struct room *room)
{
	struct census census;
	k_spinlock_key_t key;

	memset(room, 0, sizeof(*room));
	take_census(&census);
	room->hosts = census.hosts;
	release_census(&census);
	bt_conn_foreach(BT_CONN_TYPE_LE, rank_one, room);

	key = k_spin_lock(&allowed_lock);
	if (want.on && k_uptime_get() < want.until) {
		room->calling = true;
		room->called = want.addr;
		room->left_ms = (uint32_t)(want.until - k_uptime_get());
	}
	k_spin_unlock(&allowed_lock, key);
}

/* One of those let go that gets reports again, is paired, and is not connected: called by name. */
static bool call_one(const struct census *census, bt_addr_le_t *addr)
{
	bt_addr_le_t who[CONFIG_BT_MAX_PAIRED];
	k_spinlock_key_t key = k_spin_lock(&allowed_lock);
	int count = gone_count;

	memcpy(who, gone, sizeof(who));
	k_spin_unlock(&allowed_lock, key);

	for (int i = 0; i < count; i++) {
		if (profile_allows(&who[i]) && bt_le_bond_exists(BT_ID_DEFAULT, &who[i])) {
			*addr = who[i];
			return true;
		}
	}
	return false;
}

void profile_called(const bt_addr_le_t *addr)
{
	k_spinlock_key_t key = k_spin_lock(&allowed_lock);

	gone_forget(addr);
	if (want.on && bt_addr_le_eq(&want.addr, addr)) {
		want.called = true;
	}
	k_spin_unlock(&allowed_lock, key);
}

void profile_answers(struct answers *to)
{
	struct census census;

	memset(to, 0, sizeof(*to));
	take_census(&census);
	if (needs_place(&census)) {
		/* If it isn't to be looked at already. */
		k_work_schedule(&room_work, K_MSEC(ROOM_WAIT_MS));
	}
	to->full = census.hosts >= HOSTS_MAX;
	to->none = reset_waits() && !pairing_open();
	if (to->full || to->none || pairing_open()) {
		/* Nobody, or anybody. */
	} else if (answers_wanted(&census, to)) {
		/* The one that was chosen. */
	} else if (call_one(&census, &to->who[0])) {
		to->call = true;
		to->count = 1;
	} else if (keeps_place(&census)) {
		to->count = census.count;
		memcpy(to->who, census.who, census.count * sizeof(to->who[0]));
	}
	release_census(&census);
}

bool profile_shuts_out(void)
{
	struct census census;
	bool out;

	take_census(&census);
	out = keeps_place(&census) || (census.others > 0 && census.hosts >= HOSTS_MAX);
	release_census(&census);
	return out;
}

bool profile_can_make_room(void)
{
	struct census census;
	bool can;

	take_census(&census);
	can = census.others > 0;
	release_census(&census);
	return can;
}

void profile_pairing_opened(void)
{
	k_spinlock_key_t key = k_spin_lock(&allowed_lock);

	want.on = false; /* the place is for a new one now */
	k_spin_unlock(&allowed_lock, key);
	reset_wait_end();
	atomic_set(&open_drops, 0);
}

/* A change that may be to who gets reports: what goes by it looks again. */
static void changed(void)
{
	/* Who is answered, and whether a place is to be made (profile_answers()). */
	app_advertising_update();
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

/*
 * With lock held. -ENOSPC if it is full: it takes as many as are connected at
 * once. One stored by firmware before 0.30.3 may have more, and keeps them.
 */
static int join(struct profile *profile, const bt_addr_le_t *addr)
{
	if (find(profile, addr) >= 0) {
		return 0;
	}
	if (profile->count >= HOSTS_MAX) {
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
		if (err == -ENOSPC) {
			LOG_INF("The profile in use is full: the new device is not in it");
		} else if (err) {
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
	if (err == -ENOSPC && in) {
		shell_error(sh, "A profile has room for %d devices. Take one out first", HOSTS_MAX);
		return err;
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
	SHELL_CMD_ARG(with, NULL, "<number> <device>: adds a device, by its number in \"bonds\"; four at most",
		      cmd_with, 3, 1),
	SHELL_CMD_ARG(without, NULL, "<number> <device>: takes a device out", cmd_without, 3, 1),
	SHELL_CMD_ARG(remove, NULL, "<number>: if it was in use, every device gets reports again",
		      cmd_remove, 2, 0),
	SHELL_SUBCMD_SET_END);

SHELL_CMD_ARG_REGISTER(profile, &profile_cmds,
		       "Profiles: which paired devices get HID reports. Alone: lists them", cmd_profile, 1, 0);
