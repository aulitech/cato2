/*
 * SPDX-License-Identifier: MIT
 *
 * The Control channel: MyCato's own way to the board (docs/control-channel.md).
 *
 * The board has a second Bluetooth identity, the Admin Link, advertised
 * under the board's own name, that no device ever pairs, and not
 * discoverable, so that the systems' pairing lists leave it out (up to
 * firmware 0.9.0 its name ended in " CC", to tell it apart there). Windows
 * therefore never pairs it, and Chrome's record of it never goes stale, as
 * it does for the usual identity once Windows pairs that. One connection of the five is kept for it.
 *
 * Bluetooth does not encrypt an identity that is never paired, so the channel
 * does its own security:
 *
 * - Key setup, once per browser: an ECDH (P-256) exchange, for at most
 *   KEYS_MAX browsers; with every place taken, the key used least recently
 *   gives up its place once the new one is confirmed. Both sides derive
 *   the same long-term key. Unless it
 *   is the first (the Cato has no key yet), the Cato then shows CHALLENGE_LEN
 *   colours chosen at random for this setup alone (not its blink pattern),
 *   and waits for one of two things: the user entering them in MyCato, in
 *   order (OP_COLOURS: proved with the new key, so that the colours never
 *   travel), or the Cato being shaken
 *   (turned quickly one way and back, twice: see hid_shake_watch()). It
 *   tells MyCato when either has happened. The key is kept only if one did
 *   before MyCato opened a session with it: whoever sets up a key has to
 *   see the Cato, or have it in hand (or on their head), not merely be in
 *   Bluetooth range. Wrong colours make the next answer wait
 *   (colours_wrong_locked()), so that they cannot be guessed one after
 *   another.
 * - Each connection: a session, its keys derived from the long-term key and a
 *   fresh random number from each side. Every frame is then encrypted and
 *   checked (AES-128-GCM, 16-byte tag), with a counter for its nonce that each
 *   side keeps and never sends. A frame that fails its check ends the
 *   connection: so nothing can be read, changed, replayed or taken over.
 *
 * One characteristic carries it all: MyCato writes frames (without response)
 * and the board notifies them. A frame:
 *
 *   0       channel; bit 7 set while the sender has more of the same message
 *   1...    payload: encrypted once the session is open
 *   last 16 the GCM tag, once the session is open
 *
 * Before the session only the control channel (MyCato) and notices (board)
 * travel, in the clear: hello, key setup and their answers.
 *
 * Channels: 1 shell text, 2 MCUmgr (SMP) packets in pieces, 0x7E a notice
 * (payload[0] is NOTICE_*), 0x7F control (payload[0] is OP_*).
 */

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/logging/log.h>
#include <zephyr/mgmt/mcumgr/mgmt/handlers.h>
#include <zephyr/mgmt/mcumgr/smp/smp.h>
#include <zephyr/mgmt/mcumgr/transport/smp.h>
#include <zephyr/net_buf.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/ring_buffer.h>
#include <psa/crypto.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <mgmt/mcumgr/transport/smp_reassembly.h>

#include "app.h"

LOG_MODULE_REGISTER(control, LOG_LEVEL_INF);

#define PROTOCOL_VERSION 1

#define UUID_BASE(n)  BT_UUID_128_ENCODE(0x7c3b0000 | (n), 0x5f1e, 0x4c8a, 0x9d2e, 0x3a6b8f1c2d4e)
#define SERVICE_VAL   UUID_BASE(0x30)
#define UUID_SERVICE  BT_UUID_DECLARE_128(SERVICE_VAL)
#define UUID_FRAME    BT_UUID_DECLARE_128(UUID_BASE(0x31))

#define MORE          0x80
#define TAG_LEN       16
#define NONCE_LEN     16 /* the random numbers of hello and session */
#define KEY_ID_LEN    16
#define LTK_LEN       32
#define PUB_LEN       65 /* an uncompressed P-256 point */
#define LABEL_MAX     40
#define KEYS_MAX      8
/*
 * The largest frame: as much as one write or notification carries on the
 * MTU asked for (CONFIG_BT_L2CAP_TX_MTU), so that each carries as much as it
 * can. A Mac hands over about one write per connection event, so the frame
 * is what a transfer gets through per event (firmware up to 0.9.4: 244).
 * A link with a smaller MTU gets frames to fit it (payload_max, hello).
 */
#define FRAME_MAX     (CONFIG_BT_L2CAP_TX_MTU - 3)
BUILD_ASSERT(FRAME_MAX >= 244, "the Admin Link needs frames of 244 bytes at least");
#define MTU_MIN       (PUB_LEN + KEY_ID_LEN + 3 + 3) /* the largest notice in the clear */
/*
 * Wrong colours: the first COLOURS_FREE in a row may be followed by another
 * answer at once; then each makes the next wait, COLOURS_WAIT_S the first
 * time and twice as long each time after, up to COLOURS_WAIT_MAX_S. Right
 * colours, or a shake, start the count again. A shake is never made to wait.
 */
#define COLOURS_FREE       3
/*
 * A key setup's colours: CHALLENGE_LEN of CHALLENGE_COLOURS, at random, each
 * lit CHALLENGE_ON_MS then CHALLENGE_OFF_MS dark, and CHALLENGE_PAUSE_MS
 * dark after the last: the blink pattern's pace (blink.c), always at full
 * brightness, as is the green once they are entered.
 */
#define CHALLENGE_LEN      4
#define CHALLENGE_COLOURS  "rgbycmw"
#define CHALLENGE_ON_MS    800
#define CHALLENGE_OFF_MS   200
#define CHALLENGE_PAUSE_MS 2000
#define COLOURS_WAIT_S     30
#define COLOURS_WAIT_MAX_S 3600

/*
 * Advertising: fast (100 to 150 ms) for ADV_FAST_MS after start-up and after
 * each connection object is freed, then slow, every 211.25 ms, one of the
 * intervals Apple recommends to accessories for being found quickly. A Mac
 * scans in short bursts, so MyCato's chooser and its reconnecting found the
 * Cato slowly at the 0.5 s used until firmware 0.16.3, and the fast period
 * was 30 s. Each advertisement costs a little battery: this is about 35 uA
 * more than 0.5 s, estimated, not measured.
 *
 * The first ADV_BURST_MS of the fast period, and ADV_BURST_MS after button 1
 * is pressed while no MyCato is connected, it advertises every 20 ms, as
 * Apple recommends for the first 30 s. Connecting is where the time goes: a
 * Mac that had heard the Cato took 2 to 7 s to catch one of its 100 to 150 ms
 * advertisements and connect, up to 26 s while busy with other links
 * (measured with CoreBluetooth, firmware 0.22.0); the session after that
 * takes about 1 s. More advertisements give each of its short listens more
 * chances. Estimated, not measured: about 0.5 mA more, for those 30 s.
 */
#define ADV_FAST_MS   120000
#define ADV_BURST_MS  30000
#define ADV_BURST_INT 32 /* 20 ms, in 0.625 ms units */
#define ADV_BURST_MAX 40 /* 25 ms: room for the controller to place it */
#define ADV_SLOW_INT  338 /* 211.25 ms, in 0.625 ms units */
#define ADV_SLOW_MAX  354 /* 221.25 ms: room for the controller to place it */
#define ADV_RETRY_MS  1000

enum channel {
	CH_SHELL = 1,
	CH_SMP = 2,
	CH_ORIENTATION = 3, /* the quaternion (8 bytes, as hid.c has it), the 6D position (2), the game controller (PAD_VIEW_LEN) */
	CH_STATUS = 4,      /* the battery level in percent, the 6D position (2), flags (STATUS_*) */
	CH_AUDIO = 5,       /* the microphone's frames (mic.c), in pieces while bit 7 is set */
	CH_CHANGED = 6,     /* what changed, a mask of enum changed_topic (4, LE) */
	CH_NOTICE = 0x7E,
	CH_CONTROL = 0x7F,
};

enum op {
	OP_NOP = 0,
	OP_HELLO = 1, /* [1] version, [2..17] key id (zeros: none), [18..33] MyCato's random */
	OP_ENROL = 2, /* [1..65] MyCato's public key, [66...] its label */
	OP_CLOSE = 3,
	OP_ORIENTATION_ON = 4,
	OP_ORIENTATION_OFF = 5,
	OP_AUDIO_ON = 6,
	OP_AUDIO_OFF = 7,
	OP_TAKEOVER = 8, /* from a second MyCato: [1..16] its key's id */
	OP_COLOURS = 9,  /* during a key setup: [1..16] HKDF(the key, the colours entered,
			  * INFO_COLOURS), the colours as "blink pattern" takes them */
};

enum notice {
	NOTICE_SESSION = 1,  /* [1] version, [2..17] the board's random, [18..19] the largest
			      * frame it takes on this link (LE): encrypted from now */
	NOTICE_UNKNOWN = 2,  /* [1] key setup allowed (always 1 now), [2] keys used,
			      * [3] keys kept at most */
	NOTICE_ENROLLED = 3, /* [1..65] the board's public key, [66..81] the key's id,
			      * [82] ENROLLED_*: how the key set up must be confirmed
			      * before it is kept (none: at once), [83] how many
			      * colours its light shows (with ENROLLED_COLOURS) */
	NOTICE_REFUSED = 4,  /* [1] why: REFUSED_* */
	NOTICE_BUSY = 5,     /* to a second MyCato: [1...] the label of the one connected */
	NOTICE_TAKEN = 6,    /* sealed, to the one connected: [1...] the label of the one taking over */
	NOTICE_READY = 7,    /* to the second MyCato, once the first has gone: say hello */
	NOTICE_SHAKEN = 8,   /* the Cato was shaken, or its colours entered: the key set
			      * up may now be used (never sent for the first key, which
			      * needs neither) */
	NOTICE_COLOURS = 9,  /* to OP_COLOURS, unless they were right: [1] COLOURS_*,
			      * [2..3] seconds until the next answer is checked (LE) */
};

#define ENROLLED_SHAKE   BIT(0)
#define ENROLLED_COLOURS BIT(1) /* firmware 0.16.5: or by entering its colours */
#define ENROLLED_REPLACES BIT(2) /* firmware 0.16.6: every place is taken, so the key
				  * used least recently goes once this one is kept */

#define COLOURS_WRONG   0
#define COLOURS_TOO_SOON 1 /* not checked: wrong answers before were too many */

