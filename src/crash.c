/*
 * SPDX-License-Identifier: MIT
 *
 * Crashes and the watchdog: whatever stops the firmware, the Cato restarts by
 * itself, and keeps what it knows of why as the crash log.
 *
 * - A fault (a bad memory access, a stack overflow, an assertion): Zephyr
 *   calls k_sys_fatal_error_handler(), which records the reason, the thread,
 *   where it was and, in the reason, what kind of fault, and restarts. (The
 *   fault's status register says the kind too, but Zephyr has read and cleared
 *   it by then: until firmware 0.24.1 the kind was looked for there, and every
 *   fault was logged as "unknown", in an "ISR".)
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
 * When the system work queue is late, the record also says what it was
 * waiting for (firmware 0.17.2): the kernel object it is pended on and, if
 * that is a mutex, which thread holds it, with the code addresses found on
 * each one's stack (return addresses, newest first, and some stale ones). The
 * build's zephyr.elf turns them into functions: arm-zephyr-eabi-addr2line -fipe
 * zephyr.elf <addresses>. CI keeps each build's ELF as an artifact.
 *
 * The record is kept in RAM that survives the reset (CRASH_RECORD); at the
 * next start crash_report() logs it and keeps it as the crash log, in the
 * settings ("crash/log"): the latest crash only, the log cleared immediately
 * before it is written. "crash" shows it, "crash clear" clears it, and
 * MyCato's General tab shows it in Developer mode.
 *
 * Beside the record, in the same RAM, the firmware notes each second how long
 * it has run, what time it is and which version it is, and, just before it
 * powers down, that it was told to sleep (struct last_run, firmware 0.28.1).
 * So a restart by the watchdog that left no record still says when, and one
 * that came instead of sleep says that. "uptime" tells why and when the Cato
 * last started, whatever the reason: the reset button, a wake-up, a restart
 * that was asked for, or a crash.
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
#include <zephyr/linker/linker-defs.h>
#include <zephyr/logging/log.h>
#include <zephyr/logging/log_ctrl.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/reboot.h>

#include "app.h"

LOG_MODULE_REGISTER(crash, LOG_LEVEL_INF);

#define CRASH_MAGIC 0xc4a54ed4 /* ...d3 before the time, ...d2 before the work queue's wait */

/*
 * Kept high in RAM, where crash_record.ld puts it: above the memory that this
 * firmware, MCUboot and the UF2 bootloader use, and below that bootloader's
 * stack, so the record survives the trip through both loaders.
 */
extern struct crash_record crash_record_ram;
#define CRASH_RECORD (&crash_record_ram)
/* And, straight after the room kept for it (crash_record.ld), how the firmware is doing. */
#define CRASH_RECORD_ROOM 0x100
extern struct last_run last_run_ram;
#define LAST_RUN (&last_run_ram)

#define WDT_TIMEOUT_MS 4000
#define FEED_MS        1000
#define WORK_LATE_MS   8000
#define LOW_LATE_MS    60000
#define LOW_EVERY_MS   5000
#define LFCLK_HZ       32768
#define STACK_PCS      10 /* code addresses kept from each stack */

/* Reasons beside Zephyr's own (K_ERR_*, below 0x100). */
enum {
	REASON_WATCHDOG_WORK = 0x100, /* the system work queue did not run */
	REASON_WATCHDOG_LOW,          /* the lowest-priority thread did not run */
	REASON_WATCHDOG,              /* the watchdog, nothing more known */
	REASON_LOCKUP,                /* the CPU locked up */
	REASON_NOT_ASLEEP,            /* told to sleep, the chip did not power down */
};

