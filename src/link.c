/*
 * SPDX-License-Identifier: MIT
 *
 * Two things that keep a firmware upgrade or a file transfer (MCUmgr) from
 * going slower than the Bluetooth link carries it: the links are kept awake
 * while one is under way, and responses are sent without a wait after every
 * notification (further down).
 *
 * A host may give a link "peripheral latency": leave to skip that many
 * connection events when the board has nothing to send, which is what lets a
 * mouse idle on very little power. Apple hosts give a HID device a latency of
 * 22, at a 15 ms interval. The radio takes the leave whenever its transmit
 * queue is empty, and that happens all through a transfer: while the board
 * is waiting for the next piece it sleeps through up to a third of a second
 * of events in which the host may be sending it. Measured on a Mac, a link
 * with nothing to send attended six connection events in ten.
 *
 * So for as long as MCUmgr commands keep arriving, and LINK_AWAKE_MS after
 * the last, the radio is told to attend every connection event on every
 * link. After that the links are allowed their latency again.
 */

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/hci.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/mgmt/mcumgr/mgmt/mgmt.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/mgmt/mcumgr/mgmt/callbacks.h>
#include <zephyr/mgmt/mcumgr/transport/smp_bt.h>

#include <zephyr/sys/byteorder.h>

#include <sdc_hci_vs.h>

#include "app.h"

LOG_MODULE_REGISTER(link, LOG_LEVEL_INF);

#define LINK_AWAKE_MS 3000

/*
 * Guards the two below. Commands arrive on the MCUmgr thread, the time-out
 * runs on the system work queue and links come and go on the Bluetooth
 * thread.
 */
static K_MUTEX_DEFINE(lock);
static bool awake;            /* MCUmgr is in use */
static uint32_t links_awake;  /* links told to skip nothing, by bt_conn_index() */

BUILD_ASSERT(CONFIG_BT_MAX_CONN <= 32);

static int set_latency(struct bt_conn *conn, bool allowed)
{
	sdc_hci_cmd_vs_peripheral_latency_mode_set_t *params;
	struct net_buf *buf;
	uint16_t handle;
	int err;

	err = bt_hci_get_conn_handle(conn, &handle);
	if (err) {
		return err;
	}
	buf = bt_hci_cmd_alloc(K_FOREVER);
	if (buf == NULL) {
		return -ENOBUFS;
	}
	params = net_buf_add(buf, sizeof(*params));
	params->conn_handle = sys_cpu_to_le16(handle);
	params->mode = allowed ? SDC_HCI_VS_PERIPHERAL_LATENCY_MODE_ENABLE
			       : SDC_HCI_VS_PERIPHERAL_LATENCY_MODE_DISABLE;

	return bt_hci_cmd_send_sync(SDC_HCI_OPCODE_CMD_VS_PERIPHERAL_LATENCY_MODE_SET, buf, NULL);
}

/* With the lock held: bring one link in line with "awake". */
static void apply(struct bt_conn *conn, void *data)
{
	struct bt_conn_info info;
	uint32_t bit = BIT(bt_conn_index(conn));

	if (bt_conn_get_info(conn, &info) != 0 || info.state != BT_CONN_STATE_CONNECTED) {
		return;
	}
	if (awake == ((links_awake & bit) != 0)) {
		return;
	}
	/* A link that goes away in the middle refuses: its bit is cleared below. */
	if (set_latency(conn, !awake) == 0) {
		WRITE_BIT(links_awake, bt_conn_index(conn), awake);
	}
}