enum refused {
	REFUSED_PAIRING_OFF = 1, /* no longer sent: key setup is always allowed */
	REFUSED_FULL = 2, /* no longer sent (0.16.6): a full Cato replaces its least recently used key */
	REFUSED_BAD = 3,
	REFUSED_FAILED = 4,
	REFUSED_LINK_SMALL = 5,
	REFUSED_NOT_SHAKEN = 6, /* a session with the key set up, before it was confirmed */
};

static const char INFO_KEY[] = "cato cc key v1";
static const char INFO_SESSION[] = "cato cc session v1";
static const char INFO_COLOURS[] = "cato cc colours v1";
static const uint8_t DIR_TO_BOARD[4] = { 'H', '2', 'C', 0 };
static const uint8_t DIR_TO_HOST[4] = { 'C', '2', 'H', 0 };

/* ------------------------------------------------------------- the keys --- */

struct stored_key {
	uint8_t id[KEY_ID_LEN];
	uint8_t ltk[LTK_LEN];
	char label[LABEL_MAX + 1];
};

/* Guarded by keys_lock: the Bluetooth thread, the control thread and the shell. */
static K_MUTEX_DEFINE(keys_lock);
static struct stored_key keys[KEYS_MAX];
static bool key_used[KEYS_MAX];
/*
 * When each key was last used: a count that only goes up, set as a session
 * opens with the key and when it is kept. With every place taken, a key set
 * up (and confirmed) takes the place of the one used least recently. Kept
 * in a setting of its own, all at once, so that a session's start rewrites
 * only this, and only when the key is not the last used already. 0: not
 * used since firmware 0.16.6, the first to go.
 */
static uint32_t key_seq[KEYS_MAX];

static int keys_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	unsigned long slot;
	char *end;
	struct stored_key key;
	ssize_t rc;

	slot = strtoul(name, &end, 10);
	if (end == name || *end != '\0' || slot >= KEYS_MAX || len != sizeof(key)) {
		return -ENOENT;
	}
	rc = read_cb(cb_arg, &key, sizeof(key));
	if (rc < 0) {
		return rc;
	}
	key.label[LABEL_MAX] = '\0';
	k_mutex_lock(&keys_lock, K_FOREVER);
	keys[slot] = key;
	key_used[slot] = true;
	k_mutex_unlock(&keys_lock);
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(control_keys, "app/cc", NULL, keys_set, NULL, NULL);

static int seq_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	uint32_t seq[KEYS_MAX];
	ssize_t rc;

	if (len != sizeof(seq)) {
		return -EINVAL;
	}
	rc = read_cb(cb_arg, seq, sizeof(seq));
	if (rc < 0) {
		return rc;
	}
	k_mutex_lock(&keys_lock, K_FOREVER);
	memcpy(key_seq, seq, sizeof(seq));
	k_mutex_unlock(&keys_lock);
	return 0;
}

/* "app/ccu", not under "app/cc": that one's names are the keys' places. */
SETTINGS_STATIC_HANDLER_DEFINE(control_key_seq, "app/ccu", NULL, seq_set, NULL, NULL);

/* With keys_lock held: the newest count among the keys kept. */
static uint32_t seq_newest_locked(void)
{
	uint32_t newest = 0;

	for (int i = 0; i < KEYS_MAX; i++) {
		if (key_used[i]) {
			newest = MAX(newest, key_seq[i]);
		}
	}
	return newest;
}

/* With keys_lock held: the place of the key used least recently, or -1 with none. */
static int key_oldest_locked(void)
{
	int oldest = -1;

	for (int i = 0; i < KEYS_MAX; i++) {
		if (key_used[i] && (oldest < 0 || key_seq[i] < key_seq[oldest])) {
			oldest = i;
		}
	}
	return oldest;
}

/* With keys_lock held: the key in this place used just now. */
static void key_touch_locked(int slot)
{
	uint32_t newest = seq_newest_locked();

	if (key_seq[slot] == newest && newest != 0) {
		return; /* the last used already: nothing to write */
	}
	key_seq[slot] = newest + 1;
	(void)settings_save_one("app/ccu", key_seq, sizeof(key_seq));
}

static int key_save(int slot)
{
	char name[24]; /* room for any int, so that no compiler warns */

	snprintf(name, sizeof(name), "app/cc/%d", slot);
	control_changed(CHANGED_KEYS);
	return key_used[slot] ? settings_save_one(name, &keys[slot], sizeof(keys[slot]))
			      : settings_delete(name);
}

static int keys_count(void)
{
	int n = 0;

	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX; i++) {
		n += key_used[i];
	}
	k_mutex_unlock(&keys_lock);
	return n;
}

/* The key with this id used just now, as a session opens with it. */
static void key_touch(const uint8_t id[KEY_ID_LEN])
{
	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX; i++) {
		if (key_used[i] && memcmp(keys[i].id, id, KEY_ID_LEN) == 0) {
			key_touch_locked(i);
			break;
		}
	}
	k_mutex_unlock(&keys_lock);
}

/* The long-term key with this id, into ltk (if not NULL), and its label. */
static bool key_find(const uint8_t id[KEY_ID_LEN], uint8_t ltk[LTK_LEN], char label[LABEL_MAX + 1])
{
	bool found = false;

	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX && !found; i++) {
		if (key_used[i] && memcmp(keys[i].id, id, KEY_ID_LEN) == 0) {
			if (ltk) {
				memcpy(ltk, keys[i].ltk, LTK_LEN);
			}
			strcpy(label, keys[i].label);
			found = true;
		}
	}
	k_mutex_unlock(&keys_lock);
	return found;
}

/*
 * Keeps a key: in a free place, or, with every place taken, in that of the
 * key used least recently, whose label goes into replaced ("" if none was).
 * Decided here, under the lock, not when the setup began: a key removed
 * meanwhile leaves a place free.
 */
static int key_add(const struct stored_key *key, char replaced[LABEL_MAX + 1])
{
	struct stored_key old;
	bool was_used;
	int slot = -1;
	int err;

	replaced[0] = '\0';
	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX && slot < 0; i++) {
		if (!key_used[i]) {
			slot = i;
		}
	}
	if (slot < 0) {
		slot = key_oldest_locked();
	}
	old = keys[slot];
	was_used = key_used[slot];
	keys[slot] = *key;
	key_used[slot] = true;
	err = key_save(slot);
	if (err) {
		/* Nothing changed: the key that was there, if any, stays. */
		keys[slot] = old;
		key_used[slot] = was_used;
	} else {
		if (was_used) {
			strcpy(replaced, old.label);
			if (!replaced[0]) {
				strcpy(replaced, "MyCato");
			}
		}
		key_touch_locked(slot);
	}
	k_mutex_unlock(&keys_lock);
	memset(&old, 0, sizeof(old));
	return err;
}

/* ----------------------------------------------------------- the crypto --- */

int control_hkdf(const uint8_t *salt, size_t salt_len, const uint8_t *ikm, size_t ikm_len,
		 const char *info, uint8_t *out, size_t out_len)
{
	psa_key_derivation_operation_t op = PSA_KEY_DERIVATION_OPERATION_INIT;
	psa_status_t status;

	status = psa_key_derivation_setup(&op, PSA_ALG_HKDF(PSA_ALG_SHA_256));
	if (status == PSA_SUCCESS) {
		status = psa_key_derivation_input_bytes(&op, PSA_KEY_DERIVATION_INPUT_SALT,
							salt, salt_len);
	}
	if (status == PSA_SUCCESS) {
		status = psa_key_derivation_input_bytes(&op, PSA_KEY_DERIVATION_INPUT_SECRET,
							ikm, ikm_len);
	}
	if (status == PSA_SUCCESS) {
		status = psa_key_derivation_input_bytes(&op, PSA_KEY_DERIVATION_INPUT_INFO,
							(const uint8_t *)info, strlen(info));
	}
	if (status == PSA_SUCCESS) {
		status = psa_key_derivation_output_bytes(&op, out, out_len);
	}
	psa_key_derivation_abort(&op);
	return status == PSA_SUCCESS ? 0 : -EIO;
}

static int aes_key(const uint8_t raw[16], psa_key_id_t *key)
{
	psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;

	psa_set_key_type(&attr, PSA_KEY_TYPE_AES);
	psa_set_key_bits(&attr, 128);
	psa_set_key_algorithm(&attr, PSA_ALG_GCM);
	psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_ENCRYPT | PSA_KEY_USAGE_DECRYPT);
	return psa_import_key(&attr, raw, 16, key) == PSA_SUCCESS ? 0 : -EIO;
}

static void nonce_of(uint8_t nonce[12], const uint8_t dir[4], uint64_t counter)
{
	memcpy(nonce, dir, 4);
	sys_put_le64(counter, &nonce[4]);
}

/* ------------------------------------------------------------ the state --- */

/*
 * One connection at a time. Its state is shared by the Bluetooth thread
 * (writes), the control thread (sending, key setup), the shell and MCUmgr
 * (their output): the fields marked "lock" are under the spin lock, held
 * briefly; the rest belong to the thread named.
 */
static struct k_spinlock lock;

enum state {
	ST_NONE,       /* no connection */
	ST_HELLO,      /* connected, no session yet */
	ST_OPEN,       /* session open: everything encrypted */
};

static struct {
	struct bt_conn *conn;     /* lock */
	enum state state;         /* lock */
	uint16_t payload_max;     /* lock: what fits in a frame on this link */

	/* Session keys and counters. rx: Bluetooth thread; tx: control thread. */
	psa_key_id_t rx_key;
	psa_key_id_t tx_key;
	uint64_t rx_counter;
	uint64_t tx_counter;

	/* When a connection that has opened no session is let go (lock): see session_late(). */
	int64_t session_by;

	/* A key set up on this connection and not confirmed yet (control thread, lock). */
	bool pending;
	bool shaken; /* lock: the Cato was shaken, or its colours entered, since the key was set up */
	struct stored_key pending_key;
	char challenge[CHALLENGE_LEN + 1]; /* lock: the colours shown for it */

	/* Notices to send, in the clear before the session (lock). */
	uint8_t notice[1 + PUB_LEN + KEY_ID_LEN + 2];
	uint8_t notice_len;
	bool notice_clear;

	/* What the open session's MyCato has asked for (lock). */
	bool orientation;
	bool audio;
	bool status;              /* the status is to be sent */
	uint32_t changed;         /* topics changed, held back for now (control_changed()) */
	uint32_t changed_out;     /* topics changed, to be sent */
	uint8_t orient[10 + PAD_VIEW_LEN]; /* the latest orientation, and whether it is new */
	bool orient_fresh;
	char label[LABEL_MAX + 1]; /* the connected MyCato's, from its key */

