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
 *
 * Also here: how often a send found no buffer free ("link buffers", below).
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
#include <zephyr/sys/iterable_sections.h>
#include <zephyr/net_buf.h>

#include <sdc_hci_vs.h>
#include <bluetooth/hci_vs_sdc.h>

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

bool link_mcumgr_active(void)
{
	int64_t last;
	bool any;
	k_spinlock_key_t key = k_spin_lock(&stat_lock);

	last = MAX(MAX(st.ended, st.piece_first), st.recv_at);
	any = last != 0;
	k_spin_unlock(&stat_lock, key);
	return any && k_ticks_to_ms_floor64(k_uptime_ticks() - last) < LINK_AWAKE_MS;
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
		shell_print(sh, "No transfer since the Cato started");
		return 0;
	}
	uint64_t whole = us_since(copy.begun, copy.ended);

	shell_print(sh, "%u requests in %u ms", copy.requests, (unsigned int)(whole / 1000));
	print_ms(sh, "radio", copy.radio_us, copy.radio_max_us, copy.requests, whole);
	print_ms(sh, "queued", copy.wait_us, 0, copy.requests, whole);
	print_ms(sh, "work", copy.work_us, copy.work_max_us, copy.requests, whole);
	return 0;
}

/* A connected device's name for a link line: ' "name"', or nothing if not known. */
static void link_name(struct bt_conn *conn, char *buf, size_t size)
{
	char name[16];

	bonds_link_name(conn, name, sizeof(name));
	if (name[0] == '\0') {
		buf[0] = '\0';
	} else {
		snprintf(buf, size, " \"%s\"", name);
	}
}

/* "link info": every link as the radio has it, the Admin Link's marked. */
static bool link_weak(struct bt_conn *conn); /* weak links, below */

static void print_link(struct bt_conn *conn, void *user_data)
{
	const struct shell *sh = user_data;
	struct bt_conn_info info;

	if (bt_conn_get_info(conn, &info) != 0 || info.state != BT_CONN_STATE_CONNECTED) {
		return;
	}
	char name[24];

	link_name(conn, name, sizeof(name));
	shell_print(sh, "link: interval %u.%02u ms, latency %u, timeout %u ms, %s%s, MTU %u, "
		    "packets up to %u bytes out, %u in%s%s",
		    info.le.interval_us / 1000, (info.le.interval_us % 1000) / 10,
		    info.le.latency, info.le.timeout * 10,
		    info.le.phy->tx_phy == BT_GAP_LE_PHY_2M ? "2M" : "1M",
		    link_weak(conn) ? ", weak: +8 dBm" : "",
		    bt_gatt_get_mtu(conn),
		    info.le.data_len->tx_max_len, info.le.data_len->rx_max_len,
		    control_owns(conn) ? "  (Admin Link)" : "", name);
}

static int cmd_link_info(const struct shell *sh, size_t argc, char **argv)
{
	bt_conn_foreach(BT_CONN_TYPE_LE, print_link, (void *)sh);
	return 0;
}

/* ------------------------------------------------- send buffers --- */
/*
 * Every link draws on the same few send buffers (CONFIG_BT_ATT_TX_COUNT,
 * README's "Bluetooth: what goes out first"), and a send that finds none free
 * fails at once. "link buffers" counts that for each sender since the Cato
 * started or "link buffers clear": HID reports (hid.c's send_to(), the TV's
 * too), 6D changes tried again, and the Admin Link's frames (control.c),
 * which wait instead. It shows the stack's own pools too, free now and at
 * most in use (CONFIG_NET_BUF_POOL_USAGE).
 *
 * Mouse reports finding no buffer lose pointer movement: that is logged when
 * it starts, and then at most every MOUSE_LOG_MS with the count.
 */
#define MOUSE_LOG_MS 10000

