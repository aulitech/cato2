/*
 * SPDX-License-Identifier: MIT
 *
 * "free": how much of each of the Cato's memories is free.
 *
 *  ram       What the firmware has not set aside for its variables, buffers
 *            and stacks, less what it has asked for since it started. A stack
 *            counts in full ("kernel thread stacks" shows what each has used).
 *  files     The file system on the QSPI flash (files.c).
 *  settings  The settings' part of the flash, less the settings as they are
 *            now. The values they had before are still there but not counted:
 *            their room is taken back when it is needed. One of the pages is
 *            always kept free for doing that, so it is not counted either.
 *  flash     The firmware's part of the flash, less the firmware.
 */

#include <string.h>

#include <sys_malloc.h>
#include <zephyr/kernel.h>
#include <zephyr/linker/linker-defs.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/sys/mem_stats.h>

#include "app.h"

#define TO_KB(bytes) ((unsigned int)DIV_ROUND_CLOSEST(bytes, 1024))

static void show(const struct shell *sh, const char *what, size_t left, size_t total)
{
	/* The share is rounded down: 100% only if nothing at all is used. */
	shell_print(sh, "%-9s%3u%% free  %4u of %4u KB", what, (unsigned int)(left * 100 / total),
		    TO_KB(left), TO_KB(total));
}

/*
 * How Zephyr stores a setting (settings_nvs.c, nvs.c): its name and its value
 * as an entry each, padded to a word, and 8 bytes for each that say where it
 * is. A page keeps room for two more of those, one that closes it and one
 * that deletes.
 */
#define HEAD       8
#define ENTRY(len) (ROUND_UP(len, 4) + HEAD)
#define PAGE       (CONFIG_SETTINGS_NVS_SECTOR_SIZE_MULT * 4096)
#define ROOM       ((CONFIG_SETTINGS_NVS_SECTOR_COUNT - 1) * (PAGE - 2 * HEAD))

static int add_setting(const char *key, size_t len, settings_read_cb read_cb, void *cb_arg,
		       void *used)
{
	*(size_t *)used += ENTRY(strlen(key)) + ENTRY(len);
	return 0;
}

static int cmd_free(const struct shell *sh, size_t argc, char **argv)
{
	size_t used = ENTRY(sizeof(uint16_t)); /* how many names there are */
	struct sys_memory_stats heap = { 0 };
	size_t left;
	size_t total;
	int err;

	/* Everything after the firmware's own is the heap that malloc() takes from. */
	(void)malloc_runtime_stats_get(&heap);
	show(sh, "ram", heap.free_bytes, KB(CONFIG_SRAM_SIZE));

	err = files_space(&left, &total);
	if (err) {
		shell_print(sh, "%-9snot available (err %d)", "files", err);
	} else {
		show(sh, "files", left, total);
	}

	(void)settings_load_subtree_direct(NULL, add_setting, &used);
	show(sh, "settings", ROOM - MIN(used, ROOM), ROOM);

	total = PARTITION_SIZE(slot0_partition);
	show(sh, "flash", total - MIN((size_t)_flash_used, total), total);
	return 0;
}

SHELL_CMD_REGISTER(free, NULL, "Show how much of each memory is free: ram, files, settings, flash",
		   cmd_free);
