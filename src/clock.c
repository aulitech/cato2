/*
 * SPDX-License-Identifier: MIT
 *
 * The date and time (firmware 0.24.1). The Cato has no clock of its own that
 * runs without power, and most devices it is paired with do not offer theirs
 * (a Mac and a Samsung TV, asked over their paired connections, had no Current
 * Time Service). So MyCato says what time it is each time it connects ("clock
 * set"), and the Cato counts on from there until it restarts.
 *
 * Kept as the time at which the Cato started, in whole seconds, in one word:
 * clock_now() is read as the Cato crashes (crash.c), where no lock may be waited
 * for.
 */

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

#include <zephyr/kernel.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/atomic.h>

#include "app.h"

#define CLOCK_MIN  1767225600u /* 2026-01-01: before this firmware, so not a real time */
#define CLOCK_MAX  4102444800u /* 2100-01-01 */
#define OFFSET_MAX (14 * 60)   /* the time zones there are: UTC-12 to UTC+14 */

static atomic_t started;       /* seconds since 1970, UTC, when the Cato started; 0: not set */
static atomic_t offset_min;    /* local time's minutes ahead of UTC */
static atomic_t set_at_s;      /* seconds after starting, when it was last set */

static uint32_t uptime_s(void)
{
	return (uint32_t)(k_uptime_get() / 1000);
}

uint32_t clock_now(void)
{
	uint32_t from = (uint32_t)atomic_get(&started);

	return from ? from + uptime_s() : 0;
}

void clock_text(uint32_t when, char *text, size_t size)
{
	time_t at = when;
	struct tm tm;

	gmtime_r(&at, &tm);
	snprintf(text, size, "%04d-%02d-%02d %02d:%02d:%02d", tm.tm_year + 1900, tm.tm_mon + 1,
		 tm.tm_mday, tm.tm_hour, tm.tm_min, tm.tm_sec);
}

/* "clock": 2026-12-26 04:31:07 UTC-05:00, set 12 s ago */
static int cmd_clock(const struct shell *sh, size_t argc, char **argv)
{
	const uint32_t now = clock_now();
	const int offset = (int)atomic_get(&offset_min);
	char text[CLOCK_TEXT_SIZE];

	if (now == 0) {
		shell_print(sh, "clock not set: MyCato sets it when it connects");
		return 0;
	}
	clock_text(now + offset * 60, text, sizeof(text));
	shell_print(sh, "%s UTC%c%02d:%02d, set %u s ago", text, offset < 0 ? '-' : '+',
		    abs(offset) / 60, abs(offset) % 60, uptime_s() - (uint32_t)atomic_get(&set_at_s));
	return 0;
}

static int cmd_clock_set(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;
	const unsigned long when = shell_strtoul(argv[1], 10, &err);
	const long offset = argc > 2 ? shell_strtol(argv[2], 10, &err) : 0;

	if (err || when < CLOCK_MIN || when >= CLOCK_MAX || offset < -OFFSET_MAX || offset > OFFSET_MAX) {
		shell_error(sh, "Give the seconds since 1970 (UTC), then local time's minutes ahead of UTC");
		return -EINVAL;
	}
	const uint32_t up = uptime_s();

	atomic_set(&offset_min, offset);
	atomic_set(&set_at_s, up);
	atomic_set(&started, (atomic_val_t)(uint32_t)(when - up));
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(clock_cmds,
	SHELL_CMD_ARG(set, NULL, "<seconds> [minutes]  Set it: seconds since 1970 (UTC), and "
		      "local time's minutes ahead of UTC", cmd_clock_set, 2, 1),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(clock, &clock_cmds, "The date and time, as MyCato last set them", cmd_clock);