static const char *const sender_names[LINK_SENDERS] = {
	[LINK_MOUSE] = "mouse", [LINK_KEYBOARD] = "keyboard", [LINK_CONSUMER] = "consumer",
	[LINK_SENSOR] = "sensor", [LINK_6D] = "6D", [LINK_GAMEPAD] = "gamepad",
};

static struct k_spinlock full_lock;
static struct {
	int64_t since;                   /* ms: started counting */
	uint32_t sent[LINK_SENDERS];
	uint32_t no_buffer[LINK_SENDERS];
	uint32_t cc_frames;              /* Admin Link frames sent */
	uint32_t cc_no_buffer;           /* found no buffer at least once */
	uint32_t cc_slot_waits;          /* found its own frames all in flight */
	uint32_t cc_dropped;             /* given up on */
	uint32_t cc_wait_ms, cc_wait_max_ms;
	uint8_t cc_in_flight_max;
	uint32_t mouse_unlogged;         /* mouse reports dropped since the last log */
	int64_t mouse_logged;            /* ms: that log; 0: none yet in this spell */
} full;

void link_sent(enum link_sender who)
{
	k_spinlock_key_t key = k_spin_lock(&full_lock);

	full.sent[who]++;
	k_spin_unlock(&full_lock, key);
}

void link_no_buffer(enum link_sender who)
{
	k_spinlock_key_t key = k_spin_lock(&full_lock);
	int64_t now = k_uptime_get();
	uint32_t lost = 0;
	uint32_t over_s = 0;

	full.no_buffer[who]++;
	if (who == LINK_MOUSE) {
		full.mouse_unlogged++;
		if (!full.mouse_logged || now - full.mouse_logged >= MOUSE_LOG_MS) {
			lost = full.mouse_unlogged;
			over_s = full.mouse_logged ? (uint32_t)((now - full.mouse_logged) / 1000) : 0;
			full.mouse_unlogged = 0;
			full.mouse_logged = now;
		}
	}
	k_spin_unlock(&full_lock, key);
	if (lost && !over_s) {
		LOG_INF("Mouse reports find no send buffer: pointer movement is being lost");
	} else if (lost) {
		LOG_INF("%u mouse reports found no send buffer in %u s: pointer movement lost",
			lost, over_s);
	}
}

void link_cc_frame(uint32_t waited_ms, bool slot_wait, bool no_buffer, bool dropped,
		   unsigned int in_flight)
{
	k_spinlock_key_t key = k_spin_lock(&full_lock);

	if (dropped) {
		full.cc_dropped++;
	} else {
		full.cc_frames++;
	}
	full.cc_slot_waits += slot_wait;
	full.cc_no_buffer += no_buffer;
	full.cc_wait_ms += waited_ms;
	full.cc_wait_max_ms = MAX(full.cc_wait_max_ms, waited_ms);
	full.cc_in_flight_max = MAX(full.cc_in_flight_max, MIN(in_flight, UINT8_MAX));
	k_spin_unlock(&full_lock, key);
}

/* A quiet spell for the mouse log: its next drop is told as a start again. */
static void mouse_log_rest(void)
{
	k_spinlock_key_t key = k_spin_lock(&full_lock);

	if (full.mouse_logged && k_uptime_get() - full.mouse_logged >= 6 * MOUSE_LOG_MS &&
	    !full.mouse_unlogged) {
		full.mouse_logged = 0;
	}
	k_spin_unlock(&full_lock, key);
}

/* ------------------------------------------------------ link quality --- */
/*
 * Each link's signal and packet loss, for "link buffers": the RSSI read when
 * asked (HCI Read RSSI, the last packet's), and the controller's report of
 * each connection event (QoS connection event reports): packets received with
 * a good CRC and a bad one, NAKs from the peer (it missed one of ours), and
 * events closed because nothing came. A report comes every connection event
 * on every link, so they are on only while "link buffers" is being read: until
 * the next read is due (its seconds, QUALITY_DEFAULT_S if not given) and
 * QUALITY_GRACE_MS more, and off then unless read again.
 */