	/*
	 * A second MyCato, connected while the first is (lock): told it is busy,
	 * and, if it asks, given the Admin Link when the first has gone.
	 */
	struct bt_conn *next;
	uint8_t next_notice[1 + LABEL_MAX];
	uint8_t next_notice_len;
	struct bt_conn *evicting; /* the first, being told, then disconnected */
} cc;

/* The microphone's frames waiting to go, and the one going (control thread, lock). */
#define AUDIO_MAX 200
struct audio_frame {
	uint16_t len;
	uint8_t data[AUDIO_MAX];
};
K_MSGQ_DEFINE(audio_q, sizeof(struct audio_frame), 6, 4);
static struct audio_frame audio_cur;
static uint16_t audio_sent;
static bool audio_have;

/* The key setup asked for, for the control thread (lock). */
static struct {
	bool asked;
	uint8_t peer_pub[PUB_LEN];
	char label[LABEL_MAX + 1];
} enrol;

RING_BUF_DECLARE(cc_shell_out, 4096);
RING_BUF_DECLARE(cc_shell_in, 256);
static K_FIFO_DEFINE(smp_out);
static struct net_buf *smp_current;
static uint16_t smp_sent;
static struct smp_transport transport;

static shell_transport_handler_t shell_handler;
static void *shell_context;
/*
 * What a command prints waits for room in cc_shell_out: a long reply, such as
 * "backup seal", is made faster than a busy link takes it. Until firmware
 * 0.33.1 what did not fit was dropped, the prompt at its end too, and MyCato
 * waited for that in vain. Not for ever, as a command may print with a lock
 * held: once nothing has been taken for SHELL_STALL_MS, the rest is dropped as
 * before, until there is room again.
 */
#define SHELL_STALL_MS 5000
#define SHELL_POLL_MS  100 /* a session that ends meanwhile is seen at the latest then */
static K_SEM_DEFINE(shell_room, 0, 1);
static uint32_t shell_session; /* lock: counts up when what waits is thrown away */
static bool shell_stalled;     /* lock */

static K_SEM_DEFINE(tx_wake, 0, 1);
static K_SEM_DEFINE(tx_credits, CONTROL_TX_SLOTS, CONTROL_TX_SLOTS); /* notifications sent and not yet done */
/*
 * A frame waiting this long for one of them is logged (control_thread()), and
 * then waits on, looked at every SLOT_POLL_MS, for as long as the link is up.
 */
#define SLOT_WAIT_MS 2000
#define SLOT_POLL_MS 250

static bool link_up(struct bt_conn *conn)
{
	struct bt_conn_info info;

	return bt_conn_get_info(conn, &info) == 0 && info.state == BT_CONN_STATE_CONNECTED;
}

/* Bluetooth thread: the reassembly of MCUmgr packets, and the session's rx side. */
static K_MUTEX_DEFINE(rx_lock);
/* The session's tx key and counter: the control thread seals with them while it holds this. */
static K_MUTEX_DEFINE(tx_lock);

static void wake_tx(void)
{
	k_sem_give(&tx_wake);
}

/* With the lock held: queue a notice (one at a time; a newer one replaces it). */
static void notice_locked(const uint8_t *data, size_t len, bool clear)
{
	memcpy(cc.notice, data, MIN(len, sizeof(cc.notice)));
	cc.notice_len = MIN(len, sizeof(cc.notice));
	cc.notice_clear = clear;
}

static void notice(const uint8_t *data, size_t len, bool clear)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	notice_locked(data, len, clear);
	k_spin_unlock(&lock, key);
	wake_tx();
}

static void refuse(uint8_t why)
{
	const uint8_t msg[] = { NOTICE_REFUSED, why };

	notice(msg, sizeof(msg), true);
}

/* With the lock held: drop whatever the connection left behind. */
static void flush_locked(void)
{
	struct net_buf *nb;

	ring_buf_reset(&cc_shell_out);
	ring_buf_reset(&cc_shell_in);
	shell_session++;
	shell_stalled = false;
	k_sem_give(&shell_room);
	if (smp_current) {
		smp_packet_free(smp_current);
		smp_current = NULL;
	}
	while ((nb = k_fifo_get(&smp_out, K_NO_WAIT)) != NULL) {
		smp_packet_free(nb);
	}
	smp_sent = 0;
	cc.notice_len = 0;
	k_msgq_purge(&audio_q);
	audio_have = false;
	cc.orient_fresh = false;
}

/* With rx_lock held. */
static void session_keys_destroy(void)
{
	if (cc.rx_key) {
		psa_destroy_key(cc.rx_key);
		cc.rx_key = 0;
	}
	k_mutex_lock(&tx_lock, K_FOREVER);
	if (cc.tx_key) {
		psa_destroy_key(cc.tx_key);
		cc.tx_key = 0;
	}
	k_mutex_unlock(&tx_lock);
}

/*
 * A connection to the Admin Link that opens no session holds it from every
 * other MyCato: a page that went away mid-handshake, a link left over from
 * an upgrade's restart. Each gets SESSION_MS to open one, SHAKE_WAIT_MS
 * while a key set up waits for its colours or a shake (MyCato gives up after
 * 3 minutes), and is let go after that (session_late()); MyCato connects
 * again by itself.
 */
#define SESSION_MS    20000
#define SHAKE_WAIT_MS 195000

/* The connection now has until ms from now to open a session. */
static void session_wait(int64_t ms);

/* ------------------------------------------------- the colours and shake --- */

/* Wrong colours in a row, and when the next answer may be checked (lock). */
static uint32_t colours_wrong;
static int64_t colours_after_ms;

/* The key set up is not kept: the connection went, or a session was tried too soon. */
static void pending_drop(void)
{
	bool was;
	k_spinlock_key_t key = k_spin_lock(&lock);

	was = cc.pending;
	cc.pending = false;
	cc.shaken = false;
	memset(cc.challenge, 0, sizeof(cc.challenge));
	k_spin_unlock(&lock, key);
	if (was) {
		hid_shake_watch(false);
		memset(&cc.pending_key, 0, sizeof(cc.pending_key));
		blink_code_done();
		LOG_INF("Key setup not confirmed: nothing kept");
	}
}

/*
 * The Cato was shaken, or its colours entered (how): the key set up may be
 * used. Once only: whichever comes first.
 */
static void passed(const char *how)
{
	static const uint8_t msg[] = { NOTICE_SHAKEN };
	bool first;
	bool still;
	k_spinlock_key_t key = k_spin_lock(&lock);

	first = cc.pending && !cc.shaken;
	if (first) {
		cc.shaken = true;
		memset(cc.challenge, 0, sizeof(cc.challenge));
		colours_wrong = 0;
		colours_after_ms = 0;
		notice_locked(msg, sizeof(msg), true);
	}
	k_spin_unlock(&lock, key);
	if (!first) {
		return;
	}
	wake_tx();
	session_wait(SESSION_MS);
	/* Green, nearly steady, until MyCato opens its session: in place of the colours. */
	blink_code("g", 900, 100, 100, true);
	key = k_spin_lock(&lock);
	still = cc.pending;
	k_spin_unlock(&lock, key);
	if (!still) {
		/* Dropped meanwhile, perhaps before the light changed: it must not stay green. */
		blink_code_done();
	}
	LOG_INF("%s: the key set up can be used", how);
}

/* From the sensor thread (hid.c): the Cato was shaken. */
void control_shaken(void)
{
	passed("Shaken");
}

/* With the lock held: the seconds until the next answer is checked. */
static uint32_t colours_wait_locked(void)
{
	int64_t left = colours_after_ms - k_uptime_get();

	return left > 0 ? (uint32_t)((left + 999) / 1000) : 0;
}

/* With the lock held: one more wrong answer; the seconds the next must wait. */
static uint32_t colours_wrong_locked(void)
{
	uint32_t wait_s = 0;

	if (colours_wrong < UINT32_MAX) {
		colours_wrong++;
	}
	if (colours_wrong >= COLOURS_FREE) {
		uint32_t doublings = MIN(colours_wrong - COLOURS_FREE, 7);

		wait_s = MIN(COLOURS_WAIT_S << doublings, COLOURS_WAIT_MAX_S);
		colours_after_ms = k_uptime_get() + (int64_t)wait_s * 1000;
	}
	return wait_s;
}

/* Bluetooth thread, rx_lock held: OP_COLOURS, the colours entered, proved with the key set up. */
static void colours_answer(const uint8_t proof[KEY_ID_LEN])
{
	uint8_t ltk[LTK_LEN];
	uint8_t want[KEY_ID_LEN];
	uint8_t msg[4] = { NOTICE_COLOURS, COLOURS_WRONG };
	char colours[CHALLENGE_LEN + 1];
	uint8_t diff = 0;
	uint32_t wait_s;
	bool waiting;
	int err;
	k_spinlock_key_t key = k_spin_lock(&lock);

	waiting = cc.pending && !cc.shaken;
	wait_s = colours_wait_locked();
	if (waiting && !wait_s) {
		memcpy(ltk, cc.pending_key.ltk, LTK_LEN);
		memcpy(colours, cc.challenge, sizeof(colours));
	}
	k_spin_unlock(&lock, key);
	if (!waiting) {
		/* None asked for, or confirmed already. */
		return;
	}
	if (wait_s) {
		msg[1] = COLOURS_TOO_SOON;
		sys_put_le16(MIN(wait_s, UINT16_MAX), &msg[2]);
		notice(msg, sizeof(msg), true);
		LOG_INF("Colours entered too soon after wrong ones: %u s to wait", wait_s);
		return;
	}
	err = control_hkdf((const uint8_t *)colours, strlen(colours), ltk, LTK_LEN, INFO_COLOURS,
		   want, sizeof(want));
	memset(ltk, 0, sizeof(ltk));
	memset(colours, 0, sizeof(colours));
	if (err) {
		refuse(REFUSED_FAILED);
		return;
	}
	/* The same time, whatever the bytes. */
	for (size_t i = 0; i < sizeof(want); i++) {
		diff |= want[i] ^ proof[i];
	}
	memset(want, 0, sizeof(want));
	if (!diff) {
		passed("Colours entered");
		return;
	}
	key = k_spin_lock(&lock);
	wait_s = colours_wrong_locked();
	k_spin_unlock(&lock, key);
	sys_put_le16(MIN(wait_s, UINT16_MAX), &msg[2]);
	notice(msg, sizeof(msg), true);
	LOG_INF("Wrong colours entered: %u s before the next answer", wait_s);
}

