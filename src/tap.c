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
 *   pointer has been still for STILL_MS (dragging with the pointer);
 * - the middle button: click, double-click, or the wheel, the pointer's up
 *   and down scrolling until it has been still for STILL_MS;
 * - keys: a keyboard report, modifiers and up to six keys at once;
 * - a consumer control (play, volume...);
 * - sleep, until moved or until the reset button (the whole board).
 *
 * A gesture carries out its action on every connected device that has Tapper
 * on, at once. Head and chip gestures (gesture.c) carry out the same actions,
 * each device's own for each gesture, through the same thread
 * (tap_gesture()). The
 * IMU looks for taps only while at least one such device is connected, or
 * while "tap watch" asks (MyCato's Tapper tab, for trying taps out), since tap
 * detection runs the accelerometer at 416 Hz.
 *
 * The Pointer tab's button panel ("tap panel do") carries out one of the
 * mouse actions for one device, as a gesture would, but not at once: first a
 * guard (guard_ms) goes by, in which the pointer can be taken from the
 * panel to where the action is wanted, and then it waits for the first idle,
 * the pointer still for idle_ms. A newer press replaces one still waiting.
 * With focus on, a single primary click comes first (the left button, or the
 * right one for a left hand), to bring forward the
 * window under the pointer, then the action FOCUS_GAP_MS later, long enough
 * that the two are not taken for a double-click. Stillness is the board's:
 * the pointer's while it is enabled, the board's own turning otherwise
 * (hid_tap_still_ms()), so the panel also works with another pointer, the
 * Cato worn with it. The action's clicks land wherever the pointer then is,
 * perhaps on the panel itself: MyCato ignores the panel while one is under
 * way.
 *
 * Settings: "tap/config" (the wait, the threshold, the panel's guard and
 * idle), "tap/peer/<slot>" (each device's). A device's go when its bond does.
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
#define KEYS_MAX       TAP_KEYS_MAX /* in one keyboard report */
#define GUARD_MAX_MS   9999
#define GUARD_DEFAULT_MS 1000
#define IDLE_MIN_MS    100
#define IDLE_MAX_MS    5000
#define IDLE_DEFAULT_MS 500
#define PANEL_WAIT_MAX_MS 60000 /* a panel action not idle by then is dropped */
#define FOCUS_GAP_MS   700  /* after the focus click: more than a double-click's time */
#define MODIFIER_LEAD_MS 20 /* modifier keys down this long before the mouse action */
#define MOVING_MS      100  /* moved within this long: moving, for "moved" */

enum tap_kind {
	TAP_NONE, TAP_CLICK, TAP_DOUBLE, TAP_HOLD, TAP_WHEEL, TAP_KEYS, TAP_CONSUMER, TAP_SLEEP,
	/* Firmware 0.20.2: a game controller button (codes[0], 1 to PAD_BUTTONS); the joystick re-centred. */
	TAP_PAD, TAP_CENTER,
};
BUILD_ASSERT(TAP_NONE == 0, "a zeroed action is none (gesture.c)");

/* struct tap_action (app.h): what it holds for each kind. */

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
	uint16_t guard_ms; /* the panel's: see above */
	uint16_t idle_ms;
	uint8_t focus; /* the panel's: a primary click before its action */
	uint8_t left_handed; /* the panel's: the primary button is the right one */
} __packed;

/* As firmware 0.11.0 kept it: the gap and threshold only. Later fields keep their defaults. */
#define CONFIG_V1_LEN 3

static K_MUTEX_DEFINE(lock); /* config, peers, last, panel */
static struct tap_config config = { GAP_DEFAULT_MS, THS_DEFAULT, GUARD_DEFAULT_MS, IDLE_DEFAULT_MS, 0, 0 };
static struct tap_peer peers[CONFIG_BT_MAX_PAIRED];

/* The gesture being counted (system work queue only) and the last one (lock). */
static struct gesture {
	uint8_t count;
	char dirs[TAPS_MAX][3]; /* "-z", "+x" */
	int64_t at_ms;
} counting, last;

/* For the tap thread: taps counted, a gesture (gesture.c), or a press on the panel. */
enum job_kind { JOB_PANEL, JOB_TAPS, JOB_GESTURE };

struct job {
	uint8_t kind;           /* enum job_kind; zeroed: the panel's */
	uint8_t trigger;        /* the gesture's (gesture.c) */
	struct gesture gesture; /* the taps' */
	bt_addr_le_t addr;      /* the panel's: the device */
	struct tap_action action;
	uint32_t generation;
	bool noguard; /* the panel's: straight to the idle (MyCato saw the pointer leave) */
	bool moved;   /* the panel's: an idle after the pointer has moved, not one already under way */
};

K_MSGQ_DEFINE(jobs, sizeof(struct job), 4, 4);

/* The panel's action (lock): the newest press, and how far it has got. */
enum panel_phase { PANEL_NONE, PANEL_WAITING, PANEL_ACTING };

static struct {
	uint32_t generation; /* each press, or cancel, the next */
	enum panel_phase phase;
	struct tap_action action;
} panel;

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

	if (settings_name_steq(name, "config", &next) && !next &&
	    len >= CONFIG_V1_LEN && len <= sizeof(config)) {
		/* From 0.11.0, without the panel's: those keep their defaults. */
		struct tap_config loaded = config;

		if (read_cb(cb_arg, &loaded, len) == len &&
		    loaded.gap_ms >= GAP_MIN_MS && loaded.gap_ms <= GAP_MAX_MS &&
		    loaded.threshold >= 1 && loaded.threshold <= 31 &&
		    loaded.guard_ms <= GUARD_MAX_MS &&
		    loaded.idle_ms >= IDLE_MIN_MS && loaded.idle_ms <= IDLE_MAX_MS &&
		    loaded.focus <= 1 && loaded.left_handed <= 1) {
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
	if (!profile_allows(bt_conn_get_dst(conn))) {
		return; /* not in the profile in use */
	}
	/* Its game controller on: its buttons say whether taps are wanted, not Tapper (pad.c). */
	if (pad_wants(conn, (bool *)data, NULL, NULL)) {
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

void tap_detection_update(void)
{
	detection_update();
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
	(void)k_msgq_put(&jobs, &(struct job){ .kind = JOB_TAPS, .gesture = done }, K_NO_WAIT);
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
	int taps;    /* 1 to 4; 0: a gesture's */
	int trigger; /* the gesture's (gesture.c) */
};

/* A hold or the wheel under way: gestures do nothing meanwhile (tap_gesture()). */
static atomic_t lasting;

static void collect(struct bt_conn *conn, void *data)
{
	struct press *press = data;
	const struct tap_peer *peer;
	struct bt_conn_info info;

	if (control_owns(conn) || bt_conn_get_info(conn, &info) != 0 ||
	    info.state != BT_CONN_STATE_CONNECTED || bt_conn_get_security(conn) < BT_SECURITY_L2) {
		return;
	}
	if (!profile_allows(bt_conn_get_dst(conn))) {
		return; /* not in the profile in use */
	}
	if (press->n >= ARRAY_SIZE(press->conns)) {
		return;
	}
	/* Its game controller on: its buttons (pad.c), not its Tapper or gesture actions. */
	struct tap_action pad;

	if (pad_action(conn, press->taps, press->trigger, &pad)) {
		if (pad.kind != TAP_NONE) { /* (pad.c's are none or TAP_PAD) */
			press->conns[press->n] = bt_conn_ref(conn);
			press->actions[press->n] = pad;
			press->n++;
		}
		return;
	}
	if (press->taps == 0) {
		/* The device's own for this gesture, if it has gestures on (gesture.c's lock, after ours). */
		struct tap_action action;

		if (gesture_action(bt_conn_get_dst(conn), press->trigger, &action) &&
		    action.kind != TAP_NONE) {
			press->conns[press->n] = bt_conn_ref(conn);
			press->actions[press->n] = action;
			press->n++;
		}
		return;
	}
	peer = peer_find(bt_conn_get_dst(conn));
	if (!peer || !peer->on || peer->actions[press->taps - 1].kind == TAP_NONE) {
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
		case TAP_PAD:
			(void)hid_tap_pad(conn, down ? BIT(a->codes[0] - 1) : 0);
			break;
		case TAP_CENTER:
			if (down) {
				hid_pointer_center();
			}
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

	for (int i = 0; i < press->n; i++) {
		if (press->lasting[i]) {
			atomic_set(&lasting, 1);
		}
	}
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
	atomic_set(&lasting, 0);
}

static bool mouse_kind(uint8_t kind)
{
	return kind == TAP_CLICK || kind == TAP_DOUBLE || kind == TAP_HOLD || kind == TAP_WHEEL;
}

/*
 * A mouse action's modifier keys, down before it and up once it is done
 * (a keyboard report of the modifiers alone, then an empty one).
 */
static void modifiers_all(struct press *press, bool down)
{
	bool any = false;

	for (int i = 0; i < press->n; i++) {
		const struct tap_action *a = &press->actions[i];

		if (mouse_kind(a->kind) && a->modifiers) {
			(void)hid_tap_keys(press->conns[i], down ? a->modifiers : 0, no_keys);
			any = true;
		}
	}
	if (any && down) {
		k_msleep(MODIFIER_LEAD_MS);
	}
}

/*
 * Every device's action down, the second click of each double-click, then
 * holds and wheels until still; modifier keys around it all.
 */
static void carry_out(struct press *press)
{
	bool doubles = false;

	/* Holds and wheels end when still: with the pointer off, the board's own turning. */
	hid_tap_motion_watch(true);

	for (int i = 0; i < press->n; i++) {
		doubles |= press->actions[i].kind == TAP_DOUBLE;
	}
	modifiers_all(press, true);
	press_all(press, true);
	k_msleep(PRESS_MS);
	press_all(press, false);
	if (doubles) {
		/* The second click of each double-click. */
		k_msleep(DOUBLE_GAP_MS);
		for (int i = 0; i < press->n; i++) {
			if (press->actions[i].kind == TAP_DOUBLE) {
				(void)hid_tap_buttons(press->conns[i], press->actions[i].codes[0]);
			}
		}
		k_msleep(PRESS_MS);
		for (int i = 0; i < press->n; i++) {
			if (press->actions[i].kind == TAP_DOUBLE) {
				(void)hid_tap_buttons(press->conns[i], 0);
			}
		}
	}
	until_still(press);
	modifiers_all(press, false);
	hid_tap_motion_watch(false);
	for (int i = 0; i < press->n; i++) {
		bt_conn_unref(press->conns[i]);
	}
}

/* taps: 1 to 4, or 0 for the gesture trigger (gesture.c). */
static void do_actions(int taps, int trigger)
{
	struct press press = { .taps = taps, .trigger = trigger };
	int sleep = -1;

	k_mutex_lock(&lock, K_FOREVER);
	bt_conn_foreach(BT_CONN_TYPE_LE, collect, &press);
	k_mutex_unlock(&lock);

	for (int i = 0; i < press.n; i++) {
		if (press.actions[i].kind == TAP_SLEEP) {
			/* Until reset wins over until moved, should two devices differ. */
			sleep = MAX(sleep, press.actions[i].codes[0]);
		}
	}
	carry_out(&press);

	if (sleep >= 0) {
		uint32_t mg = SLEEP_WAKE_MG;

		LOG_INF("%s to sleep, until %s", taps ? "Tapped" : "A gesture",
			sleep == SLEEP_RESET ? "reset" : "moved");
		k_msleep(SLEEP_WAIT_MS);
		if (sleep == SLEEP_RESET) {
			sleep_until_reset();
		} else {
			int err = sleep_until_motion(&mg);

			LOG_WRN("Could not sleep (err %d)", err);
		}
	}
}

/*
 * With lock held: whether this press is still the panel's newest, and so
 * neither replaced nor cancelled. The phase moves on only if it is.
 */
static bool panel_current(uint32_t generation)
{
	return panel.generation == generation;
}

static void panel_phase(uint32_t generation, enum panel_phase phase)
{
	bool changed;

	k_mutex_lock(&lock, K_FOREVER);
	changed = panel_current(generation) && panel.phase != phase;
	if (changed) {
		panel.phase = phase;
	}
	k_mutex_unlock(&lock);
	if (changed) {
		control_changed(CHANGED_TAP);
	}
}

static bool panel_still_wanted(uint32_t generation, struct bt_conn *conn)
{
	struct bt_conn_info info;
	bool wanted;

	k_mutex_lock(&lock, K_FOREVER);
	wanted = panel_current(generation);
	k_mutex_unlock(&lock);
	return wanted && bt_conn_get_info(conn, &info) == 0 && info.state == BT_CONN_STATE_CONNECTED;
}

/* A press on the panel: the guard, the first idle after it, then the action. */
static void do_panel(const struct job *job)
{
	struct press press = { .n = 1 };
	struct bt_conn *conn = bt_conn_lookup_addr_le(BT_ID_DEFAULT, &job->addr);
	int64_t started = k_uptime_get();
	uint16_t guard_ms;
	uint16_t idle_ms;
	bool focus;
	uint8_t primary;

	if (!conn) {
		panel_phase(job->generation, PANEL_NONE);
		return;
	}
	k_mutex_lock(&lock, K_FOREVER);
	guard_ms = job->noguard ? 0 : config.guard_ms;
	idle_ms = config.idle_ms;
	focus = config.focus;
	primary = config.left_handed ? BIT(1) : BIT(0);
	k_mutex_unlock(&lock);
	/* Stillness, whether or not the pointer is enabled. */
	hid_tap_motion_watch(true);

	/* The guard: whatever the pointer does. */
	while (k_uptime_get() - started < guard_ms) {
		if (!panel_still_wanted(job->generation, conn)) {
			goto out;
		}
		k_msleep(STILL_POLL_MS);
	}
	/*
	 * With moved (a locked button's next turn): not the stillness the last
	 * action left, but the next, so first the pointer moves.
	 */
	while (job->moved && hid_tap_still_ms(conn) >= MOVING_MS) {
		if (!panel_still_wanted(job->generation, conn) ||
		    k_uptime_get() - started > PANEL_WAIT_MAX_MS) {
			goto out;
		}
		k_msleep(STILL_POLL_MS);
	}
	/* Then the first idle. */
	while (hid_tap_still_ms(conn) < idle_ms) {
		if (!panel_still_wanted(job->generation, conn) ||
		    k_uptime_get() - started > PANEL_WAIT_MAX_MS) {
			goto out;
		}
		k_msleep(STILL_POLL_MS);
	}
	if (!panel_still_wanted(job->generation, conn)) {
		goto out;
	}
	panel_phase(job->generation, PANEL_ACTING);
	if (focus) {
		(void)hid_tap_buttons(conn, primary);
		k_msleep(PRESS_MS);
		(void)hid_tap_buttons(conn, 0);
		k_msleep(FOCUS_GAP_MS);
		if (!panel_still_wanted(job->generation, conn)) {
			goto out;
		}
		/* A hold or the wheel has its second from now to begin moving. */
		hid_tap_moved_now(conn);
	}
	press.conns[0] = bt_conn_ref(conn);
	press.actions[0] = job->action;
	carry_out(&press);
out:
	hid_tap_motion_watch(false);
	bt_conn_unref(conn);
	panel_phase(job->generation, PANEL_NONE);
}

/* Its own thread: actions are held down, and holds last, which the work queue cannot. */
static void tap_thread(void *p1, void *p2, void *p3)
{
	struct job job;

	(void)bt_conn_auth_info_cb_register(&auth_info);
	while (k_msgq_get(&jobs, &job, K_FOREVER) == 0) {
		if (job.kind == JOB_TAPS) {
			do_actions(job.gesture.count, 0);
		} else if (job.kind == JOB_GESTURE) {
			do_actions(0, job.trigger);
		} else {
			do_panel(&job);
		}
	}
}

K_THREAD_DEFINE(tap_tid, 1536, tap_thread, NULL, NULL, NULL, 7, 0, 0);

void tap_gesture(uint8_t trigger)
{
	/* A hold or the wheel moves the head: its gestures are not commands. */
	if (atomic_get(&lasting)) {
		LOG_DBG("Gesture %u ignored: a hold or the wheel is under way", trigger);
		return;
	}
	if (k_msgq_put(&jobs, &(struct job){ .kind = JOB_GESTURE, .trigger = trigger },
		       K_NO_WAIT) != 0) {
		LOG_WRN("Gesture %u dropped: too many actions waiting", trigger);
	}
}

/* ----------------------------------------------------------- shell --- */

static const char *const buttons[] = { "left", "right", "middle" };

static const char *button_name(uint8_t bits)
{
	return bits == BIT(1) ? buttons[1] : bits == BIT(2) ? buttons[2] : buttons[0];
}

/*
 * One action, as "tap" lists it: none, click:left, double:right, hold:left,
 * wheel, keys:01:06,07 (modifiers, then keys, in hex), consumer:0cd,
 * sleep:motion, sleep:reset, pad:3 (game controller button 3), center.
 */
void tap_action_print(char *out, size_t size, const struct tap_action *a)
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
	case TAP_PAD:
		snprintf(out, size, "pad:%u", a->codes[0]);
		break;
	case TAP_CENTER:
		snprintf(out, size, "center");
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
			tap_action_print(acts[i], sizeof(acts[i]), &peer->actions[i]);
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
 *   1  80:A9:97:09:B1:31 (public)  on  1=click:left  2=keys:00:28  3=none  4=consumer:0cd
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
 * A mouse action: click|double <left|right|middle> | hold <left|right> |
 * wheel. False, and action untouched, if what is none of them.
 */
static bool mouse_action(const char *what, const char *arg, struct tap_action *action)
{
	uint8_t bits = button_bits(arg);

	if ((strcmp(what, "click") == 0 || strcmp(what, "double") == 0) && bits) {
		action->kind = what[0] == 'c' ? TAP_CLICK : TAP_DOUBLE;
		action->codes[0] = bits;
	} else if (strcmp(what, "hold") == 0 && bits && bits != BIT(2)) {
		action->kind = TAP_HOLD;
		action->codes[0] = bits;
	} else if (strcmp(what, "wheel") == 0) {
		action->kind = TAP_WHEEL;
	} else {
		return false;
	}
	return true;
}

/*
 * An action from the words of a command: none | click|double <left|right|middle>
 *   | hold <left|right> | wheel | keys <modifiers> [key...] | key <name>
 *   | consumer <name|number> | sleep <motion|reset> | pad <1-16> | center
 * keys: the keyboard report, in hex: its modifier byte, and up to six key usages.
 * argv[0] is the first word. 0, or -EINVAL if it is not an action.
 */
int tap_action_parse(size_t argc, char **argv, struct tap_action *out)
{
	struct tap_action action = { .kind = TAP_NONE };
	const char *what = argc > 0 ? argv[0] : "";
	const char *arg = argc > 1 ? argv[1] : "";

	if (strcmp(what, "none") == 0 || mouse_action(what, arg, &action)) {
		/* Nothing more. */
	} else if (strcmp(what, "keys") == 0) {
		int modifiers = argc > 1 ? hex_byte(arg) : -1;
		bool ok = modifiers >= 0 && argc - 2 <= KEYS_MAX;

		for (size_t i = 2; ok && i < argc; i++) {
			int key = hex_byte(argv[i]);

			ok = key > 0;
			action.codes[i - 2] = (uint8_t)key;
		}
		if (ok && (modifiers || argc > 2)) {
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
	} else if (strcmp(what, "pad") == 0) {
		char *end;
		unsigned long button = strtoul(arg, &end, 10);

		if (*arg && *end == '\0' && button >= 1 && button <= PAD_BUTTONS) {
			action.kind = TAP_PAD;
			action.codes[0] = button;
		}
	} else if (strcmp(what, "center") == 0) {
		action.kind = TAP_CENTER;
	} else if (strcmp(what, "sleep") == 0) {
		if (strcmp(arg, "motion") == 0 || strcmp(arg, "reset") == 0) {
			action.kind = TAP_SLEEP;
			action.codes[0] = arg[0] == 'r' ? SLEEP_RESET : SLEEP_MOTION;
		}
	}
	if (action.kind == TAP_NONE && strcmp(what, "none") != 0) {
		return -EINVAL;
	}
	*out = action;
	return 0;
}

/* tap set <bond> <1-4> <action> (tap_action_parse()) */
static int cmd_tap_set(const struct shell *sh, size_t argc, char **argv)
{
	struct tap_action action;
	long taps = strtol(argv[2], NULL, 10);
	struct tap_peer *peer;
	int err = 0;

	if (taps < 1 || taps > TAPS_MAX) {
		shell_error(sh, "Taps are 1 to %d", TAPS_MAX);
		return -EINVAL;
	}
	if (tap_action_parse(argc - 3, argv + 3, &action) != 0) {
		shell_error(sh, "Not an action: %s %s", argv[3], argc > 4 ? argv[4] : "");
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

/*
 * "tap panel":
 *   guard 1000 ms, idle 500 ms, focus off, hand right
 *   pending none                      (or: pending click:left [mods 02] waiting|acting)
 * MyCato's Pointer tab reads it (shell.js, parsePanel()).
 */
static int cmd_panel(const struct shell *sh, size_t argc, char **argv)
{
	struct tap_config now;
	struct tap_action action;
	enum panel_phase phase;
	char text[40];

	k_mutex_lock(&lock, K_FOREVER);
	now = config;
	phase = panel.phase;
	action = panel.action;
	k_mutex_unlock(&lock);

	shell_print(sh, "guard %u ms, idle %u ms, focus %s, hand %s", now.guard_ms, now.idle_ms,
		    now.focus ? "on" : "off", now.left_handed ? "left" : "right");
	if (phase == PANEL_NONE) {
		shell_print(sh, "pending none");
	} else {
		tap_action_print(text, sizeof(text), &action);
		if (action.modifiers) {
			shell_print(sh, "pending %s mods %02x %s", text, action.modifiers,
				    phase == PANEL_ACTING ? "acting" : "waiting");
		} else {
			shell_print(sh, "pending %s %s", text, phase == PANEL_ACTING ? "acting" : "waiting");
		}
	}
	return 0;
}

static int panel_timing(const struct shell *sh, const char *text, bool guard)
{
	long ms = strtol(text, NULL, 10);
	int err;

	if (guard ? (ms < 0 || ms > GUARD_MAX_MS) : (ms < IDLE_MIN_MS || ms > IDLE_MAX_MS)) {
		shell_error(sh, "The %s is %d to %d ms", guard ? "guard" : "idle",
			    guard ? 0 : IDLE_MIN_MS, guard ? GUARD_MAX_MS : IDLE_MAX_MS);
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	if (guard) {
		config.guard_ms = ms;
	} else {
		config.idle_ms = ms;
	}
	err = save_config(sh);
	k_mutex_unlock(&lock);
	return err;
}

static int cmd_panel_focus(const struct shell *sh, size_t argc, char **argv)
{
	bool on = strcmp(argv[1], "on") == 0;
	int err;

	if (!on && strcmp(argv[1], "off") != 0) {
		shell_error(sh, "Focus is on or off");
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	config.focus = on;
	err = save_config(sh);
	k_mutex_unlock(&lock);
	return err;
}

/* Which hand: the primary button, for the focus click (MyCato names the buttons by it). */
static int cmd_panel_hand(const struct shell *sh, size_t argc, char **argv)
{
	bool left = strcmp(argv[1], "left") == 0;
	int err;

	if (!left && strcmp(argv[1], "right") != 0) {
		shell_error(sh, "The hand is right or left");
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	config.left_handed = left;
	err = save_config(sh);
	k_mutex_unlock(&lock);
	return err;
}

static int cmd_panel_guard(const struct shell *sh, size_t argc, char **argv)
{
	return panel_timing(sh, argv[1], true);
}

static int cmd_panel_idle(const struct shell *sh, size_t argc, char **argv)
{
	return panel_timing(sh, argv[1], false);
}

/*
 * tap panel do <bond> none | click|double <left|right|middle> | hold <left|right>
 *   | wheel  [mods <hex>] [noguard] [moved]
 * moved: the idle after the pointer next moves (MyCato's locked buttons, again
 * and again), not one it is in already.
 */
static int cmd_panel_do(const struct shell *sh, size_t argc, char **argv)
{
	struct job job = { 0 };
	const char *words[2] = { "", "" }; /* the action and its button */
	size_t n = 0;
	int modifiers = 0;
	bool cancel;
	struct bt_conn *conn;

	/*
	 * "mods <hex>", anywhere after the bond: held through the action.
	 * "noguard": no guard, MyCato having waited for the pointer to leave its
	 * window instead (with focus).
	 */
	for (size_t i = 2; i < argc; i++) {
		if (strcmp(argv[i], "noguard") == 0) {
			job.noguard = true;
		} else if (strcmp(argv[i], "moved") == 0) {
			job.moved = true;
		} else if (strcmp(argv[i], "mods") == 0) {
			modifiers = i + 1 < argc ? hex_byte(argv[++i]) : -1;
			if (modifiers < 0) {
				shell_error(sh, "mods takes the modifier byte in hex, e.g. 02 for Shift");
				return -EINVAL;
			}
		} else if (n < ARRAY_SIZE(words)) {
			words[n++] = argv[i];
		} else {
			shell_error(sh, "Too many words");
			return -EINVAL;
		}
	}
	cancel = strcmp(words[0], "none") == 0;
	if (!cancel && !mouse_action(words[0], words[1], &job.action)) {
		shell_error(sh, "Not a mouse action: %s %s", words[0], words[1]);
		return -EINVAL;
	}
	job.action.modifiers = cancel ? 0 : modifiers;
	if (!bonds_address(atoi(argv[1]), &job.addr)) {
		shell_error(sh, "No bond %s (see \"bonds\")", argv[1]);
		return -ENOENT;
	}
	conn = bt_conn_lookup_addr_le(BT_ID_DEFAULT, &job.addr);
	if (!cancel && !conn) {
		shell_error(sh, "That device is not connected");
		return -ENOTCONN;
	}
	if (conn) {
		bt_conn_unref(conn);
	}
	if (!cancel && !profile_allows(&job.addr)) {
		shell_error(sh, "That device is not in the profile in use (see \"profile\")");
		return -EPERM;
	}

	/*
	 * A newer press: any still waiting stops (do_panel() looks at the
	 * generation), and an action under way finishes first, as the queue has it.
	 */
	k_mutex_lock(&lock, K_FOREVER);
	job.generation = ++panel.generation;
	panel.phase = cancel ? PANEL_NONE : PANEL_WAITING;
	panel.action = job.action;
	if (!cancel && k_msgq_put(&jobs, &job, K_NO_WAIT) != 0) {
		panel.phase = PANEL_NONE;
		k_mutex_unlock(&lock);
		shell_error(sh, "Busy: try again");
		return -EBUSY;
	}
	k_mutex_unlock(&lock);
	control_changed(CHANGED_TAP);
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(panel_cmds,
	SHELL_CMD_ARG(guard, NULL, "<ms>  Time to move away from the panel first, 0 to 9999",
		      cmd_panel_guard, 2, 0),
	SHELL_CMD_ARG(idle, NULL, "<ms>  How long the pointer stays still to act, 100 to 5000",
		      cmd_panel_idle, 2, 0),
	SHELL_CMD_ARG(focus, NULL, "<on|off>  A primary click first, at the idle, then the action",
		      cmd_panel_focus, 2, 0),
	SHELL_CMD_ARG(hand, NULL, "<right|left>  Left: the primary button is the right one",
		      cmd_panel_hand, 2, 0),
	SHELL_CMD_ARG(do, NULL, "<bond> none | click|double <left|right|middle> | hold <left|right>"
		      " | wheel  [mods <hex>] [noguard] [moved]  After the guard, at the first idle, "
		      "modifier keys held", cmd_panel_do, 3, 5),
	SHELL_SUBCMD_SET_END
);

SHELL_STATIC_SUBCMD_SET_CREATE(tap_cmds,
	SHELL_CMD(panel, &panel_cmds, "The Pointer tab's mouse buttons: their timing and "
		  "the action pending", cmd_panel),
	SHELL_CMD_ARG(watch, NULL, "<s>  Look for taps this long whatever is connected (0: stop)",
		      cmd_tap_watch, 2, 0),
	SHELL_CMD_ARG(gap, NULL, "<ms>  Longest wait between taps of one gesture, 100 to 1500",
		      cmd_tap_gap, 2, 0),
	SHELL_CMD_ARG(threshold, NULL, "<1-31>  How hard a tap must be", cmd_tap_threshold, 2, 0),
	SHELL_CMD_ARG(on, NULL, "<bond>  Taps act for this paired device", cmd_tap_on, 2, 0),
	SHELL_CMD_ARG(off, NULL, "<bond>  Taps do nothing for it", cmd_tap_off, 2, 0),
	SHELL_CMD_ARG(set, NULL,
		      "<bond> <1-4> none | click|double <left|right|middle> | hold <left|right> | wheel"
		      " | keys <modifiers> [key...] (hex) | key <name> | consumer <name> | sleep <motion|reset>"
		      " | pad <1-16> | center",
		      cmd_tap_set, 4, 7),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(tap, &tap_cmds, "Taps: what 1 to 4 taps do for each paired device", cmd_tap);