#define QUALITY_MIN_S     10
#define QUALITY_MAX_S     60
#define QUALITY_DEFAULT_S QUALITY_MAX_S
#define QUALITY_GRACE_MS  2000

static struct quality {
	uint16_t handle;  /* QUALITY_FREE: no link */
	uint32_t events, rx_ok, rx_bad, naks, timeouts;
} quality[CONFIG_BT_MAX_CONN];
#define QUALITY_FREE 0xFFFF

static struct k_spinlock quality_lock;
static bool quality_on;   /* the shell thread and quality_work's */

static void quality_clear_locked(void)
{
	for (int i = 0; i < ARRAY_SIZE(quality); i++) {
		quality[i] = (struct quality){ .handle = QUALITY_FREE };
	}
}

/* The Bluetooth thread: a connection event's report. */
static bool on_vendor_event(struct net_buf_simple *buf)
{
	const sdc_hci_subevent_vs_qos_conn_event_report_t *report;
	struct quality *slot = NULL;
	k_spinlock_key_t key;

	if (buf->len < 1 + sizeof(*report) ||
	    buf->data[0] != SDC_HCI_SUBEVENT_VS_QOS_CONN_EVENT_REPORT) {
		return false;
	}
	report = (const void *)&buf->data[1];
	key = k_spin_lock(&quality_lock);
	for (int i = 0; i < ARRAY_SIZE(quality) && !slot; i++) {
		if (quality[i].handle == report->conn_handle) {
			slot = &quality[i];
		}
	}
	for (int i = 0; i < ARRAY_SIZE(quality) && !slot; i++) {
		if (quality[i].handle == QUALITY_FREE) {
			slot = &quality[i];
			*slot = (struct quality){ .handle = report->conn_handle };
		}
	}
	if (slot) {
		slot->events++;
		slot->rx_ok += report->crc_ok_count;
		slot->rx_bad += report->crc_error_count;
		slot->naks += report->nak_count;
		slot->timeouts += report->rx_timeout;
	}
	k_spin_unlock(&quality_lock, key);
	return true;
}

static int quality_enable(bool on)
{
	sdc_hci_cmd_vs_qos_conn_event_report_enable_t params = { .enable = on };

	return hci_vs_sdc_qos_conn_event_report_enable(&params);
}

static void quality_idle(struct k_work *work)
{
	if (quality_on && quality_enable(false) == 0) {
		quality_on = false;
		LOG_INF("Link quality reports off: link buffers not read again in time");
	}
}

static K_WORK_DELAYABLE_DEFINE(quality_work, quality_idle);

/* "link buffers" was read, the next due in seconds: the reports on (from now) till then, and a little more. */
static bool quality_wanted(unsigned int seconds)
{
	bool was = quality_on;

	if (!quality_on && quality_enable(true) == 0) {
		quality_on = true;
	}
	k_work_reschedule(&quality_work, K_MSEC(seconds * 1000 + QUALITY_GRACE_MS));
	return was;
}

static int read_rssi(struct bt_conn *conn, int8_t *rssi)
{
	struct bt_hci_cp_read_rssi *params;
	struct bt_hci_rp_read_rssi *answer;
	struct net_buf *buf;
	struct net_buf *rsp = NULL;
	uint16_t handle;
	int err = bt_hci_get_conn_handle(conn, &handle);

	if (err) {
		return err;
	}
	buf = bt_hci_cmd_alloc(K_MSEC(100));
	if (buf == NULL) {
		return -ENOBUFS;
	}
	params = net_buf_add(buf, sizeof(*params));
	params->handle = sys_cpu_to_le16(handle);
	err = bt_hci_cmd_send_sync(BT_HCI_OP_READ_RSSI, buf, &rsp);
	if (err) {
		return err;
	}
	answer = (void *)rsp->data;
	*rssi = answer->rssi;
	net_buf_unref(rsp);
	return 0;
}

