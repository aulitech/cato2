/*
 * SPDX-License-Identifier: MIT
 *
 * Crashes and the watchdog: whatever stops the firmware, the Cato restarts by
 * itself, and keeps what it knows of why as the crash log.
 *
 * - A fault (a bad memory access, a stack overflow, an assertion): Zephyr
 *   calls k_sys_fatal_error_handler(), which records the reason, the thread,
 *   where it was and the fault registers, and restarts.
 * - A hang: the hardware watchdog (WDT) resets the Cato WDT_TIMEOUT_MS after
 *   it was last fed. A timer feeds it every FEED_MS, but only while two checks
 *   pass: the system work queue, where most of the firmware's work runs, has
 *   run within WORK_LATE_MS, and the lowest-priority thread within
 *   LOW_LATE_MS (long enough for the longest legitimate busy spell, an image
 *   slot erased at once, about 10 s). When one fails, the timer records which,
 *   with the thread it interrupted, which is most likely the one holding the
 *   CPU, and stops feeding. A hang with interrupts locked out stops the timer
 *   itself: the watchdog's own interrupt then records what it can, and if not
 *   even that runs, the reset's cause still says "watchdog".
 * - A CPU lockup (a fault within a fault): the reset's cause says so.
 *
 * The record is kept in RAM that survives the reset (CRASH_RECORD); at the
 * next start crash_report() logs it and keeps it as the crash log, in the
 * settings ("crash/log"): the latest crash only, the log cleared immediately
 * before it is written. "crash" shows it, "crash clear" clears it, and
 * MyCato's General tab shows it in Developer mode.
 *
 * The watchdog cannot be stopped once started, not even by a software reset:
 * MCUboot (CONFIG_BOOT_WATCHDOG_FEED) and the UF2 bootloader (0.6.1 and
 * later) feed it while they run, and it pauses while a debugger halts the
 * CPU. Sleep (System OFF) stops it with everything else.
 */

#include <stdio.h>
#include <string.h>

#include <app_version.h>
#include <hal/nrf_wdt.h>
#include <zephyr/drivers/hwinfo.h>
#include <zephyr/fatal.h>
#include <zephyr/init.h>
#include <zephyr/irq.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/logging/log_ctrl.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/reboot.h>

#include "app.h"

LOG_MODULE_REGISTER(crash, LOG_LEVEL_INF);

#define CRASH_MAGIC 0xc4a54ed2 /* ...d1 before the watchdog: a different record */

/*
 * Kept high in RAM, clear of the memory that this firmware, MCUboot and the
 * UF2 bootloader use, so the record survives the trip through both loaders.
 */
#define CRASH_RECORD ((struct crash_record *)0x20030000)

#define WDT_TIMEOUT_MS 4000
#define FEED_MS        1000
#define WORK_LATE_MS   8000
#define LOW_LATE_MS    60000
#define LOW_EVERY_MS   5000
#define LFCLK_HZ       32768

/* Reasons beside Zephyr's own (K_ERR_*, below 0x100). */
enum {
	REASON_WATCHDOG_WORK = 0x100, /* the system work queue did not run */
	REASON_WATCHDOG_LOW,          /* the lowest-priority thread did not run */
	REASON_WATCHDOG,              /* the watchdog, nothing more known */
	REASON_LOCKUP,                /* the CPU locked up */
};

struct crash_record {
	uint32_t magic;
	uint32_t reason;
	uint32_t pc;
	uint32_t lr;
	uint32_t cfsr;      /* the fault's status (SCB->CFSR), 0 if none */
	uint32_t uptime_s;  /* how long after starting */
	char thread[16];
};

/* The crash log as kept: the latest crash. */
struct crash_log {
	uint32_t reason;
	uint32_t pc;
	uint32_t lr;
	uint32_t cfsr;
	uint32_t uptime_s;
	char thread[16];
	char version[24]; /* the firmware that crashed */
} __packed;

static void record(uint32_t reason, uint32_t pc, uint32_t lr, uint32_t cfsr)
{
	struct crash_record *rec = CRASH_RECORD;
	const char *name = k_is_in_isr() && reason < 0x100 ? "ISR" : k_thread_name_get(k_current_get());

	rec->reason = reason;
	rec->pc = pc;
	rec->lr = lr;
	rec->cfsr = cfsr;
	rec->uptime_s = k_uptime_get_32() / 1000;
	strncpy(rec->thread, name ? name : "?", sizeof(rec->thread) - 1);
	rec->thread[sizeof(rec->thread) - 1] = '\0';
	rec->magic = CRASH_MAGIC;
}

void k_sys_fatal_error_handler(unsigned int reason, const struct arch_esf *esf)
{
	record(reason, esf ? esf->basic.pc : 0, esf ? esf->basic.lr : 0, SCB->CFSR);
	LOG_PANIC();
	sys_reboot(SYS_REBOOT_COLD);
	CODE_UNREACHABLE;
}

/* ------------------------------------------------------------ watchdog --- */

static atomic_t work_seen_ms;
static atomic_t low_seen_ms;
static bool feeding;

