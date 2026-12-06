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
 * for it, and for one, two, three and four taps an action:
 *
 * - the left or right button: click, double-click, or hold down until the
 *   pointer has been still for STILL_MS (dragging with the air mouse);
 * - the middle button: click, double-click, or the wheel, the air mouse's up
 *   and down scrolling until it has been still for STILL_MS;
 * - keys: a keyboard report, modifiers and up to six keys at once;
 * - a consumer control (play, volume...);
 * - sleep, until moved or until the reset button (the whole board).
 *
 * A gesture carries out its action on every connected device that has Tapper
 * on, at once. The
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
#include <zephyr/sys/byteorder.h>

#include "app.h"

LOG_MODULE_REGISTER(tap, LOG_LEVEL_INF);

#define TAPS_MAX       4
#define GAP_MIN_MS     100
#define GAP_MAX_MS     1500
#define GAP_DEFAULT_MS 400
#define THS_DEFAULT    9    /* 9/32 of the range: 560 mg at +-2 g */
#define PRESS_MS       30   /* how long an action is held down */
#define DOUBLE_GAP_MS  60   /* between the two clicks of a double-click */
#define STILL_MS       1000 /* a hold or the wheel ends when the pointer has been still this long */
#define HOLD_MAX_MS    60000
#define STILL_POLL_MS  50
#define SLEEP_WAIT_MS  1000 /* before sleeping: the hand that tapped moves away */
#define SLEEP_WAKE_MG  125
#define KEYS_MAX       6    /* in one keyboard report */

enum tap_kind {
	TAP_NONE, TAP_CLICK, TAP_DOUBLE, TAP_HOLD, TAP_WHEEL, TAP_KEYS, TAP_CONSUMER, TAP_SLEEP,
};

/*
 * codes: the buttons (bit 0 left, 1 right, 2 middle) for a click, double-click
 * or hold; the keys for keys (with modifiers); the usage, little endian, for
 * a consumer control; 0 (until moved) or 1 (until reset) for sleep.
 */
struct tap_action {
	uint8_t kind;
	uint8_t modifiers;
	uint8_t codes[KEYS_MAX];
} __packed;

#define SLEEP_MOTION 0
#define SLEEP_RESET  1

/* As firmware 0.10.1 kept an action, to read its settings. */
struct tap_action_v1 {
	uint8_t kind;      /* 1 click, 2 key, 3 consumer */
	uint8_t modifiers;
	uint16_t code;
	char text[16];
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
		struct {
			bt_addr_le_t addr;
			uint8_t used;
			uint8_t on;
			struct tap_action_v1 actions[TAPS_MAX];
		} __packed v1;

