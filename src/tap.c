/*
 * SPDX-License-Identifier: MIT
 *
 * Tapper: one to four taps on the board, and what each does for each paired
 * device.
 *
 * The IMU detects single taps and their direction (imu.c): the axis the knock
 * came along and its sign. Here they are counted: each tap restarts a wait of
 * gap_ms; when it runs out, or at the fourth tap, the taps so far are one
 * gesture. Its count, and the direction of each tap, are logged and kept as
 * the last gesture ("tap"), and MyCato is told (CHANGED_TAP).
 *
 * Each paired device has its own Tapper settings: whether taps do anything
 * for it, and for one, two, three and four taps, a mouse click, a key (with
 * modifiers) or a consumer control (play, volume...). A gesture presses and
 * lets go of its action on every connected device that has Tapper on. The
 * IMU looks for taps only while at least one such device is connected, or
 * while "tap watch" asks (MyCato's Tapper tab, for trying taps out), since tap
 * detection runs the accelerometer at 416 Hz.
 *
 * Settings: "tap/config" (the wait and the threshold), "tap/peer/<slot>"
 * (each device's). A device's go when its bond does.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>

#include "app.h"

LOG_MODULE_REGISTER(tap, LOG_LEVEL_INF);

#define TAPS_MAX       4
#define GAP_MIN_MS     100
#define GAP_MAX_MS     1500
#define GAP_DEFAULT_MS 400
#define THS_DEFAULT    9    /* 9/32 of the range: 560 mg at +-2 g */
#define PRESS_MS       30   /* how long an action is held down */
#define TEXT_MAX       15

struct tap_action {
	uint8_t kind;              /* enum hid_tap_kind */
	uint8_t modifiers;
	uint16_t code;             /* mouse buttons, key usage or consumer usage */
	char text[TEXT_MAX + 1];   /* as given: "left", "ctrl+c", "playpause" */
} __packed;

struct tap_peer {
	bt_addr_le_t addr;
	uint8_t used;
	uint8_t on;
	struct tap_action actions[TAPS_MAX];
} __packed;

struct tap_config {
	uint16_t gap_ms;
	uint8_t threshold;
} __packed;

static K_MUTEX_DEFINE(lock); /* config, peers, last */
static struct tap_config config = { GAP_DEFAULT_MS, THS_DEFAULT };
static struct tap_peer peers[CONFIG_BT_MAX_PAIRED];

/* The gesture being counted (system work queue only) and the last one (lock). */
static struct gesture {
	uint8_t count;
	char dirs[TAPS_MAX][3]; /* "-z", "+x" */
	int64_t at_ms;
} counting, last;

K_MSGQ_DEFINE(gestures, sizeof(struct gesture), 4, 4);

/* ---------------------------------------------------------- settings --- */

static struct tap_peer *peer_find(const bt_addr_le_t *addr)
{
	ARRAY_FOR_EACH_PTR(peers, peer) {
		if (peer->used && bt_addr_le_eq(&peer->addr, addr)) {
			return peer;
		}
	}
	return NULL;
}

static int peer_store(const struct tap_peer *peer)
{
	char key[16];

	snprintf(key, sizeof(key), "tap/peer/%u", (unsigned int)(peer - peers));
	return peer->used ? settings_save_one(key, peer, sizeof(*peer)) : settings_delete(key);
}

static int tap_settings_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	const char *next;

	if (settings_name_steq(name, "config", &next) && !next && len == sizeof(config)) {
		struct tap_config loaded;

		if (read_cb(cb_arg, &loaded, sizeof(loaded)) == sizeof(loaded) &&
		    loaded.gap_ms >= GAP_MIN_MS && loaded.gap_ms <= GAP_MAX_MS &&
		    loaded.threshold >= 1 && loaded.threshold <= 31) {
			config = loaded;
		}
		return 0;
	}
	if (settings_name_steq(name, "peer", &next) && next) {
		int slot = atoi(next);
		struct tap_peer loaded;

		if (slot >= 0 && slot < ARRAY_SIZE(peers) && len == sizeof(loaded) &&
		    read_cb(cb_arg, &loaded, sizeof(loaded)) == sizeof(loaded)) {
			ARRAY_FOR_EACH(loaded.actions, i) {
				loaded.actions[i].text[TEXT_MAX] = '\0';
			}
			peers[slot] = loaded;
		}
	}
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(tap, "tap", NULL, tap_settings_set, NULL, NULL);

