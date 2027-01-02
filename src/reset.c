/*
 * SPDX-License-Identifier: MIT
 *
 * The factory reset: everything a Cato keeps goes, its settings (its name, its
 * paired devices, MyCato's keys and all the rest) and its files, the
 * firmware's own among them.
 *
 * "factory_reset confirm" erases nothing itself. It leaves a value in a
 * register that a restart keeps, and restarts. Erasing is then the first
 * thing the Cato does, before it reads its settings, mounts its files or
 * switches Bluetooth on: nothing is in use yet, and nothing can be written in
 * between, neither a setting being saved nor a file arriving.
 *
 * A power cut loses that register. So the start first puts a mark on the QSPI
 * flash, in the last page of the files, which go anyway, and takes it away
 * last of all: a start that finds the mark does it all again, until one gets
 * to the end. Each of those uses up one of the mark's tries first, so that no
 * fault, such as a page that won't erase, can have a Cato reset itself for
 * ever. The mark has the Cato's own number in it: no file sent to a Cato can
 * pass for one.
 *
 * Without a QSPI flash that answers there is no mark, and nothing on it to
 * erase: the settings go all the same.
 *
 * "factory_reset confirm wait" is for a Cato whose backup is to be restored
 * (backup.c). Its pairings come back with it, but until then it doesn't know
 * its devices: one that connects is turned away, and may drop its own half of
 * the pairing for good (a Samsung TV did), or stop trying. So the Cato answers
 * no device meanwhile (reset_waits(), profile.c): to them it is just not
 * there. MyCato's Admin Link is as always. The wait ends with the restore,
 * once pairing is opened ("bonds pair start", "tv pair"), or after WAIT_MS.
 * It is kept as "app/wait" over a restart, which starts the time anew.
 */

#include <string.h>

#include <hal/nrf_power.h>
#include <zephyr/drivers/hwinfo.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/sys/reboot.h>

#include "app.h"

LOG_MODULE_REGISTER(reset, LOG_LEVEL_INF);

/* In GPREGRET2 across the restart: a reset was asked for. main.c has another value there. */
#define RESET_ASKED      0x5A
#define RESET_ASKED_WAIT 0x5B

#define WAIT_KEY "app/wait"
#define WAIT_MS  (15 * 60 * MSEC_PER_SEC)

#define PAGE  4096
#define MAGIC 16
#define TRIES 4

/* As it is in flash, where writing can only turn ones into zeros. */
struct mark {
	uint8_t magic[MAGIC];
	uint32_t tries[TRIES]; /* all ones until used */
	uint32_t wait;         /* zero: with "wait" */
};

static bool wait_asked; /* by the reset made at this start */

#define MARK_AT(files) ((off_t)((files)->fa_size - PAGE))

static void magic_of_this_cato(uint8_t magic[MAGIC])
{
	static const uint8_t base[MAGIC] = {
		0xef, 0x06, 0x70, 0x51, 0x33, 0x70, 0x33, 0x72,
		0x51, 0x8e, 0x28, 0x24, 0x54, 0xd7, 0xf7, 0x48,
	};
	uint8_t number[8] = { 0 };

	(void)hwinfo_get_device_id(number, sizeof(number));
	for (size_t i = 0; i < MAGIC; i++) {
		magic[i] = base[i] ^ number[i % sizeof(number)];
	}
}

/* A new mark, with all its tries. */
static int mark_write(const struct flash_area *files, bool wait)
{
	struct mark mark;
	int err;

	magic_of_this_cato(mark.magic);
	memset(mark.tries, 0xff, sizeof(mark.tries));
	mark.wait = wait ? 0 : UINT32_MAX;
	err = flash_area_erase(files, MARK_AT(files), PAGE);
	return err ? err : flash_area_write(files, MARK_AT(files), &mark, sizeof(mark));
}

/* Whether a reset was cut short, and may be done again: one of its tries is then used. */
static bool mark_take(const struct flash_area *files)
{
	static const uint32_t used; /* 0 */
	uint8_t magic[MAGIC];
	struct mark found;

	magic_of_this_cato(magic);
	if (flash_area_read(files, MARK_AT(files), &found, sizeof(found)) != 0 ||
	    memcmp(found.magic, magic, MAGIC) != 0) {
		return false;
	}
	wait_asked = found.wait == 0;
	for (size_t i = 0; i < TRIES; i++) {
		const off_t at = MARK_AT(files) + offsetof(struct mark, tries) + i * sizeof(used);
		uint32_t now;

		if (found.tries[i] != UINT32_MAX) {
			continue;
		}
		/* If it can't be used up, the mark could stay for ever: it doesn't count then. */
		return flash_area_write(files, at, &used, sizeof(used)) == 0 &&
		       flash_area_read(files, at, &now, sizeof(now)) == 0 && now == used;
	}
	LOG_ERR("The factory reset did not get to its end in %d tries: given up", TRIES);
	return false;
}

