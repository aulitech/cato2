/*
 * SPDX-License-Identifier: MIT
 *
 * Following the flash layout as it changed (dts/mcuboot_partitions.dtsi),
 * once, the first time firmware with each layout starts, before the
 * settings are read; and refusing, over Bluetooth, firmware from before the
 * layout this one has.
 *
 * Layout 1: the settings in nine pages from 0xeb000, of which their store
 *   (NVS, a ring of eight sectors of a page each) used the first eight.
 * Layout 2: the settings in eight pages from 0xec000; MCUboot 20 KB, slot 0
 *   at 0x6000 and slot 1 at 0x79000, both internal.
 * Layout 3 (firmware 0.16.8): MCUboot 24 KB, slot 0 at 0x7000 up to
 *   0xe8000, slot 1 on the QSPI flash, and the settings in twelve pages from
 *   0xe8000, the last eight of which are layout 2's.
 *
 * A Cato moves to layout 3 only over USB, which writes MCUboot and the
 * firmware, and erases the end of slot 0 (sysbuild.cmake), but nothing from
 * 0xea000 up (the UF2 bootloader refuses it) and nothing on the QSPI flash
 * (it cannot reach it): the settings are where layout 2 left them, and so
 * are layout 2's files, where layout 3 has slot 1.
 *
 * Each step is recorded, when it is done, in a word of the UICR, which keeps
 * its value through upgrades and resets and can be written only once. Until
 * then every start goes through the step again, and each leaves things so
 * that the next start can pick up wherever a power cut left them.
 */

#include <string.h>
#include <zephyr/device.h>
#include <zephyr/drivers/flash.h>
#include <zephyr/kvss/nvs.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/mgmt/mcumgr/mgmt/mgmt_defines.h>
#include <zephyr/mgmt/mcumgr/mgmt/callbacks.h>
#include <zephyr/mgmt/mcumgr/grp/img_mgmt/img_mgmt.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/crc.h>
#include <nrfx_nvmc.h>

#include "app.h"

LOG_MODULE_REGISTER(storage_layout, LOG_LEVEL_INF);

#define PAGE 4096

/* Layout 1's first page, which layout 2 has as its last. */
#define L1_FIRST_PAGE 0xeb000
#define L2_STORE      0xec000
#define L2_PAGES      8
#define L2_LAST_PAGE  (L2_STORE + (L2_PAGES - 1) * PAGE)

#define STORE       PARTITION_OFFSET(storage_partition)
#define STORE_PAGES (PARTITION_SIZE(storage_partition) / PAGE)
#define SLOT0_END   (PARTITION_OFFSET(slot0_partition) + PARTITION_SIZE(slot0_partition))

BUILD_ASSERT(STORE + STORE_PAGES * PAGE == L2_STORE + L2_PAGES * PAGE && STORE < L2_STORE,
	     "layout 2's store is the end of this one");
BUILD_ASSERT(SLOT0_END == STORE, "slot 0 ends where the store begins");

/*
 * Where layout 2's settings are kept while the new store is written: the
 * first pages of slot 1, on the QSPI flash, where layout 2 had its files
 * (which layout 3 does not keep). Until the settings are in their new store
 * nothing else may write there: Bluetooth uploads and erases of slot 1 are
 * refused, and the standby slot is not erased (storage_layout_settled()).
 * Offsets in SCRATCH are from the start of slot 1.
 */
#define SCRATCH_ID    PARTITION_ID(slot1_partition)
#define SCRATCH_PAGES 3
BUILD_ASSERT(PARTITION_SIZE(slot1_partition) >= SCRATCH_PAGES * PAGE);

/* The store's ids (Zephyr's settings_nvs.c): the last name's id, names, and their values. */
#define NAMECNT_ID     0x8000
#define NAME_ID_OFFSET 0x4000

/*
 * CUSTOMER[1] and [2] were written by a test build with a 16 KB store, never
 * released, on one Cato: not to be used again.
 */
#define DONE 0x00000001
#define MARK_L2       (&NRF_UICR->CUSTOMER[0]) /* layout 1's first page carried over */
#define MARK_L3_KEPT  (&NRF_UICR->CUSTOMER[3]) /* the settings in their new store */
#define MARK_L3_CLEAN (&NRF_UICR->CUSTOMER[4]) /* what layout 2 left erased */

static const struct device *const flash = DEVICE_DT_GET(DT_CHOSEN(zephyr_flash_controller));
static const struct flash_area *scratch; /* open while layout_2_to_3() runs */

