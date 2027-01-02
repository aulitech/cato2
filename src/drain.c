/*
 * SPDX-License-Identifier: MIT
 *
 * For testing batteries, in the battery-test build alone (variants/): a mode
 * that empties the battery fast, and a log of the battery in a file.
 *
 * "drain on" gets it ready. It starts once the Cato is off USB, as a Cato on
 * USB runs from that, and its battery rests: so it can be asked for over USB,
 * and starts as the cable is pulled. Then the processor and the QSPI flash are
 * kept busy, the radio listens, the microphone is on (what it hears goes
 * nowhere), and the light is white. Everything else works as always. It
 * ends with "drain off", on USB, at FLOOR_MV, after DRAIN_MS, or with a
 * restart: it is kept nowhere, so that it never starts by itself. Not started
 * within READY_MS, it is off again, so that a cable pulled days later doesn't.
 *
 * The log (LOG_FILE) gets a line a minute, draining or not, charging too, from
 * the start on, until LOG_MAX. MyCato's Files tab downloads it, and "drain log"
 * prints it. Lines wait in memory until there are several, or while the file is
 * being downloaded.
 *
 * Who touches what: one thread drains, decides when to stop, and writes; another
 * only reads the flash, while the first has it drain. The commands only change the state, by a single atomic value that
 * the thread leaves alone if they have changed it meanwhile. Both have the lowest
 * priority and yield every few milliseconds, so the others of that priority,
 * the watchdog's among them (crash.c), always get their turn.
 */

#include <stdio.h>

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/shell/shell.h>
#include <zephyr/storage/flash_map.h>

#include "app.h"

LOG_MODULE_REGISTER(drain, LOG_LEVEL_INF);

#define FLOOR_MV     3500
#define START_MV     3600 /* not worth it below this */
#define LOW_READINGS 3    /* this many in a row, CHECK_MS apart */
#define CHECK_MS     1000
#define READY_MS     (60 * 60 * MSEC_PER_SEC)
#define DRAIN_MS     (12 * 60 * 60 * MSEC_PER_SEC)

#define LOG_FILE     "battery-test.csv"
#define LOG_HEAD     "time,uptime_s,mV,percent,usb,charging,draining\n"
#define LOG_MS       (60 * MSEC_PER_SEC)
#define LOG_LINES    5           /* written together, but one by one below START_MV */
#define LOG_MAX      (256 * 1024) /* about a week */

enum { DRAIN_OFF, DRAIN_READY, DRAIN_ON };
static atomic_t state;
static atomic_t since_ms; /* when it became ready, or began: uptime, 32 bits */

static K_SEM_DEFINE(wake, 0, 1);

/* ------------------------------------------------------------ the load --- */

/* A few milliseconds of arithmetic (in software: the build has no floating point unit on). */
static void work_hard(void)
{
	static volatile float kept;
	float v[8] = { 1.1f, 1.2f, 1.3f, 1.4f, 1.5f, 1.6f, 1.7f, 1.8f };

	for (int i = 0; i < 300; i++) {
		for (int n = 0; n < 8; n++) {
			v[n] = v[n] * 0.999f + v[(n + 1) % 8] * 0.001f;
		}
	}
	kept = v[0];
	k_yield();
}

/* Meanwhile the QSPI flash is read, by a thread of its own: it mostly waits for the chip. */
static void flash_thread(void *p1, void *p2, void *p3)
{
	static uint8_t block[4096] __aligned(4);
	const struct flash_area *area;
	off_t at = 0;

	if (flash_area_open(PARTITION_ID(slot1_partition), &area) != 0) {
		return;
	}
	while (1) {
		/* An upgrade or a file goes first. */
		if (atomic_get(&state) != DRAIN_ON || link_transfer_active() ||
		    flash_area_read(area, at, block, sizeof(block)) != 0) {
			k_msleep(200);
			continue;
		}
		at = (at + sizeof(block)) % (128 * 1024);
		k_yield();
	}
}

K_THREAD_DEFINE(drain_flash_tid, 1024, flash_thread, NULL, NULL, NULL,
		K_LOWEST_APPLICATION_THREAD_PRIO, 0, 5000);

/*
 * The radio listens whenever it has nothing else to do, for most of the time.
 * It takes more than sending now and then, and is in no other device's way.
 * What it hears is dropped.
 */
static void radio_listen(bool on)
{
	static const struct bt_le_scan_param param = {
		.type = BT_LE_SCAN_TYPE_PASSIVE,
		.options = BT_LE_SCAN_OPT_FILTER_DUPLICATE,
		.interval = 160, /* 100 ms */
		.window = 136,   /* 85 ms: the rest is surely for the links */
	};
	const int err = on ? bt_le_scan_start(&param, NULL) : bt_le_scan_stop();

	if (err && err != -EALREADY) {
		LOG_WRN("The radio's listening not %s (err %d)", on ? "started" : "stopped", err);
	}
}

static void load(bool on)
{
	blink_drain(on);
	mic_keep_on(on);
	radio_listen(on);
}

/* ------------------------------------------------------------- the log --- */

static char lines[768];
static size_t lines_len;
static int lines_count;

static void log_line(int32_t mv, uint8_t percent, bool usb, bool draining)
{
	const size_t room = sizeof(lines) - lines_len;
	const int n = snprintf(lines + lines_len, room, "%u,%u,%d,%u,%d,%d,%d\n", clock_now(),
			       (uint32_t)(k_uptime_get() / 1000), (int)mv, percent, usb,
			       battery_charging(), draining);

	if (n < 0 || (size_t)n >= room) {
		lines[lines_len] = '\0'; /* the file can't be written: this one is lost */
		return;
	}
	lines_len += n;
	lines_count++;
}

