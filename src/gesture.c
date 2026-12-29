/*
 * SPDX-License-Identifier: MIT
 *
 * Gestures, recognised while MyCato's Gestures and Movement tabs try them out
 * ("gesture watch"), and while a connected device has them act for it. Each is
 * logged, the last LOG_LEN kept ("gesture"), and MyCato is told
 * (CHANGED_GESTURE).
 *
 * Each paired device can have an action for each gesture, the same kinds as
 * taps ("gesture act"; tap.c): one for each trigger, a gesture and, where it
 * has one, its way (flick-left, circle-clockwise...). Each starts off, and is
 * switched on or off on its own ("gesture on|off"), its action kept. A gesture
 * seen carries out every connected device's action for it that is on, at once,
 * on Tapper's thread (tap_gesture()). Detection runs
 * only as needed: the motion stream while a connected device has a stream
 * gesture set, the chip's gestures while one has a chip gesture set, besides
 * while watched. Settings: "gesture/peer/<slot>", gone with the bond.
 *
 * Two kinds:
 *
 * - Detected by the IMU chip (imu.c, imu_gestures_set()): free fall, tilt,
 *   significant motion and steps, reported here by gesture_chip_event().
 * - From the motion stream (hid.c's sensor thread, gesture_sample()), in the
 *   frame the pointer uses: up from gravity, forward as set for the pointer
 *   ("hid pointer forward"), right across them. Turning about up is yaw (left
 *   positive), about right pitch (up positive), about forward roll (right
 *   positive).
 *
 *   A swing is a turn in yaw or pitch faster than SWING_START_DPS, mostly
 *   about the one axis, until it slows below SWING_END_DPS or turns back.
 *   Swings close together are a burst, and a burst is named once it is over:
 *   nod (pitch, down and up), shake (yaw, to both sides), flick (one quick
 *   turn and back), double flick, double nod, or a single turn followed by
 *   stillness (look and hold). The roll angle, from gravity against the
 *   level found while still, gives head tilt (and back within the roll
 *   time) and roll hold (longer). A circle is the direction of turning going
 *   once round while it keeps going.
 *
 * The thresholds can be tuned ("gesture set", the gears on MyCato's two tabs),
 * and are kept under "gesture/tune"; the chip's go to imu.c
 * (imu_gestures_tune()).
 */

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/logging/log.h>
#include <math.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "app.h"

LOG_MODULE_REGISTER(gesture, LOG_LEVEL_INF);

#define WATCH_MAX_S 600

#define LOG_LEN    16
#define NAME_LEN   20
#define DETAIL_LEN 48

#define PI_F 3.14159265f
#define DEG_PER_RAD 57.2957795f

/*
 * What can be tuned: a swing's speed and size, a flick's speed, the pause
 * that ends a burst, the stillness of look and hold, a circle's speed, the
 * roll angle and time, and the chip's free fall level and time, and steps.
 * Saved in this order: new ones only ever go at the end, and one that goes
 * leaves its place, with no name.
 */
enum tune_id {
	T_SPEED, T_SIZE, T_FLICK, T_PAUSE, T_HOLD, T_CIRCLE, T_TILT, T_ROLL,
	T_GONE_DOUBLE_TAP, /* until firmware 0.28.1 */
	T_FALL, T_FALL_TIME, T_STEPS, T_COUNT
};

static const struct {
	const char *name;
	uint16_t def, min, max;
} tunes[T_COUNT] = {
	[T_SPEED] = { "speed", 50, 20, 200 },        /* deg/s: a swing at least this fast */
	[T_SIZE] = { "size", 8, 3, 45 },             /* deg: and at least this far */
	[T_FLICK] = { "flick", 150, 60, 500 },       /* deg/s: a flick's swing this fast */
	[T_PAUSE] = { "pause", 400, 150, 1500 },     /* ms: no swing this long ends a burst */
	[T_HOLD] = { "hold", 700, 200, 3000 },       /* ms: still this long, look and hold */
	[T_CIRCLE] = { "circle", 40, 15, 200 },      /* deg/s: a circle at least this fast */
	[T_TILT] = { "tilt", 15, 5, 60 },            /* deg: a roll past this */
	[T_ROLL] = { "roll", 1000, 300, 5000 },      /* ms: held this long, roll hold */
	[T_FALL] = { "fall", 312, 156, 500 },        /* mg: free fall below this */
	[T_FALL_TIME] = { "falltime", 120, 20, 150 }, /* ms: for this long */
	[T_STEPS] = { "steps", 6, 1, 9 },            /* in a row: a significant motion, and steps count */
};

static struct k_spinlock tune_lock;
static uint16_t tuned[T_COUNT]; /* tune_lock */

/* Swings and bursts (and the tuned speed, size, flick and pause). */
#define SWING_DOMINANCE 1.5f  /* the swing's axis this many times the other */
#define SWINGS_MAX      8
#define CROSS_FRACTION  0.4f  /* to both sides of the start, by this of the largest swing */
#define FLICK_SWING_MS  300   /* each of a flick's swings at most this long */

/* Look and hold: still after one swing (and the tuned hold). */
#define STILL_DPS 15.0f
#define HOLD_GRACE_MS 200     /* settling after the swing */

/* Roll (and the tuned tilt and roll). */
#define LEVEL_DEG         5.0f   /* the level follows the head while within this */
#define LEVEL_FOLLOW_PER_S 0.3f

/* Circle (and its tuned speed). */
#define CIRCLE_TURN     (2.0f * PI_F * 0.9f)
#define CIRCLE_MAX_MS   3000
#define CIRCLE_PAUSE_MS 250
#define CIRCLE_AFTER_MS 600   /* swings ignored this long after a circle: its tail */

/* Forward closer to vertical than this (sine of the angle) leaves no frame. */
#define FORWARD_MIN_TILT 0.3f

enum { YAW, PITCH };

/* ------------------------------------------------------------- the log --- */

struct event {
	uint32_t seq;
	uint32_t at_ms;
	char name[NAME_LEN];
	char detail[DETAIL_LEN];
};