/* -1 on a read error, 1 if the page is erased or the same as another, else 0. */
static int page_is(off_t page, const off_t *same_as)
{
	uint8_t a[128];
	uint8_t b[sizeof(a)];

	memset(b, 0xff, sizeof(b));
	for (off_t at = 0; at < PAGE; at += sizeof(a)) {
		if (flash_read(flash, page + at, a, sizeof(a)) != 0 ||
		    (same_as != NULL && flash_read(flash, *same_as + at, b, sizeof(b)) != 0)) {
			return -1;
		}
		if (memcmp(a, b, sizeof(a)) != 0) {
			return 0;
		}
	}
	return 1;
}

static void mark(volatile uint32_t *word)
{
	nrfx_nvmc_word_write((uint32_t)word, DONE);
}

/*
 * Layout 1 to 2: the store's old first page, now the last of slot 1 in
 * layout 2 (and somewhere in slot 0 in layout 3), copied to the page the
 * store did not have before, its new last. The store is a ring of sectors,
 * so its first turning up as its last is the same ring. The old page is
 * erased only once its copy has been read back and compared.
 */
static void layout_1_to_2(void)
{
	const off_t from = L1_FIRST_PAGE;
	const off_t to = L2_LAST_PAGE;
	uint8_t chunk[128];
	int blank = page_is(from, NULL);

	if (blank < 0) {
		return;
	}
	if (!blank) {
		/* Anything already in the new page is a copy that was cut short. */
		if (page_is(to, NULL) != 1 && flash_erase(flash, to, PAGE) != 0) {
			return;
		}
		for (off_t at = 0; at < PAGE; at += sizeof(chunk)) {
			if (flash_read(flash, from + at, chunk, sizeof(chunk)) != 0 ||
			    flash_write(flash, to + at, chunk, sizeof(chunk)) != 0) {
				return;
			}
		}
		if (page_is(to, &from) != 1 || flash_erase(flash, from, PAGE) != 0) {
			return;
		}
		LOG_INF("Settings moved to their place in flash layout 2");
	}
	mark(MARK_L2);
}

/*
 * Layout 2 to 3. The new store holds the old, so the old one's settings
 * are first copied out, to SCRATCH, as a list of its entries (each one's id,
 * length and bytes, padded to a word) behind a header written last: with a
 * header and a matching CRC, the list is whole. From the list the new store
 * is erased and written; then the word in the UICR. A start that finds the
 * list whole writes the store from it again; one that does not reads the old
 * store again, which nothing has touched until the list was whole.
 */
struct list_head {
	uint32_t magic;
	uint32_t len;   /* of the entries, after the header */
	uint32_t crc;   /* CRC-32 of the entries */
	uint32_t count;
};

#define LIST_MAGIC 0x334c4743 /* "CGL3" */
#define LIST_ROOM  (SCRATCH_PAGES * PAGE - sizeof(struct list_head))
#define VALUE_MAX  1024 /* the largest setting is a few hundred bytes */

static uint8_t entry_buf[4 + VALUE_MAX] __aligned(4); /* written to flash a word at a time */

/* Whether the list in SCRATCH is whole, with its header into head. */
static bool list_whole(struct list_head *head)
{
	uint8_t chunk[128];
	uint32_t crc = 0;

	if (flash_area_read(scratch, 0, head, sizeof(*head)) != 0 || head->magic != LIST_MAGIC ||
	    head->len > LIST_ROOM) {
		return false;
	}
	for (uint32_t at = 0; at < head->len; at += sizeof(chunk)) {
		size_t n = MIN(sizeof(chunk), head->len - at);

		if (flash_area_read(scratch, sizeof(*head) + at, chunk, n) != 0) {
			return false;
		}
		crc = crc32_ieee_update(crc, chunk, n);
	}
	return crc == head->crc;
}

/* Copies one entry of the old store, if it has it, to the list at *at. */
static int list_add(struct nvs_fs *old, uint16_t id, uint32_t *at, uint32_t *crc,
		    uint32_t *count)
{
	ssize_t len = nvs_read(old, id, &entry_buf[4], VALUE_MAX);
	size_t size;

	if (len == -ENOENT) {
		return 0;
	}
	if (len < 0 || len > VALUE_MAX) {
		LOG_ERR("Setting %04x unreadable or too large (%d)", id, (int)len);
		return len < 0 ? (int)len : -EFBIG;
	}
	sys_put_le16(id, &entry_buf[0]);
	sys_put_le16((uint16_t)len, &entry_buf[2]);
	size = ROUND_UP(4 + len, 4);
	memset(&entry_buf[4 + len], 0xff, size - 4 - len);
	if (*at + size > LIST_ROOM) {
		return -ENOSPC;
	}
	if (flash_area_write(scratch, sizeof(struct list_head) + *at, entry_buf, size) != 0) {
		return -EIO;
	}
	*crc = crc32_ieee_update(*crc, entry_buf, size);
	*at += size;
	(*count)++;
	return 0;
}