/* ---------------------------------------------------------- the key setup --- */

/* A key setup's colours, at random: 0, or an error. */
static int challenge_new(char out[CHALLENGE_LEN + 1])
{
	const size_t kinds = sizeof(CHALLENGE_COLOURS) - 1;
	size_t n = 0;

	while (n < CHALLENGE_LEN) {
		uint8_t byte;

		if (psa_generate_random(&byte, sizeof(byte)) != PSA_SUCCESS) {
			return -EIO;
		}
		/* Below the largest multiple of the kinds only: each colour as likely. */
		if (byte < 256 - 256 % kinds) {
			out[n++] = CHALLENGE_COLOURS[byte % kinds];
		}
	}
	out[n] = '\0';
	return 0;
}

/* On the control thread: ECDH takes a while, and the Bluetooth thread must not wait. */
static void do_enrol(const uint8_t peer_pub[PUB_LEN], const char *label)
{
	psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
	psa_key_id_t mine = 0;
	uint8_t my_pub[PUB_LEN];
	uint8_t secret[32];
	uint8_t salt[2 * PUB_LEN];
	uint8_t msg[1 + PUB_LEN + KEY_ID_LEN + 2];
	char challenge[CHALLENGE_LEN + 1];
	size_t len;
	psa_status_t status;
	k_spinlock_key_t key;
	bool pending;
	bool first;

	psa_set_key_type(&attr, PSA_KEY_TYPE_ECC_KEY_PAIR(PSA_ECC_FAMILY_SECP_R1));
	psa_set_key_bits(&attr, 256);
	psa_set_key_algorithm(&attr, PSA_ALG_ECDH);
	psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_DERIVE);
	status = psa_generate_key(&attr, &mine);
	if (status == PSA_SUCCESS) {
		status = psa_export_public_key(mine, my_pub, sizeof(my_pub), &len);
	}
	if (status == PSA_SUCCESS) {
		status = psa_raw_key_agreement(PSA_ALG_ECDH, mine, peer_pub, PUB_LEN,
					       secret, sizeof(secret), &len);
	}
	if (mine) {
		psa_destroy_key(mine);
	}
	if (status != PSA_SUCCESS) {
		LOG_WRN("Key setup failed (PSA %d)", (int)status);
		refuse(REFUSED_FAILED);
		return;
	}

	/* Both public keys, MyCato's first, bind the key to this exchange. */
	memcpy(salt, peer_pub, PUB_LEN);
	memcpy(&salt[PUB_LEN], my_pub, PUB_LEN);
	if (control_hkdf(salt, sizeof(salt), secret, sizeof(secret), INFO_KEY,
		 cc.pending_key.ltk, LTK_LEN) ||
	    psa_generate_random(cc.pending_key.id, KEY_ID_LEN) != PSA_SUCCESS) {
		memset(secret, 0, sizeof(secret));
		memset(&cc.pending_key, 0, sizeof(cc.pending_key));
		refuse(REFUSED_FAILED);
		return;
	}
	memset(secret, 0, sizeof(secret));

	strncpy(cc.pending_key.label, label, LABEL_MAX);
	cc.pending_key.label[LABEL_MAX] = '\0';

	msg[0] = NOTICE_ENROLLED;
	memcpy(&msg[1], my_pub, PUB_LEN);
	memcpy(&msg[1 + PUB_LEN], cc.pending_key.id, KEY_ID_LEN);
	/*
	 * The first browser, on a Cato with no MyCato key (new, or reset to
	 * factory defaults), needs neither colours nor a shake: it is kept at once. Keys are only
	 * added by a setup like this one, one at a time, so none can be added
	 * meanwhile.
	 */
	first = keys_count() == 0;
	msg[1 + PUB_LEN + KEY_ID_LEN] = first ? 0 : ENROLLED_SHAKE | ENROLLED_COLOURS |
					(keys_count() >= KEYS_MAX ? ENROLLED_REPLACES : 0);
	msg[1 + PUB_LEN + KEY_ID_LEN + 1] = first ? 0 : CHALLENGE_LEN;
	if (!first && challenge_new(challenge)) {
		memset(&cc.pending_key, 0, sizeof(cc.pending_key));
		refuse(REFUSED_FAILED);
		return;
	}

	/*
	 * The light and the watch first: a connection that goes from here on
	 * finds the setup pending and stops both (pending_drop()); one gone
	 * already leaves it not pending, and they are stopped below.
	 */
	if (!first) {
		blink_code(challenge, CHALLENGE_ON_MS, CHALLENGE_OFF_MS, CHALLENGE_PAUSE_MS, true);
		hid_shake_watch(true);
	}
	key = k_spin_lock(&lock);
	pending = cc.conn != NULL;
	cc.pending = pending;
	cc.shaken = first;
	strcpy(cc.challenge, first ? "" : challenge);
	if (pending) {
		notice_locked(msg, sizeof(msg), true);
	}
	k_spin_unlock(&lock, key);
	memset(challenge, 0, sizeof(challenge));
	if (!pending) {
		hid_shake_watch(false);
		blink_code_done();
		memset(&cc.pending_key, 0, sizeof(cc.pending_key));
		return;
	}
	/* MyCato may wait 3 minutes for the colours or the shake before its session. */
	session_wait(first ? SESSION_MS : SHAKE_WAIT_MS);
	if (first) {
		LOG_INF("Key set up for \"%s\", the first: kept at once", cc.pending_key.label);
	} else {
		LOG_INF("Key set up for \"%s\": waiting for its colours or a shake",
			cc.pending_key.label);
	}
}

/* The session opened with the pending key, after the colours or a shake: it is kept. */
static void pending_confirm(void)
{
	struct stored_key key;
	char replaced[LABEL_MAX + 1];
	bool was;
	bool shaken;
	int err;
	k_spinlock_key_t spin = k_spin_lock(&lock);

	was = cc.pending;
	shaken = cc.shaken;
	cc.pending = false;
	cc.shaken = false;
	memset(cc.challenge, 0, sizeof(cc.challenge));
	k_spin_unlock(&lock, spin);
	if (!was) {
		return;
	}
	hid_shake_watch(false);
	key = cc.pending_key;
	memset(&cc.pending_key, 0, sizeof(cc.pending_key));
	blink_code_done();
	if (!shaken) {
		/* The hello is refused before this; never kept unconfirmed all the same. */
		LOG_WRN("Key for \"%s\" not kept: not confirmed", key.label);
	} else if ((err = key_add(&key, replaced)) != 0) {
		LOG_WRN("Key for \"%s\" not kept (err %d)", key.label, err);
	} else if (replaced[0]) {
		LOG_INF("Key for \"%s\" kept, in place of \"%s\", used least recently",
			key.label, replaced);
	} else {
		LOG_INF("Key for \"%s\" kept", key.label);
	}
	memset(&key, 0, sizeof(key));
}

/* ------------------------------------------------------------- receiving --- */

/* With rx_lock held: a frame in the clear, before the session. */
static void on_clear(struct bt_conn *conn, const uint8_t *frame, uint16_t len)
{
	const uint8_t *p = &frame[1];
	uint16_t plen = len - 1;

	if ((frame[0] & ~MORE) != CH_CONTROL || plen < 1) {
		return;
	}
	if (p[0] == OP_HELLO && plen >= 2 + KEY_ID_LEN + NONCE_LEN) {
		static const uint8_t none[KEY_ID_LEN];
		uint8_t ltk[LTK_LEN];
		uint8_t salt[2 * NONCE_LEN];
		uint8_t keys2[32];
		uint8_t msg[2 + NONCE_LEN + 2];
		char label[LABEL_MAX + 1] = "";
		bool pending_match;
		bool shaken;
		int err;
		k_spinlock_key_t key;

		key = k_spin_lock(&lock);
		pending_match = cc.pending && memcmp(cc.pending_key.id, &p[2], KEY_ID_LEN) == 0;
		shaken = cc.shaken;
		k_spin_unlock(&lock, key);

		if (pending_match && !shaken) {
			/* The key set up is of no use until its colours are entered or it is shaken. */
			refuse(REFUSED_NOT_SHAKEN);
			return;
		}
		if (pending_match) {
			memcpy(ltk, cc.pending_key.ltk, LTK_LEN);
			strcpy(label, cc.pending_key.label);
		} else if (memcmp(&p[2], none, KEY_ID_LEN) == 0 || !key_find(&p[2], ltk, label)) {
			const uint8_t unknown[] = { NOTICE_UNKNOWN, 1,
						    (uint8_t)keys_count(), KEYS_MAX };

			notice(unknown, sizeof(unknown), true);
			return;
		}

		memcpy(salt, &p[2 + KEY_ID_LEN], NONCE_LEN);
		if (psa_generate_random(&salt[NONCE_LEN], NONCE_LEN) != PSA_SUCCESS ||
		    control_hkdf(salt, sizeof(salt), ltk, LTK_LEN, INFO_SESSION, keys2, sizeof(keys2))) {
			memset(ltk, 0, sizeof(ltk));
			refuse(REFUSED_FAILED);
			return;
		}
		memset(ltk, 0, sizeof(ltk));
		session_keys_destroy();
		k_mutex_lock(&tx_lock, K_FOREVER);
		err = aes_key(keys2, &cc.rx_key);
		err = err ?: aes_key(&keys2[16], &cc.tx_key);
		cc.rx_counter = 0;
		cc.tx_counter = 0;
		k_mutex_unlock(&tx_lock);
		memset(keys2, 0, sizeof(keys2));
		if (err) {
			session_keys_destroy();
			refuse(REFUSED_FAILED);
			return;
		}

		msg[0] = NOTICE_SESSION;
		msg[1] = PROTOCOL_VERSION;
		memcpy(&msg[2], &salt[NONCE_LEN], NONCE_LEN);
		/*
		 * A page cannot see the link's MTU, and a frame must never be cut
		 * down and sealed again with the same counter: so it is told.
		 */
		sys_put_le16(MIN(FRAME_MAX, bt_gatt_get_mtu(conn) - 3), &msg[2 + NONCE_LEN]);
		key = k_spin_lock(&lock);
		flush_locked();
		/* The notice goes in the clear; everything after it is encrypted. */
		notice_locked(msg, sizeof(msg), true);
		cc.state = ST_OPEN;
		cc.orientation = false;
		cc.audio = false;
		cc.status = true; /* the battery and 6D position, first thing */
		/* MyCato reads everything as a session opens. */
		cc.changed = 0;
		cc.changed_out = 0;
		strcpy(cc.label, label);
		k_spin_unlock(&lock, key);
		smp_reassembly_drop(&transport);
		wake_tx();
		link_keep_awake();
		if (!pending_match) {
			/* The pending key is marked as used when it is kept (key_add()). */
			key_touch(&p[2]);
		}
		LOG_INF("Control session open");
		return;
	}
	if (p[0] == OP_COLOURS && plen >= 1 + KEY_ID_LEN) {
		colours_answer(&p[1]);
		return;
	}
	if (p[0] == OP_ENROL && plen >= 1 + PUB_LEN) {
		k_spinlock_key_t key;
		size_t label_len = MIN(plen - 1 - PUB_LEN, LABEL_MAX);

		if (bt_gatt_get_mtu(conn) < MTU_MIN) {
			refuse(REFUSED_LINK_SMALL);
			return;
		}
		key = k_spin_lock(&lock);
		if (enrol.asked || cc.pending) {
			k_spin_unlock(&lock, key);
			refuse(REFUSED_BAD);
			return;
		}
		enrol.asked = true;
		memcpy(enrol.peer_pub, &p[1], PUB_LEN);
		memcpy(enrol.label, &p[1 + PUB_LEN], label_len);
		enrol.label[label_len] = '\0';
		k_spin_unlock(&lock, key);
		wake_tx();
		return;
	}
	refuse(REFUSED_BAD);
}

