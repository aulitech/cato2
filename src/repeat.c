/*
 * SPDX-License-Identifier: MIT
 *
 * Auto-repeat: a key pressed again and again for as long as it is wanted,
 * faster and faster. This works out when to press and when to let go; what is
 * pressed, and where, is up to who uses it (tv.c: any key or consumer control
 * of the TV remote).
 *
 * How fast is a curve: so many presses a second at first, so many at the end,
 * and how long it takes from the one to the other, evenly. The end may be the
 * slower one. There is a curve for each kind of key, kept under
 * "app/repeat/<name>" once it is changed:
 *
 *   repeat                                  the curves
 *   repeat set <name> <from> <to> <ms>      change one: presses a second, in
 *                                           tenths at most, and the time
 *   repeat defaults                         all as they came
 *
 * A struct repeat has no lock and no timer: its user has both, and calls
 * repeat_wait() to learn what is due, does it, and says so with repeat_done().
 * A press that could not be sent is simply not said to be done, and stays due.
 */

#include <stdlib.h>
#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>

#include "app.h"

#define RATE_MIN     5     /* tenths of a press a second */
#define RATE_MAX     200
#define RAMP_MAX_MS  30000
#define PRESS_MS     40    /* how long each press lasts, or half the time to the next */
#define UP_MIN_MS    10    /* let go at least this long before the next */

#define ARROWS  { 30, 100, 5000 }
#define VOLUME  { 25, 50, 3000 }
#define CHANNEL { 25, 50, 3000 }

static const struct {
	const char *name;
	struct repeat_curve curve; /* as it comes */
} kinds[REPEAT_KINDS] = {
	[REPEAT_ARROWS] = { "arrows", ARROWS },
	[REPEAT_VOLUME] = { "volume", VOLUME },
	[REPEAT_CHANNEL] = { "channel", CHANNEL },
};

static K_MUTEX_DEFINE(lock); /* curves */
static struct repeat_curve curves[REPEAT_KINDS] = {
	[REPEAT_ARROWS] = ARROWS,
	[REPEAT_VOLUME] = VOLUME,
	[REPEAT_CHANNEL] = CHANNEL,
};

/* ------------------------------------------------------------ the timing --- */

/* From one press to the next, in ms, this long after repeating began. */
static int32_t gap_ms(const struct repeat_curve *curve, int64_t t)
{
	int32_t rate = curve->to;

	if (t < curve->ramp_ms) {
		rate = curve->from + ((int32_t)curve->to - curve->from) * (int32_t)MAX(t, 0) /
				     curve->ramp_ms;
	}
	return 10000 / rate;
}

void repeat_begin(struct repeat *r, const struct repeat_curve *curve, uint32_t delay_ms,
		  uint32_t most, int64_t now)
{
	*r = (struct repeat){ .curve = *curve, .delay_ms = delay_ms, .most = most, .due = now,
			      .ramp_from = now + delay_ms };
}

int32_t repeat_wait(const struct repeat *r, int64_t now, bool *down)
{
	if (!r->down && r->most != 0 && r->count >= r->most) {
		return REPEAT_OVER;
	}
	*down = !r->down;
	return (int32_t)CLAMP(r->due - now, 0, INT32_MAX);
}

void repeat_done(struct repeat *r, int64_t now)
{
	int32_t gap;

	if (r->down) {
		r->down = false;
		r->due = MAX(r->next, now + UP_MIN_MS);
		return;
	}
	r->down = true;
	r->count++;
	gap = r->count == 1 && r->delay_ms != 0 ? r->delay_ms
						: gap_ms(&r->curve, now - r->ramp_from);
	/* From when it was due, so that small delays do not add up; those missed are not made up for. */
	r->next = r->due + gap > now ? r->due + gap : now + gap;
	r->due = now + MIN(PRESS_MS, gap / 2);
}

/* ------------------------------------------------------------ the curves --- */

bool repeat_kind(const char *name, enum repeat_kind *kind)
{
	for (size_t i = 0; i < ARRAY_SIZE(kinds); i++) {
		if (strcmp(name, kinds[i].name) == 0) {
			*kind = i;
			return true;
		}
	}
	return false;
}

struct repeat_curve repeat_curve(enum repeat_kind kind)
{
	struct repeat_curve curve;

	k_mutex_lock(&lock, K_FOREVER);
	curve = curves[kind];
	k_mutex_unlock(&lock);
	return curve;
}

static bool curve_ok(const struct repeat_curve *curve)
{
	return curve->from >= RATE_MIN && curve->from <= RATE_MAX && curve->to >= RATE_MIN &&
	       curve->to <= RATE_MAX && curve->ramp_ms <= RAMP_MAX_MS;
}