/* ------------------------------------------------------ weak links --- */
/*
 * Each link's signal is looked at every ADAPT_EVERY_MS: the RSSI of its last
 * packet (HCI Read RSSI), averaged over the last ADAPT_SAMPLES. Below
 * WEAK_DBM a link is weak: the Cato sends to that device at full power,
 * +8 dBm (the controller's default is 0 dBm), and in the 1 Mbit radio mode,
 * which hears a weaker signal than 2 Mbit. Back above STRONG_DBM, it goes
 * back to the usual power and 2 Mbit, the faster. Full power costs battery,
 * so only where it is needed (firmware 0.16.1). Apple hosts answer the
 * request for 1 Mbit with 2 Mbit; others may take it.
 *
 * Also once, TIMEOUT_AFTER_MS after a link connects: a link whose supervision
 * timeout (how long without a packet before it counts as lost) is still
 * shorter than the Cato's preference is asked for it again, with the
 * interval and latency the host chose. Apple hosts refuse the Cato's own
 * request at connection, which asks for an 11.25 ms interval, and keep 1 or
 * 2 s; they take this one.
 */
#define ADAPT_EVERY_MS 2000
#define ADAPT_SAMPLES  4
#define WEAK_DBM       (-76)
#define STRONG_DBM     (-70)
#define WEAK_TX_DBM    8
#define USUAL_TX_DBM   127 /* the controller's own setting */
#define TIMEOUT_AFTER_MS 8000 /* after the host stack's own request, at 5 s */

static struct k_spinlock adapt_lock;
static struct {
	int8_t rssi[ADAPT_SAMPLES];
	uint8_t count; /* readings so far, up to ADAPT_SAMPLES */
	uint8_t next;
	bool weak;
	bool timeout_asked;
	int64_t since; /* uptime when it connected */
} adapt[CONFIG_BT_MAX_CONN];

static int set_tx_power(struct bt_conn *conn, int8_t dbm)
{
	sdc_hci_cmd_vs_zephyr_write_tx_power_t params = {
		.handle_type = SDC_HCI_VS_TX_POWER_HANDLE_TYPE_CONN,
		.tx_power_level = dbm,
	};
	sdc_hci_cmd_vs_zephyr_write_tx_power_return_t answer;
	uint16_t handle;
	int err = bt_hci_get_conn_handle(conn, &handle);

	if (!err) {
		params.handle = handle;
		err = hci_vs_sdc_zephyr_write_tx_power(&params, &answer);
	}
	return err;
}

/* A link's supervision timeout asked for again, once (see above). */
static void ask_timeout(struct bt_conn *conn, const struct bt_conn_info *info)
{
	uint8_t index = bt_conn_index(conn);
	uint32_t window_ms = info->le.interval_us / 1000 * (info->le.latency + 1) * 3;
	bool ask;

	k_spinlock_key_t key = k_spin_lock(&adapt_lock);

	ask = !adapt[index].timeout_asked &&
	      k_uptime_get() - adapt[index].since >= TIMEOUT_AFTER_MS;
	if (ask) {
		adapt[index].timeout_asked = true;
	}
	k_spin_unlock(&adapt_lock, key);

	/* Already long enough, or too long a window for the timeout to cover. */
	if (!ask || info->le.timeout >= CONFIG_BT_PERIPHERAL_PREF_TIMEOUT ||
	    window_ms >= CONFIG_BT_PERIPHERAL_PREF_TIMEOUT * 10) {
		return;
	}
	struct bt_le_conn_param param = {
		.interval_min = info->le.interval_us / 1250, /* in 1.25 ms */
		.interval_max = info->le.interval_us / 1250,
		.latency = info->le.latency,
		.timeout = CONFIG_BT_PERIPHERAL_PREF_TIMEOUT,
	};
	int err = bt_conn_le_param_update(conn, &param);

	LOG_INF("Link %u timeout %u ms: asked for %u ms%s", index + 1, info->le.timeout * 10,
		CONFIG_BT_PERIPHERAL_PREF_TIMEOUT * 10, err ? " (could not ask)" : "");
}