static void on_smp_piece(const uint8_t *data, uint16_t len)
{
	/* For "link stats": a packet's first piece, and its last. */
	bool first = smp_reassembly_expected(&transport) < 0;
	int ret = smp_reassembly_collect(&transport, data, len);

	link_stat_piece(first, ret == 0);
	if (ret == 0) {
		smp_reassembly_complete(&transport, false);
	} else if (ret < 0 && ret != -ENOMEM) {
		/* More than the packet said, or no packet started: start again. */
		smp_reassembly_drop(&transport);
	}
}

/* With rx_lock held: a frame of the open session. */
static void on_sealed(struct bt_conn *conn, const uint8_t *frame, uint16_t len)
{
	/* Not on the Bluetooth thread's small stack: rx_lock keeps it to one frame at a time. */
	static uint8_t plain[FRAME_MAX];
	uint8_t nonce[12];
	size_t plain_len;
	uint8_t channel = frame[0] & ~MORE;
	psa_status_t status;

	if (len < 1 + TAG_LEN) {
		bt_conn_disconnect(conn, BT_HCI_ERR_AUTH_FAIL);
		return;
	}
	nonce_of(nonce, DIR_TO_BOARD, cc.rx_counter);
	status = psa_aead_decrypt(cc.rx_key, PSA_ALG_GCM, nonce, sizeof(nonce), frame, 1,
				  &frame[1], len - 1, plain, sizeof(plain), &plain_len);
	if (status != PSA_SUCCESS) {
		/* Changed, replayed, out of order, or not from MyCato. */
		LOG_WRN("Control frame failed its check: disconnecting");
		bt_conn_disconnect(conn, BT_HCI_ERR_AUTH_FAIL);
		return;
	}
	cc.rx_counter++;
	if (cc.rx_counter == 1) {
		/* The first frame MyCato sealed: the key is good, and confirmed. */
		pending_confirm();
	}
	link_keep_awake();

	switch (channel) {
	case CH_SHELL: {
		uint32_t stored;
		k_spinlock_key_t key = k_spin_lock(&lock);

		stored = ring_buf_put(&cc_shell_in, plain, plain_len);
		k_spin_unlock(&lock, key);
		if (stored < plain_len) {
			LOG_WRN("Shell input overflow, %u bytes dropped", (unsigned int)(plain_len - stored));
		}
		if (shell_handler) {
			shell_handler(SHELL_TRANSPORT_EVT_RX_RDY, shell_context);
		}
		break;
	}
	case CH_SMP:
		on_smp_piece(plain, plain_len);
		break;
	case CH_CONTROL: {
		uint8_t op = plain_len >= 1 ? plain[0] : OP_NOP;
		k_spinlock_key_t key;

		if (op == OP_CLOSE) {
			bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		} else if (op == OP_ORIENTATION_ON || op == OP_ORIENTATION_OFF) {
			key = k_spin_lock(&lock);
			cc.orientation = op == OP_ORIENTATION_ON;
			cc.orient_fresh = false;
			k_spin_unlock(&lock, key);
		} else if (op == OP_AUDIO_ON || op == OP_AUDIO_OFF) {
			key = k_spin_lock(&lock);
			cc.audio = op == OP_AUDIO_ON;
			k_spin_unlock(&lock, key);
			mic_set_wanted(op == OP_AUDIO_ON);
		}
		break;
	}
	default:
		break;
	}
}

/* ------------------------------------------------- a second MyCato --- */

/*
 * A second MyCato may connect while one is connected. Its hello is answered
 * "busy", with the first one's name; if it then asks to take over (its user
 * said so), with a key the board knows, the first is told who took it and
 * disconnected, and the second gets the Admin Link: "ready".
 */
