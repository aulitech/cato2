/*
 * SPDX-License-Identifier: MIT
 *
 * The HID control channel: the shell and MCUmgr (firmware upgrades, files)
 * over the HID connection a computer already keeps to the board as its mouse
 * and keyboard, for pages that reach the board through the computer's own
 * HID driver (WebHID) rather than a Bluetooth connection of the browser's
 * own. On Windows that is the one that works: a board paired in Windows'
 * settings is not reachable from Chrome's own Bluetooth connection until
 * Chrome restarts. The mouse and keyboard reports are not touched.
 *
 * It is one feature report (REPORT_ID_CONTROL in hid.c's report map, in a
 * vendor collection of its own), 128 bytes, both ways: the host writes a
 * frame to send one (SET_FEATURE, a GATT write) and reads one to receive
 * (GET_FEATURE, a GATT read). Reading is the only way the host learns
 * anything, so a page reads again at once while the board says it has more,
 * and a few times a second otherwise. A frame:
 *
 *   0     channel, bit 7 set when the board has more waiting
 *   1     length of the payload, 0 to 124
 *   2     sequence number (board to host), one more for every frame
 *   3     session tag: chosen by the host when it opens, on every frame
 *   4...  payload
 *
 * Channels: 0 nothing, 1 shell text, 2 MCUmgr (SMP) packets in pieces, 3
 * orientation (the quaternion as the orientation service has it, then the
 * 6D position as report 6 has it), 0x7E a notice (board to host, payload[0]
 * is NOTICE_*), 0x7F control (host to board, payload[0] is OP_*).
 *
 * One page at a time has the channel: the last to open it. Frames carry its
 * tag, so a page that has been taken over sees another's tag and stops, and
 * frames written with an old tag are refused. A session nobody has read or
 * written for SESSION_IDLE_MS ends.
 *
 * The SDK copies the stored report into the reply and then calls
 * control_feature(), which writes the frame over it, as the 6D feature report
 * does. That is safe for all 128 bytes only when the link carries them in one
 * read (ATT MTU of FRAME_LEN + 3 or more, as every Windows and Mac link
 * does); on a smaller link only a four-byte notice is written, which always
 * fits, and nothing is taken off the queues.
 */

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/logging/log.h>
#include <zephyr/mgmt/mcumgr/mgmt/handlers.h>
#include <zephyr/mgmt/mcumgr/smp/smp.h>
#include <zephyr/mgmt/mcumgr/transport/smp.h>
#include <zephyr/net_buf.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/ring_buffer.h>
#include <string.h>

#include <mgmt/mcumgr/transport/smp_reassembly.h>

#include <bluetooth/services/hids.h>

#include "app.h"

LOG_MODULE_REGISTER(hid_control, LOG_LEVEL_INF);

#define HEADER_LEN  4
#define PAYLOAD_MAX (HID_CONTROL_FRAME_LEN - HEADER_LEN)
#define MORE        0x80

enum channel {
	CH_NONE = 0,
	CH_SHELL = 1,
	CH_SMP = 2,
	CH_ORIENTATION = 3,
	CH_NOTICE = 0x7E,
	CH_CONTROL = 0x7F,
};

enum op {
	OP_OPEN = 1,
	OP_CLOSE = 2,
	OP_ORIENTATION_ON = 3,
	OP_ORIENTATION_OFF = 4,
};

enum notice {
	NOTICE_OPENED = 1,      /* payload[1]: protocol version, [2]: frame length */
	NOTICE_IN_USE = 2,      /* another page, or another computer, has it */
	NOTICE_CLOSED = 3,      /* no session: open one */
	NOTICE_LINK_SMALL = 4,  /* this link cannot carry a whole frame */
};

#define PROTOCOL_VERSION 1
#define SESSION_IDLE_MS  30000
#define ORIENTATION_LEN  10

/*
 * Everything below is shared by the Bluetooth thread (reads and writes of the
 * report), the shell (its output), MCUmgr (its responses) and the sensor
 * thread (orientation), so it is all under one spin lock, held briefly.
 */
static struct k_spinlock lock;