static void adapt_one(struct bt_conn *conn, void *user_data)
{
	struct bt_conn_info info;
	uint8_t index = bt_conn_index(conn);
	int8_t rssi;
	int sum = 0;
	int average;
	bool was;
	bool weak;

	if (bt_conn_get_info(conn, &info) != 0 || info.state != BT_CONN_STATE_CONNECTED) {
		return;
	}
	(*(int *)user_data)++;
	ask_timeout(conn, &info);
	if (read_rssi(conn, &rssi) != 0 || rssi == 127) {
		return;
	}

	k_spinlock_key_t key = k_spin_lock(&adapt_lock);

	adapt[index].rssi[adapt[index].next] = rssi;
	adapt[index].next = (adapt[index].next + 1) % ADAPT_SAMPLES;
	adapt[index].count = MIN(adapt[index].count + 1, ADAPT_SAMPLES);
	for (int i = 0; i < adapt[index].count; i++) {
		sum += adapt[index].rssi[i];
	}
	average = sum / adapt[index].count;
	was = adapt[index].weak;
	weak = adapt[index].count < 2 ? was : was ? average <= STRONG_DBM : average < WEAK_DBM;
	adapt[index].weak = weak;
	k_spin_unlock(&adapt_lock, key);

	if (weak == was) {
		return;
	}
	int power_err = set_tx_power(conn, weak ? WEAK_TX_DBM : USUAL_TX_DBM);
	int phy_err = bt_conn_le_phy_update(conn, weak ? BT_CONN_LE_PHY_PARAM_1M
						      : BT_CONN_LE_PHY_PARAM_2M);

	LOG_INF("Link %u %s (%d dBm): %s, %s%s", index + 1, weak ? "weak" : "strong again", average,
		weak ? "full power" : "usual power", weak ? "asks for 1 Mbit" : "asks for 2 Mbit",
		power_err || phy_err ? " (not all taken)" : "");
}