static int repeat_settings_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	struct repeat_curve loaded;
	enum repeat_kind kind;
	ssize_t rc;

	if (!repeat_kind(name, &kind)) {
		return -ENOENT;
	}
	if (len != sizeof(loaded)) {
		return 0; /* not as saved */
	}
	rc = read_cb(cb_arg, &loaded, sizeof(loaded));
	if (rc < 0) {
		return rc;
	}
	if (rc == sizeof(loaded) && curve_ok(&loaded)) {
		k_mutex_lock(&lock, K_FOREVER);
		curves[kind] = loaded;
		k_mutex_unlock(&lock);
	}
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(repeat, "app/repeat", NULL, repeat_settings_set, NULL, NULL);

/* lock held, so that what is kept is what is in use when both consoles change it. */
static int curve_store(enum repeat_kind kind)
{
	char key[sizeof("app/repeat/") + 8];

	snprintk(key, sizeof(key), "app/repeat/%s", kinds[kind].name);
	if (memcmp(&curves[kind], &kinds[kind].curve, sizeof(curves[kind])) == 0) {
		return settings_delete(key);
	}
	return settings_save_one(key, &curves[kind], sizeof(curves[kind]));
}

/* "2", "2.5": tenths, or -1 if not such a number (one decimal at most). */
static int tenths(const char *text)
{
	char *end;
	long whole;

	if (*text < '0' || *text > '9') {
		return -1;
	}
	whole = strtol(text, &end, 10);
	if (whole > RATE_MAX) {
		return -1;
	}
	if (*end == '\0') {
		return whole * 10;
	}
	return end[0] == '.' && end[1] >= '0' && end[1] <= '9' && end[2] == '\0'
		       ? whole * 10 + (end[1] - '0') : -1;
}

static int cmd_repeat(const struct shell *sh, size_t argc, char **argv)
{
	for (size_t i = 0; i < ARRAY_SIZE(kinds); i++) {
		struct repeat_curve curve = repeat_curve(i);

		shell_print(sh, "%s %u.%u %u.%u %u", kinds[i].name, curve.from / 10, curve.from % 10,
			    curve.to / 10, curve.to % 10, curve.ramp_ms);
	}
	return 0;
}

static int cmd_repeat_set(const struct shell *sh, size_t argc, char **argv)
{
	struct repeat_curve curve;
	enum repeat_kind kind;
	int from = tenths(argv[2]);
	int to = tenths(argv[3]);
	int err = 0;
	unsigned long ramp_ms = shell_strtoul(argv[4], 10, &err);

	if (!repeat_kind(argv[1], &kind)) {
		shell_error(sh, "Give arrows, volume or channel");
		return -EINVAL;
	}
	if (err || ramp_ms > RAMP_MAX_MS || from < RATE_MIN || from > RATE_MAX || to < RATE_MIN ||
	    to > RATE_MAX) {
		shell_error(sh, "Give 0.5 to %d presses a second, first and last, and 0 to %d ms from "
			    "the one to the other", RATE_MAX / 10, RAMP_MAX_MS);
		return -EINVAL;
	}
	curve = (struct repeat_curve){ .from = from, .to = to, .ramp_ms = ramp_ms };
	k_mutex_lock(&lock, K_FOREVER);
	curves[kind] = curve;
	err = curve_store(kind);
	k_mutex_unlock(&lock);
	control_changed(CHANGED_TV);
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	return err;
}

static int cmd_repeat_defaults(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;

	k_mutex_lock(&lock, K_FOREVER);
	for (size_t i = 0; i < ARRAY_SIZE(kinds); i++) {
		int one;

		curves[i] = kinds[i].curve;
		one = curve_store(i);
		err = err ? err : one;
	}
	k_mutex_unlock(&lock);
	control_changed(CHANGED_TV);
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	return err;
}

SHELL_STATIC_SUBCMD_SET_CREATE(repeat_cmds,
	SHELL_CMD_ARG(set, NULL, "<arrows|volume|channel> <from> <to> <ms>  Presses a second at "
		      "first and at the end, 0.5 to 20, and the time from the one to the other",
		      cmd_repeat_set, 5, 0),
	SHELL_CMD_ARG(defaults, NULL, "All as they came", cmd_repeat_defaults, 1, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_ARG_REGISTER(repeat, &repeat_cmds, "How fast keys repeat: presses a second at first, at "
		       "the end, and the ms between", cmd_repeat, 1, 0);