static struct {
	struct bt_conn *conn;  /* the computer whose page has the channel, or NULL */
	uint8_t tag;
	uint8_t seq;
	uint8_t notice;        /* to send first, or 0 */
	bool orientation;      /* the page wants orientation frames */
	int64_t last_ms;       /* last read or write */
} session;

static uint8_t orientation[ORIENTATION_LEN];
static bool orientation_fresh;

/* Shell output waiting for the page; shell input waiting for the shell. */
RING_BUF_DECLARE(shell_out, 4096);
RING_BUF_DECLARE(shell_in, 256);

/* MCUmgr responses waiting, and how far into the first the page has read. */
static K_FIFO_DEFINE(smp_out);
static struct net_buf *smp_current;
static uint16_t smp_sent;

static struct smp_transport transport;

static shell_transport_handler_t shell_handler;
static void *shell_context;

/* With the lock held: drop whatever a session left behind. */
static void flush_locked(void)
{
	struct net_buf *nb;

	ring_buf_reset(&shell_out);
	ring_buf_reset(&shell_in);
	if (smp_current) {
		smp_packet_free(smp_current);
		smp_current = NULL;
	}
	while ((nb = k_fifo_get(&smp_out, K_NO_WAIT)) != NULL) {
		smp_packet_free(nb);
	}
	smp_sent = 0;
	orientation_fresh = false;
}

/* With the lock held. */
static void end_session_locked(void)
{
	if (session.conn) {
		bt_conn_unref(session.conn);
		session.conn = NULL;
	}
	session.orientation = false;
	session.notice = 0;
	flush_locked();
}

static void idle_check(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(idle_work, idle_check);

static void idle_check(struct k_work *work)
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	bool ended = false;

	if (session.conn && k_uptime_get() - session.last_ms >= SESSION_IDLE_MS) {
		end_session_locked();
		ended = true;
	}
	k_spin_unlock(&lock, key);
	/*
	 * A packet half collected is left: reassembly belongs to the Bluetooth
	 * thread, and the next session to open drops it there.
	 */
	if (ended) {
		LOG_INF("Control session ended: idle");
	} else if (session.conn) {
		k_work_reschedule(&idle_work, K_MSEC(SESSION_IDLE_MS));
	}
}

static bool link_carries_frame(struct bt_conn *conn)
{
	return bt_gatt_get_mtu(conn) >= HID_CONTROL_FRAME_LEN + 3;
}

/* ------------------------------------------------------------- writes --- */

static void open_session(struct bt_conn *conn, uint8_t tag)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	end_session_locked();
	session.conn = bt_conn_ref(conn);
	session.tag = tag;
	session.seq = 0;
	session.notice = NOTICE_OPENED;
	session.last_ms = k_uptime_get();
	k_spin_unlock(&lock, key);
	smp_reassembly_drop(&transport);
	k_work_reschedule(&idle_work, K_MSEC(SESSION_IDLE_MS));
	LOG_INF("Control session opened");
}

static void close_session(void)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	end_session_locked();
	k_spin_unlock(&lock, key);
	smp_reassembly_drop(&transport);
	LOG_INF("Control session closed");
}

static void on_smp_piece(const uint8_t *data, uint8_t len)
{
	int ret = smp_reassembly_collect(&transport, data, len);

	if (ret == 0) {
		smp_reassembly_complete(&transport, false);
	} else if (ret < 0 && ret != -ENOMEM) {
		/* More than the packet said, or no packet started: start again. */
		smp_reassembly_drop(&transport);
	}
}