static void work_checkin(struct k_work *work)
{
	atomic_set(&work_seen_ms, k_uptime_get_32());
}

static K_WORK_DEFINE(checkin_work, work_checkin);

static void feed(void)
{
	for (int rr = NRF_WDT_RR0; rr <= NRF_WDT_RR7; rr++) {
		if (nrf_wdt_reload_request_enable_check(NRF_WDT, rr)) {
			nrf_wdt_reload_request_set(NRF_WDT, rr);
		}
	}
}

/* Every FEED_MS, in the timer's interrupt: feeds the watchdog while all is well. */
static void feed_timer_fn(struct k_timer *timer)
{
	uint32_t now = k_uptime_get_32();

	if (!feeding) {
		return;
	}
	if (now - (uint32_t)atomic_get(&work_seen_ms) > WORK_LATE_MS) {
		record(REASON_WATCHDOG_WORK, 0, 0, 0);
		feeding = false;
		return;
	}
	if (now - (uint32_t)atomic_get(&low_seen_ms) > LOW_LATE_MS) {
		record(REASON_WATCHDOG_LOW, 0, 0, 0);
		feeding = false;
		return;
	}
	feed();
	k_work_submit(&checkin_work);
}

static K_TIMER_DEFINE(feed_timer, feed_timer_fn, NULL);

/* The watchdog about to reset: what is known, if the checks did not say already. */
static void wdt_isr(const void *arg)
{
	nrf_wdt_event_clear(NRF_WDT, NRF_WDT_EVENT_TIMEOUT);
	if (CRASH_RECORD->magic != CRASH_MAGIC) {
		record(REASON_WATCHDOG, 0, 0, 0);
	}
}

static void low_thread(void *p1, void *p2, void *p3)
{
	while (1) {
		atomic_set(&low_seen_ms, k_uptime_get_32());
		k_msleep(LOW_EVERY_MS);
	}
}

K_THREAD_DEFINE(watchdog_low_tid, 512, low_thread, NULL, NULL, NULL,
		K_LOWEST_APPLICATION_THREAD_PRIO, 0, 0);

static int watchdog_init(void)
{
	/* Started already, before a software reset: its settings cannot change, and are these. */
	if (!nrf_wdt_started_check(NRF_WDT)) {
		/* Running while the CPU sleeps; paused while a debugger halts it. */
		nrf_wdt_behaviour_set(NRF_WDT, NRF_WDT_BEHAVIOUR_RUN_SLEEP_MASK);
		nrf_wdt_reload_value_set(NRF_WDT, (uint32_t)((uint64_t)WDT_TIMEOUT_MS * LFCLK_HZ / 1000));
		nrf_wdt_reload_request_enable(NRF_WDT, NRF_WDT_RR0);
		nrf_wdt_int_enable(NRF_WDT, NRF_WDT_INT_TIMEOUT_MASK);
		nrf_wdt_task_trigger(NRF_WDT, NRF_WDT_TASK_START);
	} else {
		nrf_wdt_int_enable(NRF_WDT, NRF_WDT_INT_TIMEOUT_MASK);
	}
	IRQ_CONNECT(WDT_IRQn, 0, wdt_isr, NULL, 0);
	irq_enable(WDT_IRQn);

	atomic_set(&work_seen_ms, k_uptime_get_32());
	atomic_set(&low_seen_ms, k_uptime_get_32());
	feeding = true;
	feed();
	k_timer_start(&feed_timer, K_MSEC(FEED_MS), K_MSEC(FEED_MS));
	return 0;
}

/* As early as the kernel allows: the start-up before main() is watched too. */
SYS_INIT(watchdog_init, POST_KERNEL, 0);

/* ----------------------------------------------------------- the log --- */

static const char *reason_text(uint32_t reason)
{
	switch (reason) {
	case K_ERR_CPU_EXCEPTION:
		return "CPU fault";
	case K_ERR_SPURIOUS_IRQ:
		return "unexpected interrupt";
	case K_ERR_STACK_CHK_FAIL:
		return "stack overflow";
	case K_ERR_KERNEL_OOPS:
		return "kernel oops (an assertion or a bad kernel call)";
	case K_ERR_KERNEL_PANIC:
		return "kernel panic";
	case REASON_WATCHDOG_WORK:
		return "watchdog: the system work queue did not run for 8 s";
	case REASON_WATCHDOG_LOW:
		return "watchdog: the lowest-priority thread did not run for 60 s";
	case REASON_WATCHDOG:
		return "watchdog, reason not known (interrupts locked out?)";
	case REASON_LOCKUP:
		return "CPU lockup (a fault while handling a fault)";
	default:
		return "unknown";
	}
}

/* What kind of fault, from the fault status register. */
static const char *fault_kind(uint32_t cfsr)
{
	if (cfsr & 0xffff0000) {
		return "usage fault (undefined instruction, divide by zero, unaligned access)";
	}
	if (cfsr & 0x0000ff00) {
		return "bus fault (an address that is not there)";
	}
	if (cfsr & 0x000000ff) {
		return "memory management fault (a protected address, or a stack overflow)";
	}
	return NULL;
}