		if (slot < 0 || slot >= ARRAY_SIZE(peers)) {
			return 0;
		}
		if (len == sizeof(loaded) && read_cb(cb_arg, &loaded, sizeof(loaded)) == sizeof(loaded)) {
			peers[slot] = loaded;
		} else if (len == sizeof(v1) && read_cb(cb_arg, &v1, sizeof(v1)) == sizeof(v1)) {
			/* Kept by 0.10.1: its click, key and consumer control, as they were. */
			memset(&loaded, 0, sizeof(loaded));
			bt_addr_le_copy(&loaded.addr, &v1.addr);
			loaded.used = v1.used;
			loaded.on = v1.on;
			ARRAY_FOR_EACH(v1.actions, i) {
				struct tap_action *a = &loaded.actions[i];

				a->kind = v1.actions[i].kind == 1 ? TAP_CLICK : v1.actions[i].kind == 2 ? TAP_KEYS
					: v1.actions[i].kind == 3 ? TAP_CONSUMER : TAP_NONE;
				a->modifiers = v1.actions[i].modifiers;
				if (a->kind == TAP_CONSUMER) {
					sys_put_le16(v1.actions[i].code, a->codes);
				} else {
					a->codes[0] = (uint8_t)v1.actions[i].code;
				}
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
	bool lasting[CONFIG_BT_MAX_CONN]; /* a hold or the wheel, not ended yet */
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
	if (!peer || !peer->on || peer->actions[press->taps - 1].kind == TAP_NONE ||
	    press->n >= ARRAY_SIZE(press->conns)) {
		return;
	}
	press->conns[press->n] = bt_conn_ref(conn);
	press->actions[press->n] = peer->actions[press->taps - 1];
	press->n++;
}

static const uint8_t no_keys[KEYS_MAX];

/* Down (or on) for every device at once, then up (or off). */
static void press_all(struct press *press, bool down)
{
	for (int i = 0; i < press->n; i++) {
		struct bt_conn *conn = press->conns[i];
		const struct tap_action *a = &press->actions[i];

		switch (a->kind) {
		case TAP_CLICK:
		case TAP_DOUBLE:
			(void)hid_tap_buttons(conn, down ? a->codes[0] : 0);
			break;
		case TAP_KEYS:
			(void)hid_tap_keys(conn, down ? a->modifiers : 0, down ? a->codes : no_keys);
			break;
		case TAP_CONSUMER:
			(void)hid_tap_consumer(conn, down ? sys_get_le16(a->codes) : 0);
			break;
		case TAP_HOLD:
			if (down) {
				hid_tap_moved_now(conn);
				(void)hid_tap_buttons(conn, a->codes[0]);
				press->lasting[i] = true;
			}
			break;
		case TAP_WHEEL:
			if (down) {
				hid_tap_moved_now(conn);
				hid_tap_wheel(conn, true);
				press->lasting[i] = true;
			}
			break;
		default:
			break;
		}
	}
}

/* Holds and wheels end, each when its pointer has been still STILL_MS. */
static void until_still(struct press *press)
{
	int64_t until = k_uptime_get() + HOLD_MAX_MS;
	bool any;

	do {
		any = false;
		for (int i = 0; i < press->n; i++) {
			struct bt_conn *conn = press->conns[i];

			if (!press->lasting[i]) {
				continue;
			}
			if (hid_tap_still_ms(conn) >= STILL_MS || k_uptime_get() >= until) {
				if (press->actions[i].kind == TAP_HOLD) {
					(void)hid_tap_buttons(conn, 0);
				} else {
					hid_tap_wheel(conn, false);
				}
				press->lasting[i] = false;
			} else {
				any = true;
			}
		}
		if (any) {
			k_msleep(STILL_POLL_MS);
		}
	} while (any);
}

/* Its own thread: actions are held down, and holds last, which the work queue cannot. */
static void tap_thread(void *p1, void *p2, void *p3)
{
	struct gesture gesture;

	(void)bt_conn_auth_info_cb_register(&auth_info);
	while (k_msgq_get(&gestures, &gesture, K_FOREVER) == 0) {
		struct press press = { .taps = gesture.count };
		int sleep = -1;
		bool doubles = false;

		k_mutex_lock(&lock, K_FOREVER);
		bt_conn_foreach(BT_CONN_TYPE_LE, collect, &press);
		k_mutex_unlock(&lock);

		for (int i = 0; i < press.n; i++) {
			if (press.actions[i].kind == TAP_SLEEP) {
				/* Until reset wins over until moved, should two devices differ. */
				sleep = MAX(sleep, press.actions[i].codes[0]);
			}
			doubles |= press.actions[i].kind == TAP_DOUBLE;
		}

		press_all(&press, true);
		k_msleep(PRESS_MS);
		press_all(&press, false);
		if (doubles) {
			/* The second click of each double-click. */
			k_msleep(DOUBLE_GAP_MS);
			for (int i = 0; i < press.n; i++) {
				if (press.actions[i].kind == TAP_DOUBLE) {
					(void)hid_tap_buttons(press.conns[i], press.actions[i].codes[0]);
				}
			}
			k_msleep(PRESS_MS);
			for (int i = 0; i < press.n; i++) {
				if (press.actions[i].kind == TAP_DOUBLE) {
					(void)hid_tap_buttons(press.conns[i], 0);
				}
			}
		}
		until_still(&press);
		for (int i = 0; i < press.n; i++) {
			bt_conn_unref(press.conns[i]);
		}

		if (sleep >= 0) {
			uint32_t mg = SLEEP_WAKE_MG;

			LOG_INF("Tapped to sleep, until %s", sleep == SLEEP_RESET ? "reset" : "moved");
			k_msleep(SLEEP_WAIT_MS);
			if (sleep == SLEEP_RESET) {
				sleep_until_reset();
			} else {
				int err = sleep_until_motion(&mg);

				LOG_WRN("Could not sleep (err %d)", err);
			}
		}
	}
}

K_THREAD_DEFINE(tap_tid, 1024, tap_thread, NULL, NULL, NULL, 7, 0, 0);

/* ----------------------------------------------------------- shell --- */

static const char *const buttons[] = { "left", "right", "middle" };

static const char *button_name(uint8_t bits)
{
	return bits == BIT(1) ? buttons[1] : bits == BIT(2) ? buttons[2] : buttons[0];
}

/*
 * One action, as "tap" lists it: none, click:left, double:right, hold:left,
 * wheel, keys:01:06,07 (modifiers, then keys, in hex), consumer:0cd,
 * sleep:motion, sleep:reset.
 */
static void print_action(char *out, size_t size, const struct tap_action *a)
{
	switch (a->kind) {
	case TAP_CLICK:
	case TAP_DOUBLE:
	case TAP_HOLD:
		snprintf(out, size, "%s:%s", a->kind == TAP_CLICK ? "click" : a->kind == TAP_DOUBLE
			 ? "double" : "hold", button_name(a->codes[0]));
		break;
	case TAP_WHEEL:
		snprintf(out, size, "wheel");
		break;
	case TAP_KEYS: {
		size_t len = snprintf(out, size, "keys:%02x:", a->modifiers);
		bool first = true;

		for (int i = 0; i < KEYS_MAX && len < size; i++) {
			if (a->codes[i]) {
				len += snprintf(out + len, size - len, "%s%02x", first ? "" : ",", a->codes[i]);
				first = false;
			}
		}
		break;
	}
	case TAP_CONSUMER:
		snprintf(out, size, "consumer:%03x", sys_get_le16(a->codes));
		break;
	case TAP_SLEEP:
		snprintf(out, size, "sleep:%s", a->codes[0] == SLEEP_RESET ? "reset" : "motion");
		break;
	default:
		snprintf(out, size, "none");
		break;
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
	char acts[TAPS_MAX][40];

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

static int button_bits(const char *name)
{
	ARRAY_FOR_EACH(buttons, i) {
		if (strcmp(name, buttons[i]) == 0) {
			return BIT(i);
		}
	}
	return 0;
}

/* A byte in hex, "06" or "0x06"; -1 if not one. */
static int hex_byte(const char *text)
{
	char *end;
	unsigned long value = strtoul(text, &end, 16);

	return *text && *end == '\0' && value <= 0xff ? (int)value : -1;
}

/*
 * tap set <bond> <1-4> none | click|double <left|right|middle> | hold <left|right>
 *   | wheel | keys <modifiers> [key...] | key <name> | consumer <name|number>
 *   | sleep <motion|reset>
 * keys: the keyboard report, in hex: its modifier byte, and up to six key usages.
 */
static int cmd_tap_set(const struct shell *sh, size_t argc, char **argv)
{
	struct tap_action action = { .kind = TAP_NONE };
	long taps = strtol(argv[2], NULL, 10);
	const char *what = argv[3];
	const char *arg = argc > 4 ? argv[4] : "";
	struct tap_peer *peer;
	int err = 0;

	if (taps < 1 || taps > TAPS_MAX) {
		shell_error(sh, "Taps are 1 to %d", TAPS_MAX);
		return -EINVAL;
	}
	if (strcmp(what, "none") == 0) {
		/* Nothing. */
	} else if (strcmp(what, "click") == 0 || strcmp(what, "double") == 0) {
		action.codes[0] = button_bits(arg);
		action.kind = action.codes[0] ? (what[0] == 'c' ? TAP_CLICK : TAP_DOUBLE) : TAP_NONE;
	} else if (strcmp(what, "hold") == 0) {
		action.codes[0] = button_bits(arg);
		action.kind = action.codes[0] && action.codes[0] != BIT(2) ? TAP_HOLD : TAP_NONE;
	} else if (strcmp(what, "wheel") == 0) {
		action.kind = TAP_WHEEL;
	} else if (strcmp(what, "keys") == 0) {
		int modifiers = argc > 4 ? hex_byte(arg) : -1;
		bool ok = modifiers >= 0 && argc - 5 <= KEYS_MAX;

		for (int i = 5; ok && i < argc; i++) {
			int key = hex_byte(argv[i]);

			ok = key > 0;
			action.codes[i - 5] = (uint8_t)key;
		}
		if (ok && (modifiers || argc > 5)) {
			action.kind = TAP_KEYS;
			action.modifiers = modifiers;
		}
	} else if (strcmp(what, "key") == 0) {
		uint8_t modifiers;
		uint8_t usage;

		if (hid_parse_key(arg, &modifiers, &usage)) {
			action.kind = TAP_KEYS;
			action.modifiers = modifiers;
			action.codes[0] = usage;
		}
	} else if (strcmp(what, "consumer") == 0) {
		uint16_t usage;

		if (hid_parse_consumer(arg, &usage)) {
			action.kind = TAP_CONSUMER;
			sys_put_le16(usage, action.codes);
		}
	} else if (strcmp(what, "sleep") == 0) {
		if (strcmp(arg, "motion") == 0 || strcmp(arg, "reset") == 0) {
			action.kind = TAP_SLEEP;
			action.codes[0] = arg[0] == 'r' ? SLEEP_RESET : SLEEP_MOTION;
		}
	}
	if (action.kind == TAP_NONE && strcmp(what, "none") != 0) {
		shell_error(sh, "Not an action: %s %s", what, arg);
		return -EINVAL;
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
		      "<bond> <1-4> none | click|double <left|right|middle> | hold <left|right> | wheel"
		      " | keys <modifiers> [key...] (hex) | key <name> | consumer <name> | sleep <motion|reset>",
		      cmd_tap_set, 4, 7),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(tap, &tap_cmds, "Taps: what 1 to 4 taps do for each paired device", cmd_tap);