static void adapt_run(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(adapt_work, adapt_run);

static void adapt_run(struct k_work *work)
{
	int links = 0;

	bt_conn_foreach(BT_CONN_TYPE_LE, adapt_one, &links);
	if (links) {
		k_work_reschedule(&adapt_work, K_MSEC(ADAPT_EVERY_MS));
	}
}

/* Whether the Cato sends to this link at full power, for "link info". */
static bool link_weak(struct bt_conn *conn)
{
	k_spinlock_key_t key = k_spin_lock(&adapt_lock);
	bool weak = adapt[bt_conn_index(conn)].weak;

	k_spin_unlock(&adapt_lock, key);
	return weak;
}

static void adapt_forget(struct bt_conn *conn)
{
	k_spinlock_key_t key = k_spin_lock(&adapt_lock);

	memset(&adapt[bt_conn_index(conn)], 0, sizeof(adapt[0]));
	k_spin_unlock(&adapt_lock, key);
}

struct quality_print {
	const struct shell *sh;
	bool clear;
};

/* One line a link: its number (as "link info" lists them, from 1), RSSI and loss. */
static void print_quality(struct bt_conn *conn, void *user_data)
{
	const struct quality_print *how = user_data;
	struct bt_conn_info info;
	struct quality q = { 0 };
	char signal[12] = "?";
	uint16_t handle;
	int8_t rssi;

	if (bt_conn_get_info(conn, &info) != 0 || info.state != BT_CONN_STATE_CONNECTED ||
	    bt_hci_get_conn_handle(conn, &handle) != 0) {
		return;
	}
	if (read_rssi(conn, &rssi) == 0 && rssi != 127) {
		snprintf(signal, sizeof(signal), "%d", rssi);
	}

	k_spinlock_key_t key = k_spin_lock(&quality_lock);

	for (int i = 0; i < ARRAY_SIZE(quality); i++) {
		if (quality[i].handle == handle) {
			q = quality[i];
			if (how->clear) {
				quality[i] = (struct quality){ .handle = handle };
			}
		}
	}
	k_spin_unlock(&quality_lock, key);

	uint32_t got = q.rx_ok + q.rx_bad;
	char name[24];

	link_name(conn, name, sizeof(name));
	shell_print(how->sh, "link %u: rssi %s dBm, %u events, rx %u ok %u bad (%u.%u%%), %u nak, %u timeouts%s%s",
		    bt_conn_index(conn) + 1, signal, q.events, q.rx_ok, q.rx_bad,
		    got ? q.rx_bad * 100 / got : 0, got ? (q.rx_bad * 1000 / got) % 10 : 0,
		    q.naks, q.timeouts, control_owns(conn) ? " (Admin Link)" : "", name);
}

static void print_pool(const struct shell *sh, const char *name, const char *what)
{
	STRUCT_SECTION_FOREACH(net_buf_pool, pool) {
		if (pool->name && strcmp(pool->name, name) == 0) {
			shell_print(sh, "%s: %d free of %u now, at most %u in use", what,
				    (int)atomic_get(&pool->avail_count), pool->buf_count,
				    pool->max_used);
			return;
		}
	}
}

static void reset_pool(const char *name)
{
	STRUCT_SECTION_FOREACH(net_buf_pool, pool) {
		if (pool->name && strcmp(pool->name, name) == 0) {
			k_spinlock_key_t key = k_spin_lock(&pool->lock);

			pool->max_used = pool->buf_count - atomic_get(&pool->avail_count);
			k_spin_unlock(&pool->lock, key);
		}
	}
}

static int cmd_link_buffers(const struct shell *sh, size_t argc, char **argv)
{
	/*
	 * With clear: the counts as they were, then afresh, at one go: none lost
	 * between. seconds: when the next read is due, for the link quality reports.
	 */
	bool clear = argc > 1 && strcmp(argv[1], "clear") == 0;
	unsigned int seconds = QUALITY_DEFAULT_S;
	int64_t now = k_uptime_get();
	k_spinlock_key_t key;

	if (argc > 1 + clear) {
		int err = 0;
		unsigned long value = shell_strtoul(argv[1 + clear], 10, &err);

		if (err || value < QUALITY_MIN_S || value > QUALITY_MAX_S || argc > 2 + clear) {
			shell_error(sh, "link buffers [clear] [%d to %d s till the next read]",
				    QUALITY_MIN_S, QUALITY_MAX_S);
			return -EINVAL;
		}
		seconds = value;
	}
	if (!clear) {
		mouse_log_rest();
	}
	key = k_spin_lock(&full_lock);
	__typeof__(full) copy = full;

	if (clear) {
		memset(&full, 0, sizeof(full));
		full.since = now;
	}
	k_spin_unlock(&full_lock, key);

	shell_print(sh, "In the last %u s:", (unsigned int)((now - copy.since) / 1000));
	shell_fprintf(sh, SHELL_NORMAL, "no send buffer:");
	for (int i = 0; i < LINK_SENDERS; i++) {
		shell_fprintf(sh, SHELL_NORMAL, "%s %s %u", i ? "," : "", sender_names[i], copy.no_buffer[i]);
	}
	shell_fprintf(sh, SHELL_NORMAL, "\n");
	shell_fprintf(sh, SHELL_NORMAL, "HID reports sent:");
	for (int i = 0; i < LINK_SENDERS; i++) {
		shell_fprintf(sh, SHELL_NORMAL, "%s %s %u", i ? "," : "", sender_names[i], copy.sent[i]);
	}
	shell_fprintf(sh, SHELL_NORMAL, "\n");
	shell_print(sh, "Admin Link: %u frames, %u found no buffer, %u waited for a slot, %u dropped",
		    copy.cc_frames, copy.cc_no_buffer, copy.cc_slot_waits, copy.cc_dropped);
	shell_print(sh, "Admin Link: at most %u in flight of %u, waited %u ms in all, at most %u ms",
		    copy.cc_in_flight_max, CONTROL_TX_SLOTS, copy.cc_wait_ms, copy.cc_wait_max_ms);
	print_pool(sh, "att_pool", "ATT send buffers");
	print_pool(sh, "acl_tx_pool", "L2CAP send buffers");
	if (quality_wanted(seconds)) {
		struct quality_print how = { .sh = sh, .clear = clear };

		bt_conn_foreach(BT_CONN_TYPE_LE, print_quality, &how);
	} else {
		shell_print(sh, "link quality: counting from now");
	}
	if (clear) {
		reset_pool("att_pool");
		reset_pool("acl_tx_pool");
		shell_print(sh, "Counting afresh");
	}
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(link_cmds,
	SHELL_CMD(info, NULL, "Every Bluetooth link: interval, radio mode, MTU, packet sizes", cmd_link_info),
	SHELL_CMD(stats, NULL, "Where the last transfer's time went on the Cato", cmd_link_stats),
	SHELL_CMD_ARG(buffers, NULL, "[clear] [seconds]  How often a send found no buffer free, the buffers in use, "
		      "each link's signal and loss; clear: then count afresh; seconds (10 to 60, 60 if not "
		      "given): till the next read, when the link reports stop unless read again",
		      cmd_link_buffers, 1, 2),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(link, &link_cmds, "The Bluetooth links during transfers", NULL);

/* A link's signal is watched from when it connects (weak links). */
static void on_connected(struct bt_conn *conn, uint8_t err)
{
	if (err) {
		return;
	}
	adapt_forget(conn);
	k_spinlock_key_t key = k_spin_lock(&adapt_lock);

	adapt[bt_conn_index(conn)].since = k_uptime_get();
	k_spin_unlock(&adapt_lock, key);
	k_work_schedule(&adapt_work, K_MSEC(ADAPT_EVERY_MS));
}

/* The radio mode a link ended up in, asked by either side (weak links). */
static void on_phy_updated(struct bt_conn *conn, struct bt_conn_le_phy_info *param)
{
	LOG_INF("Link %u radio mode %s", bt_conn_index(conn) + 1,
		param->tx_phy == BT_GAP_LE_PHY_2M ? "2 Mbit" :
		param->tx_phy == BT_GAP_LE_PHY_1M ? "1 Mbit" : "coded");
}

/* A new link in the same place starts with its latency allowed, and its quality afresh. */
static void on_disconnected(struct bt_conn *conn, uint8_t reason)
{
	uint16_t handle;

	adapt_forget(conn);

	k_mutex_lock(&lock, K_FOREVER);
	WRITE_BIT(links_awake, bt_conn_index(conn), 0);
	k_mutex_unlock(&lock);
	if (bt_hci_get_conn_handle(conn, &handle) == 0) {
		k_spinlock_key_t key = k_spin_lock(&quality_lock);

		for (int i = 0; i < ARRAY_SIZE(quality); i++) {
			if (quality[i].handle == handle) {
				quality[i].handle = QUALITY_FREE;
			}
		}
		k_spin_unlock(&quality_lock, key);
	}
}

BT_CONN_CB_DEFINE(link_callbacks) = {
	.connected = on_connected,
	.disconnected = on_disconnected,
	.le_phy_updated = on_phy_updated,
};

void link_init(void)
{
	k_spinlock_key_t key = k_spin_lock(&quality_lock);

	quality_clear_locked();
	k_spin_unlock(&quality_lock, key);
	if (bt_hci_register_vnd_evt_cb(on_vendor_event) != 0) {
		LOG_WRN("Link quality reports unavailable");
	}
	mgmt_callback_register(&command_callback);
	mgmt_callback_register(&done_callback);
}
