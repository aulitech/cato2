/*
 * SPDX-License-Identifier: MIT
 *
 * PROTOTYPE, for one test on Windows (web/bletest.html); not for main.
 *
 * Does a Bluetooth identity of the board's own that is never paired avoid
 * the Windows problem? Chrome on Windows keeps its own record of a Bluetooth
 * device, and once Windows pairs that device (in its settings) the record
 * goes stale: Chrome cannot connect until it restarts. A device Windows never
 * pairs should never go stale.
 *
 * So the board has a second identity, with an address of its own, advertised
 * as "<name> Control" beside the board's usual one. Its connections are never
 * asked to encrypt, and may not pair. To Windows it is another device, one it
 * has never paired. It offers one service of its own (the rest of the
 * board's services are seen too, the GATT database being one for both
 * identities, but they all need an encrypted link, which this one never
 * has):
 *
 *   echo  write: the bytes come back as a notification
 *   info  read: what this is, the firmware and the name
 *
 * There is NO security here: anyone in range may connect to this identity
 * and use the echo. It does nothing else, so that does no harm; a real
 * control service would need its own authentication.
 */

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/logging/log.h>
#include <app_version.h>
#include <stdio.h>
#include <string.h>

#include "app.h"

LOG_MODULE_REGISTER(control_test, LOG_LEVEL_INF);

#define UUID_BASE(n) BT_UUID_128_ENCODE(0x7c3b0000 | (n), 0x5f1e, 0x4c8a, 0x9d2e, 0x3a6b8f1c2d4e)
#define SERVICE_VAL  UUID_BASE(0x20)
#define UUID_SERVICE BT_UUID_DECLARE_128(SERVICE_VAL)
#define UUID_ECHO    BT_UUID_DECLARE_128(UUID_BASE(0x21))
#define UUID_INFO    BT_UUID_DECLARE_128(UUID_BASE(0x22))

#define ECHO_MAX      244 /* what one notification carries on a 247-byte ATT MTU */
#define ECHO_SLOTS    8
#define RETRY_MS      5

static int id = -1; /* the identity, once made */
static struct bt_le_ext_adv *adv;

bool control_test_owns(struct bt_conn *conn)
{
	struct bt_conn_info info;

	return id > 0 && bt_conn_get_info(conn, &info) == 0 && info.id == id;
}

/* ---------------------------------------------------------------- echo --- */

struct chunk {
	struct bt_conn *conn;
	uint16_t len;
	uint8_t data[ECHO_MAX];
};

/* Notified from a work item: not from the Bluetooth thread that wrote them. */
K_MSGQ_DEFINE(echo_q, sizeof(struct chunk), ECHO_SLOTS, 4);
static atomic_t dropped;