struct crash_record {
	uint32_t magic;
	uint32_t reason;
	uint32_t pc;
	uint32_t lr;
	uint32_t cfsr;      /* the fault's status (SCB->CFSR): 0, as Zephyr has cleared it */
	uint32_t uptime_s;  /* how long after starting */
	char thread[16];
	/* The system work queue late: what it waited for, and who held it. */
	uint32_t wait_obj;  /* the object it was pended on, 0 if none */
	char holder[16];    /* the thread holding it, if a mutex */
	uint32_t work_pcs[STACK_PCS];
	uint32_t holder_pcs[STACK_PCS];
	uint32_t time; /* when, as clock_now() */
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
	uint32_t wait_obj;
	char holder[16];
	uint32_t work_pcs[STACK_PCS];
	uint32_t holder_pcs[STACK_PCS];
	uint32_t time; /* firmware 0.24.1: a log from before ends here, and reads as 0 */
} __packed;

#define LAST_RUN_MAGIC 0xc4a57a0e

/* How the firmware was doing, noted each FEED_MS: in RAM that survives a reset, as the record is. */
struct last_run {
	uint32_t magic;
	uint32_t uptime_s;
	uint32_t time;     /* as clock_now() */
	uint32_t sleeping; /* 1: told to sleep, and about to power down */
	char version[24];
};
BUILD_ASSERT(sizeof(struct crash_record) <= CRASH_RECORD_ROOM);

/* The run before this one, its magic 0 if not known; and why this one started (RESET_*). */
static struct last_run before;
static uint32_t start_cause;
static bool after_crash;

/* in_isr: it happened in an interrupt, not in the current thread. */
static void record(uint32_t reason, uint32_t pc, uint32_t lr, uint32_t cfsr, bool in_isr)
{
	struct crash_record *rec = CRASH_RECORD;
	const char *name = in_isr ? "ISR" : k_thread_name_get(k_current_get());

	rec->reason = reason;
	rec->pc = pc;
	rec->lr = lr;
	rec->cfsr = cfsr;
	rec->uptime_s = k_uptime_get_32() / 1000;
	rec->time = clock_now();
	strncpy(rec->thread, name ? name : "?", sizeof(rec->thread) - 1);
	rec->thread[sizeof(rec->thread) - 1] = '\0';
	rec->wait_obj = 0;
	rec->holder[0] = '\0';
	memset(rec->work_pcs, 0, sizeof(rec->work_pcs));
	memset(rec->holder_pcs, 0, sizeof(rec->holder_pcs));
	rec->magic = CRASH_MAGIC;
}

/*
 * The code addresses on a thread's stack that is not running: from where it
 * was switched out (its saved stack pointer) up, each word that is a Thumb
 * address in the firmware's code. Return addresses, newest first, among some
 * left over from earlier calls.
 */
static void stack_pcs(const struct k_thread *thread, uint32_t pcs[STACK_PCS])
{
	const uintptr_t low = thread->stack_info.start;
	const uintptr_t high = low + thread->stack_info.size;
	uintptr_t sp = thread->callee_saved.psp;
	int n = 0;

	if (sp < low || sp >= high) {
		return;
	}
	for (uintptr_t at = ROUND_UP(sp, 4); at + 4 <= high && n < STACK_PCS; at += 4) {
		const uint32_t word = *(const uint32_t *)at;

		if ((word & 1) && word >= (uintptr_t)__text_region_start &&
		    word < (uintptr_t)__text_region_end) {
			pcs[n++] = word;
		}
	}
}

struct holder_find {
	const struct k_thread *wanted;
	bool found;
};

static void holder_check(const struct k_thread *thread, void *user_data)
{
	struct holder_find *find = user_data;

	if (thread == find->wanted) {
		find->found = true;
	}
}

/*
 * The system work queue late: what it is pended on and, if that is a mutex's
 * wait queue, which thread holds the mutex, with both stacks' code addresses.
 * A wait queue that is not a mutex's gives an owner that is no thread, and is
 * left at that.
 */
