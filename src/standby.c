/*
 * SPDX-License-Identifier: MIT
 *
 * The standby slot (slot 1, where an upgrade is uploaded) erased ahead of
 * time, so that the next upload only writes.
 *
 * Erasing during an upload, page by page as it went, left the board's flash
 * busy all the time ("link stats": work 98%): each 4 kB page took its erase,
 * about 85 ms, fitted in pieces between radio events, before its write. So
 * pages are no longer erased as an upload goes (CONFIG_IMG_ERASE_PROGRESSIVELY
 * off): MCUmgr checks the slot at the start of an upload, and only if it is
 * not blank erases it then, all at once, before answering the first request.
 * And this erases it beforehand, when nothing is going on: once the running
 * image is confirmed (the old image in the slot is then no longer needed for
 * a revert), nothing waits in the slot to be installed, and no transfer is
 * under way, a page at a time on a thread of the lowest priority, stopping
 * as soon as a transfer starts and trying again later. Once an upload has
 * begun it erases nothing more until the board restarts: the slot then holds
 * an image that is wanted, perhaps not marked to be installed yet.
 */

#include <zephyr/dfu/mcuboot.h>
#include <zephyr/drivers/flash.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/mgmt/mcumgr/mgmt/callbacks.h>
#include <zephyr/storage/flash_map.h>

#include "app.h"

LOG_MODULE_REGISTER(standby, LOG_LEVEL_INF);

#define STANDBY_ID       PARTITION_ID(slot1_partition)
#define START_DELAY_MS   30000  /* after start-up: the board settles, MyCato connects */
#define BUSY_RETRY_MS    30000  /* a transfer under way: looked at again this much later */
#define PAGE             4096

static K_SEM_DEFINE(go, 0, 1);

/*
 * Held for each page erased here, and by an upload starting: so that none
 * starts writing while a page of the slot is being erased.
 */
static K_MUTEX_DEFINE(erase_lock);
static bool uploaded; /* erase_lock: an upload has begun since start-up */

static enum mgmt_cb_return on_upload_started(uint32_t event, enum mgmt_cb_return prev_status,
					     int32_t *rc, uint16_t *group, bool *abort_more,
					     void *data, size_t data_size)
{
	k_mutex_lock(&erase_lock, K_FOREVER);
	uploaded = true;
	k_mutex_unlock(&erase_lock);
	return MGMT_CB_OK;
}

static struct mgmt_callback upload_callback = {
	.callback = on_upload_started,
	.event_id = MGMT_EVT_OP_IMG_MGMT_DFU_STARTED,
};

/* Whether the whole page reads as erased. */
static bool page_blank(const struct flash_area *fa, off_t off)
{
	uint32_t words[32];

	for (off_t at = 0; at < PAGE; at += sizeof(words)) {
		if (flash_area_read(fa, off + at, words, sizeof(words)) != 0) {
			return false;
		}
		for (size_t i = 0; i < ARRAY_SIZE(words); i++) {
			if (words[i] != 0xffffffff) {
				return false;
			}
		}
	}
	return true;
}

/* Whether the slot may be erased now. */
static bool may_erase(void)
{
	return storage_layout_settled() && boot_is_img_confirmed() &&
	       mcuboot_swap_type() == BOOT_SWAP_TYPE_NONE && !link_transfer_active();
}

/* Returns true when the slot is blank, false when it stopped for a transfer. */
static bool erase_slot(void)
{
	const struct flash_area *fa;
	int erased = 0;
	bool done = true;

	if (flash_area_open(STANDBY_ID, &fa) != 0) {
		LOG_WRN("Standby slot not found");
		return true;
	}
	for (off_t off = 0; off + PAGE <= fa->fa_size; off += PAGE) {
		if (page_blank(fa, off)) {
			continue;
		}
		k_mutex_lock(&erase_lock, K_FOREVER);
		if (uploaded || !may_erase()) {
			k_mutex_unlock(&erase_lock);
			done = false;
			break;
		}
		if (!erased) {
			/*
			 * No upload half done is lost: MCUmgr keeps how far one got
			 * in RAM only, so none survives a restart, and none has begun
			 * since (uploaded).
			 */
			LOG_INF("Erasing the standby slot for the next upgrade");
		}
		if (flash_area_erase(fa, off, PAGE) != 0) {
			k_mutex_unlock(&erase_lock);
			LOG_WRN("Could not erase the standby slot at 0x%lx", (long)off);
			done = false;
			break;
		}
		k_mutex_unlock(&erase_lock);
		erased++;
	}
	flash_area_close(fa);
	if (done && erased) {
		LOG_INF("Standby slot erased (%d pages)", erased);
	}
	return done;
}

static void standby_thread(void *p1, void *p2, void *p3)
{
	bool stop;

	mgmt_callback_register(&upload_callback);
	k_sleep(K_MSEC(START_DELAY_MS));
	while (1) {
		k_mutex_lock(&erase_lock, K_FOREVER);
		stop = uploaded;
		k_mutex_unlock(&erase_lock);
		if (stop) {
			return; /* until the board restarts */
		}
		if (!boot_is_img_confirmed() || mcuboot_swap_type() != BOOT_SWAP_TYPE_NONE) {
			/* Not now: told again when the image is confirmed (standby_erase_soon()). */
			k_sem_take(&go, K_FOREVER);
			continue;
		}
		if (erase_slot()) {
			/* Until something is uploaded and installed, and the board restarts. */
			k_sem_take(&go, K_FOREVER);
		} else {
			k_sem_take(&go, K_MSEC(BUSY_RETRY_MS));
		}
	}
}

/* The lowest priority: anything else that wants the CPU has it first. */
K_THREAD_DEFINE(standby_tid, 1024, standby_thread, NULL, NULL, NULL,
		K_LOWEST_APPLICATION_THREAD_PRIO, 0, 0);

void standby_erase_soon(void)
{
	k_sem_give(&go);
}