static struct k_spinlock log_lock;
static struct event events[LOG_LEN]; /* log_lock */
static uint32_t next_seq = 1;         /* log_lock */

static void act(const char *name, const char *detail);

static void event_add(const char *name, const char *detail)
{
	k_spinlock_key_t key = k_spin_lock(&log_lock);
	struct event *e = &events[next_seq % LOG_LEN];

	e->seq = next_seq++;
	e->at_ms = k_uptime_get_32();
	strncpy(e->name, name, NAME_LEN - 1);
	e->name[NAME_LEN - 1] = '\0';
	strncpy(e->detail, detail ? detail : "", DETAIL_LEN - 1);
	e->detail[DETAIL_LEN - 1] = '\0';
	k_spin_unlock(&log_lock, key);

	LOG_INF("Gesture: %s %s", name, detail ? detail : "");
	control_changed(CHANGED_GESTURE);
	act(name, detail);
}

static void log_clear(void)
{
	k_spinlock_key_t key = k_spin_lock(&log_lock);

	memset(events, 0, sizeof(events));
	k_spin_unlock(&log_lock, key);
}

/* ------------------------------------------------------------- tuning --- */

static void tune_chip(void)
{
	uint16_t t[T_COUNT];
	k_spinlock_key_t key = k_spin_lock(&tune_lock);

	memcpy(t, tuned, sizeof(t));
	k_spin_unlock(&tune_lock, key);
	(void)imu_gestures_tune(t[T_FALL], t[T_FALL_TIME], t[T_STEPS]);
}

static void tune_defaults(void)
{
	k_spinlock_key_t key = k_spin_lock(&tune_lock);

	for (int i = 0; i < T_COUNT; i++) {
		tuned[i] = tunes[i].def;
	}
	k_spin_unlock(&tune_lock, key);
}

static int tune_init(void)
{
	tune_defaults();
	return 0;
}

/* Before the settings are read (main()), which may change them. */
SYS_INIT(tune_init, APPLICATION, 0);

static int tune_save(void)
{
	uint16_t t[T_COUNT];
	k_spinlock_key_t key = k_spin_lock(&tune_lock);

	memcpy(t, tuned, sizeof(t));
	k_spin_unlock(&tune_lock, key);
	return settings_save_one("gesture/tune", t, sizeof(t));
}

/* ------------------------------------------------ actions: settings --- */

/*
 * What a gesture can set off for a device: the chip's first, CHIP_TRIGGERS of
 * them, then the motion stream's, one for each way where a gesture has one.
 * As "gesture act" takes them and "gesture acts" lists them. Saved by their
 * place, here and in pad.c: new ones only ever go at the end, and one that
 * goes leaves its place, with no name.
 */
#define TRIGGERS      GESTURE_TRIGGERS
#define CHIP_TRIGGERS 5
static const char *const triggers[TRIGGERS] = {
	NULL, /* double-tap, until firmware 0.28.1: Tapper's two taps do as much */
	"free-fall", "tilt", "significant-motion", "step",
	"nod", "double-nod", "shake",
	"head-tilt-left", "head-tilt-right",
	"flick-up", "flick-down", "flick-left", "flick-right",
	"double-flick-up", "double-flick-down", "double-flick-left", "double-flick-right",
	"look-hold-up", "look-hold-down", "look-hold-left", "look-hold-right",
	"roll-hold-left", "roll-hold-right",
	"circle-clockwise", "circle-anticlockwise",
};

/* The gestures named with a way (its detail's first word), as triggers are. */
static const char *const by_way[] = {
	"head-tilt", "flick", "double-flick", "look-hold", "roll-hold", "circle",
};

/*
 * gesture_peer.used: a place in use. Until firmware 0.30.0 a trigger was on
 * from the start (USED_ON); since then it is off until switched on (USED).
 */
enum { USED_ON = 1, USED = 2 };

/* Every trigger off, as a device starts. */
#define ALL_OFF BIT_MASK(TRIGGERS)

/* A device's: whether each trigger acts for it, and its action (none: 0). */
struct gesture_peer {
	bt_addr_le_t addr;
	uint8_t used; /* 0: free */
	uint32_t off; /* BIT(trigger): switched off, its action kept */
	struct tap_action actions[TRIGGERS];
} __packed;

BUILD_ASSERT(ARRAY_SIZE(triggers) <= 32, "a trigger's bit in gesture_peer.off");

static K_MUTEX_DEFINE(peers_lock);
static struct gesture_peer peers[CONFIG_BT_MAX_PAIRED]; /* peers_lock */

static void acting_update(void);

/* peers_lock held */
static struct gesture_peer *peer_find(const bt_addr_le_t *addr)
{
	ARRAY_FOR_EACH_PTR(peers, peer) {
		if (peer->used && bt_addr_le_eq(&peer->addr, addr)) {
			return peer;
		}
	}
	return NULL;
}

/* peers_lock held */
static int peer_store(const struct gesture_peer *peer)
{
	char key[sizeof("gesture/peer/") + 3];

	snprintf(key, sizeof(key), "gesture/peer/%u", (unsigned int)(peer - peers) & 0xff);
	return peer->used ? settings_save_one(key, peer, sizeof(*peer)) : settings_delete(key);
}

/* A trigger's bit, or a gesture's: all its ways ("flick": flick-up, -down, -left, -right). */
static uint32_t trigger_bits(const char *name)
{
	static const char *const ways[] = {
		"up", "down", "left", "right", "clockwise", "anticlockwise",
	};
	size_t len = strlen(name);
	uint32_t bits = 0;

	for (int i = 0; i < TRIGGERS; i++) {
		if (!triggers[i]) {
			continue;
		}
		if (strcmp(triggers[i], name) == 0) {
			return BIT(i);
		}
		if (strncmp(triggers[i], name, len) != 0 || triggers[i][len] != '-') {
			continue;
		}
		ARRAY_FOR_EACH(ways, w) {
			if (strcmp(&triggers[i][len + 1], ways[w]) == 0) {
				bits |= BIT(i);
			}
		}
	}
	return bits;
}