static void record_work_wait(void)
{
	struct crash_record *rec = CRASH_RECORD;
	const struct k_thread *work = k_work_queue_thread_get(&k_sys_work_q);
	_wait_q_t *wait = work->base.pended_on;

	stack_pcs(work, rec->work_pcs);
	if (wait == NULL) {
		return;
	}
	rec->wait_obj = (uint32_t)(uintptr_t)wait;

	const struct k_mutex *mutex = CONTAINER_OF(wait, struct k_mutex, wait_q);
	struct holder_find find = { .wanted = mutex->owner };

	if (find.wanted == NULL || find.wanted == work) {
		return;
	}
	k_thread_foreach_unlocked(holder_check, &find);
	if (!find.found) {
		return;
	}
	const char *name = k_thread_name_get((k_tid_t)find.wanted);

	strncpy(rec->holder, name ? name : "?", sizeof(rec->holder) - 1);
	rec->holder[sizeof(rec->holder) - 1] = '\0';
	stack_pcs(find.wanted, rec->holder_pcs);
}

void k_sys_fatal_error_handler(unsigned int reason, const struct arch_esf *esf)
{
	/*
	 * This runs in the fault's own handler, so k_is_in_isr() is always true:
	 * the status saved as the fault struck says what it interrupted.
	 */
	const bool in_isr = esf != NULL && (esf->basic.xpsr & IPSR_ISR_Msk) != 0;

	record(reason, esf ? esf->basic.pc : 0, esf ? esf->basic.lr : 0, SCB->CFSR, in_isr);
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

	LAST_RUN->uptime_s = (uint32_t)(k_uptime_get() / 1000);
	LAST_RUN->time = clock_now();
	if (!feeding) {
		return;
	}
	if (now - (uint32_t)atomic_get(&work_seen_ms) > WORK_LATE_MS) {
		record(REASON_WATCHDOG_WORK, 0, 0, 0, false);
		record_work_wait();
		feeding = false;
		return;
	}
	if (now - (uint32_t)atomic_get(&low_seen_ms) > LOW_LATE_MS) {
		record(REASON_WATCHDOG_LOW, 0, 0, 0, false);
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
		record(REASON_WATCHDOG, 0, 0, 0, false);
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

void crash_sleeping(void)
{
	LAST_RUN->uptime_s = (uint32_t)(k_uptime_get() / 1000);
	LAST_RUN->time = clock_now();
	LAST_RUN->sleeping = 1;
}

/* Takes what the run before this one noted, and starts this one's notes. */
static void last_run_begin(void)
{
	if (LAST_RUN->magic == LAST_RUN_MAGIC) {
		before = *LAST_RUN;
		before.version[sizeof(before.version) - 1] = '\0';
	}
	memset(LAST_RUN, 0, sizeof(*LAST_RUN));
	strncpy(LAST_RUN->version, APP_VERSION_STRING, sizeof(LAST_RUN->version) - 1);
	LAST_RUN->magic = LAST_RUN_MAGIC;
}

static int watchdog_init(void)
{
	last_run_begin();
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
	case REASON_NOT_ASLEEP:
		return "watchdog: told to sleep, the Cato did not power down";
	/* What the Cortex-M4 can fault with, as Zephyr tells them apart. */
	case K_ERR_ARM_MEM_DATA_ACCESS:
		return "CPU fault: memory management fault (data at a protected address)";
	case K_ERR_ARM_MEM_INSTRUCTION_ACCESS:
		return "CPU fault: memory management fault (code run from a protected address)";
	case K_ERR_ARM_MEM_STACKING:
	case K_ERR_ARM_MEM_UNSTACKING:
	case K_ERR_ARM_MEM_FP_LAZY_STATE_PRESERVATION:
		return "CPU fault: memory management fault (on the stack: an overflow?)";
	case K_ERR_ARM_MEM_GENERIC:
		return "CPU fault: memory management fault";
	case K_ERR_ARM_BUS_PRECISE_DATA_BUS:
		return "CPU fault: bus fault (data at an address that is not there)";
	case K_ERR_ARM_BUS_IMPRECISE_DATA_BUS:
		return "CPU fault: bus fault (data written to an address that is not there, "
		       "a little before this)";
	case K_ERR_ARM_BUS_INSTRUCTION_BUS:
		return "CPU fault: bus fault (code run from an address that is not there)";
	case K_ERR_ARM_BUS_STACKING:
	case K_ERR_ARM_BUS_UNSTACKING:
	case K_ERR_ARM_BUS_FP_LAZY_STATE_PRESERVATION:
		return "CPU fault: bus fault (on the stack: an overflow?)";
	case K_ERR_ARM_BUS_GENERIC:
		return "CPU fault: bus fault";
	case K_ERR_ARM_USAGE_DIV_0:
		return "CPU fault: usage fault (divide by zero)";
	case K_ERR_ARM_USAGE_UNALIGNED_ACCESS:
		return "CPU fault: usage fault (unaligned access)";
	case K_ERR_ARM_USAGE_UNDEFINED_INSTRUCTION:
		return "CPU fault: usage fault (undefined instruction)";
	case K_ERR_ARM_USAGE_ILLEGAL_EPSR:
	case K_ERR_ARM_USAGE_ILLEGAL_EXC_RETURN:
		return "CPU fault: usage fault (a jump to a bad address)";
	case K_ERR_ARM_USAGE_GENERIC:
	case K_ERR_ARM_USAGE_STACK_OVERFLOW:
	case K_ERR_ARM_USAGE_NO_COPROCESSOR:
		return "CPU fault: usage fault";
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
 *   time: 2026-12-26 09:31:07 UTC        (if MyCato had set the clock)
 *   reason: CPU fault: bus fault (data at an address that is not there)
 *   thread: BT RX
 *   pc 0x00012345, lr 0x00023456
 * and, the system work queue late, what it waited for:
 *   work queue waiting on 0x20001234, a mutex held by "hid_sensor_tid"
 *   work queue code: 0x0001a2b3 0x...
 *   holder code: 0x0002c4d5 0x...
 * or "no crash logged". MyCato's General tab shows it as it is.
 */
static void print_pcs(const struct shell *sh, const char *label, const uint32_t pcs[STACK_PCS])
{
	char line[16 + STACK_PCS * 11];
	int len = snprintf(line, sizeof(line), "%s:", label);

	for (int i = 0; i < STACK_PCS && pcs[i] != 0 && len < (int)sizeof(line); i++) {
		len += snprintf(&line[len], sizeof(line) - len, " 0x%08x", pcs[i]);
	}
	if (pcs[0] != 0) {
		shell_print(sh, "%s", line);
	}
}

static void print_log(const struct shell *sh, const struct crash_log *log)
{
	const char *kind = log->reason == K_ERR_CPU_EXCEPTION ? fault_kind(log->cfsr) : NULL;

	shell_print(sh, "firmware %s, %u s after starting", log->version, log->uptime_s);
	if (log->time != 0) {
		char when[CLOCK_TEXT_SIZE];

		clock_text(log->time, when, sizeof(when));
		shell_print(sh, "time: %s UTC", when);
	}
	shell_print(sh, "reason: %s%s%s", reason_text(log->reason), kind ? ": " : "", kind ? kind : "");
	shell_print(sh, "thread: %s", log->thread[0] ? log->thread : "unknown");
	if (log->cfsr) {
		shell_print(sh, "pc 0x%08x, lr 0x%08x, cfsr 0x%08x", log->pc, log->lr, log->cfsr);
	} else if (log->pc || log->lr) {
		shell_print(sh, "pc 0x%08x, lr 0x%08x", log->pc, log->lr);
	}
	if (log->wait_obj != 0) {
		if (log->holder[0] != '\0') {
			shell_print(sh, "work queue waiting on 0x%08x, a mutex held by \"%s\"",
				    log->wait_obj, log->holder);
		} else {
			shell_print(sh, "work queue waiting on 0x%08x", log->wait_obj);
		}
	}
	/* Copied out of the packed log, to be read aligned. */
	uint32_t pcs[STACK_PCS];

	memcpy(pcs, log->work_pcs, sizeof(pcs));
	print_pcs(sh, "work queue code", pcs);
	memcpy(pcs, log->holder_pcs, sizeof(pcs));
	print_pcs(sh, "holder code", pcs);
}

struct log_read {
	struct crash_log log;
	bool found;
};

static int log_loaded(const char *key, size_t len, settings_read_cb read_cb, void *cb_arg,
		      void *param)
{
	struct log_read *read = param;

	/* One kept by firmware before 0.24.1 has no time. */
	if (key == NULL && (len == sizeof(read->log) || len == offsetof(struct crash_log, time)) &&
	    read_cb(cb_arg, &read->log, len) == (ssize_t)len) {
		read->log.thread[sizeof(read->log.thread) - 1] = '\0';
		read->log.version[sizeof(read->log.version) - 1] = '\0';
		read->log.holder[sizeof(read->log.holder) - 1] = '\0';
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
	start_cause = cause;
	if (rec->magic == CRASH_MAGIC) {
		log.reason = rec->reason;
		log.pc = rec->pc;
		log.lr = rec->lr;
		log.cfsr = rec->cfsr;
		log.uptime_s = rec->uptime_s;
		log.time = rec->time;
		memcpy(log.thread, rec->thread, sizeof(log.thread));
		log.wait_obj = rec->wait_obj;
		memcpy(log.holder, rec->holder, sizeof(log.holder));
		memcpy(log.work_pcs, rec->work_pcs, sizeof(log.work_pcs));
		memcpy(log.holder_pcs, rec->holder_pcs, sizeof(log.holder_pcs));
	} else if (cause & (RESET_WATCHDOG | RESET_CPU_LOCKUP)) {
		/* No record: what the firmware noted of itself, a second before at most. */
		log.reason = !(cause & RESET_WATCHDOG) ? REASON_LOCKUP
			     : before.magic && before.sleeping ? REASON_NOT_ASLEEP : REASON_WATCHDOG;
		log.uptime_s = before.uptime_s;
		log.time = before.time;
	} else {
		return;
	}
	after_crash = true;
	log.thread[sizeof(log.thread) - 1] = '\0';
	/* The firmware that crashed: after an upgrade, not this one. */
	snprintf(log.version, sizeof(log.version), "%s",
		 before.magic ? before.version : APP_VERSION_STRING);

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

/* ------------------------------------------------ why and when it started --- */

static const char *start_text(void)
{
	/* In this order: a restart can leave more than one of them. */
	if (after_crash) {
		return "a crash (\"crash\" says which)";
	}
	if (start_cause & RESET_PIN) {
		return "the reset button";
	}
	if (start_cause & RESET_LOW_POWER_WAKE) {
		return "woken from sleep, by motion or button 1";
	}
	if (start_cause & RESET_POR) { /* the chip's VBUS: hwinfo calls it that */
		return "woken from sleep, by USB power";
	}
	if (start_cause & RESET_SOFTWARE) {
		return before.magic && strcmp(before.version, APP_VERSION_STRING) != 0
			       ? "an upgrade"
			       : "a restart that was asked for";
	}
	if (start_cause & RESET_DEBUG) {
		return "a debugger";
	}
	return "power on (a battery connected, or one that had run empty)";
}

/*
 * "uptime":
 *   up 4871 s
 *   time: 2026-12-28 15:22:05 UTC   (when it started, if MyCato has set the clock)
 *   started by: the reset button
 *   before: 0.28.1 ran 97 s, until 2026-12-28 15:22:03 UTC   (if the RAM kept it: not after a sleep)
 */
static int cmd_uptime(const struct shell *sh, size_t argc, char **argv)
{
	const uint32_t up = (uint32_t)(k_uptime_get() / 1000);
	const uint32_t now = clock_now();
	char when[CLOCK_TEXT_SIZE];

	shell_print(sh, "up %u s", up);
	if (now != 0) {
		clock_text(now - up, when, sizeof(when));
		shell_print(sh, "time: %s UTC", when);
	}
	shell_print(sh, "started by: %s", start_text());
	if (before.magic && before.time != 0) {
		clock_text(before.time, when, sizeof(when));
		shell_print(sh, "before: %s ran %u s, until %s UTC", before.version, before.uptime_s, when);
	} else if (before.magic) {
		shell_print(sh, "before: %s ran %u s", before.version, before.uptime_s);
	}
	return 0;
}

SHELL_CMD_REGISTER(uptime, NULL, "How long the Cato has run, since when, and what started it",
		   cmd_uptime);