/*
 * "crash":
 *   firmware 0.12.1, 1234 s after starting
 *   reason: CPU fault: bus fault (an address that is not there)
 *   thread: BT RX
 *   pc 0x00012345, lr 0x00023456, cfsr 0x00008200
 * or "no crash logged". MyCato's General tab shows it as it is.
 */
static void print_log(const struct shell *sh, const struct crash_log *log)
{
	const char *kind = log->reason == K_ERR_CPU_EXCEPTION ? fault_kind(log->cfsr) : NULL;

	shell_print(sh, "firmware %s, %u s after starting", log->version, log->uptime_s);
	shell_print(sh, "reason: %s%s%s", reason_text(log->reason), kind ? ": " : "", kind ? kind : "");
	shell_print(sh, "thread: %s", log->thread[0] ? log->thread : "unknown");
	if (log->pc || log->lr || log->cfsr) {
		shell_print(sh, "pc 0x%08x, lr 0x%08x, cfsr 0x%08x", log->pc, log->lr, log->cfsr);
	}
}

struct log_read {
	struct crash_log log;
	bool found;
};

static int log_loaded(const char *key, size_t len, settings_read_cb read_cb, void *cb_arg,
		      void *param)
{
	struct log_read *read = param;

	if (key == NULL && len == sizeof(read->log) &&
	    read_cb(cb_arg, &read->log, sizeof(read->log)) == sizeof(read->log)) {
		read->log.thread[sizeof(read->log.thread) - 1] = '\0';
		read->log.version[sizeof(read->log.version) - 1] = '\0';
		read->found = true;
	}
	return 0;
}

static int cmd_crash(const struct shell *sh, size_t argc, char **argv)
{
	struct log_read read = { 0 };

	(void)settings_load_subtree_direct("crash/log", log_loaded, &read);
	if (!read.found) {
		shell_print(sh, "no crash logged");
		return 0;
	}
	print_log(sh, &read.log);
	return 0;
}

static int cmd_crash_clear(const struct shell *sh, size_t argc, char **argv)
{
	int err = settings_delete("crash/log");

	if (err) {
		shell_error(sh, "Could not clear the crash log (err %d)", err);
	}
	return err;
}

/* "crash test work": a work item that never returns, holding the system work queue. */
static void hold_work_fn(struct k_work *work)
{
	k_sleep(K_FOREVER);
}

static K_WORK_DEFINE(hold_work, hold_work_fn);

/* For trying the watchdog and the log out. */
static int cmd_crash_test(const struct shell *sh, size_t argc, char **argv)
{
	if (strcmp(argv[1], "fault") == 0) {
		shell_print(sh, "Reading from an address that is not there...");
		k_msleep(100);
		(void)*(volatile uint32_t *)0xfffffff0;
	} else if (strcmp(argv[1], "hang") == 0) {
		shell_print(sh, "Holding the CPU with interrupts locked out...");
		k_msleep(100);
		(void)irq_lock();
		while (1) {
		}
	} else if (strcmp(argv[1], "work") == 0) {
		shell_print(sh, "Holding the system work queue...");
		k_msleep(100);
		k_work_submit(&hold_work);
	} else {
		shell_error(sh, "Give fault, hang or work");
		return -EINVAL;
	}
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(crash_cmds,
	SHELL_CMD(clear, NULL, "Clear the crash log", cmd_crash_clear),
	SHELL_CMD_ARG(test, NULL, "<fault|hang|work>  Crash on purpose, to try the log and the "
		      "watchdog: a fault, a hang with interrupts locked out, or the system work "
		      "queue held", cmd_crash_test, 2, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(crash, &crash_cmds, "The crash log: why the Cato last restarted by itself",
		   cmd_crash);

void crash_report(void)
{
	struct crash_record *rec = CRASH_RECORD;
	struct crash_log log = { 0 };
	uint32_t cause = 0;
	int err;

	(void)hwinfo_get_reset_cause(&cause);
	if (rec->magic == CRASH_MAGIC) {
		log.reason = rec->reason;
		log.pc = rec->pc;
		log.lr = rec->lr;
		log.cfsr = rec->cfsr;
		log.uptime_s = rec->uptime_s;
		memcpy(log.thread, rec->thread, sizeof(log.thread));
	} else if (cause & RESET_WATCHDOG) {
		log.reason = REASON_WATCHDOG;
	} else if (cause & RESET_CPU_LOCKUP) {
		log.reason = REASON_LOCKUP;
	} else {
		return;
	}
	log.thread[sizeof(log.thread) - 1] = '\0';
	snprintf(log.version, sizeof(log.version), "%s", APP_VERSION_STRING);

	LOG_ERR("Restarted after a crash: %s, in %s, %u s after starting, pc 0x%08x lr 0x%08x",
		reason_text(log.reason), log.thread[0] ? log.thread : "?", log.uptime_s, log.pc,
		log.lr);

	/* The latest crash only: the log cleared immediately before it is written. */
	(void)settings_delete("crash/log");
	err = settings_save_one("crash/log", &log, sizeof(log));
	if (err) {
		LOG_WRN("Could not keep the crash log (err %d)", err);
	}
	rec->magic = 0;
}
