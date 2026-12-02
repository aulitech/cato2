/*
 * SPDX-License-Identifier: MIT
 *
 * The Control channel: MyCato's own way to the board (docs/control-channel.md).
 *
 * The board has a second Bluetooth identity, advertised as its name followed
 * by " CC", that no device ever pairs. Windows therefore never pairs it, and
 * Chrome's record of it never goes stale, as it does for the usual identity
 * once Windows pairs that. One connection of the five is kept for it.
 *
 * Bluetooth does not encrypt an identity that is never paired, so the channel
 * does its own security:
 *
 * - Key setup, once per browser: an ECDH (P-256) exchange, allowed only
 *   while new devices may pair (the Connections tab's switch), for at most
 *   KEYS_MAX browsers. Both sides derive the same long-term key, and from it
 *   a pattern of four colours, which the LED blinks (each colour 1 s on,
 *   400 ms off, a 2 s pause after the four, over and over) and MyCato shows
 *   too, for the user to see that they match. The key is kept only once MyCato has opened a
 *   session with it, which it does once the user has said they match. (The
 *   board itself cannot ask the user anything: the check is MyCato's, and the
 *   pairing switch is the board's.)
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
#define FRAME_MAX     244 /* on a 247-byte ATT MTU */
#define MTU_MIN       (PUB_LEN + KEY_ID_LEN + 2 + 3) /* the largest notice in the clear */
/* The blink check: each colour on, then off, and a pause after the last. */
#define CHECK_ON_MS    1000
#define CHECK_OFF_MS   400
#define CHECK_PAUSE_MS 2000
#define CHECK_COLOURS  4

#define ADV_FAST_MS   30000
#define ADV_SLOW_INT  800 /* 0.5 s, in 0.625 ms units */
#define ADV_RETRY_MS  1000

enum channel {
	CH_SHELL = 1,
	CH_SMP = 2,
	CH_NOTICE = 0x7E,
	CH_CONTROL = 0x7F,
};

enum op {
	OP_HELLO = 1, /* [1] version, [2..17] key id (zeros: none), [18..33] MyCato's random */
	OP_ENROL = 2, /* [1..65] MyCato's public key, [66...] its label */
	OP_CLOSE = 3,
};

enum notice {
	NOTICE_SESSION = 1,  /* [1] version, [2..17] the board's random, [18..19] the largest
			      * frame it takes on this link (LE): encrypted from now */
	NOTICE_UNKNOWN = 2,  /* [1] pairing allowed, [2] keys used, [3] keys kept at most */
	NOTICE_ENROLLED = 3, /* [1..65] the board's public key, [66..81] the key's id */
	NOTICE_REFUSED = 4,  /* [1] why: REFUSED_* */
};

enum refused {
	REFUSED_PAIRING_OFF = 1,
	REFUSED_FULL = 2,
	REFUSED_BAD = 3,
	REFUSED_FAILED = 4,
	REFUSED_LINK_SMALL = 5,
};

static const char INFO_KEY[] = "cato cc key v1";
static const char INFO_SESSION[] = "cato cc session v1";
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

static int key_save(int slot)
{
	char name[16];

	snprintf(name, sizeof(name), "app/cc/%d", slot);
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

/* The long-term key with this id, into ltk. */
static bool key_find(const uint8_t id[KEY_ID_LEN], uint8_t ltk[LTK_LEN])
{
	bool found = false;

	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX && !found; i++) {
		if (key_used[i] && memcmp(keys[i].id, id, KEY_ID_LEN) == 0) {
			memcpy(ltk, keys[i].ltk, LTK_LEN);
			found = true;
		}
	}
	k_mutex_unlock(&keys_lock);
	return found;
}

/* Keeps a key; fails when every place is taken. */
static int key_add(const struct stored_key *key)
{
	int err = -ENOSPC;

	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX; i++) {
		if (!key_used[i]) {
			keys[i] = *key;
			key_used[i] = true;
			err = key_save(i);
			if (err) {
				key_used[i] = false;
			}
			break;
		}
	}
	k_mutex_unlock(&keys_lock);
	return err;
}

/* ----------------------------------------------------------- the crypto --- */

static int hkdf(const uint8_t *salt, size_t salt_len, const uint8_t *ikm, size_t ikm_len,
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

	/* A key set up on this connection and not confirmed yet (control thread, lock). */
	bool pending;
	struct stored_key pending_key;

	/* Notices to send, in the clear before the session (lock). */
	uint8_t notice[1 + PUB_LEN + KEY_ID_LEN];
	uint8_t notice_len;
	bool notice_clear;
} cc;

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