/* ----------------------------------------------- detection on or off --- */

/* A connected device in use (encrypted) that has Tapper on. */
static void find_on(struct bt_conn *conn, void *data)
{
	struct bt_conn_info info;
	const struct tap_peer *peer;

	if (control_owns(conn) || bt_conn_get_info(conn, &info) != 0 ||
	    info.state != BT_CONN_STATE_CONNECTED || bt_conn_get_security(conn) < BT_SECURITY_L2) {
		return;
	}
	peer = peer_find(bt_conn_get_dst(conn));
	if (peer && peer->on) {
		*(bool *)data = true;
	}
}

/* "tap watch": taps looked for until then, whatever is connected (lock). */
static int64_t watch_until_ms;

/* Not from the Bluetooth thread: the IMU is on I2C. */
static void detection_handler(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(detection_work, detection_handler);

static void detection_handler(struct k_work *work)
{
	bool wanted = false;
	uint8_t threshold;
	int64_t watch_left;

	k_mutex_lock(&lock, K_FOREVER);
	bt_conn_foreach(BT_CONN_TYPE_LE, find_on, &wanted);
	watch_left = watch_until_ms - k_uptime_get();
	wanted |= watch_left > 0;
	threshold = config.threshold;
	k_mutex_unlock(&lock);
	(void)imu_tap_set(wanted, threshold);
	if (watch_left > 0) {
		/* Looked at again when the watch ends. */
		k_work_reschedule(&detection_work, K_MSEC(watch_left + 1));
	}
}

static void detection_update(void)
{
	k_work_reschedule(&detection_work, K_NO_WAIT);
}

static void on_security(struct bt_conn *conn, bt_security_t level, enum bt_security_err err)
{
	detection_update();
}

static void on_disconnected(struct bt_conn *conn, uint8_t reason)
{
	detection_update();
}

BT_CONN_CB_DEFINE(tap_conn_callbacks) = {
	.security_changed = on_security,
	.disconnected = on_disconnected,
};

/* A device's settings go with its bond. */
static void bond_deleted(uint8_t id, const bt_addr_le_t *addr)
{
	struct tap_peer *peer;

	k_mutex_lock(&lock, K_FOREVER);
	peer = peer_find(addr);
	if (peer) {
		memset(peer, 0, sizeof(*peer));
		(void)peer_store(peer);
	}
	k_mutex_unlock(&lock);
	detection_update();
}

static struct bt_conn_auth_info_cb auth_info = {
	.bond_deleted = bond_deleted,
};

/* ------------------------------------------------------- counting --- */

static void finish(void)
{
	struct gesture done = counting;
	char dirs[TAPS_MAX * 4] = "";

	memset(&counting, 0, sizeof(counting));
	done.at_ms = k_uptime_get();
	for (int i = 0; i < done.count; i++) {
		strcat(dirs, i ? " " : "");
		strcat(dirs, done.dirs[i]);
	}
	LOG_INF("%u tap%s: %s", done.count, done.count == 1 ? "" : "s", dirs);

	k_mutex_lock(&lock, K_FOREVER);
	last = done;
	k_mutex_unlock(&lock);
	control_changed(CHANGED_TAP);
	(void)k_msgq_put(&gestures, &done, K_NO_WAIT);
}

static void gap_handler(struct k_work *work)
{
	if (counting.count) {
		finish();
	}
}

static K_WORK_DELAYABLE_DEFINE(gap_work, gap_handler);

void tap_detected(char axis, bool negative)
{
	uint16_t gap_ms;

	if (counting.count >= TAPS_MAX) {
		return;
	}
	snprintf(counting.dirs[counting.count], sizeof(counting.dirs[0]), "%c%c",
		 negative ? '-' : '+', axis);
	counting.count++;
	if (counting.count == TAPS_MAX) {
		(void)k_work_cancel_delayable(&gap_work);
		finish();
		return;
	}
	k_mutex_lock(&lock, K_FOREVER);
	gap_ms = config.gap_ms;
	k_mutex_unlock(&lock);
	k_work_reschedule(&gap_work, K_MSEC(gap_ms));
}

/* --------------------------------------------------------- actions --- */

struct press {
	struct bt_conn *conns[CONFIG_BT_MAX_CONN];
	struct tap_action actions[CONFIG_BT_MAX_CONN];
	int n;
	int taps;
};

static void collect(struct bt_conn *conn, void *data)
{
	struct press *press = data;
	const struct tap_peer *peer;
	struct bt_conn_info info;

	if (control_owns(conn) || bt_conn_get_info(conn, &info) != 0 ||
	    info.state != BT_CONN_STATE_CONNECTED || bt_conn_get_security(conn) < BT_SECURITY_L2) {
		return;
	}
	peer = peer_find(bt_conn_get_dst(conn));
	if (!peer || !peer->on || peer->actions[press->taps - 1].kind == HID_TAP_NONE ||
	    press->n >= ARRAY_SIZE(press->conns)) {
		return;
	}
	press->conns[press->n] = bt_conn_ref(conn);
	press->actions[press->n] = peer->actions[press->taps - 1];
	press->n++;
}

/* Its own thread: an action is held down for PRESS_MS, and the work queue is not. */
static void tap_thread(void *p1, void *p2, void *p3)
{
	struct gesture gesture;

	(void)bt_conn_auth_info_cb_register(&auth_info);
	while (k_msgq_get(&gestures, &gesture, K_FOREVER) == 0) {
		struct press press = { .taps = gesture.count };

		k_mutex_lock(&lock, K_FOREVER);
		bt_conn_foreach(BT_CONN_TYPE_LE, collect, &press);
		k_mutex_unlock(&lock);

		for (int i = 0; i < press.n; i++) {
			const struct tap_action *a = &press.actions[i];

			(void)hid_tap_send(press.conns[i], a->kind, a->modifiers, a->code, true);
		}
		if (press.n) {
			k_msleep(PRESS_MS);
		}
		for (int i = 0; i < press.n; i++) {
			const struct tap_action *a = &press.actions[i];

			(void)hid_tap_send(press.conns[i], a->kind, a->modifiers, a->code, false);
			bt_conn_unref(press.conns[i]);
		}
	}
}

K_THREAD_DEFINE(tap_tid, 1024, tap_thread, NULL, NULL, NULL, 7, 0, 0);

/* ----------------------------------------------------------- shell --- */

static void print_action(char *out, size_t size, const struct tap_action *a)
{
	static const char *const kinds[] = { "none", "click", "key", "consumer" };

	if (a->kind == HID_TAP_NONE || a->kind >= ARRAY_SIZE(kinds)) {
		snprintf(out, size, "none");
	} else {
		snprintf(out, size, "%s:%s", kinds[a->kind], a->text);
	}
}

struct listing {
	const struct shell *sh;
	int index;
};

static void list_bond(const struct bt_bond_info *info, void *data)
{
	struct listing *listing = data;
	const struct tap_peer *peer = peer_find(&info->addr);
	char addr[BT_ADDR_LE_STR_LEN];
	char acts[TAPS_MAX][TEXT_MAX + 12];

	listing->index++;
	bt_addr_le_to_str(&info->addr, addr, sizeof(addr));
	for (int i = 0; i < TAPS_MAX; i++) {
		if (peer) {
			print_action(acts[i], sizeof(acts[i]), &peer->actions[i]);
		} else {
			snprintf(acts[i], sizeof(acts[i]), "none");
		}
	}
	shell_print(listing->sh, "%d  %s  %s  1=%s  2=%s  3=%s  4=%s", listing->index, addr,
		    peer && peer->on ? "on" : "off", acts[0], acts[1], acts[2], acts[3]);
}

/*
 * "tap":
 *   gap 400 ms, threshold 9
 *   last 2 taps -z -z, 5 s ago        (or: last none)
 *   1  80:A9:97:09:B1:31 (public)  on  1=click:left  2=key:enter  3=none  4=consumer:playpause
 * MyCato's Tapper tab reads it (shell.js, parseTap()).
 */
static int cmd_tap(const struct shell *sh, size_t argc, char **argv)
{
	struct listing listing = { .sh = sh };
	struct gesture seen;
	struct tap_config now;

	k_mutex_lock(&lock, K_FOREVER);
	now = config;
	seen = last;
	k_mutex_unlock(&lock);

	shell_print(sh, "gap %u ms, threshold %u", now.gap_ms, now.threshold);
	if (seen.count) {
		char dirs[TAPS_MAX * 4] = "";

		for (int i = 0; i < seen.count; i++) {
			strcat(dirs, i ? " " : "");
			strcat(dirs, seen.dirs[i]);
		}
		shell_print(sh, "last %u tap%s %s, %d s ago", seen.count, seen.count == 1 ? "" : "s",
			    dirs, (int)((k_uptime_get() - seen.at_ms) / 1000));
	} else {
		shell_print(sh, "last none");
	}
	k_mutex_lock(&lock, K_FOREVER);
	bt_foreach_bond(BT_ID_DEFAULT, list_bond, &listing);
	k_mutex_unlock(&lock);
	return 0;
}

static int save_config(const struct shell *sh)
{
	int err = settings_save_one("tap/config", &config, sizeof(config));

	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	control_changed(CHANGED_TAP);
	detection_update();
	return err;
}

static int cmd_tap_gap(const struct shell *sh, size_t argc, char **argv)
{
	long ms = strtol(argv[1], NULL, 10);
	int err;

	if (ms < GAP_MIN_MS || ms > GAP_MAX_MS) {
		shell_error(sh, "The gap is %d to %d ms", GAP_MIN_MS, GAP_MAX_MS);
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	config.gap_ms = ms;
	err = save_config(sh);
	k_mutex_unlock(&lock);
	return err;
}

static int cmd_tap_threshold(const struct shell *sh, size_t argc, char **argv)
{
	long ths = strtol(argv[1], NULL, 10);
	int err;

	if (ths < 1 || ths > 31) {
		shell_error(sh, "The threshold is 1 (lightest) to 31 (hardest)");
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	config.threshold = ths;
	err = save_config(sh);
	k_mutex_unlock(&lock);
	return err;
}

/* With lock held: the bond's settings, made if need be. */
static struct tap_peer *peer_for_bond(const struct shell *sh, const char *number)
{
	bt_addr_le_t addr;
	struct tap_peer *peer;

	if (!bonds_address(atoi(number), &addr)) {
		shell_error(sh, "No bond %s (see \"bonds\")", number);
		return NULL;
	}
	peer = peer_find(&addr);
	if (peer) {
		return peer;
	}
	ARRAY_FOR_EACH_PTR(peers, free) {
		if (!free->used) {
			memset(free, 0, sizeof(*free));
			bt_addr_le_copy(&free->addr, &addr);
			free->used = 1;
			return free;
		}
	}
	shell_error(sh, "No room for another device's Tapper settings");
	return NULL;
}

static int set_on(const struct shell *sh, const char *number, bool on)
{
	struct tap_peer *peer;
	int err = -ENOENT;

	k_mutex_lock(&lock, K_FOREVER);
	peer = peer_for_bond(sh, number);
	if (peer) {
		peer->on = on;
		err = peer_store(peer);
		if (err) {
			shell_error(sh, "Applied, but not saved (err %d)", err);
		}
	}
	k_mutex_unlock(&lock);
	control_changed(CHANGED_TAP);
	detection_update();
	return err;
}

static int cmd_tap_on(const struct shell *sh, size_t argc, char **argv)
{
	return set_on(sh, argv[1], true);
}

static int cmd_tap_off(const struct shell *sh, size_t argc, char **argv)
{
	return set_on(sh, argv[1], false);
}

/* tap set <bond> <taps> none | click <left|right|middle> | key <key> | consumer <control> */
static int cmd_tap_set(const struct shell *sh, size_t argc, char **argv)
{
	static const char *const buttons[] = { "left", "right", "middle" };
	struct tap_action action = { .kind = HID_TAP_NONE };
	long taps = strtol(argv[2], NULL, 10);
	struct tap_peer *peer;
	int err = 0;

	if (taps < 1 || taps > TAPS_MAX) {
		shell_error(sh, "Taps are 1 to %d", TAPS_MAX);
		return -EINVAL;
	}
	if (strcmp(argv[3], "none") != 0) {
		if (argc < 5 || strlen(argv[4]) > TEXT_MAX) {
			shell_error(sh, "Give what to click, press or send");
			return -EINVAL;
		}
		if (strcmp(argv[3], "click") == 0) {
			ARRAY_FOR_EACH(buttons, i) {
				if (strcmp(argv[4], buttons[i]) == 0) {
					action.kind = HID_TAP_CLICK;
					action.code = BIT(i);
				}
			}
		} else if (strcmp(argv[3], "key") == 0) {
			uint8_t usage;

			uint8_t modifiers;

			if (hid_parse_key(argv[4], &modifiers, &usage)) {
				action.kind = HID_TAP_KEY;
				action.modifiers = modifiers;
				action.code = usage;
			}
		} else if (strcmp(argv[3], "consumer") == 0) {
			uint16_t usage;

			if (hid_parse_consumer(argv[4], &usage)) {
				action.kind = HID_TAP_CONSUMER;
				action.code = usage;
			}
		}
		if (action.kind == HID_TAP_NONE) {
			shell_error(sh, "Not an action: %s %s", argv[3], argv[4]);
			return -EINVAL;
		}
		strcpy(action.text, argv[4]);
	}

	k_mutex_lock(&lock, K_FOREVER);
	peer = peer_for_bond(sh, argv[1]);
	if (peer) {
		peer->actions[taps - 1] = action;
		err = peer_store(peer);
		if (err) {
			shell_error(sh, "Applied, but not saved (err %d)", err);
		}
	} else {
		err = -ENOENT;
	}
	k_mutex_unlock(&lock);
	control_changed(CHANGED_TAP);
	return err;
}

/* For trying taps out (MyCato's Tapper tab, while it shows): no device needed. */
static int cmd_tap_watch(const struct shell *sh, size_t argc, char **argv)
{
	long s = strtol(argv[1], NULL, 10);

	if (s < 0 || s > 600) {
		shell_error(sh, "Watch for 0 to 600 s");
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	watch_until_ms = s ? k_uptime_get() + s * 1000 : 0;
	k_mutex_unlock(&lock);
	detection_update();
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(tap_cmds,
	SHELL_CMD_ARG(watch, NULL, "<s>  Look for taps this long whatever is connected (0: stop)",
		      cmd_tap_watch, 2, 0),
	SHELL_CMD_ARG(gap, NULL, "<ms>  Longest wait between taps of one gesture, 100 to 1500",
		      cmd_tap_gap, 2, 0),
	SHELL_CMD_ARG(threshold, NULL, "<1-31>  How hard a tap must be", cmd_tap_threshold, 2, 0),
	SHELL_CMD_ARG(on, NULL, "<bond>  Taps act for this paired device", cmd_tap_on, 2, 0),
	SHELL_CMD_ARG(off, NULL, "<bond>  Taps do nothing for it", cmd_tap_off, 2, 0),
	SHELL_CMD_ARG(set, NULL,
		      "<bond> <1-4> none | click <left|right|middle> | key <key> | consumer <control>",
		      cmd_tap_set, 4, 1),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(tap, &tap_cmds, "Taps: what 1 to 4 taps do for each paired device", cmd_tap);
