/*
 * SPDX-License-Identifier: MIT
 *
 * Gestures, recognised while MyCato's Gestures tab tries them out ("gesture
 * watch"). Nothing acts on them yet: each is logged, the last LOG_LEN kept
 * ("gesture"), and MyCato is told (CHANGED_GESTURE).
 *
 * Two kinds:
 *
 * - Detected by the IMU chip (imu.c, imu_gestures_set()): double tap, free fall,
 *   tilt, significant motion and steps, reported here by gesture_chip_event().
 * - From the motion stream (hid.c's sensor thread, gesture_sample()), in the
 *   frame the air mouse uses: up from gravity, forward as set for the pointer
 *   ("hid air forward"), right across them. Turning about up is yaw (left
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
 * The thresholds can be tuned ("gesture set", the Gestures tab's
 * Sensitivity), and are kept under "gesture/tune"; the chip's go to imu.c
 * (imu_gestures_tune()).
 */

#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/logging/log.h>
#include <math.h>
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
 * roll angle and time, and the chip's double tap, free fall level and time.
 */
enum tune_id {
	T_SPEED, T_SIZE, T_FLICK, T_PAUSE, T_HOLD, T_CIRCLE, T_TILT, T_ROLL,
	T_DOUBLE_TAP, T_FALL, T_FALL_TIME, T_COUNT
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
	[T_DOUBLE_TAP] = { "doubletap", 460, 80, 1100 }, /* ms: the second tap within */
	[T_FALL] = { "fall", 312, 156, 500 },        /* mg: free fall below this */
	[T_FALL_TIME] = { "falltime", 120, 20, 150 }, /* ms: for this long */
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
	(void)imu_gestures_tune(t[T_DOUBLE_TAP], t[T_FALL], t[T_FALL_TIME]);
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

/* "gesture/tune": the values in tune_id order; a shorter one leaves the rest as they are. */
static int gesture_settings_set(const char *name, size_t len, settings_read_cb read_cb,
				void *cb_arg)
{
	uint16_t t[T_COUNT];
	ssize_t rc;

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
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(gesture, "gesture", NULL, gesture_settings_set,
			       gesture_settings_commit, NULL);

/* ----------------------------------------------------------- the watch --- */

static atomic_t watching;
static atomic_t generation; /* one more for each watch begun */
static int64_t watch_until; /* watch_lock */
static K_MUTEX_DEFINE(watch_lock);

static void watch_end(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(watch_work, watch_end);

static void watch_end(struct k_work *work)
{
	k_mutex_lock(&watch_lock, K_FOREVER);
	if (atomic_get(&watching) && k_uptime_get() >= watch_until) {
		atomic_set(&watching, false);
		(void)imu_gestures_set(false);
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
			(void)imu_gestures_set(false);
		}
	} else {
		watch_until = k_uptime_get() + seconds * 1000LL;
		if (!atomic_get(&watching)) {
			atomic_inc(&generation);
			atomic_set(&watching, true);
			(void)imu_gestures_set(true);
		}
		k_work_reschedule(&watch_work, K_SECONDS(seconds));
	}
	k_mutex_unlock(&watch_lock);
}

bool gesture_watching(void)
{
	return atomic_get(&watching);
}

void gesture_chip_event(const char *name, const char *detail)
{
	if (atomic_get(&watching)) {
		event_add(name, detail);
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
		len += snprintf(&line[len], sizeof(line) - len, " %s %u", tunes[i].name, t[i]);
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
		if (strcmp(argv[1], tunes[i].name) != 0) {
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
			"doubletap, fall or falltime");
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

SHELL_STATIC_SUBCMD_SET_CREATE(gesture_cmds,
	SHELL_CMD_ARG(watch, NULL, "<s>  Look for gestures this long (0: stop), up to 600",
		      cmd_gesture_watch, 2, 0),
	SHELL_CMD(clear, NULL, "Forget the gestures seen", cmd_gesture_clear),
	SHELL_CMD_ARG(set, NULL, "<name> <value>  Tune: speed, size, flick, pause, hold, circle, "
		      "tilt, roll (deg/s, deg, ms), doubletap (ms), fall (mg), falltime (ms)",
		      cmd_gesture_set, 3, 0),
	SHELL_CMD(defaults, NULL, "Every tuned value back to its default", cmd_gesture_defaults),
	SHELL_SUBCMD_SET_END);

SHELL_CMD_REGISTER(gesture, &gesture_cmds,
		   "Gestures seen while watching: number, ms ago, name, detail", cmd_gesture);