/*
 * From firmware 0.30.0 or before, where all were on from the start: a gesture
 * with an action stays as it was, with all its ways; one with none is off.
 */
static void peer_from_on(struct gesture_peer *peer)
{
	uint32_t set = 0;

	ARRAY_FOR_EACH(triggers, t) {
		if (peer->actions[t].kind != 0) {
			set |= BIT(t);
		}
	}
	ARRAY_FOR_EACH(by_way, g) {
		uint32_t bits = trigger_bits(by_way[g]);

		if (set & bits) {
			set |= bits;
		}
	}
	peer->off |= ALL_OFF & ~set;
	peer->used = USED;
}

/*
 * "gesture/peer/<slot>". One shorter, saved before triggers were added, leaves
 * those none, and off. What was set for a trigger that has gone goes too.
 */
static int peer_load(const char *slot, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	const size_t head = offsetof(struct gesture_peer, actions);
	struct gesture_peer loaded = { 0 };
	unsigned long i = strtoul(slot, NULL, 10);
	ssize_t rc;

	if (i >= ARRAY_SIZE(peers) || len < head || len > sizeof(loaded) ||
	    (len - head) % sizeof(struct tap_action) != 0) {
		return 0; /* not as saved */
	}
	rc = read_cb(cb_arg, &loaded, len);
	if (rc < 0) {
		return rc;
	}
	ARRAY_FOR_EACH(triggers, t) {
		if (!triggers[t]) {
			memset(&loaded.actions[t], 0, sizeof(loaded.actions[t]));
		}
		if (!triggers[t] || t >= (len - head) / sizeof(struct tap_action)) {
			loaded.off |= BIT(t);
		}
	}
	if (loaded.used == USED_ON) {
		peer_from_on(&loaded);
	}
	k_mutex_lock(&peers_lock, K_FOREVER);
	peers[i] = loaded;
	k_mutex_unlock(&peers_lock);
	return 0;
}

/* "gesture/tune": the values in tune_id order; a shorter one leaves the rest as they are. */
static int gesture_settings_set(const char *name, size_t len, settings_read_cb read_cb,
				void *cb_arg)
{
	uint16_t t[T_COUNT];
	const char *next;
	ssize_t rc;

	if (settings_name_steq(name, "peer", &next) && next) {
		return peer_load(next, len, read_cb, cb_arg);
	}
	if (!settings_name_steq(name, "tune", NULL)) {
		return -ENOENT;
	}
	if (len > sizeof(t) || len % sizeof(t[0]) != 0) {
		return 0;
	}
	rc = read_cb(cb_arg, t, len);
	if (rc < 0) {
		return rc;
	}
	k_spinlock_key_t key = k_spin_lock(&tune_lock);

	for (size_t i = 0; i < len / sizeof(t[0]); i++) {
		if (t[i] >= tunes[i].min && t[i] <= tunes[i].max) {
			tuned[i] = t[i];
		}
	}
	k_spin_unlock(&tune_lock, key);
	return 0;
}