static void sleep_handler(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(sleep_work, sleep_handler);
static int64_t last_command_ms;

static void sleep_handler(struct k_work *work)
{
	k_mutex_lock(&lock, K_FOREVER);
	/* A command may have arrived while this waited for the lock. */
	if (k_uptime_get() - last_command_ms >= LINK_AWAKE_MS) {
		awake = false;
		bt_conn_foreach(BT_CONN_TYPE_LE, apply, NULL);
	} else {
		k_work_reschedule(&sleep_work, K_MSEC(LINK_AWAKE_MS));
	}
	k_mutex_unlock(&lock);
}

/* Not from the Bluetooth thread: telling the radio waits for its answer. */
static void wake(void)
{
	k_mutex_lock(&lock, K_FOREVER);
	awake = true;
	last_command_ms = k_uptime_get();
	/* Every time, for the links that have connected since the last. */
	bt_conn_foreach(BT_CONN_TYPE_LE, apply, NULL);
	k_work_reschedule(&sleep_work, K_MSEC(LINK_AWAKE_MS));
	k_mutex_unlock(&lock);
}

static enum mgmt_cb_return on_command(uint32_t event, enum mgmt_cb_return prev_status,
				      int32_t *rc, uint16_t *group, bool *abort_more,
				      void *data, size_t data_size)
{
	wake();
	return MGMT_CB_OK;
}

static void wake_handler(struct k_work *work)
{
	wake();
}

static K_WORK_DEFINE(wake_work, wake_handler);

void link_keep_awake(void)
{
	/* Once a second is enough: the links stay awake LINK_AWAKE_MS. */
	static atomic_t last_s;
	atomic_val_t now_s = (atomic_val_t)(k_uptime_get() / 1000);

	if (atomic_set(&last_s, now_s) != now_s) {
		k_work_submit(&wake_work);
	}
}

static struct mgmt_callback command_callback = {
	.callback = on_command,
	.event_id = MGMT_EVT_OP_CMD_RECV,
};

/* A new link in the same place starts with its latency allowed. */
static void on_disconnected(struct bt_conn *conn, uint8_t reason)
{
	k_mutex_lock(&lock, K_FOREVER);
	WRITE_BIT(links_awake, bt_conn_index(conn), 0);
	k_mutex_unlock(&lock);
}

BT_CONN_CB_DEFINE(link_callbacks) = {
	.disconnected = on_disconnected,
};

/* ------------------------------------------------- responses without waits --- */

/*
 * MCUmgr's Bluetooth transport sends a response as notifications of up to the
 * link's MTU, and after each one waits until the radio reports it delivered
 * before it hands over the next. That is one notification every three or four
 * connection events, however many the host would take: a fetched file crawls,
 * and every answer to an upload request holds up the request behind it.
 *
 * The transport is the SDK's, so the wait is undone from outside: its calls
 * to bt_gatt_notify_cb() come here (the linker's --wrap, see CMakeLists.txt),
 * and its "delivered" callback is called as soon as the notification is
 * queued. What is still in the queue is bounded here instead, at
 * NOTIFY_WINDOW, which leaves transmit buffers over for the mouse and the
 * console. Every other notification passes straight through.
 */

#define NOTIFY_WINDOW 5
/* Deliveries are reported within a connection event or two; long after that, they were lost. */
#define NOTIFY_WAIT K_MSEC(1000)

BUILD_ASSERT(NOTIFY_WINDOW < CONFIG_BT_ATT_TX_COUNT && NOTIFY_WINDOW < CONFIG_BT_CONN_TX_MAX);

int __real_bt_gatt_notify_cb(struct bt_conn *conn, struct bt_gatt_notify_params *params);

static K_SEM_DEFINE(notify_window, NOTIFY_WINDOW, NOTIFY_WINDOW);

static void notify_delivered(struct bt_conn *conn, void *user_data)
{
	k_sem_give(&notify_window);
}

int __wrap_bt_gatt_notify_cb(struct bt_conn *conn, struct bt_gatt_notify_params *params)
{
	struct bt_gatt_notify_params queued;
	int err;

	if (params->attr == NULL || params->func == NULL ||
	    bt_uuid_cmp(params->attr->uuid, SMP_BT_CHR_UUID) != 0) {
		return __real_bt_gatt_notify_cb(conn, params);
	}

	if (k_sem_take(&notify_window, NOTIFY_WAIT) != 0) {
		/*
		 * Nothing reported delivered for a long time: the reports were
		 * lost with a link that went away. Start again with the window
		 * open; this one takes its place in it.
		 */
		for (int i = 1; i < NOTIFY_WINDOW; i++) {
			k_sem_give(&notify_window);
		}
	}

	queued = *params;
	queued.func = notify_delivered;
	queued.user_data = NULL;
	err = __real_bt_gatt_notify_cb(conn, &queued);
	if (err) {
		/* Not queued, so it will not be reported delivered either. */
		k_sem_give(&notify_window);
		return err;
	}

	/* What the transport waits for. */
	params->func(conn, params->user_data);
	return 0;
}

void link_init(void)
{
	mgmt_callback_register(&command_callback);
}