static void evict(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(evict_work, evict);

#define EVICT_MS 300 /* for the first to receive "taken" before it goes */
#define NEXT_MS  60000 /* a second connection that does not take over by then is let go */

static void session_late(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(session_work, session_late);

static void session_late(struct k_work *work)
{
	struct bt_conn *conn = NULL;
	int64_t left = 0;
	k_spinlock_key_t key = k_spin_lock(&lock);

	if (cc.conn && cc.state != ST_OPEN && !cc.evicting) {
		left = cc.session_by - k_uptime_get();
		if (left <= 0) {
			conn = bt_conn_ref(cc.conn);
		}
	}
	k_spin_unlock(&lock, key);
	if (conn) {
		LOG_WRN("No session on the Admin Link in time: letting the connection go");
		bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		bt_conn_unref(conn);
	} else if (left > 0) {
		/* Moved later meanwhile (a key setup). */
		k_work_reschedule(&session_work, K_MSEC(left));
	}
}

static void session_wait(int64_t ms)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	cc.session_by = k_uptime_get() + ms;
	k_spin_unlock(&lock, key);
	k_work_reschedule(&session_work, K_MSEC(ms));
}

static void next_expired(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(next_work, next_expired);

static void next_expired(struct k_work *work)
{
	struct bt_conn *conn;
	k_spinlock_key_t key = k_spin_lock(&lock);

	conn = cc.next && !cc.evicting ? bt_conn_ref(cc.next) : NULL;
	k_spin_unlock(&lock, key);
	if (conn) {
		bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		bt_conn_unref(conn);
	}
}

void control_let_go(void)
{
	struct bt_conn *conn;
	k_spinlock_key_t key = k_spin_lock(&lock);

	conn = cc.conn && cc.state == ST_OPEN && !cc.evicting ? bt_conn_ref(cc.conn) : NULL;
	k_spin_unlock(&lock, key);
	if (conn) {
		bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		bt_conn_unref(conn);
	}
}

static void evict(struct k_work *work)
{
	struct bt_conn *conn;
	k_spinlock_key_t key = k_spin_lock(&lock);

	conn = cc.evicting ? bt_conn_ref(cc.evicting) : NULL;
	k_spin_unlock(&lock, key);
	if (conn) {
		bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		bt_conn_unref(conn);
	}
}

/* With the lock held: a notice for the second MyCato, in the clear. */
static void next_notice_locked(const uint8_t *data, size_t len)
{
	cc.next_notice_len = MIN(len, sizeof(cc.next_notice));
	memcpy(cc.next_notice, data, cc.next_notice_len);
}

/* With rx_lock held: a frame from the second MyCato. */
static void on_next(struct bt_conn *conn, const uint8_t *frame, uint16_t len)
{
	const uint8_t *p = &frame[1];
	uint16_t plen = len - 1;
	uint8_t busy[1 + LABEL_MAX];
	size_t busy_len;
	char label[LABEL_MAX + 1];
	k_spinlock_key_t key;

	if ((frame[0] & ~MORE) != CH_CONTROL || plen < 1) {
		return;
	}
	key = k_spin_lock(&lock);
	busy[0] = NOTICE_BUSY;
	busy_len = 1 + strlen(cc.label);
	memcpy(&busy[1], cc.label, busy_len - 1);
	k_spin_unlock(&lock, key);

	if (p[0] == OP_TAKEOVER && plen >= 1 + KEY_ID_LEN && key_find(&p[1], NULL, label)) {
		uint8_t taken[1 + LABEL_MAX];

		taken[0] = NOTICE_TAKEN;
		memcpy(&taken[1], label, strlen(label));
		key = k_spin_lock(&lock);
		if (cc.conn && !cc.evicting) {
			cc.evicting = bt_conn_ref(cc.conn);
			/* Sealed, if the first has a session: it then knows not to come back. */
			notice_locked(taken, 1 + strlen(label), cc.state != ST_OPEN);
		}
		k_spin_unlock(&lock, key);
		wake_tx();
		k_work_reschedule(&evict_work, K_MSEC(EVICT_MS));
		LOG_INF("\"%s\" is taking over the Admin Link", label);
		return;
	}
	/* A hello, or a takeover with a key the board does not know: busy. */
	key = k_spin_lock(&lock);
	next_notice_locked(busy, busy_len);
	k_spin_unlock(&lock, key);
	wake_tx();
}

static ssize_t write_frame(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			   const void *buf, uint16_t len, uint16_t offset, uint8_t flags)
{
	enum state state;
	bool next;
	k_spinlock_key_t key;

	key = k_spin_lock(&lock);
	state = cc.conn == conn ? cc.state : ST_NONE;
	next = cc.next == conn;
	k_spin_unlock(&lock, key);
	if (next) {
		if (offset != 0 || len < 1 || len > FRAME_MAX) {
			return BT_GATT_ERR(BT_ATT_ERR_INVALID_ATTRIBUTE_LEN);
		}
		k_mutex_lock(&rx_lock, K_FOREVER);
		on_next(conn, buf, len);
		k_mutex_unlock(&rx_lock);
		return len;
	}
	if (state == ST_NONE) {
		return BT_GATT_ERR(BT_ATT_ERR_WRITE_NOT_PERMITTED);
	}
	if (offset != 0 || len < 1 || len > FRAME_MAX) {
		return BT_GATT_ERR(BT_ATT_ERR_INVALID_ATTRIBUTE_LEN);
	}

	k_mutex_lock(&rx_lock, K_FOREVER);
	if (state == ST_OPEN) {
		on_sealed(conn, buf, len);
	} else {
		on_clear(conn, buf, len);
	}
	k_mutex_unlock(&rx_lock);
	return len;
}

BT_GATT_SERVICE_DEFINE(control_service,
	BT_GATT_PRIMARY_SERVICE(UUID_SERVICE),
	BT_GATT_CHARACTERISTIC(UUID_FRAME,
			       BT_GATT_CHRC_WRITE | BT_GATT_CHRC_WRITE_WITHOUT_RESP |
			       BT_GATT_CHRC_NOTIFY,
			       BT_GATT_PERM_WRITE, NULL, write_frame, NULL),
	BT_GATT_CCC(NULL, BT_GATT_PERM_READ | BT_GATT_PERM_WRITE),
);

#define FRAME_ATTR (&control_service.attrs[1])

/* --------------------------------------------------------------- sending --- */

static void sent(struct bt_conn *conn, void *user_data)
{
	k_sem_give(&tx_credits);
}

/* The status's flags byte (firmware 0.16.4; earlier firmware sends the first 3 bytes). */
#define STATUS_LEN      4
#define STATUS_CHARGING BIT(0)

/*
 * With the lock held: the next frame's plaintext, into out. Returns its
 * length (0: nothing to send), its channel, and whether it goes in the clear.
 * status is the status as it was just before the lock was taken. First the
 * notices, then the status, the audio (which must keep pace), MCUmgr, the
 * shell, and the orientation, the newest only.
 */
static size_t next_locked(uint8_t *channel, uint8_t *out, bool *clear,
			  const uint8_t status[STATUS_LEN])
{
	size_t max = cc.payload_max;
	size_t len = 0;

	*clear = false;
	if (cc.notice_len) {
		*channel = CH_NOTICE;
		*clear = cc.notice_clear;
		len = cc.notice_len;
		memcpy(out, cc.notice, len);
		cc.notice_len = 0;
		return len;
	}
	if (cc.state != ST_OPEN) {
		return 0;
	}
	if (cc.status) {
		/* A change after this was read sets it again, and goes next. */
		cc.status = false;
		*channel = CH_STATUS;
		memcpy(out, status, STATUS_LEN);
		return STATUS_LEN;
	}
	if (audio_have || k_msgq_get(&audio_q, &audio_cur, K_NO_WAIT) == 0) {
		if (!audio_have) {
			audio_have = true;
			audio_sent = 0;
		}
		len = MIN(max, audio_cur.len - audio_sent);
		memcpy(out, audio_cur.data + audio_sent, len);
		audio_sent += len;
		*channel = CH_AUDIO;
		if (audio_sent >= audio_cur.len) {
			audio_have = false;
		} else {
			*channel |= MORE;
		}
		return len;
	}
	if (smp_current || !k_fifo_is_empty(&smp_out)) {
		if (!smp_current) {
			smp_current = k_fifo_get(&smp_out, K_NO_WAIT);
			smp_sent = 0;
		}
		len = MIN(max, smp_current->len - smp_sent);
		memcpy(out, smp_current->data + smp_sent, len);
		smp_sent += len;
		*channel = CH_SMP;
		if (smp_sent >= smp_current->len) {
			smp_packet_free(smp_current);
			smp_current = NULL;
			smp_sent = 0;
		} else {
			*channel |= MORE;
		}
		return len;
	}
	if (!ring_buf_is_empty(&cc_shell_out)) {
		*channel = CH_SHELL;
		len = ring_buf_get(&cc_shell_out, out, max);
		shell_stalled = false;
		k_sem_give(&shell_room);
		return len;
	}
	if (cc.orientation && cc.orient_fresh) {
		cc.orient_fresh = false;
		*channel = CH_ORIENTATION;
		memcpy(out, cc.orient, sizeof(cc.orient));
		return sizeof(cc.orient);
	}
	if (cc.changed_out) {
		*channel = CH_CHANGED;
		sys_put_le32(cc.changed_out, out);
		cc.changed_out = 0;
		return sizeof(uint32_t);
	}
	return 0;
}

static void control_thread(void *p1, void *p2, void *p3)
{
	/* This thread's alone. */
	static uint8_t plain[FRAME_MAX];
	static uint8_t frame[FRAME_MAX];

	while (1) {
		struct bt_conn *conn = NULL;
		uint8_t channel = 0;
		size_t len;
		size_t frame_len;
		bool clear;
		bool do_setup = false;
		uint8_t peer_pub[PUB_LEN];
		char label[LABEL_MAX + 1];
		const uint8_t status[STATUS_LEN] = {
			battery_level(), (uint8_t)imu_6d_face(), imu_6d_bits(),
			battery_charging() ? STATUS_CHARGING : 0,
		};
		k_spinlock_key_t key;

		key = k_spin_lock(&lock);
		if (enrol.asked) {
			enrol.asked = false;
			do_setup = cc.conn != NULL;
			memcpy(peer_pub, enrol.peer_pub, PUB_LEN);
			memcpy(label, enrol.label, sizeof(label));
		}
		if (cc.next && cc.next_notice_len) {
			/* To the second MyCato, in the clear. */
			channel = CH_NOTICE;
			clear = true;
			len = cc.next_notice_len;
			memcpy(plain, cc.next_notice, len);
			cc.next_notice_len = 0;
			conn = bt_conn_ref(cc.next);
		} else {
			len = cc.conn ? next_locked(&channel, plain, &clear, status) : 0;
			if (len) {
				conn = bt_conn_ref(cc.conn);
			}
		}
		k_spin_unlock(&lock, key);

		if (do_setup) {
			do_enrol(peer_pub, label);
			continue;
		}
		if (!len) {
			(void)k_sem_take(&tx_wake, K_MSEC(1000));
			continue;
		}

		frame[0] = channel;
		if (clear) {
			memcpy(&frame[1], plain, len);
			frame_len = 1 + len;
		} else {
			uint8_t nonce[12];
			size_t out_len = 0;
			psa_status_t status = PSA_ERROR_BAD_STATE;

			k_mutex_lock(&tx_lock, K_FOREVER);
			if (cc.tx_key) {
				nonce_of(nonce, DIR_TO_HOST, cc.tx_counter);
				status = psa_aead_encrypt(cc.tx_key, PSA_ALG_GCM, nonce, sizeof(nonce),
							  frame, 1, plain, len, &frame[1],
							  sizeof(frame) - 1, &out_len);
				if (status == PSA_SUCCESS) {
					cc.tx_counter++;
				}
			}
			k_mutex_unlock(&tx_lock);
			if (status != PSA_SUCCESS) {
				/* The session ended meanwhile, or sealing failed. */
				if (cc.tx_key) {
					LOG_ERR("Control frame could not be sealed: disconnecting");
					bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
				}
				bt_conn_unref(conn);
				continue;
			}
			frame_len = 1 + out_len;
		}

		/*
		 * In order, never dropped: the counters on both sides depend on it,
		 * and one frame missing ends the session. On a weak link the radio
		 * sends each packet again until it is through, so the frames in
		 * flight may take seconds; the frame waits for as long as the link
		 * is up (until firmware 0.16.1 it was given up on after
		 * SLOT_WAIT_MS, which ended the session though the link recovered).
		 * Only a link that has gone ends it. "link buffers" (link.c) counts
		 * the waits, and the log says when one runs long.
		 */
		int64_t started = k_uptime_get();
		bool slot_wait = false;
		bool no_buffer = false;
		bool told = false;
		enum { SENT, GONE } outcome = GONE;

		while (1) {
			struct bt_gatt_notify_params params = {
				.attr = FRAME_ATTR,
				.data = frame,
				.len = frame_len,
				.func = sent,
			};
			int err;

			if (k_sem_take(&tx_credits, K_NO_WAIT) != 0) {
				bool up = true;

				slot_wait = true;
				while (k_sem_take(&tx_credits, K_MSEC(SLOT_POLL_MS)) != 0) {
					up = link_up(conn);
					if (!up) {
						break;
					}
					if (!told && k_uptime_get() - started >= SLOT_WAIT_MS) {
						told = true;
						LOG_WRN("Admin Link: its %d frames in flight for %d ms "
							"(a weak signal?); waiting", CONTROL_TX_SLOTS,
							SLOT_WAIT_MS);
					}
				}
				if (!up) {
					break; /* gone */
				}
			}
			err = bt_gatt_notify_cb(conn, &params);
			if (err == 0) {
				outcome = SENT;
				break;
			}
			k_sem_give(&tx_credits);
			if (err != -ENOMEM && err != -ENOBUFS && err != -EAGAIN) {
				break; /* gone, or not subscribed */
			}
			no_buffer = true;
			if (!told && k_uptime_get() - started >= SLOT_WAIT_MS) {
				told = true;
				LOG_WRN("Admin Link: no send buffer free for %d ms; still trying",
					SLOT_WAIT_MS);
			}
			k_msleep(5);
		}
		if (outcome == SENT) {
			link_cc_frame((uint32_t)(k_uptime_get() - started), slot_wait, no_buffer,
				      false, CONTROL_TX_SLOTS - k_sem_count_get(&tx_credits));
		}
		bt_conn_unref(conn);
	}
}

K_THREAD_DEFINE(control_tid, 4096, control_thread, NULL, NULL, NULL,
		K_PRIO_PREEMPT(8), 0, 0);

/* ------------------------------------------------------------ the shell --- */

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

/* Not while the Cato is going down: nothing may wait then. */
static bool shell_may_wait(void);

static int shell_write_fn(const struct shell_transport *transport_, const void *data,
			  size_t length, size_t *count)
{
	const uint8_t *bytes = data;
	const bool may_wait = shell_may_wait();
	int64_t moved = k_uptime_get();
	uint32_t session = 0;
	size_t put = 0;

	*count = length; /* all of it is dealt with here: kept, or dropped */
	for (bool first = true;; first = false) {
		k_spinlock_key_t key = k_spin_lock(&lock);
		size_t now = 0;
		bool wait;

		if (first) {
			session = shell_session;
		}
		/* With no session the rest is dropped, and with another one: it is not for that. */
		wait = cc.state == ST_OPEN && session == shell_session;
		if (wait) {
			now = ring_buf_put(&cc_shell_out, &bytes[put], length - put);
			put += now;
			if (put == length) {
				wait = false;
			} else if (now > 0) {
				moved = k_uptime_get();
			} else if (k_uptime_get() - moved >= SHELL_STALL_MS) {
				shell_stalled = true;
			}
			wait = wait && may_wait && !shell_stalled;
		}
		k_spin_unlock(&lock, key);
		wake_tx();
		if (!wait) {
			break;
		}
		(void)k_sem_take(&shell_room, K_MSEC(SHELL_POLL_MS));
	}
	if (shell_handler) {
		shell_handler(SHELL_TRANSPORT_EVT_TX_RDY, shell_context);
	}
	return 0;
}

static int shell_read_fn(const struct shell_transport *transport_, void *data,
			 size_t length, size_t *count)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	*count = ring_buf_get(&cc_shell_in, data, length);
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

static struct shell_transport shell_transport_cc = {
	.api = &shell_api,
};

SHELL_DEFINE(shell_cc, "cc:~$ ", &shell_transport_cc, 256, 0, SHELL_FLAG_OLF_CRLF);

static bool shell_may_wait(void)
{
	return !k_is_in_isr() && shell_cc.ctx->state != SHELL_STATE_PANIC_MODE_ACTIVE;
}

int control_set_prompt(const char *prompt)
{
	return shell_prompt_change(&shell_cc, prompt);
}

/* --------------------------------------------------------------- MCUmgr --- */

static int smp_output(struct net_buf *nb)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	if (cc.state == ST_OPEN) {
		k_fifo_put(&smp_out, nb);
		nb = NULL;
	}
	k_spin_unlock(&lock, key);
	if (nb) {
		smp_packet_free(nb);
	} else {
		wake_tx();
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
		LOG_ERR("MCUmgr over Control could not start");
	}
}

MCUMGR_HANDLER_DEFINE(smp_control, smp_setup);

/* ---------------------------------------------------------- advertising --- */

static int id = -1; /* the identity, once made */
static struct bt_le_ext_adv *adv;

bool control_owns(struct bt_conn *conn)
{
	struct bt_conn_info info;

	return id > 0 && bt_conn_get_info(conn, &info) == 0 && info.id == id;
}

/*
 * Not discoverable (no General or Limited flag): the pairing lists of
 * Windows, macOS, iOS and Android look only for discoverable devices, so
 * they leave this identity out and show the usual one alone. Chrome's chooser
 * finds it by its service, flags or not, and MyCato reconnects to it without
 * scanning.
 */
static const uint8_t ad_flags[] = { BT_LE_AD_NO_BREDR };
static const uint8_t service_uuid[] = { SERVICE_VAL };

/* What the advertising is doing, for the "control" command (system work queue). */
static const char *adv_state = "not started";
static int adv_err;
/*
 * Advertising now. A connection object freed makes main.c ask for advertising
 * again (control_advertise()), and stopping this set to change its rate frees
 * the one it holds: so a set that is advertising is left alone, or the two
 * would restart each other for ever.
 */
static atomic_t adv_running;

enum adv_rate { ADV_BURST, ADV_FAST, ADV_SLOW };

/* Returns 0 once advertising, or with a connection to MyCato (nothing to advertise). */
static int adv_restart(enum adv_rate rate)
{
	bool fast = rate != ADV_SLOW;
	struct bt_le_adv_param param = BT_LE_ADV_PARAM_INIT(
		BT_LE_ADV_OPT_CONN,
		rate == ADV_BURST ? ADV_BURST_INT : fast ? BT_GAP_ADV_FAST_INT_MIN_2 : ADV_SLOW_INT,
		rate == ADV_BURST ? ADV_BURST_MAX : fast ? BT_GAP_ADV_FAST_INT_MAX_2 : ADV_SLOW_MAX, NULL);
	char name[CONFIG_BT_DEVICE_NAME_MAX + 1];
	size_t len;
	struct bt_data ad[2];
	const struct bt_data sd[] = {
		BT_DATA(BT_DATA_UUID128_ALL, service_uuid, sizeof(service_uuid)),
	};
	bool busy;
	int err;
	k_spinlock_key_t key;

	/*
	 * Still advertising with a MyCato connected, so that a second can
	 * connect to take over; not with a second connected as well.
	 */
	key = k_spin_lock(&lock);
	busy = cc.next != NULL;
	k_spin_unlock(&lock, key);
	if (!adv) {
		return 0;
	}
	if (busy) {
		adv_state = "stopped: two MyCatos connected";
		blink_admin_fast(false);
		return 0;
	}
	param.id = id;
	snprintf(name, sizeof(name), "%s", bt_get_name());
	/* What fits beside the flags in a legacy advertising packet. */
	len = MIN(strlen(name), BT_GAP_ADV_MAX_ADV_DATA_LEN - 3 - 2);
	ad[0] = (struct bt_data)BT_DATA(BT_DATA_FLAGS, ad_flags, sizeof(ad_flags));
	ad[1] = (struct bt_data)BT_DATA(len < strlen(name) ? BT_DATA_NAME_SHORTENED
							    : BT_DATA_NAME_COMPLETE, name, len);

	atomic_set(&adv_running, 0);
	(void)bt_le_ext_adv_stop(adv);
	err = bt_le_ext_adv_update_param(adv, &param);
	if (!err) {
		err = bt_le_ext_adv_set_data(adv, ad, ARRAY_SIZE(ad), sd, ARRAY_SIZE(sd));
	}
	if (!err) {
		err = bt_le_ext_adv_start(adv, BT_LE_EXT_ADV_START_DEFAULT);
	}
	if (err) {
		/*
		 * Tried again shortly, whatever it is: -ENOMEM (no connection
		 * object free, as for a moment after stopping) included. Said
		 * once for each new error.
		 */
		if (err != adv_err) {
			LOG_WRN("Control advertising not started (err %d): trying again", err);
		}
		adv_state = "not advertising: trying again";
	} else {
		atomic_set(&adv_running, 1);
		adv_state = rate == ADV_BURST ? "advertising, every 20 ms" : fast ? "advertising, fast" : "advertising, slow";
	}
	/* The LED's pattern goes faster while it is fast (blink.c). */
	blink_admin_fast(!err && fast);
	adv_err = err;
	return err;
}

/*
 * The three run one after another on the system work queue: burst for
 * ADV_BURST_MS, fast for the rest of ADV_FAST_MS, then slow. Each one
 * scheduled cancels the others' (adv_next()), so only one is ever pending.
 */
static void adv_burst(struct k_work *work);
static void adv_fast(struct k_work *work);
static void adv_slow(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(adv_burst_work, adv_burst);
static K_WORK_DELAYABLE_DEFINE(adv_fast_work, adv_fast);
static K_WORK_DELAYABLE_DEFINE(adv_slow_work, adv_slow);

/* Guards adv_next(): the button, the Bluetooth thread and the work queue may each call it. */
static K_MUTEX_DEFINE(adv_next_lock);

static void adv_next(struct k_work_delayable *next, uint32_t ms)
{
	struct k_work_delayable *all[] = { &adv_burst_work, &adv_fast_work, &adv_slow_work };

	k_mutex_lock(&adv_next_lock, K_FOREVER);
	for (size_t i = 0; i < ARRAY_SIZE(all); i++) {
		if (all[i] != next) {
			k_work_cancel_delayable(all[i]);
		}
	}
	k_work_reschedule(next, K_MSEC(ms));
	k_mutex_unlock(&adv_next_lock);
}

static void adv_burst(struct k_work *work)
{
	if (adv_restart(ADV_BURST)) {
		adv_next(&adv_burst_work, ADV_RETRY_MS);
		return;
	}
	adv_next(&adv_fast_work, ADV_BURST_MS);
}

static void adv_fast(struct k_work *work)
{
	if (adv_restart(ADV_FAST)) {
		adv_next(&adv_fast_work, ADV_RETRY_MS);
		return;
	}
	adv_next(&adv_slow_work, ADV_FAST_MS - ADV_BURST_MS);
}

static void adv_slow(struct k_work *work)
{
	if (adv_restart(ADV_SLOW)) {
		adv_next(&adv_slow_work, ADV_RETRY_MS);
	}
}

/*
 * A connection object is free: advertise, if not doing so already (stopped by
 * MyCato's connection, or refused for want of a free one).
 */
void control_advertise(void)
{
	if (atomic_get(&adv_running)) {
		return;
	}
	adv_next(&adv_burst_work, 0);
}

/*
 * Button 1 pressed: while no MyCato is connected, every 20 ms for
 * ADV_BURST_MS, then as after start-up. Someone pressing it is often about
 * to connect.
 */
void control_hurry(void)
{
	bool connected;
	k_spinlock_key_t key = k_spin_lock(&lock);

	connected = cc.conn != NULL;
	k_spin_unlock(&lock, key);
	if (!connected && atomic_get(&adv_running)) {
		adv_next(&adv_burst_work, 0);
	}
}

/* ---------------------------------------------------------- connections --- */

void control_connected(struct bt_conn *conn)
{
	k_spinlock_key_t key;
	uint16_t mtu = bt_gatt_get_mtu(conn);

	/* A connectable set stops when anything connects to it. */
	atomic_set(&adv_running, 0);
	key = k_spin_lock(&lock);

	if (cc.conn) {
		if (cc.next) {
			k_spin_unlock(&lock, key);
			/* Two MyCatos connected already. */
			bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
			return;
		}
		/* A second MyCato: told it is busy if it says hello (on_next()). */
		cc.next = bt_conn_ref(conn);
		cc.next_notice_len = 0;
		adv_state = "stopped: two MyCatos connected";
		k_spin_unlock(&lock, key);
		k_work_reschedule(&next_work, K_MSEC(NEXT_MS));
		LOG_INF("A second MyCato connected to the Admin Link");
		return;
	}
	cc.conn = bt_conn_ref(conn);
	cc.state = ST_HELLO;
	cc.payload_max = MIN(FRAME_MAX, MAX(mtu, 23) - 3) - 1 - TAG_LEN;
	flush_locked();
	k_spin_unlock(&lock, key);
	/* Any notification of the last connection that never said it was done. */
	k_sem_reset(&tx_credits);
	for (int i = 0; i < CONTROL_TX_SLOTS; i++) {
		k_sem_give(&tx_credits);
	}
	LOG_INF("MyCato connected to the Admin Link");
	session_wait(SESSION_MS);
	/* On advertising, for a second MyCato to take over. */
	control_advertise();
}

/* The ATT MTU is settled after the connection: frames are sized from it. */
static void mtu_updated(struct bt_conn *conn, uint16_t tx, uint16_t rx)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	if (cc.conn == conn) {
		cc.payload_max = MIN(FRAME_MAX, bt_gatt_get_mtu(conn) - 3) - 1 - TAG_LEN;
	}
	k_spin_unlock(&lock, key);
}

static struct bt_gatt_cb gatt_callbacks = {
	.att_mtu_updated = mtu_updated,
};

void control_disconnected(struct bt_conn *conn)
{
	k_spinlock_key_t key;
	bool ours;

	bool promoted = false;
	struct bt_conn *evicted = NULL;

	k_mutex_lock(&rx_lock, K_FOREVER);
	key = k_spin_lock(&lock);
	if (cc.next == conn) {
		/* The second MyCato went before the first did. */
		bt_conn_unref(cc.next);
		cc.next = NULL;
		cc.next_notice_len = 0;
		k_spin_unlock(&lock, key);
		k_mutex_unlock(&rx_lock);
		LOG_INF("The second MyCato disconnected");
		return;
	}
	ours = cc.conn == conn;
	if (ours) {
		bt_conn_unref(cc.conn);
		cc.conn = NULL;
		cc.state = ST_NONE;
		cc.orientation = false;
		cc.audio = false;
		cc.status = false;
		cc.changed = 0;
		cc.changed_out = 0;
		cc.label[0] = '\0';
		enrol.asked = false;
		evicted = cc.evicting;
		cc.evicting = NULL;
		flush_locked();
		if (cc.next) {
			/* The second MyCato takes the Admin Link. */
			const uint8_t ready[] = { NOTICE_READY };
			uint16_t mtu = bt_gatt_get_mtu(cc.next);

			cc.conn = cc.next;
			cc.next = NULL;
			cc.state = ST_HELLO;
			cc.payload_max = MIN(FRAME_MAX, MAX(mtu, 23) - 3) - 1 - TAG_LEN;
			notice_locked(ready, sizeof(ready), true);
			promoted = true;
		}
	}
	k_spin_unlock(&lock, key);
	if (evicted) {
		bt_conn_unref(evicted);
	}
	if (ours) {
		k_work_cancel_delayable(&evict_work);
		smp_reassembly_drop(&transport);
		session_keys_destroy();
		pending_drop();
		mic_set_wanted(false);
		LOG_INF("MyCato disconnected from the Admin Link%s",
			promoted ? ": the second takes over" : "");
		if (promoted) {
			session_wait(SESSION_MS);
			wake_tx();
		} else {
			k_work_cancel_delayable(&session_work);
		}
	}
	k_mutex_unlock(&rx_lock);
}

/* ------------------------------------------- orientation, status, audio --- */

bool control_orientation_wanted(void)
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	bool wanted = cc.state == ST_OPEN && cc.orientation;

	k_spin_unlock(&lock, key);
	return wanted;
}