static int gesture_settings_commit(void)
{
	tune_chip();
	acting_update();
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(gesture, "gesture", NULL, gesture_settings_set,
			       gesture_settings_commit, NULL);

/* ----------------------------------------------------------- the watch --- */

static atomic_t watching;
static atomic_t generation; /* one more for each watch begun */
static int64_t watch_until; /* watch_lock */
static K_MUTEX_DEFINE(watch_lock);

/* Set to act for a connected device: the chip's gestures, the stream's (acting_handler()). */
static atomic_t chip_acting;
static atomic_t stream_acting;
static bool chip_on; /* watch_lock: as imu_gestures_set() was last told */

/* watch_lock held: the chip's gestures on while watched or acting, told only on a change. */
static void chip_apply(void)
{
	bool on = atomic_get(&watching) || atomic_get(&chip_acting);

	if (on != chip_on) {
		chip_on = on;
		(void)imu_gestures_set(on);
	}
}

static void watch_end(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(watch_work, watch_end);

static void watch_end(struct k_work *work)
{
	k_mutex_lock(&watch_lock, K_FOREVER);
	if (atomic_get(&watching) && k_uptime_get() >= watch_until) {
		atomic_set(&watching, false);
		chip_apply();
	}
	k_mutex_unlock(&watch_lock);
}

static void watch(uint32_t seconds)
{
	k_mutex_lock(&watch_lock, K_FOREVER);
	if (seconds == 0) {
		k_work_cancel_delayable(&watch_work);
		if (atomic_get(&watching)) {
			atomic_set(&watching, false);
			chip_apply();
		}
	} else {
		watch_until = k_uptime_get() + seconds * 1000LL;
		if (!atomic_get(&watching)) {
			atomic_inc(&generation);
			atomic_set(&watching, true);
			chip_apply();
		}
		k_work_reschedule(&watch_work, K_SECONDS(seconds));
	}
	k_mutex_unlock(&watch_lock);
}

bool gesture_watching(void)
{
	return atomic_get(&watching);
}

bool gesture_listening(void)
{
	return atomic_get(&watching) || atomic_get(&stream_acting);
}

void gesture_chip_event(const char *name, const char *detail)
{
	if (atomic_get(&watching) || atomic_get(&chip_acting)) {
		event_add(name, detail);
	}
}

/* -------------------------------------------------- actions: acting --- */

struct acting_scan {
	bool chip;
	bool stream;
};

/* peers_lock held: a connected device, its link encrypted, with gestures set and on. */
static void scan_conn(struct bt_conn *conn, void *data)
{
	struct acting_scan *scan = data;
	const struct gesture_peer *peer;
	struct bt_conn_info info;

	if (control_owns(conn) || bt_conn_get_info(conn, &info) != 0 ||
	    info.state != BT_CONN_STATE_CONNECTED || bt_conn_get_security(conn) < BT_SECURITY_L2) {
		return;
	}
	if (!profile_allows(bt_conn_get_dst(conn))) {
		return; /* not in the profile in use */
	}
	/* Its game controller on: its buttons say what is wanted, not its gestures (pad.c). */
	if (pad_wants(conn, NULL, &scan->chip, &scan->stream)) {
		return;
	}
	peer = peer_find(bt_conn_get_dst(conn));
	if (!peer) {
		return;
	}
	for (int i = 0; i < TRIGGERS; i++) {
		if (peer->actions[i].kind != 0 && !(peer->off & BIT(i))) {
			if (i < CHIP_TRIGGERS) {
				scan->chip = true;
			} else {
				scan->stream = true;
			}
		}
	}
}

/*
 * What detection is wanted, worked out afresh from what is connected and set,
 * on every change of either: so changes in any order leave it right. On the
 * system work queue, one at a time, and not the Bluetooth thread: the IMU is
 * on I2C.
 */
static void acting_handler(struct k_work *work)
{
	struct acting_scan scan = { 0 };

	k_mutex_lock(&peers_lock, K_FOREVER);
	bt_conn_foreach(BT_CONN_TYPE_LE, scan_conn, &scan);
	k_mutex_unlock(&peers_lock);

	k_mutex_lock(&watch_lock, K_FOREVER);
	if (scan.stream && !atomic_get(&stream_acting) && !atomic_get(&watching)) {
		/* The stream's gestures begin afresh, as for a watch. */
		atomic_inc(&generation);
	}
	atomic_set(&stream_acting, scan.stream);
	atomic_set(&chip_acting, scan.chip);
	chip_apply();
	k_mutex_unlock(&watch_lock);
}

static K_WORK_DEFINE(acting_work, acting_handler);

static void acting_update(void)
{
	k_work_submit(&acting_work);
}

void gesture_acting_update(void)
{
	acting_update();
}

static void on_security(struct bt_conn *conn, bt_security_t level, enum bt_security_err err)
{
	acting_update();
}

static void on_disconnected(struct bt_conn *conn, uint8_t reason)
{
	acting_update();
}

BT_CONN_CB_DEFINE(gesture_conn_callbacks) = {
	.security_changed = on_security,
	.disconnected = on_disconnected,
};

/* A device's gesture settings go with its bond. */
static void bond_deleted(uint8_t id, const bt_addr_le_t *addr)
{
	struct gesture_peer *peer;

	k_mutex_lock(&peers_lock, K_FOREVER);
	peer = peer_find(addr);
	if (peer) {
		memset(peer, 0, sizeof(*peer));
		(void)peer_store(peer);
	}
	k_mutex_unlock(&peers_lock);
	acting_update();
}

static struct bt_conn_auth_info_cb auth_info = {
	.bond_deleted = bond_deleted,
};

/* A list the stack keeps: before Bluetooth is enabled, as any time. */
static int actions_init(void)
{
	return bt_conn_auth_info_cb_register(&auth_info);
}

SYS_INIT(actions_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);

bool gesture_action(const bt_addr_le_t *addr, uint8_t trigger, struct tap_action *action)
{
	const struct gesture_peer *peer;
	bool on = false;

	k_mutex_lock(&peers_lock, K_FOREVER);
	peer = peer_find(addr);
	if (peer && trigger < TRIGGERS && !(peer->off & BIT(trigger))) {
		*action = peer->actions[trigger];
		on = true;
	}
	k_mutex_unlock(&peers_lock);
	return on;
}

static int trigger_index(const char *name)
{
	for (int i = 0; i < TRIGGERS; i++) {
		if (triggers[i] && strcmp(name, triggers[i]) == 0) {
			return i;
		}
	}
	return -1;
}

const char *gesture_trigger_name(int trigger)
{
	return trigger >= 0 && trigger < TRIGGERS ? triggers[trigger] : NULL;
}

int gesture_trigger_index(const char *name)
{
	return trigger_index(name);
}

bool gesture_trigger_is_chip(int trigger)
{
	return trigger >= 0 && trigger < CHIP_TRIGGERS;
}

/* A gesture seen: its trigger carried out, should any device act on gestures. */
static void act(const char *name, const char *detail)
{
	char trigger[NAME_LEN + DETAIL_LEN];
	bool ways = false;
	int i;

	if (!atomic_get(&chip_acting) && !atomic_get(&stream_acting)) {
		return;
	}
	ARRAY_FOR_EACH(by_way, j) {
		ways |= strcmp(name, by_way[j]) == 0;
	}
	if (ways) {
		const char *comma;

		/* Roll and hold acts as it begins, not again as it ends. */
		if (!detail || (strcmp(name, "roll-hold") == 0 && !strstr(detail, "started"))) {
			return;
		}
		/* Its way: the detail's first word, "left, 12 deg". */
		comma = strchr(detail, ',');
		snprintf(trigger, sizeof(trigger), "%s-%.*s", name,
			 (int)(comma ? comma - detail : strlen(detail)), detail);
	} else {
		snprintf(trigger, sizeof(trigger), "%s", name);
	}
	i = trigger_index(trigger);
	if (i >= 0) {
		tap_gesture(i);
	}
}

/* ------------------------------------------ from the motion stream --- */

struct swing {
	int8_t axis;  /* YAW or PITCH */
	int8_t sign;  /* +1: left or up */
	float deg;    /* how far */
	float peak;   /* fastest, deg/s */
	uint32_t start_ms;
	uint32_t end_ms;
};

/* The sensor thread's only. */
static struct {
	atomic_val_t generation;
	float level[3];           /* up while the head was level */
	bool level_known;

	bool in_swing;
	struct swing cur;
	struct swing burst[SWINGS_MAX];
	int n;
	uint32_t moving_ms;       /* the last time the Cato turned faster than STILL_DPS */

	bool hold_pending;
	struct swing hold;

	bool flicked;             /* the last flick, for a double flick */
	struct swing flick;

	int8_t tilt;              /* the roll under way: +1 right, -1 left, 0 none */
	uint32_t tilt_ms;
	float tilt_peak;
	bool tilt_held;

	bool circling;            /* the turning's direction followed */
	float circle_phi;
	float circle_turn;
	uint32_t circle_ms;
	uint32_t slow_ms;
	uint32_t circled_ms;      /* when the last circle was seen, 0: none */

	/* The tuned values for this sample, and what follows from them. */
	float t_speed, t_end_speed, t_size, t_flick, t_circle, t_tilt, t_untilt;
	uint32_t t_pause, t_gap, t_double_flick, t_hold, t_roll;
} g;

/* The tuned values, read afresh for each sample. */
static void tune_read(void)
{
	uint16_t t[T_COUNT];
	k_spinlock_key_t key = k_spin_lock(&tune_lock);

	memcpy(t, tuned, sizeof(t));
	k_spin_unlock(&tune_lock, key);

	g.t_speed = t[T_SPEED];
	g.t_end_speed = MIN(20.0f, g.t_speed * 0.4f);
	g.t_size = t[T_SIZE];
	g.t_flick = t[T_FLICK];
	g.t_pause = t[T_PAUSE];
	g.t_gap = MAX(100, t[T_PAUSE] - 50);
	g.t_double_flick = t[T_PAUSE] + 300;
	g.t_hold = t[T_HOLD];
	g.t_circle = t[T_CIRCLE];
	g.t_tilt = t[T_TILT];
	g.t_untilt = t[T_TILT] * 0.55f;
	g.t_roll = t[T_ROLL];
}

static float dot3(const float a[3], const float b[3])
{
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

static void cross3(const float a[3], const float b[3], float out[3])
{
	out[0] = a[1] * b[2] - a[2] * b[1];
	out[1] = a[2] * b[0] - a[0] * b[2];
	out[2] = a[0] * b[1] - a[1] * b[0];
}

static const char *direction(int8_t axis, int8_t sign)
{
	return axis == YAW ? (sign > 0 ? "left" : "right") : (sign > 0 ? "up" : "down");
}

/* A flick (count 1) or two (2): s its first swing, end_ms when it came back. */
static void flick_found(const struct swing *s, int count, float peak, uint32_t end_ms)
{
	char detail[DETAIL_LEN];

	if (count == 1 && g.flicked && g.flick.axis == s->axis && g.flick.sign == s->sign &&
	    s->start_ms - g.flick.end_ms <= g.t_double_flick) {
		count = 2;
	}
	snprintf(detail, sizeof(detail), "%s, %d deg, peak %d deg/s", direction(s->axis, s->sign),
		 (int)s->deg, (int)peak);
	event_add(count == 2 ? "double-flick" : "flick", detail);
	/* A third flick starts a new pair. */
	g.flicked = count == 1;
	g.flick = *s;
	g.flick.end_ms = end_ms;
}

/* The burst is over: what was it? */
static void burst_name(void)
{
	const struct swing *s = g.burst;
	int n = g.n;
	char detail[DETAIL_LEN];
	float pos = 0.0f, most = 0.0f, least = 0.0f, largest = 0.0f, peak = 0.0f;
	bool one_axis = true;
	bool fast = true;

	g.n = 0;
	if (n == 0) {
		return;
	}
	for (int i = 0; i < n; i++) {
		one_axis &= s[i].axis == s[0].axis;
		pos += s[i].sign * s[i].deg;
		most = MAX(most, pos);
		least = MIN(least, pos);
		largest = MAX(largest, s[i].deg);
		peak = MAX(peak, s[i].peak);
		fast &= s[i].end_ms - s[i].start_ms <= FLICK_SWING_MS;
	}
	fast &= s[0].peak >= g.t_flick;

	if (!one_axis) {
		snprintf(detail, sizeof(detail), "%d swings, yaw and pitch mixed", n);
		event_add("other", detail);
		return;
	}
	if (n == 1) {
		/* Look and hold, if it stays still now. */
		g.hold_pending = true;
		g.hold = s[0];
		return;
	}

	bool both_sides = most > CROSS_FRACTION * largest && -least > CROSS_FRACTION * largest;
	int8_t axis = s[0].axis;

	if (!both_sides && fast && (n == 2 || n == 4)) {
		flick_found(&s[0], n / 2, peak, s[n - 1].end_ms);
		return;
	}
	if (axis == YAW && both_sides && n >= 3) {
		snprintf(detail, sizeof(detail), "%d swings, %d deg, peak %d deg/s", n, (int)largest,
			 (int)peak);
		event_add("shake", detail);
		return;
	}
	if (axis == PITCH && n >= 2) {
		snprintf(detail, sizeof(detail), "%d swings, %d deg, peak %d deg/s", n, (int)largest,
			 (int)peak);
		event_add(n >= 4 ? "double-nod" : "nod", detail);
		return;
	}
	snprintf(detail, sizeof(detail), "%s, %d swings, %d deg, peak %d deg/s",
		 axis == YAW ? "yaw" : "pitch", n, (int)largest, (int)peak);
	event_add("other", detail);
}

static void swing_end(uint32_t now)
{
	g.in_swing = false;
	g.cur.end_ms = now;
	if (g.cur.deg < g.t_size) {
		return;
	}
	if (g.n == SWINGS_MAX) {
		burst_name();
	}
	g.burst[g.n++] = g.cur;
}

static void swing_start(int8_t axis, float rate, float dt, uint32_t now)
{
	if (g.n > 0 && now - g.burst[g.n - 1].end_ms > g.t_gap) {
		burst_name();
	}
	g.hold_pending = false;
	g.in_swing = true;
	g.cur = (struct swing){
		.axis = axis, .sign = rate > 0 ? 1 : -1, .deg = fabsf(rate) * dt,
		.peak = fabsf(rate), .start_ms = now,
	};
}

static void swings_update(const float rate[2], float dt, uint32_t now)
{
	if (g.in_swing) {
		float v = rate[g.cur.axis];
		bool reversed = fabsf(v) > g.t_speed && (v > 0) != (g.cur.sign > 0);

		if (!reversed && fabsf(v) > g.t_end_speed) {
			g.cur.deg += fabsf(v) * dt;
			g.cur.peak = MAX(g.cur.peak, fabsf(v));
			return;
		}
		int8_t axis = g.cur.axis;

		swing_end(now);
		if (reversed) {
			swing_start(axis, v, dt, now);
		}
		return;
	}

	for (int8_t axis = YAW; axis <= PITCH; axis++) {
		float v = fabsf(rate[axis]);

		if (v > g.t_speed && v > SWING_DOMINANCE * fabsf(rate[1 - axis])) {
			swing_start(axis, rate[axis], dt, now);
			return;
		}
	}
	if (g.n > 0 && now - g.burst[g.n - 1].end_ms >= g.t_pause) {
		burst_name();
	}
}

static void hold_update(uint32_t now)
{
	char detail[DETAIL_LEN];

	if (!g.hold_pending) {
		return;
	}
	if (g.moving_ms > g.hold.end_ms + HOLD_GRACE_MS) {
		g.hold_pending = false;
		return;
	}
	if (now - g.hold.end_ms >= g.t_hold) {
		g.hold_pending = false;
		snprintf(detail, sizeof(detail), "%s, %d deg", direction(g.hold.axis, g.hold.sign),
			 (int)g.hold.deg);
		event_add("look-hold", detail);
	}
}

static void roll_update(float roll_deg, uint32_t now)
{
	char detail[DETAIL_LEN];
	const char *side = roll_deg > 0 ? "right" : "left";

	if (g.tilt == 0) {
		if (fabsf(roll_deg) > g.t_tilt) {
			g.tilt = roll_deg > 0 ? 1 : -1;
			g.tilt_ms = now;
			g.tilt_peak = fabsf(roll_deg);
			g.tilt_held = false;
		}
		return;
	}
	side = g.tilt > 0 ? "right" : "left";
	g.tilt_peak = MAX(g.tilt_peak, fabsf(roll_deg));
	if (!g.tilt_held && now - g.tilt_ms >= g.t_roll) {
		g.tilt_held = true;
		snprintf(detail, sizeof(detail), "%s, started", side);
		event_add("roll-hold", detail);
	}
	if (fabsf(roll_deg) < g.t_untilt || (roll_deg > 0) != (g.tilt > 0)) {
		if (g.tilt_held) {
			snprintf(detail, sizeof(detail), "%s, ended after %u.%u s, %d deg", side,
				 (now - g.tilt_ms) / 1000, (now - g.tilt_ms) / 100 % 10,
				 (int)g.tilt_peak);
			event_add("roll-hold", detail);
		} else {
			snprintf(detail, sizeof(detail), "%s, %d deg", side, (int)g.tilt_peak);
			event_add("head-tilt", detail);
		}
		g.tilt = 0;
	}
}

static void circle_update(const float rate[2], uint32_t now)
{
	/* On the screen: right and up. */
	float x = -rate[YAW];
	float y = rate[PITCH];
	char detail[DETAIL_LEN];

	if (x * x + y * y < g.t_circle * g.t_circle) {
		/* Slow: where it points now is no guide, as a turn back flips it. */
		g.circling = false;
		if (g.slow_ms == 0) {
			g.slow_ms = now;
		} else if (now - g.slow_ms > CIRCLE_PAUSE_MS) {
			g.circle_turn = 0.0f;
		}
		return;
	}
	g.slow_ms = 0;

	float phi = atan2f(y, x);

	if (!g.circling) {
		g.circling = true;
		if (g.circle_turn == 0.0f) {
			g.circle_ms = now;
		}
	} else {
		float d = phi - g.circle_phi;

		if (d > PI_F) {
			d -= 2.0f * PI_F;
		} else if (d < -PI_F) {
			d += 2.0f * PI_F;
		}
		g.circle_turn += d;
	}
	g.circle_phi = phi;

	if (now - g.circle_ms > CIRCLE_MAX_MS) {
		g.circle_turn = 0.0f;
		g.circle_ms = now;
	}
	if (fabsf(g.circle_turn) >= CIRCLE_TURN) {
		snprintf(detail, sizeof(detail), "%s, %u.%u s",
			 g.circle_turn > 0 ? "anticlockwise" : "clockwise",
			 (now - g.circle_ms) / 1000, (now - g.circle_ms) / 100 % 10);
		event_add("circle", detail);
		g.circle_turn = 0.0f;
		g.circle_ms = now;
		/* Its swings were the circle's, and so are the next few. */
		g.n = 0;
		g.in_swing = false;
		g.hold_pending = false;
		g.circled_ms = now;
	}
}

void gesture_sample(const float turn_dps[3], const float up[3], int8_t forward, float dt,
		    uint32_t now)
{
	atomic_val_t gen = atomic_get(&generation);
	float f[3] = { 0.0f, 0.0f, 0.0f };
	float right[3];
	float r0[3];
	float rate[2];
	float tilt;

	if (g.generation != gen) {
		memset(&g, 0, sizeof(g));
		g.generation = gen;
	}
	tune_read();
	if (forward == 0 || abs(forward) > 3) {
		return;
	}
	f[abs(forward) - 1] = forward < 0 ? -1.0f : 1.0f;
	cross3(f, up, right);
	tilt = sqrtf(dot3(right, right));
	if (tilt < FORWARD_MIN_TILT) {
		return;
	}
	for (int i = 0; i < 3; i++) {
		right[i] /= tilt;
	}

	rate[YAW] = dot3(turn_dps, up);
	rate[PITCH] = dot3(turn_dps, right);
	if (sqrtf(dot3(turn_dps, turn_dps)) > STILL_DPS) {
		g.moving_ms = now;
	}

	/* Roll: up against the level, across the level's right. */
	if (!g.level_known) {
		memcpy(g.level, up, sizeof(g.level));
		g.level_known = true;
	}
	cross3(f, g.level, r0);
	float r0_len = sqrtf(dot3(r0, r0));
	float roll_deg = 0.0f;

	if (r0_len > FORWARD_MIN_TILT) {
		for (int i = 0; i < 3; i++) {
			r0[i] /= r0_len;
		}
		roll_deg = atan2f(-dot3(up, r0), dot3(up, g.level)) * DEG_PER_RAD;
	}
	/* The level follows the head, slowly, while it is near level and still. */
	if (fabsf(roll_deg) < LEVEL_DEG && now - g.moving_ms > g.t_hold) {
		float len;

		for (int i = 0; i < 3; i++) {
			g.level[i] += (up[i] - g.level[i]) * LEVEL_FOLLOW_PER_S * dt;
		}
		len = sqrtf(dot3(g.level, g.level));
		for (int i = 0; i < 3; i++) {
			g.level[i] /= len;
		}
	}
	roll_update(roll_deg, now);
	circle_update(rate, now);
	if (g.circled_ms != 0 && now - g.circled_ms < CIRCLE_AFTER_MS) {
		g.in_swing = false;
		return;
	}
	g.circled_ms = 0;
	swings_update(rate, dt, now);
	hold_update(now);
}

/* ----------------------------------------------------------- the shell --- */

/* "tune speed 50 size 8 ...": every value, in tune_id order. */
static void print_tune(const struct shell *sh)
{
	uint16_t t[T_COUNT];
	char line[160];
	size_t len = 0;
	k_spinlock_key_t key = k_spin_lock(&tune_lock);

	memcpy(t, tuned, sizeof(t));
	k_spin_unlock(&tune_lock, key);
	len = snprintf(line, sizeof(line), "tune");
	for (int i = 0; i < T_COUNT && len < sizeof(line); i++) {
		if (tunes[i].name) {
			len += snprintf(&line[len], sizeof(line) - len, " %s %u", tunes[i].name, t[i]);
		}
	}
	shell_print(sh, "%s", line);
}

static int cmd_gesture(const struct shell *sh, size_t argc, char **argv)
{
	struct event copy[LOG_LEN];
	uint32_t now = k_uptime_get_32();
	int64_t left = 0;
	uint16_t steps = 0;
	bool have_steps;
	k_spinlock_key_t key;

	k_mutex_lock(&watch_lock, K_FOREVER);
	if (atomic_get(&watching)) {
		left = MAX(0, (watch_until - k_uptime_get() + 999) / 1000);
	}
	k_mutex_unlock(&watch_lock);
	have_steps = left > 0 && imu_step_count(&steps) == 0;

	key = k_spin_lock(&log_lock);
	memcpy(copy, events, sizeof(copy));
	k_spin_unlock(&log_lock, key);

	if (left > 0) {
		shell_print(sh, "gesture watch %d s, forward %s, steps %s%u", (int)left,
			    hid_gesture_forward_name(), have_steps ? "" : "-",
			    have_steps ? steps : 0);
	} else {
		shell_print(sh, "gesture watch off, forward %s", hid_gesture_forward_name());
	}
	print_tune(sh);
	/* Oldest first. */
	uint32_t first = UINT32_MAX;

	ARRAY_FOR_EACH(copy, j) {
		if (copy[j].seq != 0) {
			first = MIN(first, copy[j].seq);
		}
	}
	for (uint32_t seq = first; first != UINT32_MAX && seq < first + LOG_LEN; seq++) {
		const struct event *e = &copy[seq % LOG_LEN];

		if (e->seq != seq) {
			continue;
		}
		shell_print(sh, "%u %u %s%s%s", e->seq, now - e->at_ms, e->name,
			    e->detail[0] ? " " : "", e->detail);
	}
	return 0;
}

static int cmd_gesture_watch(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;
	unsigned long seconds = shell_strtoul(argv[1], 10, &err);

	if (err || seconds > WATCH_MAX_S) {
		shell_error(sh, "Give the seconds, 0 (stop) to %d", WATCH_MAX_S);
		return -EINVAL;
	}
	watch(seconds);
	return 0;
}

static int cmd_gesture_set(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;
	unsigned long value = shell_strtoul(argv[2], 10, &err);

	for (int i = 0; i < T_COUNT; i++) {
		if (!tunes[i].name || strcmp(argv[1], tunes[i].name) != 0) {
			continue;
		}
		if (err || value < tunes[i].min || value > tunes[i].max) {
			shell_error(sh, "Give %s from %u to %u", tunes[i].name, tunes[i].min,
				    tunes[i].max);
			return -EINVAL;
		}
		k_spinlock_key_t key = k_spin_lock(&tune_lock);

		tuned[i] = value;
		k_spin_unlock(&tune_lock, key);
		tune_chip();
		err = tune_save();
		if (err) {
			shell_error(sh, "Not saved (err %d)", err);
			return err;
		}
		print_tune(sh);
		return 0;
	}
	shell_error(sh, "No such value: speed, size, flick, pause, hold, circle, tilt, roll, "
			"fall, falltime or steps");
	return -EINVAL;
}

static int cmd_gesture_defaults(const struct shell *sh, size_t argc, char **argv)
{
	int err;

	tune_defaults();
	tune_chip();
	err = settings_delete("gesture/tune");
	if (err) {
		shell_error(sh, "Not saved (err %d)", err);
		return err;
	}
	print_tune(sh);
	return 0;
}

static int cmd_gesture_clear(const struct shell *sh, size_t argc, char **argv)
{
	log_clear();
	shell_print(sh, "Cleared");
	return 0;
}

/* ------------------------------------------------- the shell: actions --- */

struct acts_listing {
	const struct shell *sh;
	int index;
};

/* peers_lock held (the line is built in place). */
static void list_bond(const struct bt_bond_info *info, void *data)
{
	static char line[48 + TRIGGERS * 48];
	struct acts_listing *listing = data;
	const struct gesture_peer *peer = peer_find(&info->addr);
	char addr[BT_ADDR_LE_STR_LEN];
	size_t len;

	listing->index++;
	bt_addr_le_to_str(&info->addr, addr, sizeof(addr));
	len = snprintf(line, sizeof(line), "%d  %s", listing->index, addr);
	for (int i = 0; peer && i < TRIGGERS && len < sizeof(line); i++) {
		bool off = peer->off & BIT(i);
		char text[40];

		if (!triggers[i] || (peer->actions[i].kind == 0 && off)) {
			continue; /* as it starts */
		}
		tap_action_print(text, sizeof(text), &peer->actions[i]);
		len += snprintf(&line[len], sizeof(line) - len, "  %s%s=%s", off ? "-" : "",
				triggers[i], text);
	}
	shell_print(listing->sh, "%s", line);
}

/*
 * "gesture acts": each paired device and the actions it has, as "tap" lists
 * them, "-" before those switched off; one that is off with no action, as all
 * start, is left out:
 *   1  80:A9:97:09:B1:31 (public)  nod=click:left  -flick-left=keys:00:50
 * MyCato's Gestures and Movement tabs read it (gestures.js, parseActs()).
 */
static int cmd_gesture_acts(const struct shell *sh, size_t argc, char **argv)
{
	struct acts_listing listing = { .sh = sh };

	k_mutex_lock(&peers_lock, K_FOREVER);
	bt_foreach_bond(BT_ID_DEFAULT, list_bond, &listing);
	k_mutex_unlock(&peers_lock);
	return 0;
}

/* peers_lock held: the bond's settings, made if need be, every gesture off. */
static struct gesture_peer *peer_for_bond(const struct shell *sh, const char *number)
{
	struct gesture_peer *peer;
	bt_addr_le_t addr;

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
			free->used = USED;
			free->off = ALL_OFF;
			return free;
		}
	}
	shell_error(sh, "No room for another device's gesture settings");
	return NULL;
}

static void print_triggers(const struct shell *sh)
{
	const char *between = "";

	for (int i = 0; i < TRIGGERS; i++) {
		if (triggers[i]) {
			shell_fprintf(sh, SHELL_NORMAL, "%s%s", between, triggers[i]);
			between = " ";
		}
	}
	shell_fprintf(sh, SHELL_NORMAL, "\n");
}

/* gesture act <bond> <gesture> <action> (the action as "tap set" takes it) */
static int cmd_gesture_act(const struct shell *sh, size_t argc, char **argv)
{
	int trigger = trigger_index(argv[2]);
	struct tap_action action;
	struct gesture_peer *peer;
	int err;

	if (trigger < 0) {
		shell_error(sh, "No such gesture: %s. They are:", argv[2]);
		print_triggers(sh);
		return -EINVAL;
	}
	if (tap_action_parse(argc - 3, argv + 3, &action) != 0) {
		shell_error(sh, "Not an action: %s %s", argv[3], argc > 4 ? argv[4] : "");
		return -EINVAL;
	}
	k_mutex_lock(&peers_lock, K_FOREVER);
	peer = peer_for_bond(sh, argv[1]);
	if (peer) {
		peer->actions[trigger] = action;
		err = peer_store(peer);
		if (err) {
			shell_error(sh, "Applied, but not saved (err %d)", err);
		}
	} else {
		err = -ENOENT;
	}
	k_mutex_unlock(&peers_lock);
	control_changed(CHANGED_GESTURE);
	acting_update();
	return err;
}

static int set_on(const struct shell *sh, size_t argc, char **argv, bool on)
{
	uint32_t bits = trigger_bits(argv[2]);
	struct gesture_peer *peer;
	int err = -ENOENT;

	if (!bits) {
		shell_error(sh, "No such gesture: %s. They are:", argv[2]);
		print_triggers(sh);
		return -EINVAL;
	}
	k_mutex_lock(&peers_lock, K_FOREVER);
	peer = peer_for_bond(sh, argv[1]);
	if (peer) {
		peer->off = on ? peer->off & ~bits : peer->off | bits;
		err = peer_store(peer);
		if (err) {
			shell_error(sh, "Applied, but not saved (err %d)", err);
		}
	}
	k_mutex_unlock(&peers_lock);
	control_changed(CHANGED_GESTURE);
	acting_update();
	return err;
}

static int cmd_gesture_on(const struct shell *sh, size_t argc, char **argv)
{
	return set_on(sh, argc, argv, true);
}

static int cmd_gesture_off(const struct shell *sh, size_t argc, char **argv)
{
	return set_on(sh, argc, argv, false);
}

static int cmd_gesture_triggers(const struct shell *sh, size_t argc, char **argv)
{
	print_triggers(sh);
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(gesture_cmds,
	SHELL_CMD_ARG(watch, NULL, "<s>  Look for gestures this long (0: stop), up to 600",
		      cmd_gesture_watch, 2, 0),
	SHELL_CMD(clear, NULL, "Forget the gestures seen", cmd_gesture_clear),
	SHELL_CMD_ARG(set, NULL, "<name> <value>  Tune: speed, size, flick, pause, hold, circle, "
		      "tilt, roll (deg/s, deg, ms), fall (mg), falltime (ms), steps (1 to 9)",
		      cmd_gesture_set, 3, 0),
	SHELL_CMD(defaults, NULL, "Every tuned value back to its default", cmd_gesture_defaults),
	SHELL_CMD(acts, NULL, "Each paired device's gesture actions; \"-\" before those off",
		  cmd_gesture_acts),
	SHELL_CMD_ARG(act, NULL, "<bond> <gesture> <action>  What a gesture does for a paired "
		      "device: the action as \"tap set\" takes it (none, click left, keys 00 28...)",
		      cmd_gesture_act, 4, 7),
	SHELL_CMD_ARG(on, NULL, "<bond> <gesture>  Switch a gesture's action on for a paired "
		      "device: a way (flick-left) or every way (flick)", cmd_gesture_on, 3, 0),
	SHELL_CMD_ARG(off, NULL, "<bond> <gesture>  Switch it off, its action kept",
		      cmd_gesture_off, 3, 0),
	SHELL_CMD(triggers, NULL, "The gestures \"gesture act\" takes", cmd_gesture_triggers),
	SHELL_SUBCMD_SET_END);

SHELL_CMD_REGISTER(gesture, &gesture_cmds,
		   "Gestures seen while watching: number, ms ago, name, detail", cmd_gesture);