static K_SEM_DEFINE(tx_wake, 0, 1);
static K_SEM_DEFINE(tx_credits, 4, 4); /* notifications sent and not yet done */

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
	if (smp_current) {
		smp_packet_free(smp_current);
		smp_current = NULL;
	}
	while ((nb = k_fifo_get(&smp_out, K_NO_WAIT)) != NULL) {
		smp_packet_free(nb);
	}
	smp_sent = 0;
	cc.notice_len = 0;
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

/* ------------------------------------------------------- the blink check --- */

/*
 * Four colours, each blue, green, red or yellow, two bits of the check byte
 * apiece, the first from the lowest: 4^4 = 256 patterns. A colour may come
 * twice in a row: the gap after each keeps them apart. MyCato works out the
 * same from the same byte.
 */
static void check_pattern(uint8_t check, char out[CHECK_COLOURS + 1])
{
	static const char colours[] = "bgry";

	for (int i = 0; i < CHECK_COLOURS; i++) {
		out[i] = colours[(check >> (2 * i)) & 3];
	}
	out[CHECK_COLOURS] = '\0';
}

static void pending_drop(void)
{
	bool was;
	k_spinlock_key_t key = k_spin_lock(&lock);

	was = cc.pending;
	cc.pending = false;
	k_spin_unlock(&lock, key);
	if (was) {
		memset(&cc.pending_key, 0, sizeof(cc.pending_key));
		blink_code_done();
		LOG_INF("Key setup not confirmed: nothing kept");
	}
}

/* ---------------------------------------------------------- the key setup --- */

/* On the control thread: ECDH takes a while, and the Bluetooth thread must not wait. */
static void do_enrol(const uint8_t peer_pub[PUB_LEN], const char *label)
{
	psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
	psa_key_id_t mine = 0;
	uint8_t my_pub[PUB_LEN];
	uint8_t secret[32];
	uint8_t salt[2 * PUB_LEN];
	uint8_t derived[LTK_LEN + 2];
	uint8_t msg[1 + PUB_LEN + KEY_ID_LEN];
	size_t len;
	char pattern[CHECK_COLOURS + 1];
	psa_status_t status;
	k_spinlock_key_t key;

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
	if (hkdf(salt, sizeof(salt), secret, sizeof(secret), INFO_KEY, derived, sizeof(derived)) ||
	    psa_generate_random(cc.pending_key.id, KEY_ID_LEN) != PSA_SUCCESS) {
		memset(secret, 0, sizeof(secret));
		refuse(REFUSED_FAILED);
		return;
	}
	memset(secret, 0, sizeof(secret));

	memcpy(cc.pending_key.ltk, derived, LTK_LEN);
	strncpy(cc.pending_key.label, label, LABEL_MAX);
	cc.pending_key.label[LABEL_MAX] = '\0';
	check_pattern(derived[LTK_LEN], pattern);
	memset(derived, 0, sizeof(derived));

	msg[0] = NOTICE_ENROLLED;
	memcpy(&msg[1], my_pub, PUB_LEN);
	memcpy(&msg[1 + PUB_LEN], cc.pending_key.id, KEY_ID_LEN);

	key = k_spin_lock(&lock);
	cc.pending = cc.conn != NULL;
	if (cc.pending) {
		notice_locked(msg, sizeof(msg), true);
	}
	k_spin_unlock(&lock, key);
	if (cc.pending) {
		/* Until MyCato confirms, declines (disconnecting) or goes. */
		blink_code(pattern, CHECK_ON_MS, CHECK_OFF_MS, CHECK_PAUSE_MS);
		LOG_INF("Key set up for \"%s\": waiting for MyCato to confirm", cc.pending_key.label);
	}
}