void control_orientation(const uint8_t quaternion[8], const uint8_t d6d[2], const uint8_t pad[PAD_VIEW_LEN])
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	bool wanted = cc.state == ST_OPEN && cc.orientation;

	if (wanted) {
		memcpy(cc.orient, quaternion, 8);
		memcpy(&cc.orient[8], d6d, 2);
		memcpy(&cc.orient[10], pad, PAD_VIEW_LEN);
		cc.orient_fresh = true;
	}
	k_spin_unlock(&lock, key);
	if (wanted) {
		wake_tx();
	}
}

/* ----------------------------------------------------- what changed --- */

#define CHANGED_SETTLE_MS 250  /* a burst of changes goes as one */
#define CHANGED_GAP_MS    1000 /* at most one frame a second */
#define CHANGED_BUSY_MS   1000 /* looked at again this often while a transfer runs */

static int64_t changed_sent_ms; /* lock */

static void changed_handler(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(changed_work, changed_handler);

/* Releases what changed to the sender: not in the middle of a transfer. */
static void changed_handler(struct k_work *work)
{
	k_spinlock_key_t key;
	bool send;

	if (link_transfer_active()) {
		k_work_schedule(&changed_work, K_MSEC(CHANGED_BUSY_MS));
		return;
	}
	key = k_spin_lock(&lock);
	send = cc.state == ST_OPEN && cc.changed;
	if (send) {
		cc.changed_out |= cc.changed;
		changed_sent_ms = k_uptime_get();
	}
	cc.changed = 0;
	k_spin_unlock(&lock, key);
	if (send) {
		wake_tx();
	}
}

void control_changed(uint32_t topics)
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	bool open = cc.state == ST_OPEN;
	int64_t wait = 0;

	if (open) {
		cc.changed |= topics;
		wait = MAX(CHANGED_SETTLE_MS, changed_sent_ms + CHANGED_GAP_MS - k_uptime_get());
	}
	k_spin_unlock(&lock, key);
	if (open) {
		/* Already scheduled: that time stands, and takes these along. */
		k_work_schedule(&changed_work, K_MSEC(wait));
	}
}

