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
 */

#include <string.h>

#include <hal/nrf_power.h>
#include <zephyr/drivers/hwinfo.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/shell/shell.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/sys/reboot.h>

#include "app.h"

LOG_MODULE_REGISTER(reset, LOG_LEVEL_INF);

/* In GPREGRET2 across the restart: a reset was asked for. main.c has another value there. */
#define RESET_ASKED 0x5A

#define PAGE  4096
#define MAGIC 16
#define TRIES 4

/* As it is in flash, where writing can only turn ones into zeros. */
struct mark {
	uint8_t magic[MAGIC];
	uint32_t tries[TRIES]; /* all ones until used */
};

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
static int mark_write(const struct flash_area *files)
{
	struct mark mark;
	int err;

	magic_of_this_cato(mark.magic);
	memset(mark.tries, 0xff, sizeof(mark.tries));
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
	const bool asked = nrf_power_gpregret_get(NRF_POWER, 1) == RESET_ASKED;
	const struct flash_area *files;
	bool have_files;
	int err;

	have_files = flash_area_open(PARTITION_ID(files_partition), &files) == 0 &&
		     flash_area_device_is_ready(files);
	if (asked) {
		/* Once only: from here on it is the mark that counts. */
		nrf_power_gpregret_set(NRF_POWER, 1, 0);
		if (!have_files || mark_write(files) != 0) {
			LOG_WRN("Factory reset: a power cut now would leave it unfinished");
		}
	} else if (!have_files || !mark_take(files)) {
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

static int cmd_factory_reset(const struct shell *sh, size_t argc, char **argv)
{
	if (argc != 2 || strcmp(argv[1], "confirm") != 0) {
		shell_error(sh, "This erases everything on the Cato: all settings, paired "
				"devices and files. To go ahead: factory_reset confirm");
		return -EINVAL;
	}
	shell_print(sh, "Restarting, to erase all settings, paired devices and files...");
	/* Let the message reach the terminal before the link drops. */
	k_msleep(500);

	nrf_power_gpregret_set(NRF_POWER, 1, RESET_ASKED);
	sys_reboot(SYS_REBOOT_COLD);

	return 0;
}

SHELL_CMD_ARG_REGISTER(factory_reset, NULL,
		       "confirm  Erase everything (settings, paired devices, files) and restart",
		       cmd_factory_reset, 1, 1);