static void on_write(struct bt_conn *conn, const uint8_t *frame)
{
	uint8_t channel = frame[0] & ~MORE;
	uint8_t len = MIN(frame[1], PAYLOAD_MAX);
	uint8_t tag = frame[3];
	const uint8_t *payload = &frame[HEADER_LEN];
	bool ours;
	k_spinlock_key_t key;

	if (!link_carries_frame(conn)) {
		return;
	}
	if (channel == CH_CONTROL && len >= 1 && payload[0] == OP_OPEN) {
		open_session(conn, tag);
		link_keep_awake();
		return;
	}

	key = k_spin_lock(&lock);
	ours = session.conn == conn && session.tag == tag;
	if (ours) {
		session.last_ms = k_uptime_get();
	}
	k_spin_unlock(&lock, key);
	if (!ours) {
		/* Taken over, or never opened: the page learns it from its next read. */
		return;
	}
	link_keep_awake();

	switch (channel) {
	case CH_SHELL: {
		uint32_t stored;

		key = k_spin_lock(&lock);
		stored = ring_buf_put(&shell_in, payload, len);
		k_spin_unlock(&lock, key);

		if (stored < len) {
			LOG_WRN("Shell input overflow, %u bytes dropped", len - stored);
		}
		if (shell_handler) {
			shell_handler(SHELL_TRANSPORT_EVT_RX_RDY, shell_context);
		}
		break;
	}
	case CH_SMP:
		on_smp_piece(payload, len);
		break;
	case CH_CONTROL:
		if (len >= 1 && payload[0] == OP_CLOSE) {
			close_session();
		} else if (len >= 1 && (payload[0] == OP_ORIENTATION_ON || payload[0] == OP_ORIENTATION_OFF)) {
			key = k_spin_lock(&lock);
			session.orientation = payload[0] == OP_ORIENTATION_ON;
			orientation_fresh = false;
			k_spin_unlock(&lock, key);
		}
		break;
	default:
		break;
	}
}

/* -------------------------------------------------------------- reads --- */

/* With the lock held: the next frame for the session's page, into frame. */
static void next_frame_locked(uint8_t *frame)
{
	uint8_t *payload = &frame[HEADER_LEN];
	uint8_t channel = CH_NONE;
	uint8_t len = 0;

	if (session.notice) {
		channel = CH_NOTICE;
		payload[0] = session.notice;
		payload[1] = PROTOCOL_VERSION;
		payload[2] = HID_CONTROL_FRAME_LEN;
		len = 3;
		session.notice = 0;
	} else if (smp_current || !k_fifo_is_empty(&smp_out)) {
		if (!smp_current) {
			smp_current = k_fifo_get(&smp_out, K_NO_WAIT);
			smp_sent = 0;
		}
		len = MIN(PAYLOAD_MAX, smp_current->len - smp_sent);
		memcpy(payload, smp_current->data + smp_sent, len);
		smp_sent += len;
		channel = CH_SMP;
		if (smp_sent >= smp_current->len) {
			smp_packet_free(smp_current);
			smp_current = NULL;
			smp_sent = 0;
		}
	} else if (!ring_buf_is_empty(&shell_out)) {
		len = ring_buf_get(&shell_out, payload, PAYLOAD_MAX);
		channel = CH_SHELL;
	} else if (session.orientation && orientation_fresh) {
		memcpy(payload, orientation, ORIENTATION_LEN);
		len = ORIENTATION_LEN;
		channel = CH_ORIENTATION;
		orientation_fresh = false;
	}

	if (smp_current || !k_fifo_is_empty(&smp_out) || !ring_buf_is_empty(&shell_out)) {
		channel |= MORE;
	}
	frame[0] = channel;
	frame[1] = len;
	frame[2] = session.seq++;
	frame[3] = session.tag;
}

static void on_read(struct bt_conn *conn, uint8_t *frame)
{
	k_spinlock_key_t key;

	if (!link_carries_frame(conn)) {
		/* Only these four bytes: they fit in any read. */
		frame[0] = CH_NOTICE;
		frame[1] = 1;
		frame[2] = 0;
		frame[3] = 0;
		frame[HEADER_LEN] = NOTICE_LINK_SMALL;
		return;
	}
	memset(frame, 0, HID_CONTROL_FRAME_LEN);

	key = k_spin_lock(&lock);
	if (session.conn == conn) {
		session.last_ms = k_uptime_get();
		next_frame_locked(frame);
	} else {
		frame[0] = CH_NOTICE;
		frame[1] = 1;
		frame[3] = session.tag;
		frame[HEADER_LEN] = session.conn ? NOTICE_IN_USE : NOTICE_CLOSED;
	}
	k_spin_unlock(&lock, key);
}