static void echo_send(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(echo_work, echo_send);

static ssize_t write_echo(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			  const void *buf, uint16_t len, uint16_t offset, uint8_t flags);
static ssize_t read_info(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			 void *buf, uint16_t len, uint16_t offset);

BT_GATT_SERVICE_DEFINE(control_test_service,
	BT_GATT_PRIMARY_SERVICE(UUID_SERVICE),
	BT_GATT_CHARACTERISTIC(UUID_ECHO,
			       BT_GATT_CHRC_WRITE | BT_GATT_CHRC_WRITE_WITHOUT_RESP |
			       BT_GATT_CHRC_NOTIFY,
			       BT_GATT_PERM_WRITE, NULL, write_echo, NULL),
	BT_GATT_CCC(NULL, BT_GATT_PERM_READ | BT_GATT_PERM_WRITE),
	BT_GATT_CHARACTERISTIC(UUID_INFO, BT_GATT_CHRC_READ, BT_GATT_PERM_READ,
			       read_info, NULL, NULL),
);

#define ECHO_ATTR (&control_test_service.attrs[1])

static ssize_t write_echo(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			  const void *buf, uint16_t len, uint16_t offset, uint8_t flags)
{
	struct chunk chunk;

	/* Only on the identity under test. */
	if (!control_test_owns(conn)) {
		return BT_GATT_ERR(BT_ATT_ERR_WRITE_NOT_PERMITTED);
	}
	if (offset != 0 || len > ECHO_MAX) {
		return BT_GATT_ERR(BT_ATT_ERR_INVALID_ATTRIBUTE_LEN);
	}
	chunk.conn = bt_conn_ref(conn);
	chunk.len = len;
	memcpy(chunk.data, buf, len);
	if (k_msgq_put(&echo_q, &chunk, K_NO_WAIT) != 0) {
		bt_conn_unref(chunk.conn);
		atomic_inc(&dropped);
		return BT_GATT_ERR(BT_ATT_ERR_PREPARE_QUEUE_FULL);
	}
	k_work_reschedule(&echo_work, K_NO_WAIT);
	return len;
}

static void echo_send(struct k_work *work)
{
	struct chunk chunk;

	while (k_msgq_peek(&echo_q, &chunk) == 0) {
		int err = bt_gatt_notify(chunk.conn, ECHO_ATTR, chunk.data, chunk.len);

		if (err == -ENOMEM || err == -ENOBUFS || err == -EAGAIN) {
			/* No buffer free: the same chunk again shortly. */
			k_work_reschedule(&echo_work, K_MSEC(RETRY_MS));
			return;
		}
		if (err) {
			atomic_inc(&dropped); /* not subscribed, or gone */
		}
		(void)k_msgq_get(&echo_q, &chunk, K_NO_WAIT);
		bt_conn_unref(chunk.conn);
	}
}

static ssize_t read_info(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			 void *buf, uint16_t len, uint16_t offset)
{
	char text[96];
	struct bt_conn_info info;
	int n;

	if (!control_test_owns(conn)) {
		return BT_GATT_ERR(BT_ATT_ERR_READ_NOT_PERMITTED);
	}
	(void)bt_conn_get_info(conn, &info);
	n = snprintf(text, sizeof(text), "control test 1; firmware %s; identity %u; %s; dropped %ld",
		     APP_VERSION_STRING, info.id, bt_get_name(), (long)atomic_get(&dropped));
	return bt_gatt_attr_read(conn, attr, buf, len, offset, text, MIN(n, (int)sizeof(text)));
}

/* --------------------------------------------------------- advertising --- */

static const uint8_t ad_flags[] = { BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR };
static const uint8_t service_uuid[] = { SERVICE_VAL };

static void adv_start(struct k_work *work)
{
	char name[CONFIG_BT_DEVICE_NAME_MAX + sizeof(" Control")];
	size_t len;
	struct bt_data ad[2];
	const struct bt_data sd[] = {
		BT_DATA(BT_DATA_UUID128_ALL, service_uuid, sizeof(service_uuid)),
	};
	int err;

	if (!adv) {
		return;
	}
	snprintf(name, sizeof(name), "%s Control", bt_get_name());
	/* What fits beside the flags in a legacy advertising packet. */
	len = MIN(strlen(name), BT_GAP_ADV_MAX_ADV_DATA_LEN - 3 - 2);
	ad[0] = (struct bt_data)BT_DATA(BT_DATA_FLAGS, ad_flags, sizeof(ad_flags));
	ad[1] = (struct bt_data)BT_DATA(len < strlen(name) ? BT_DATA_NAME_SHORTENED
							    : BT_DATA_NAME_COMPLETE, name, len);

	err = bt_le_ext_adv_set_data(adv, ad, ARRAY_SIZE(ad), sd, ARRAY_SIZE(sd));
	if (err) {
		LOG_WRN("Control test advertising data not set (err %d)", err);
		return;
	}
	err = bt_le_ext_adv_start(adv, BT_LE_EXT_ADV_START_DEFAULT);
	/* -EALREADY: advertising. -ENOMEM: no connection free, tried again on the next recycle. */
	if (err && err != -EALREADY && err != -ENOMEM) {
		LOG_WRN("Control test advertising not started (err %d)", err);
	}
}

static K_WORK_DEFINE(adv_work, adv_start);

void control_test_advertise(void)
{
	k_work_submit(&adv_work);
}

int control_test_init(void)
{
	bt_addr_le_t addrs[CONFIG_BT_ID_MAX];
	size_t count = ARRAY_SIZE(addrs);
	struct bt_le_adv_param param = BT_LE_ADV_PARAM_INIT(
		BT_LE_ADV_OPT_CONN, BT_GAP_ADV_FAST_INT_MIN_2, BT_GAP_ADV_FAST_INT_MAX_2, NULL);
	char addr[BT_ADDR_LE_STR_LEN];
	int err;

	/* Made once, then kept with the Bluetooth settings. */
	bt_id_get(addrs, &count);
	if (count < 2) {
		err = bt_id_create(NULL, NULL);
		if (err < 0) {
			LOG_ERR("Control test identity not made (err %d)", err);
			return err;
		}
		id = err;
		count = ARRAY_SIZE(addrs);
		bt_id_get(addrs, &count);
	} else {
		id = 1;
	}

	param.id = id;
	err = bt_le_ext_adv_create(&param, NULL, &adv);
	if (err) {
		LOG_ERR("Control test advertising set not made (err %d)", err);
		id = -1;
		return err;
	}
	bt_addr_le_to_str(&addrs[id], addr, sizeof(addr));
	LOG_INF("Control test identity %d at %s", id, addr);
	control_test_advertise();
	return 0;
}
