/*
 * SPDX-License-Identifier: MIT
 *
 * What keeps a firmware upgrade or a file transfer (MCUmgr, over MyCato's
 * Control channel) from going slower than the Bluetooth link carries it: the
 * links are kept awake while one is under way.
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

#include <stdio.h>
#include <string.h>

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/hci.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/mgmt/mcumgr/mgmt/mgmt.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/mgmt/mcumgr/mgmt/callbacks.h>
#include <zephyr/shell/shell.h>

#include <zephyr/sys/byteorder.h>

#include <sdc_hci_vs.h>

#include "app.h"

LOG_MODULE_REGISTER(link, LOG_LEVEL_INF);

#define LINK_AWAKE_MS 3000

static void stat_command(bool done);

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
	stat_command(false);
	wake();
	return MGMT_CB_OK;
}

static void wake_handler(struct k_work *work)
{
	wake();
}

static K_WORK_DEFINE(wake_work, wake_handler);

bool link_transfer_active(void)
{
	/* A plain read: a moment's lag either way does no harm. */
	return awake;
}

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

/* ----------------------------------------------------------- timing --- */
/*
 * Where a transfer's time goes on the board ("link stats"): each MCUmgr
 * request's radio time (its first piece to its last, over the Admin Link),
 * how long it then waits for MCUmgr, and how long MCUmgr takes with it
 * (writing to flash and all). Requests are pipelined, so these overlap: set
 * against the transfer's whole time, they say which one it is waiting on.
 * A transfer starts with the first piece after LINK_AWAKE_MS without any.
 */
#define STAT_QUEUE 8 /* requests received and not started yet, at most */

static struct k_spinlock stat_lock;
static struct stat_state {
	uint32_t requests;
	uint64_t radio_us, radio_max_us;
	uint64_t wait_us;
	uint64_t work_us, work_max_us;
	int64_t begun, ended;         /* ticks: the first piece, the last command done */
	int64_t piece_first;          /* ticks: the packet being received began */
	int64_t done_at[STAT_QUEUE];  /* ticks: packets received, not yet started */
	uint8_t head, count;
	int64_t recv_at;              /* ticks: the command under way began */
} st;

static uint64_t us_since(int64_t from, int64_t to)
{
	return to > from ? k_ticks_to_us_floor64(to - from) : 0;
}

void link_stat_piece(bool first, bool last)
{
	int64_t now = k_uptime_ticks();
	k_spinlock_key_t key = k_spin_lock(&stat_lock);

	if (first) {
		if (!st.begun || k_ticks_to_ms_floor64(now - MAX(st.ended, st.piece_first)) > LINK_AWAKE_MS) {
			memset(&st, 0, sizeof(st));
			st.begun = now;
		}
		st.piece_first = now;
	}
	if (last && st.piece_first) {
		uint64_t radio = us_since(st.piece_first, now);

		st.radio_us += radio;
		st.radio_max_us = MAX(st.radio_max_us, radio);
		if (st.count < STAT_QUEUE) {
			st.done_at[(st.head + st.count++) % STAT_QUEUE] = now;
		}
	}
	k_spin_unlock(&stat_lock, key);
}

static void stat_command(bool done)
{
	int64_t now = k_uptime_ticks();
	k_spinlock_key_t key = k_spin_lock(&stat_lock);

	if (!done) {
		if (st.count) {
			st.wait_us += us_since(st.done_at[st.head], now);
			st.head = (st.head + 1) % STAT_QUEUE;
			st.count--;
		}
		st.recv_at = now;
	} else if (st.recv_at) {
		uint64_t work = us_since(st.recv_at, now);

		st.requests++;
		st.work_us += work;
		st.work_max_us = MAX(st.work_max_us, work);
		st.recv_at = 0;
		st.ended = now;
	}
	k_spin_unlock(&stat_lock, key);
}

static enum mgmt_cb_return on_command_done(uint32_t event, enum mgmt_cb_return prev_status,
					   int32_t *rc, uint16_t *group, bool *abort_more,
					   void *data, size_t data_size)
{
	stat_command(true);
	return MGMT_CB_OK;
}

static struct mgmt_callback done_callback = {
	.callback = on_command_done,
	.event_id = MGMT_EVT_OP_CMD_DONE,
};

static void print_ms(const struct shell *sh, const char *what, uint64_t sum_us, uint64_t max_us,
		     uint32_t n, uint64_t whole_us)
{
	char most[24] = "";

	/* No longest for the queue: the waits overlap. */
	if (max_us) {
		snprintf(most, sizeof(most), ", at most %u ms", (unsigned int)(max_us / 1000));
	}
	shell_print(sh, "%-6s %6u ms  %3u%%  each %u ms%s", what,
		    (unsigned int)(sum_us / 1000),
		    whole_us ? (unsigned int)(sum_us * 100 / whole_us) : 0,
		    n ? (unsigned int)(sum_us / n / 1000) : 0, most);
}

static int cmd_link_stats(const struct shell *sh, size_t argc, char **argv)
{
	k_spinlock_key_t key = k_spin_lock(&stat_lock);
	struct stat_state copy = st;

	k_spin_unlock(&stat_lock, key);
	if (!copy.requests) {
		shell_print(sh, "No transfer since the board started");
		return 0;
	}
	uint64_t whole = us_since(copy.begun, copy.ended);

	shell_print(sh, "%u requests in %u ms", copy.requests, (unsigned int)(whole / 1000));
	print_ms(sh, "radio", copy.radio_us, copy.radio_max_us, copy.requests, whole);
	print_ms(sh, "queued", copy.wait_us, 0, copy.requests, whole);
	print_ms(sh, "work", copy.work_us, copy.work_max_us, copy.requests, whole);
	return 0;
}

/* "link info": every link as the radio has it, the Admin Link's marked. */
static void print_link(struct bt_conn *conn, void *user_data)
{
	const struct shell *sh = user_data;
	struct bt_conn_info info;

	if (bt_conn_get_info(conn, &info) != 0 || info.state != BT_CONN_STATE_CONNECTED) {
		return;
	}
	shell_print(sh, "link: interval %u.%02u ms, latency %u, %s, MTU %u, packets %u out %u in%s",
		    info.le.interval_us / 1000, (info.le.interval_us % 1000) / 10,
		    info.le.latency,
		    info.le.phy->tx_phy == BT_GAP_LE_PHY_2M ? "2M" : "1M",
		    bt_gatt_get_mtu(conn),
		    info.le.data_len->tx_max_len, info.le.data_len->rx_max_len,
		    control_owns(conn) ? "  (Admin Link)" : "");
}

static int cmd_link_info(const struct shell *sh, size_t argc, char **argv)
{
	bt_conn_foreach(BT_CONN_TYPE_LE, print_link, (void *)sh);
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(link_cmds,
	SHELL_CMD(info, NULL, "Every Bluetooth link: interval, radio mode, MTU, packet sizes", cmd_link_info),
	SHELL_CMD(stats, NULL, "Where the last transfer's time went on the board", cmd_link_stats),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(link, &link_cmds, "The Bluetooth links during transfers", NULL);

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

void link_init(void)
{
	mgmt_callback_register(&command_callback);
	mgmt_callback_register(&done_callback);
}