/* The old store's settings to the list; an old store that cannot be read gives an empty one. */
static int list_make(void)
{
	struct nvs_fs old = {
		.offset = L2_STORE,
		.sector_size = PAGE,
		.sector_count = L2_PAGES,
		.flash_device = flash,
	};
	struct list_head head = { .magic = LIST_MAGIC };
	uint16_t last = NAMECNT_ID;
	int err;

	if (flash_area_erase(scratch, 0, SCRATCH_PAGES * PAGE) != 0) {
		return -EIO;
	}
	err = nvs_mount(&old);
	if (err) {
		/* Not a store (a new Cato, or one that ran other firmware): nothing to keep. */
		LOG_WRN("No settings store of flash layout 2 (err %d)", err);
	} else if (nvs_read(&old, NAMECNT_ID, &last, sizeof(last)) == sizeof(last)) {
		err = list_add(&old, NAMECNT_ID, &head.len, &head.crc, &head.count);
		for (uint32_t id = NAMECNT_ID + 1; !err && id <= last; id++) {
			err = list_add(&old, id, &head.len, &head.crc, &head.count);
			err = err ?: list_add(&old, id + NAME_ID_OFFSET, &head.len, &head.crc,
					      &head.count);
		}
		if (err) {
			return err;
		}
	}
	/* The header last: from now on the list stands for the old store. */
	return flash_area_write(scratch, 0, &head, sizeof(head)) != 0 ? -EIO : 0;
}

/* The new store, erased and written from the list, and read back. */
static int list_apply(const struct list_head *head)
{
	struct nvs_fs store = {
		.offset = STORE,
		.sector_size = PAGE,
		.sector_count = STORE_PAGES,
		.flash_device = flash,
	};
	static uint8_t check[VALUE_MAX];
	int err;

	if (flash_erase(flash, STORE, STORE_PAGES * PAGE) != 0) {
		return -EIO;
	}
	err = nvs_mount(&store);
	if (err) {
		return err;
	}
	for (int pass = 0; pass < 2; pass++) {
		for (uint32_t at = 0; at < head->len;) {
			uint16_t id;
			uint16_t len;

			if (flash_area_read(scratch, sizeof(*head) + at, entry_buf, 4) != 0) {
				return -EIO;
			}
			id = sys_get_le16(&entry_buf[0]);
			len = sys_get_le16(&entry_buf[2]);
			if (len > VALUE_MAX ||
			    flash_area_read(scratch, sizeof(*head) + at + 4, &entry_buf[4], len) != 0) {
				return -EIO;
			}
			if (pass == 0) {
				ssize_t wrote = nvs_write(&store, id, &entry_buf[4], len);

				if (wrote < 0) {
					return (int)wrote;
				}
			} else if (nvs_read(&store, id, check, sizeof(check)) != len ||
				   memcmp(check, &entry_buf[4], len) != 0) {
				return -EIO;
			}
			at += ROUND_UP(4 + len, 4);
		}
	}
	return 0;
}

static void layout_2_to_3(void)
{
	struct list_head head;
	int err = flash_area_open(SCRATCH_ID, &scratch);

	if (err || !flash_area_device_is_ready(scratch)) {
		LOG_ERR("No room on the QSPI flash to copy the settings to (err %d)", err);
		return;
	}
	if (!list_whole(&head)) {
		err = list_make();
		if (err || !list_whole(&head)) {
			LOG_ERR("Could not copy the settings out of the old store (err %d)", err);
			goto out;
		}
	}
	err = list_apply(&head);
	if (err) {
		LOG_ERR("Could not write the settings to their new store (err %d)", err);
		goto out;
	}
	mark(MARK_L3_KEPT);
	LOG_INF("Settings moved to flash layout 3: %u entries, %u bytes", head.count, head.len);
out:
	flash_area_close(scratch);
}

/* Erases a part of a flash area, from its start or (negative) from its end. */
static int area_erase(uint8_t id, off_t from, size_t len)
{
	const struct flash_area *fa;
	int err = flash_area_open(id, &fa);

	if (!err) {
		err = flash_area_erase(fa, from < 0 ? fa->fa_size + from : from, len);
		flash_area_close(fa);
	}
	return err;
}

/*
 * What layout 2 left where layout 3 has other things, erased, all on the
 * QSPI flash, where the files were: the start of slot 1 (the list, where an
 * image has its header) and its end (MCUboot's notes), and the start of the
 * files, which then find no file system and make a new one.
 */