/* Written over before it is erased: an erase that fails, or is cut short, leaves no mark. */
static int mark_remove(const struct flash_area *files)
{
	static const uint8_t none[MAGIC]; /* zeros */
	int err = flash_area_write(files, MARK_AT(files), none, sizeof(none));
	int err2 = flash_area_erase(files, MARK_AT(files), PAGE);

	return err2 ? err2 : err;
}

int reset_erase_settings(void)
{
	const struct flash_area *storage;
	int err = flash_area_open(PARTITION_ID(storage_partition), &storage);

	if (!err) {
		err = flash_area_flatten(storage, 0, storage->fa_size);
		flash_area_close(storage);
	}
	return err;
}

bool reset_finish(void)
{
	const uint8_t how = nrf_power_gpregret_get(NRF_POWER, 1);
	const bool asked = how == RESET_ASKED || how == RESET_ASKED_WAIT;
	const struct flash_area *files;
	bool have_files;
	int err;

	have_files = flash_area_open(PARTITION_ID(files_partition), &files) == 0 &&
		     flash_area_device_is_ready(files);
	if (asked) {
		/* Once only: from here on it is the mark that counts. */
		nrf_power_gpregret_set(NRF_POWER, 1, 0);
		wait_asked = how == RESET_ASKED_WAIT;
		if (!have_files || mark_write(files, wait_asked) != 0) {
			LOG_WRN("Factory reset: a power cut now would leave it unfinished");
		}
	} else if (!have_files || !mark_take(files)) {
		wait_asked = false;
		return false;
	}

	LOG_WRN("Factory reset: erasing all settings and files");
	/* What matters most first; it doesn't depend on the QSPI flash either. */
	err = reset_erase_settings();
	if (err) {
		LOG_ERR("Could not erase the settings (err %d)", err);
	}
	if (have_files) {
		int files_err = flash_area_erase(files, 0, MARK_AT(files));
		int mark_err = mark_remove(files);

		if (files_err || mark_err) {
			LOG_ERR("Could not erase all files (err %d, %d)", files_err, mark_err);
		}
	}
	return err == 0;
}

/* ------------------------------------------------- waiting for a backup --- */

static atomic_t waiting;
static int64_t wait_until;

/* It is over: its time is up, or reset_wait_end(). On the system work queue. */
static void wait_over(struct k_work *work)
{
	atomic_clear(&waiting);
	if (settings_delete(WAIT_KEY) != 0) {
		LOG_WRN("A restart would wait for a backup once more");
	}
	LOG_INF("No longer waiting for a backup: any device may connect");
	app_advertising_update();
	control_changed(CHANGED_BONDS);
}

static K_WORK_DELAYABLE_DEFINE(wait_work, wait_over);

static int wait_found(const char *key, size_t len, settings_read_cb read_cb, void *arg, void *param)
{
	*(bool *)param = true;
	return 0;
}

void reset_wait_start(void)
{
	const uint8_t on = 1;
	bool wait = wait_asked;

	if (wait_asked) {
		if (settings_save_one(WAIT_KEY, &on, sizeof(on)) != 0) {
			LOG_WRN("A restart would not wait for a backup any more");
		}
	} else {
		(void)settings_load_subtree_direct(WAIT_KEY, wait_found, &wait);
	}
	if (wait) {
		LOG_INF("No device is answered until a backup is restored, for %d min at most",
			WAIT_MS / (60 * MSEC_PER_SEC));
		wait_until = k_uptime_get() + WAIT_MS;
		atomic_set(&waiting, 1);
		k_work_schedule(&wait_work, K_MSEC(WAIT_MS));
	}
}

bool reset_waits(void)
{
	return atomic_get(&waiting);
}

int reset_wait_left_s(void)
{
	return (int)MAX((wait_until - k_uptime_get() + 999) / 1000, 0);
}

/* From any thread, with locks held: what takes time is left to the work. */
void reset_wait_end(void)
{
	if (atomic_cas(&waiting, 1, 0)) {
		k_work_reschedule(&wait_work, K_NO_WAIT);
	}
}

static int cmd_factory_reset(const struct shell *sh, size_t argc, char **argv)
{
	const bool wait = argc == 3 && strcmp(argv[2], "wait") == 0;

	if (argc < 2 || strcmp(argv[1], "confirm") != 0 || (argc == 3 && !wait)) {
		shell_error(sh, "This erases everything on the Cato: all settings, paired "
				"devices and files. To go ahead: factory_reset confirm");
		return -EINVAL;
	}
	shell_print(sh, "Restarting, to erase all settings, paired devices and files...");
	/* Let the message reach the terminal before the link drops. */
	k_msleep(500);

	nrf_power_gpregret_set(NRF_POWER, 1, wait ? RESET_ASKED_WAIT : RESET_ASKED);
	sys_reboot(SYS_REBOOT_COLD);

	return 0;
}

SHELL_CMD_ARG_REGISTER(factory_reset, NULL,
		       "confirm [wait]  Erase everything (settings, paired devices, files) and restart. "
		       "wait: a backup will be restored, so no device is answered for 15 min, until "
		       "then or until pairing is opened",
		       cmd_factory_reset, 1, 2);