/* The session opened with the pending key: MyCato has it, and the user said the patterns match. */
static void pending_confirm(void)
{
	struct stored_key key;
	bool was;
	k_spinlock_key_t spin = k_spin_lock(&lock);

	was = cc.pending;
	cc.pending = false;
	k_spin_unlock(&lock, spin);
	if (!was) {
		return;
	}
	key = cc.pending_key;
	memset(&cc.pending_key, 0, sizeof(cc.pending_key));
	blink_code_done();
	if (key_add(&key)) {
		LOG_WRN("Key for \"%s\" not kept: no room", key.label);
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
		bool pending_match;
		int err;
		k_spinlock_key_t key;

		key = k_spin_lock(&lock);
		pending_match = cc.pending && memcmp(cc.pending_key.id, &p[2], KEY_ID_LEN) == 0;
		k_spin_unlock(&lock, key);

		if (pending_match) {
			memcpy(ltk, cc.pending_key.ltk, LTK_LEN);
		} else if (memcmp(&p[2], none, KEY_ID_LEN) == 0 || !key_find(&p[2], ltk)) {
			const uint8_t unknown[] = { NOTICE_UNKNOWN, bonds_pairing_allowed(),
						    (uint8_t)keys_count(), KEYS_MAX };

			notice(unknown, sizeof(unknown), true);
			return;
		}

		memcpy(salt, &p[2 + KEY_ID_LEN], NONCE_LEN);
		if (psa_generate_random(&salt[NONCE_LEN], NONCE_LEN) != PSA_SUCCESS ||
		    hkdf(salt, sizeof(salt), ltk, LTK_LEN, INFO_SESSION, keys2, sizeof(keys2))) {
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
		k_spin_unlock(&lock, key);
		smp_reassembly_drop(&transport);
		wake_tx();
		link_keep_awake();
		LOG_INF("Control session open");
		return;
	}
	if (p[0] == OP_ENROL && plen >= 1 + PUB_LEN) {
		k_spinlock_key_t key;
		size_t label_len = MIN(plen - 1 - PUB_LEN, LABEL_MAX);

		if (bt_gatt_get_mtu(conn) < MTU_MIN) {
			refuse(REFUSED_LINK_SMALL);
			return;
		}
		if (!bonds_pairing_allowed()) {
			refuse(REFUSED_PAIRING_OFF);
			return;
		}
		if (keys_count() >= KEYS_MAX) {
			refuse(REFUSED_FULL);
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
	int ret = smp_reassembly_collect(&transport, data, len);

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
	uint8_t plain[FRAME_MAX];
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
	case CH_CONTROL:
		if (plain_len >= 1 && plain[0] == OP_CLOSE) {
			bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		}
		break;
	default:
		break;
	}
}

static ssize_t write_frame(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			   const void *buf, uint16_t len, uint16_t offset, uint8_t flags)
{
	enum state state;
	k_spinlock_key_t key;

	key = k_spin_lock(&lock);
	state = cc.conn == conn ? cc.state : ST_NONE;
	k_spin_unlock(&lock, key);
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

/*
 * With the lock held: the next frame's plaintext, into out. Returns its
 * length (0: nothing to send), its channel, and whether it goes in the clear.
 */
static size_t next_locked(uint8_t *channel, uint8_t *out, bool *clear)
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
		return ring_buf_get(&cc_shell_out, out, max);
	}
	return 0;
}

static void control_thread(void *p1, void *p2, void *p3)
{
	uint8_t plain[FRAME_MAX];
	uint8_t frame[FRAME_MAX];

	while (1) {
		struct bt_conn *conn = NULL;
		uint8_t channel = 0;
		size_t len;
		size_t frame_len;
		bool clear;
		bool do_setup = false;
		uint8_t peer_pub[PUB_LEN];
		char label[LABEL_MAX + 1];
		k_spinlock_key_t key;

		key = k_spin_lock(&lock);
		if (enrol.asked) {
			enrol.asked = false;
			do_setup = cc.conn != NULL;
			memcpy(peer_pub, enrol.peer_pub, PUB_LEN);
			memcpy(label, enrol.label, sizeof(label));
		}
		len = cc.conn ? next_locked(&channel, plain, &clear) : 0;
		if (len) {
			conn = bt_conn_ref(cc.conn);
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

		/* In order, never dropped: the counters on both sides depend on it. */
		while (1) {
			struct bt_gatt_notify_params params = {
				.attr = FRAME_ATTR,
				.data = frame,
				.len = frame_len,
				.func = sent,
			};
			int err;

			if (k_sem_take(&tx_credits, K_MSEC(2000)) != 0) {
				break; /* the link is stuck or gone */
			}
			err = bt_gatt_notify_cb(conn, &params);
			if (err == 0) {
				break;
			}
			k_sem_give(&tx_credits);
			if (err != -ENOMEM && err != -ENOBUFS && err != -EAGAIN) {
				break; /* gone, or not subscribed */
			}
			k_msleep(5);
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

static int shell_write_fn(const struct shell_transport *transport_, const void *data,
			  size_t length, size_t *count)
{
	k_spinlock_key_t key = k_spin_lock(&lock);

	/* With no session, or more than MyCato has taken yet, the rest is dropped. */
	if (cc.state == ST_OPEN) {
		(void)ring_buf_put(&cc_shell_out, data, length);
	}
	k_spin_unlock(&lock, key);
	*count = length;
	wake_tx();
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

static const uint8_t ad_flags[] = { BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR };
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

/* Returns 0 once advertising, or with a connection to MyCato (nothing to advertise). */
static int adv_restart(bool fast)
{
	struct bt_le_adv_param param = BT_LE_ADV_PARAM_INIT(
		BT_LE_ADV_OPT_CONN,
		fast ? BT_GAP_ADV_FAST_INT_MIN_2 : ADV_SLOW_INT,
		fast ? BT_GAP_ADV_FAST_INT_MAX_2 : ADV_SLOW_INT + 160, NULL);
	char name[CONFIG_BT_DEVICE_NAME_MAX + sizeof(" CC")];
	size_t len;
	struct bt_data ad[2];
	const struct bt_data sd[] = {
		BT_DATA(BT_DATA_UUID128_ALL, service_uuid, sizeof(service_uuid)),
	};
	bool busy;
	int err;
	k_spinlock_key_t key;

	key = k_spin_lock(&lock);
	busy = cc.conn != NULL;
	k_spin_unlock(&lock, key);
	if (!adv) {
		return 0;
	}
	if (busy) {
		adv_state = "stopped: MyCato connected";
		return 0;
	}
	param.id = id;
	snprintf(name, sizeof(name), "%s CC", bt_get_name());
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
		adv_state = fast ? "advertising, fast" : "advertising, slow";
	}
	adv_err = err;
	return err;
}

static void adv_fast(struct k_work *work);
static void adv_slow(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(adv_fast_work, adv_fast);
static K_WORK_DELAYABLE_DEFINE(adv_slow_work, adv_slow);

static void adv_fast(struct k_work *work)
{
	if (adv_restart(true)) {
		k_work_reschedule(&adv_fast_work, K_MSEC(ADV_RETRY_MS));
		return;
	}
	k_work_reschedule(&adv_slow_work, K_MSEC(ADV_FAST_MS));
}

static void adv_slow(struct k_work *work)
{
	if (adv_restart(false)) {
		k_work_reschedule(&adv_slow_work, K_MSEC(ADV_RETRY_MS));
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
	k_work_cancel_delayable(&adv_slow_work);
	k_work_reschedule(&adv_fast_work, K_NO_WAIT);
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
		k_spin_unlock(&lock, key);
		/* MyCato is connected already: one at a time. */
		bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
		return;
	}
	cc.conn = bt_conn_ref(conn);
	cc.state = ST_HELLO;
	adv_state = "stopped: MyCato connected";
	cc.payload_max = MIN(FRAME_MAX, MAX(mtu, 23) - 3) - 1 - TAG_LEN;
	flush_locked();
	k_spin_unlock(&lock, key);
	/* Any notification of the last connection that never said it was done. */
	k_sem_reset(&tx_credits);
	for (int i = 0; i < 4; i++) {
		k_sem_give(&tx_credits);
	}
	k_work_cancel_delayable(&adv_slow_work);
	k_work_cancel_delayable(&adv_fast_work);
	LOG_INF("MyCato connected to the Control identity");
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

	k_mutex_lock(&rx_lock, K_FOREVER);
	key = k_spin_lock(&lock);
	ours = cc.conn == conn;
	if (ours) {
		bt_conn_unref(cc.conn);
		cc.conn = NULL;
		cc.state = ST_NONE;
		enrol.asked = false;
		flush_locked();
	}
	k_spin_unlock(&lock, key);
	if (ours) {
		smp_reassembly_drop(&transport);
		session_keys_destroy();
		pending_drop();
		LOG_INF("MyCato disconnected from the Control identity");
	}
	k_mutex_unlock(&rx_lock);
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
			LOG_ERR("Control identity not made (err %d)", err);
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
	LOG_INF("Control identity %d at %s, %d of %d MyCato keys", id, addr, keys_count(),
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
	enum state state;
	k_spinlock_key_t key;

	bt_id_get(addrs, &count);
	if (id > 0 && (size_t)id < count) {
		bt_addr_le_to_str(&addrs[id], addr, sizeof(addr));
	}
	key = k_spin_lock(&lock);
	state = cc.state;
	k_spin_unlock(&lock, key);
	shell_print(sh, "identity %s \"%s CC\"", addr, bt_get_name());
	shell_print(sh, "%s", adv_state);
	if (adv_err) {
		shell_print(sh, "last advertising error %d", adv_err);
	}
	shell_print(sh, "MyCato %s", state == ST_OPEN ? "connected, session open"
				     : state == ST_HELLO ? "connected, no session yet"
				     : "not connected");
	shell_print(sh, "%d of %d keys, new keys %s", keys_count(), KEYS_MAX,
		    bonds_pairing_allowed() ? "allowed" : "refused (pairing off)");
	return 0;
}

static int cmd_control_keys(const struct shell *sh, size_t argc, char **argv)
{
	k_mutex_lock(&keys_lock, K_FOREVER);
	for (int i = 0; i < KEYS_MAX; i++) {
		if (key_used[i]) {
			shell_print(sh, "%d  %02x%02x%02x%02x  \"%s\"", i + 1, keys[i].id[0],
				    keys[i].id[1], keys[i].id[2], keys[i].id[3], keys[i].label);
		}
	}
	k_mutex_unlock(&keys_lock);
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