static void layout_3_clean(void)
{
	int err = area_erase(SCRATCH_ID, 0, SCRATCH_PAGES * PAGE);

	err = err ?: area_erase(PARTITION_ID(slot1_partition), -2 * PAGE, 2 * PAGE);
	err = err ?: area_erase(PARTITION_ID(files_partition), 0, 2 * PAGE);
	if (err) {
		LOG_ERR("Could not erase what the old flash layout left (err %d)", err);
		return;
	}
	mark(MARK_L3_CLEAN);
	LOG_INF("Flash layout 3: the old layout's leftovers erased; the files start afresh");
}

bool storage_layout_settled(void)
{
	/* Once the settings are in their new store, the list is not needed. */
	return *MARK_L3_KEPT != 0xffffffff;
}

void storage_follow_layout(void)
{
	if (*MARK_L3_CLEAN != 0xffffffff || !device_is_ready(flash)) {
		return;
	}
	if (*MARK_L2 == 0xffffffff) {
		layout_1_to_2();
	}
	if (*MARK_L2 != 0xffffffff && *MARK_L3_KEPT == 0xffffffff) {
		layout_2_to_3();
	}
	if (*MARK_L3_KEPT != 0xffffffff) {
		layout_3_clean();
	}
}

/*
 * Firmware from before layout 3 runs from 0x6000, and finds its settings
 * and its slot 1 where layout 3 has other things: an upload of it is
 * refused, at its first piece, by the version in its header. MyCato does
 * not offer it (it is built for another layout), but another MCUmgr client
 * might.
 */
#define IMAGE_MAGIC 0x96f3b83d
#define LAYOUT_3_MAJOR 0
#define LAYOUT_3_MINOR 16
#define LAYOUT_3_PATCH 8

static enum mgmt_cb_return upload_check(uint32_t event, enum mgmt_cb_return prev_status,
					int32_t *rc, uint16_t *group, bool *abort_more,
					void *data, size_t data_size)
{
	const struct img_mgmt_upload_check *check = data;
	const struct img_mgmt_upload_req *req;
	const uint8_t *p;
	uint32_t version;

	if (data_size != sizeof(*check)) {
		return MGMT_CB_OK;
	}
	req = check->req;
	p = req->img_data.value;
	/* A header that is not an image's is refused by MCUmgr itself. */
	if (req->off != 0 || req->img_data.len < 24 || sys_get_le32(p) != IMAGE_MAGIC) {
		return MGMT_CB_OK;
	}
	version = ((uint32_t)p[20] << 24) | ((uint32_t)p[21] << 16) | sys_get_le16(&p[22]);
	if (version < ((LAYOUT_3_MAJOR << 24) | (LAYOUT_3_MINOR << 16) | LAYOUT_3_PATCH)) {
		LOG_WRN("Upload of firmware %u.%u.%u refused: it is for an earlier flash layout",
			p[20], p[21], sys_get_le16(&p[22]));
		*rc = MGMT_ERR_EBADSTATE;
		return MGMT_CB_ERROR_RC;
	}
	return MGMT_CB_OK;
}

static struct mgmt_callback upload_check_callback = {
	.callback = upload_check,
	.event_id = MGMT_EVT_OP_IMG_MGMT_DFU_CHUNK,
};

/*
 * Until the settings are in their new store, their only copy may be the
 * list in slot 1: an upload, or an erase of the slot, is refused before
 * MCUmgr touches the slot. A Cato that cannot finish moving its settings
 * says so in its log at every start; a USB upgrade is the way out.
 */
static enum mgmt_cb_return slot1_guard(uint32_t event, enum mgmt_cb_return prev_status,
				       int32_t *rc, uint16_t *group, bool *abort_more,
				       void *data, size_t data_size)
{
	const struct mgmt_evt_op_cmd_arg *cmd = data;

	if (data_size != sizeof(*cmd) || cmd->group != MGMT_GROUP_ID_IMAGE ||
	    (cmd->id != IMG_MGMT_ID_UPLOAD && cmd->id != IMG_MGMT_ID_ERASE) ||
	    storage_layout_settled()) {
		return MGMT_CB_OK;
	}
	LOG_WRN("Upgrade refused: the settings have not finished moving to flash layout 3");
	*rc = MGMT_ERR_EBUSY;
	return MGMT_CB_ERROR_RC;
}

static struct mgmt_callback slot1_guard_callback = {
	.callback = slot1_guard,
	.event_id = MGMT_EVT_OP_CMD_RECV,
};

static int upload_check_init(void)
{
	mgmt_callback_register(&upload_check_callback);
	mgmt_callback_register(&slot1_guard_callback);
	return 0;
}

SYS_INIT(upload_check_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);