void hid_control_feature(struct bt_hids_rep *rep, struct bt_conn *conn, bool write)
{
	if (rep->size < HID_CONTROL_FRAME_LEN) {
		return;
	}
	if (write) {
		on_write(conn, rep->data);
	} else {
		on_read(conn, rep->data);
	}
}

void hid_control_disconnected(struct bt_conn *conn)
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	bool ours = session.conn == conn;

	if (ours) {
		end_session_locked();
	}
	k_spin_unlock(&lock, key);
	if (ours) {
		smp_reassembly_drop(&transport);
	}
}

/* -------------------------------------------------------- orientation --- */

bool hid_control_orientation_wanted(void)
{
	return session.conn != NULL && session.orientation;
}

void hid_control_orientation(const uint8_t quaternion[8], const uint8_t d6d[2])
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	if (session.conn && session.orientation) {
		memcpy(orientation, quaternion, 8);
		memcpy(&orientation[8], d6d, 2);
		orientation_fresh = true;
	}
	k_spin_unlock(&lock, key);
}

/* -------------------------------------------------------------- shell --- */

static int shell_init_fn(const struct shell_transport *transport_, const void *config,
			 shell_transport_handler_t handler, void *context)
{
	shell_handler = handler;
	shell_context = context;
	return 0;
}

static int shell_uninit_fn(const struct shell_transport *transport_)
{
	return 0;
}

static int shell_enable_fn(const struct shell_transport *transport_, bool blocking_tx)
{
	return 0;
}

static int shell_write_fn(const struct shell_transport *transport_, const void *data,
			  size_t length, size_t *count)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	/*
	 * Always "written": with no page, or more than the page has read yet,
	 * the rest is dropped rather than holding the shell up.
	 */
	if (session.conn) {
		(void)ring_buf_put(&shell_out, data, length);
	}
	k_spin_unlock(&lock, key);
	*count = length;
	if (shell_handler) {
		shell_handler(SHELL_TRANSPORT_EVT_TX_RDY, shell_context);
	}
	return 0;
}

static int shell_read_fn(const struct shell_transport *transport_, void *data,
			 size_t length, size_t *count)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	*count = ring_buf_get(&shell_in, data, length);
	k_spin_unlock(&lock, key);
	return 0;
}

static const struct shell_transport_api shell_api = {
	.init = shell_init_fn,
	.uninit = shell_uninit_fn,
	.enable = shell_enable_fn,
	.write = shell_write_fn,
	.read = shell_read_fn,
};

static struct shell_transport shell_transport_hid = {
	.api = &shell_api,
};

SHELL_DEFINE(shell_hid, "hid:~$ ", &shell_transport_hid, 256, 0, SHELL_FLAG_OLF_CRLF);

int hid_control_set_prompt(const char *prompt)
{
	return shell_prompt_change(&shell_hid, prompt);
}

/* ------------------------------------------------------------- MCUmgr --- */

static int smp_output(struct net_buf *nb)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	if (session.conn) {
		k_fifo_put(&smp_out, nb);
		nb = NULL;
	}
	k_spin_unlock(&lock, key);
	if (nb) {
		smp_packet_free(nb);
	}
	return 0;
}

static uint16_t smp_mtu(const struct net_buf *nb)
{
	return CONFIG_MCUMGR_TRANSPORT_NETBUF_SIZE;
}

static void smp_setup(void)
{
	transport.functions.output = smp_output;
	transport.functions.get_mtu = smp_mtu;
	/* Which also sets up the reassembly of packets that come in pieces. */
	if (smp_transport_init(&transport) != 0) {
		LOG_ERR("MCUmgr over HID could not start");
	}
}

MCUMGR_HANDLER_DEFINE(smp_hid_control, smp_setup);

int hid_control_init(void)
{
	static const struct shell_backend_config_flags flags = SHELL_DEFAULT_BACKEND_CONFIG_FLAGS;

	return shell_init(&shell_hid, NULL, flags, true, LOG_LEVEL_INF);
}