void control_status_changed(void)
{
	k_spinlock_key_t key = k_spin_lock(&lock);
	bool open = cc.state == ST_OPEN;

	if (open) {
		cc.status = true;
	}
	k_spin_unlock(&lock, key);
	if (open) {
		wake_tx();
	}
}

bool control_audio(const uint8_t *frame, size_t len)
{
	struct audio_frame f;
	bool wanted;
	k_spinlock_key_t key;

	if (len > AUDIO_MAX) {
		return false;
	}
	key = k_spin_lock(&lock);
	wanted = cc.state == ST_OPEN && cc.audio;
	k_spin_unlock(&lock, key);
	if (!wanted) {
		return false;
	}
	f.len = len;
	memcpy(f.data, frame, len);
	if (k_msgq_put(&audio_q, &f, K_NO_WAIT) != 0) {
		return false;
	}
	wake_tx();
	return true;
}

int control_init(void)
{
	static const struct shell_backend_config_flags flags = SHELL_DEFAULT_BACKEND_CONFIG_FLAGS;
	bt_addr_le_t addrs[CONFIG_BT_ID_MAX];
	size_t count = ARRAY_SIZE(addrs);
	struct bt_le_adv_param param = BT_LE_ADV_PARAM_INIT(
		BT_LE_ADV_OPT_CONN, BT_GAP_ADV_FAST_INT_MIN_2, BT_GAP_ADV_FAST_INT_MAX_2, NULL);
	char addr[BT_ADDR_LE_STR_LEN];
	int err;

	if (psa_crypto_init() != PSA_SUCCESS) {
		LOG_ERR("Crypto not available: no Control channel");
		return -EIO;
	}
	bt_gatt_cb_register(&gatt_callbacks);

	/* Made once, then kept with the Bluetooth settings. */
	bt_id_get(addrs, &count);
	if (count < 2) {
		err = bt_id_create(NULL, NULL);
		if (err < 0) {
			LOG_ERR("Admin Link not made (err %d)", err);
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
		LOG_ERR("Control advertising set not made (err %d)", err);
		id = -1;
		return err;
	}
	bt_addr_le_to_str(&addrs[id], addr, sizeof(addr));
	LOG_INF("Admin Link %d at %s, %d of %d MyCato keys", id, addr, keys_count(),
		KEYS_MAX);
	control_advertise();
	return shell_init(&shell_cc, NULL, flags, true, LOG_LEVEL_INF);
}

/* ------------------------------------------------------------ the shell --- */

static int cmd_control(const struct shell *sh, size_t argc, char **argv)
{
	bt_addr_le_t addrs[CONFIG_BT_ID_MAX];
	size_t count = ARRAY_SIZE(addrs);
	char addr[BT_ADDR_LE_STR_LEN] = "none";
	char label[LABEL_MAX + 1];
	bool next;
	enum state state;
	k_spinlock_key_t key;

	bt_id_get(addrs, &count);
	if (id > 0 && (size_t)id < count) {
		bt_addr_le_to_str(&addrs[id], addr, sizeof(addr));
	}
	key = k_spin_lock(&lock);
	state = cc.state;
	strcpy(label, cc.label);
	next = cc.next != NULL;
	k_spin_unlock(&lock, key);
	shell_print(sh, "identity %s \"%s\"", addr, bt_get_name());
	shell_print(sh, "%s", adv_state);
	if (label[0]) {
		shell_print(sh, "connected: \"%s\"%s", label, next ? ", and a second MyCato" : "");
	}
	if (adv_err) {
		shell_print(sh, "last advertising error %d", adv_err);
	}
	shell_print(sh, "MyCato %s", state == ST_OPEN ? "connected, session open"
				     : state == ST_HELLO ? "connected, no session yet"
				     : "not connected");
	shell_print(sh, "%d of %d keys", keys_count(), KEYS_MAX);
	return 0;
}

static int cmd_control_keys(const struct shell *sh, size_t argc, char **argv)
{
	int oldest;

	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX; i++) {
		if (key_used[i]) {
			shell_print(sh, "%d  %02x%02x%02x%02x  \"%s\"", i + 1, keys[i].id[0],
				    keys[i].id[1], keys[i].id[2], keys[i].id[3], keys[i].label);
		}
	}
	oldest = key_oldest_locked();
	k_mutex_unlock(&keys_lock);
	if (oldest >= 0) {
		/* With every place taken, the next key set up takes its place. */
		shell_print(sh, "least recently used: %d", oldest + 1);
	}
	shell_print(sh, "%d of %d keys used", keys_count(), KEYS_MAX);
	return 0;
}

static int cmd_control_keys_remove(const struct shell *sh, size_t argc, char **argv)
{
	bool all = strcmp(argv[1], "all") == 0;
	long which = all ? 0 : strtol(argv[1], NULL, 10);
	int removed = 0;

	if (!all && (which < 1 || which > KEYS_MAX)) {
		shell_error(sh, "Use a number from the list, or all");
		return -EINVAL;
	}
	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX; i++) {
		if (key_used[i] && (all || i == which - 1)) {
			key_used[i] = false;
			memset(&keys[i], 0, sizeof(keys[i]));
			(void)key_save(i);
			removed++;
		}
	}
	k_mutex_unlock(&keys_lock);
	if (!removed) {
		shell_error(sh, "No such key");
		return -ENOENT;
	}
	shell_print(sh, "Removed %d key%s", removed, removed == 1 ? "" : "s");
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(control_keys_cmds,
	SHELL_CMD_ARG(remove, NULL, "<number|all>  Forget a MyCato key, or all of them",
		      cmd_control_keys_remove, 2, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_STATIC_SUBCMD_SET_CREATE(control_cmds,
	SHELL_CMD(keys, &control_keys_cmds, "List the MyCato keys", cmd_control_keys),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(control, &control_cmds, "MyCato's Control channel: its identity and keys",
		   cmd_control);