static void log_write(void)
{
	const int err = files_append(LOG_FILE, LOG_HEAD, lines, lines_len, LOG_MAX);

	if (err == -EBUSY) {
		return; /* being downloaded: with the next ones */
	}
	if (err) {
		LOG_WRN("The battery's log could not be written (err %d)", err);
	}
	lines_len = 0;
	lines_count = 0;
}

/* ---------------------------------------------------------- the thread --- */

/* Off, unless a command has changed it meanwhile. */
static void end(int from, const char *why)
{
	if (atomic_cas(&state, from, DRAIN_OFF)) {
		LOG_INF("Draining ended: %s", why);
	}
}

static void check(bool usb)
{
	static int low;
	const int now = atomic_get(&state);
	const uint32_t passed = k_uptime_get_32() - (uint32_t)atomic_get(&since_ms);
	int32_t mv;
	uint8_t percent;

	if (now == DRAIN_READY) {
		low = 0;
		if (passed >= READY_MS) {
			end(DRAIN_READY, "not unplugged in time");
		} else if (!usb) {
			atomic_set(&since_ms, k_uptime_get_32());
			if (atomic_cas(&state, DRAIN_READY, DRAIN_ON)) {
				LOG_INF("Draining the battery");
			}
		}
	} else if (now == DRAIN_ON) {
		if (battery_now(&mv, &percent) != 0) {
			end(DRAIN_ON, "the battery can't be measured");
			return;
		}
		low = mv <= FLOOR_MV ? low + 1 : 0;
		if (usb) {
			end(DRAIN_ON, "on USB");
		} else if (low >= LOW_READINGS) {
			end(DRAIN_ON, "the battery is low");
		} else if (passed >= DRAIN_MS) {
			end(DRAIN_ON, "its time is up");
		}
	}
}

static void drain_thread(void *p1, void *p2, void *p3)
{
	int64_t check_at = 0;
	int64_t log_at = 10 * MSEC_PER_SEC; /* the first once measured and mounted */
	bool was = false;

	while (1) {
		const int64_t now = k_uptime_get();
		bool on;

		if (now >= check_at) {
			check(battery_on_usb());
			check_at = now + CHECK_MS;
		}
		on = atomic_get(&state) == DRAIN_ON;
		if (on != was) {
			load(on);
		}
		if (now >= log_at || on != was) {
			int32_t mv;
			uint8_t percent;

			if (battery_now(&mv, &percent) == 0) {
				log_line(mv, percent, battery_on_usb(), on);
				if (lines_count >= LOG_LINES || on != was || mv < START_MV) {
					log_write();
				}
			}
			log_at = now + LOG_MS;
		}
		was = on;
		if (on) {
			work_hard();
		} else {
			(void)k_sem_take(&wake, K_MSEC(CHECK_MS));
		}
	}
}

K_THREAD_DEFINE(drain_tid, 3072, drain_thread, NULL, NULL, NULL,
		K_LOWEST_APPLICATION_THREAD_PRIO, 0, 5000);

/* -------------------------------------------------------- the commands --- */

static int cmd_drain(const struct shell *sh, size_t argc, char **argv)
{
	const int now = atomic_get(&state);
	const uint32_t passed_s = (k_uptime_get_32() - (uint32_t)atomic_get(&since_ms)) / 1000;

	/* One text a call: shell_print() adds the line's end to the last one only. */
	if (now == DRAIN_ON) {
		shell_print(sh, "drain on, for %u s", passed_s);
	} else if (now == DRAIN_READY) {
		shell_print(sh, "drain ready, for %u s: starts off USB", passed_s);
	} else {
		shell_print(sh, "drain off");
	}
	return 0;
}

static int cmd_drain_on(const struct shell *sh, size_t argc, char **argv)
{
	int32_t mv;
	uint8_t percent;

	if (battery_now(&mv, &percent) != 0 || mv < START_MV) {
		shell_error(sh, "The battery is too low already, or can't be measured");
		return -EAGAIN;
	}
	if (atomic_get(&state) == DRAIN_OFF) {
		atomic_set(&since_ms, k_uptime_get_32());
		(void)atomic_cas(&state, DRAIN_OFF, DRAIN_READY);
		k_sem_give(&wake);
	}
	shell_print(sh, "Drains the battery to %d mV, once the Cato is off USB, for 12 h at most. "
		    "The light is white meanwhile. To end it: drain off, USB or a restart", FLOOR_MV);
	return 0;
}

static int cmd_drain_off(const struct shell *sh, size_t argc, char **argv)
{
	atomic_set(&state, DRAIN_OFF);
	k_sem_give(&wake);
	shell_print(sh, "drain off");
	return 0;
}

static int cmd_drain_log(const struct shell *sh, size_t argc, char **argv)
{
	char part[129];
	size_t at = 0;
	size_t len;
	int err;

	/* A piece at a time: nothing is held while the shell prints. */
	while ((err = files_read_at(LOG_FILE, at, part, sizeof(part) - 1, &len)) == 0 && len) {
		part[len] = '\0';
		shell_fprintf(sh, SHELL_NORMAL, "%s", part);
		at += len;
	}
	if (err) {
		shell_error(sh, "The log could not be read (err %d)", err);
	}
	return err;
}

SHELL_STATIC_SUBCMD_SET_CREATE(drain_cmds,
	SHELL_CMD(on, NULL, "Empty the battery fast, once off USB", cmd_drain_on),
	SHELL_CMD(off, NULL, "Stop that", cmd_drain_off),
	SHELL_CMD(log, NULL, "Print " LOG_FILE ", a line a minute", cmd_drain_log),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_ARG_REGISTER(drain, &drain_cmds, "Battery test: whether the battery is being emptied",
		       cmd_drain, 1, 0);
