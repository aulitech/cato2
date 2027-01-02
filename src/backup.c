/*
 * SPDX-License-Identifier: MIT
 *
 * What the online archive keeps of a Cato (docs/archive.md): everything it has
 * stored, pairings included, in one message that only MyCato's site can read.
 *
 *   backup                         whether backup is on, and a number that
 *                                  changes whenever anything kept does
 *   backup on | off                the user's choice, kept until a factory reset
 *   backup seal <site> <number>    the message, in base64
 *   backup put <at> <base64>       a piece of the site's answer to it
 *   backup restore                 checks the answer, and puts it back
 *   backup undo                    puts back what the last restore replaced
 *
 * The message also proves which Cato made it. The site gives a random number,
 * good once; the Cato makes a key pair for this message alone, agrees a key
 * with the site's public key, and encrypts with it, in one piece:
 *
 *   0        format, 1
 *   1        which of SITES
 *   2..66    the Cato's public key for this message
 *   67...    AES-128-GCM, with all of the above checked too:
 *              0        format, 1
 *              1..8     the chip's ID
 *              9..24    the Cato's secret
 *              25..32   the number "backup" shows
 *              33       the firmware's version: length, text
 *              ...      the build's name: length, text
 *              ...      the entries, to the end: name length (1), value
 *                       length (2, LE), name, value
 *   last 16  the GCM tag
 *
 * The key: HKDF-SHA-256, the site's number then both public keys (the Cato's
 * first) as salt, the ECDH secret as input, INFO as info, 16 bytes. It is used
 * once, so the nonce is zeros. MyCato, or a helper's page, only carries the
 * message: it can neither read nor change it.
 *
 * The site's answer, when asked for a backup, is for the Cato that made the
 * message and nobody else: format 1, then the same contents encrypted in the
 * same way, with a key from the same secret, salt and nonce but ANSWER_INFO as
 * info. The key is here only, for ANSWER_MS and until the next message, so an
 * old answer is no use.
 *
 * Putting a backup back, so that it is all of it or nothing:
 *
 *  1. The answer arrives in memory. Not whole, changed, for another Cato, or
 *     made by newer firmware than this: refused, with nothing changed.
 *  2. It goes to RESTORE_FILE, and what the Cato has now to UNDO_FILE, each
 *     encrypted with a key of its own that is kept in the settings: a file
 *     by itself is no use to anyone.
 *  3. "bk/go" says what is to be done, and the Cato restarts.
 *  4. backup_apply() does it before Bluetooth starts: with Bluetooth on, a
 *     paired device that tries meanwhile makes the stack delete the pairing just
 *     put back. "bk/go" is deleted last, so that when power is lost it is all
 *     done again. Then it restarts once more, with the settings put back.
 *
 * The chip's ID is no secret (it is the serial number), so it proves nothing.
 * The Cato's own secret does: 16 random bytes, made at the first start and
 * after each factory reset, which leave the Cato only in here.
 */

#include <errno.h>
#include <stdlib.h>
#include <string.h>

#include <psa/crypto.h>
#include <zephyr/bluetooth/addr.h>
#include <zephyr/drivers/hwinfo.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/base64.h>
#include <zephyr/sys/byteorder.h>
#include <zephyr/sys/reboot.h>
#include <zephyr/sys/util.h>

#include <app_version.h>

#include "app.h"

LOG_MODULE_REGISTER(backup, LOG_LEVEL_INF);

#define FORMAT     1
#define ID_LEN     8
#define SECRET_LEN 16
#define NUMBER_LEN 16
#define PUB_LEN    65 /* an uncompressed P-256 point */
#define TAG_LEN    16
/*
 * Everything a Cato can store, with ten devices each with settings of its own
 * (0.7 kB each) and all profiles, comes to about 8.5 kB, and what those devices
 * say of themselves (peerinfo.c) to 4 kB at most. The site takes what this and
 * the message around it come to (netlify/lib/archive.mjs, MESSAGE_MAX).
 */
#define SIZE_MAX_B 14336
#define LINE_BYTES 48 /* 64 characters of base64: a whole number of AES blocks */
#define KEY_LEN    16
#define ANSWER_MS  (3 * 60 * 1000) /* for the site's answer to come */
#define TRIES_MAX  3 /* at putting one backup back, if it fails or power is lost */

#define RESTORE_FILE ".restore" /* a dot: out of reach of MyCato and "files" */
#define UNDO_FILE    ".undo"

static const char INFO[] = "cato archive v1";
static const char ANSWER_INFO[] = "cato restore v1";

/* The sites' public keys. The private ones are only on the sites (CONTRIBUTING.md). */
static const struct {
	const char *name;
	uint8_t pub[PUB_LEN];
} SITES[] = {
	{ "main", {
		0x04, 0xd2, 0x18, 0x77, 0x5b, 0xbc, 0xc1, 0x48, 0xf8, 0xcb, 0x8a, 0xd9, 0x6c,
		0xba, 0xbb, 0x1f, 0x34, 0xd7, 0xd0, 0x91, 0x9b, 0x11, 0x7b, 0x6a, 0x13, 0x4f,
		0x48, 0x66, 0x49, 0x4d, 0x9e, 0xeb, 0x52, 0xed, 0xb6, 0x01, 0x43, 0xf7, 0x07,
		0xe0, 0xe9, 0x64, 0x47, 0x4a, 0xa8, 0x1e, 0xd2, 0x5e, 0x86, 0x8c, 0x26, 0xcd,
		0xf1, 0x6c, 0xd4, 0xbe, 0xbc, 0x96, 0x9f, 0x03, 0x0b, 0x1e, 0x54, 0xca, 0xdf,
	} },
	{ "preview", {
		0x04, 0xbb, 0x49, 0x2b, 0x27, 0x24, 0x35, 0x70, 0xb7, 0x13, 0x47, 0x85, 0xc2,
		0xc4, 0x56, 0xcf, 0x9c, 0x21, 0x30, 0x04, 0x12, 0x01, 0x05, 0x32, 0x85, 0x40,
		0xc0, 0xc9, 0xd7, 0x04, 0xfa, 0x9f, 0x30, 0x2e, 0x4b, 0xda, 0x12, 0xa2, 0xd3,
		0x3d, 0xdc, 0x6a, 0xa6, 0xf6, 0x7d, 0x03, 0x8a, 0x88, 0xd2, 0x28, 0x6b, 0xb9,
		0xb2, 0x7e, 0xdf, 0x55, 0xac, 0xde, 0xb0, 0xa5, 0xbb, 0xbe, 0x3b, 0xdf, 0x22,
	} },
};

/* Not kept: MyCato's keys, what this Cato alone needs, and what is in the message anyway. */
static const char *const LEFT_OUT[] = { "app/cc/", "app/ccu", "app/owner", "app/removed", "app/wait", "bk/",
					 "crash/" };

enum choice { NOT_CHOSEN, OFF, ON };
static const char *const CHOICES[] = { "not chosen", "off", "on" };

static K_MUTEX_DEFINE(lock); /* both consoles can ask at once */
static uint8_t data[SIZE_MAX_B + 1 + TAG_LEN];
static size_t arrived; /* of the site's answer, in data: 0 once data is used for anything else */
static uint8_t answer_key[KEY_LEN];
static int64_t answer_until; /* 0: no key */
static uint8_t secret[SECRET_LEN];
static bool have_secret;
static uint8_t choice;

/* What backup_apply() is to put back, as stored under "bk/go". */
enum what { NOTHING, RESTORE, UNDO };
static struct go {
	uint8_t what;
	uint8_t tries;
	uint8_t key[KEY_LEN]; /* of the file */
} __packed go;
static uint8_t undo_key[KEY_LEN];
static bool have_undo;

/* A stored value of exactly this size, or nothing. */
static int exactly(void *to, size_t size, size_t len, settings_read_cb read_cb, void *arg)
{
	const ssize_t rc = len == size ? read_cb(arg, to, size) : -EINVAL;

	return rc == (ssize_t)size ? 0 : rc < 0 ? (int)rc : -EIO;
}

static int backup_settings_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	ssize_t rc;

	if (settings_name_steq(name, "secret", NULL)) {
		if (len != sizeof(secret)) {
			return -EINVAL;
		}
		rc = read_cb(cb_arg, secret, sizeof(secret));
		have_secret = rc == sizeof(secret);
		return rc < 0 ? rc : 0;
	}
	if (settings_name_steq(name, "on", NULL)) {
		uint8_t value;

		if (len != sizeof(value)) {
			return -EINVAL;
		}
		rc = read_cb(cb_arg, &value, sizeof(value));
		if (rc < 0) {
			return rc;
		}
		choice = value ? ON : OFF;
		return 0;
	}
	if (settings_name_steq(name, "undo", NULL)) {
		rc = exactly(undo_key, sizeof(undo_key), len, read_cb, cb_arg);
		have_undo = rc == 0;
		return rc;
	}
	if (settings_name_steq(name, "go", NULL)) {
		rc = exactly(&go, sizeof(go), len, read_cb, cb_arg);
		if (rc) {
			go.what = NOTHING;
		}
		return rc;
	}
	return -ENOENT;
}

SETTINGS_STATIC_HANDLER_DEFINE(backup, "bk", NULL, backup_settings_set, NULL, NULL);

/* The Cato's secret, made if it has none: new, reset, or on this firmware for the first time. */
int backup_init(void)
{
	int err = psa_crypto_init() == PSA_SUCCESS ? 0 : -EIO;

	k_mutex_lock(&lock, K_FOREVER);
	if (!err && !have_secret) {
		err = psa_generate_random(secret, sizeof(secret)) == PSA_SUCCESS
			      ? settings_save_one("bk/secret", secret, sizeof(secret)) : -EIO;
		/* Not saved, it would be another one after the next restart: not used. */
		have_secret = err == 0;
	}
	k_mutex_unlock(&lock);
	return err;
}

struct walk {
	size_t len; /* of data, so far */
	int count;
	uint64_t mark; /* of all entries, in whatever order */
	int err;
};

static bool left_out(const char *key)
{
	ARRAY_FOR_EACH(LEFT_OUT, i) {
		if (strncmp(key, LEFT_OUT[i], strlen(LEFT_OUT[i])) == 0) {
			return true;
		}
	}
	return false;
}

static int take(const char *key, size_t len, settings_read_cb read_cb, void *arg, void *param)
{
	struct walk *walk = param;
	const size_t n = key ? strlen(key) : 0;
	uint8_t *p = &data[walk->len];
	uint8_t hash[32];
	size_t hash_len;

	if (n == 0 || len == 0 || left_out(key)) {
		return 0;
	}
	if (n > UINT8_MAX || len > UINT16_MAX || walk->len + 3 + n + len > SIZE_MAX_B) {
		walk->err = -ENOMEM;
		return walk->err;
	}
	p[0] = n;
	sys_put_le16(len, &p[1]);
	memcpy(&p[3], key, n);
	if (read_cb(arg, &p[3 + n], len) != (ssize_t)len) {
		walk->err = -EIO;
		return walk->err;
	}
	/* The usual identity's address only: the Admin Link's own stays with this Cato. */
	if (strcmp(key, "bt/id") == 0 && len > sizeof(bt_addr_le_t)) {
		len = sizeof(bt_addr_le_t);
		sys_put_le16(len, &p[1]);
	}
	if (psa_hash_compute(PSA_ALG_SHA_256, p, 3 + n + len, hash, sizeof(hash), &hash_len) !=
	    PSA_SUCCESS) {
		walk->err = -EIO;
		return walk->err;
	}
	/* Added up, as the order they are stored in changes and means nothing. */
	walk->mark += sys_get_le64(hash);
	walk->len += 3 + n + len;
	walk->count++;
	return 0;
}

/* lock held: every entry kept, into data from walk->len on, all as of one moment. */
static int collect(struct walk *walk)
{
	arrived = 0; /* data is used for this now */
	/* The settings stay locked throughout: nothing can change between two entries. */
	int err = settings_load_subtree_direct(NULL, take, walk);

	return walk->err ? walk->err : err;
}

static size_t put_text(size_t at, const char *text)
{
	const size_t n = strlen(text);

	data[at] = n;
	memcpy(&data[at + 1], text, n);
	return at + 1 + n;
}

/*
 * lock held: all of a message's contents, into data: walk->len bytes. The ID
 * and the Cato's secret go in too.
 */
static int gather(struct walk *walk)
{
	int err;

	*walk = (struct walk){ 0 };
	if (!have_secret || hwinfo_get_device_id(&data[1], ID_LEN) != ID_LEN) {
		return -ENODEV;
	}
	data[0] = FORMAT;
	memcpy(&data[1 + ID_LEN], secret, SECRET_LEN);
	walk->len = put_text(1 + ID_LEN + SECRET_LEN + 8, APP_VERSION_STRING);
	walk->len = put_text(walk->len, CONFIG_APP_BUILD_NAME);
	err = collect(walk);
	sys_put_le64(walk->mark, &data[1 + ID_LEN + SECRET_LEN]);
	return err;
}

static int import_key(const uint8_t raw[KEY_LEN], psa_key_usage_t usage, psa_key_id_t *key)
{
	psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;

	psa_set_key_type(&attr, PSA_KEY_TYPE_AES);
	psa_set_key_bits(&attr, 8 * KEY_LEN);
	psa_set_key_algorithm(&attr, PSA_ALG_GCM);
	psa_set_key_usage_flags(&attr, usage);
	return psa_import_key(&attr, raw, KEY_LEN, key) == PSA_SUCCESS ? 0 : -EIO;
}

/*
 * The key for one message: 0, and the Cato's public key for it. The key of the
 * site's answer to it is kept, in place of the last one.
 */
static int message_key(const uint8_t *site_pub, const uint8_t number[NUMBER_LEN],
		       uint8_t my_pub[PUB_LEN], psa_key_id_t *key)
{
	psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
	psa_key_id_t mine = 0;
	uint8_t salt[NUMBER_LEN + 2 * PUB_LEN];
	uint8_t shared[32];
	uint8_t raw[KEY_LEN];
	size_t len;
	psa_status_t status;
	int err;

	psa_set_key_type(&attr, PSA_KEY_TYPE_ECC_KEY_PAIR(PSA_ECC_FAMILY_SECP_R1));
	psa_set_key_bits(&attr, 256);
	psa_set_key_algorithm(&attr, PSA_ALG_ECDH);
	psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_DERIVE);
	status = psa_generate_key(&attr, &mine);
	if (status == PSA_SUCCESS) {
		status = psa_export_public_key(mine, my_pub, PUB_LEN, &len);
	}
	if (status == PSA_SUCCESS) {
		status = psa_raw_key_agreement(PSA_ALG_ECDH, mine, site_pub, PUB_LEN, shared,
					       sizeof(shared), &len);
	}
	if (mine) {
		psa_destroy_key(mine);
	}
	if (status != PSA_SUCCESS) {
		return -EIO;
	}
	memcpy(salt, number, NUMBER_LEN);
	memcpy(&salt[NUMBER_LEN], my_pub, PUB_LEN);
	memcpy(&salt[NUMBER_LEN + PUB_LEN], site_pub, PUB_LEN);
	err = control_hkdf(salt, sizeof(salt), shared, sizeof(shared), INFO, raw, sizeof(raw));
	answer_until = 0;
	if (!err) {
		err = control_hkdf(salt, sizeof(salt), shared, sizeof(shared), ANSWER_INFO,
				   answer_key, sizeof(answer_key));
	}
	if (!err) {
		err = import_key(raw, PSA_KEY_USAGE_ENCRYPT, key);
	}
	if (!err) {
		answer_until = k_uptime_get() + ANSWER_MS;
	}
	memset(shared, 0, sizeof(shared));
	memset(raw, 0, sizeof(raw));
	return err;
}

/* Bytes of the message, printed as lines of base64: LINE_BYTES each but the last. */
struct printer {
	const struct shell *sh;
	uint8_t held[LINE_BYTES];
	size_t len;
	size_t total;
};

static void print_line(struct printer *to)
{
	char line[LINE_BYTES / 3 * 4 + 1];
	size_t len;

	if (to->len && base64_encode((uint8_t *)line, sizeof(line), &len, to->held, to->len) == 0) {
		shell_print(to->sh, "%s", line);
	}
	to->len = 0;
}

static void print_bytes(struct printer *to, const uint8_t *bytes, size_t len)
{
	to->total += len;
	while (len) {
		const size_t n = MIN(len, sizeof(to->held) - to->len);

		memcpy(&to->held[to->len], bytes, n);
		to->len += n;
		bytes += n;
		len -= n;
		if (to->len == sizeof(to->held)) {
			print_line(to);
		}
	}
}

/*
 * "backup": backup on, 21 settings, 812 bytes, mark 1f0c5e7a90b1c2d3
 *           undo none
 */
static int cmd_backup(const struct shell *sh, size_t argc, char **argv)
{
	struct walk walk = { 0 };
	uint8_t is;
	bool undo;
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	err = collect(&walk);
	memset(data, 0, sizeof(data)); /* pairing keys among it */
	is = choice;
	undo = have_undo;
	k_mutex_unlock(&lock);
	if (err) {
		shell_error(sh, "Could not read the settings (err %d)", err);
		return err;
	}
	shell_print(sh, "backup %s, %d settings, %u bytes, mark %08x%08x", CHOICES[is], walk.count,
		    (unsigned int)walk.len, (unsigned int)(walk.mark >> 32), (unsigned int)walk.mark);
	shell_print(sh, "undo %s", undo ? "ready" : "none"); /* firmware 0.26.0 on */
	return 0;
}

static int choose(const struct shell *sh, uint8_t to)
{
	const uint8_t value = to == ON;
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	err = settings_save_one("bk/on", &value, sizeof(value));
	if (!err) {
		choice = to;
	}
	k_mutex_unlock(&lock);
	if (err) {
		shell_error(sh, "Could not save it (err %d)", err);
		return err;
	}
	shell_print(sh, "backup %s", CHOICES[to]);
	return 0;
}

static int cmd_on(const struct shell *sh, size_t argc, char **argv)
{
	return choose(sh, ON);
}

static int cmd_off(const struct shell *sh, size_t argc, char **argv)
{
	return choose(sh, OFF);
}

/* lock held: the message, from what collect() gathered (len bytes of data). */
static int seal(const struct shell *sh, uint8_t site, const uint8_t number[NUMBER_LEN], size_t len)
{
	static const uint8_t nonce[12] = { 0 };
	psa_aead_operation_t op = PSA_AEAD_OPERATION_INIT;
	struct printer to = { .sh = sh };
	uint8_t head[2 + PUB_LEN] = { FORMAT, site };
	uint8_t out[LINE_BYTES + 16];
	uint8_t tag[TAG_LEN];
	psa_key_id_t key = 0;
	size_t n, tag_len;
	psa_status_t status;
	int err = message_key(SITES[site].pub, number, &head[2], &key);

	if (err) {
		return err;
	}
	status = psa_aead_encrypt_setup(&op, key, PSA_ALG_GCM);
	if (status == PSA_SUCCESS) {
		status = psa_aead_set_lengths(&op, sizeof(head), len);
	}
	if (status == PSA_SUCCESS) {
		status = psa_aead_set_nonce(&op, nonce, sizeof(nonce));
	}
	if (status == PSA_SUCCESS) {
		status = psa_aead_update_ad(&op, head, sizeof(head));
	}
	if (status == PSA_SUCCESS) {
		print_bytes(&to, head, sizeof(head));
	}
	/* A piece at a time: no second buffer as large as the first. */
	for (size_t at = 0; status == PSA_SUCCESS && at < len; at += LINE_BYTES) {
		status = psa_aead_update(&op, &data[at], MIN(LINE_BYTES, len - at), out,
					 sizeof(out), &n);
		if (status == PSA_SUCCESS) {
			print_bytes(&to, out, n);
		}
	}
	if (status == PSA_SUCCESS) {
		status = psa_aead_finish(&op, out, sizeof(out), &n, tag, sizeof(tag), &tag_len);
	}
	if (status == PSA_SUCCESS) {
		print_bytes(&to, out, n);
		print_bytes(&to, tag, tag_len);
		print_line(&to);
		shell_print(sh, "sealed %u bytes", (unsigned int)to.total);
	}
	(void)psa_aead_abort(&op); /* nothing to do after a finish */
	psa_destroy_key(key);
	return status == PSA_SUCCESS ? 0 : -EIO;
}

/* "backup seal main 00112233445566778899aabbccddeeff" */
static int cmd_seal(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t number[NUMBER_LEN];
	struct walk walk;
	int site = -1;
	int err;

	ARRAY_FOR_EACH(SITES, i) {
		if (strcmp(argv[1], SITES[i].name) == 0) {
			site = i;
		}
	}
	if (site < 0 || strlen(argv[2]) != 2 * NUMBER_LEN ||
	    hex2bin(argv[2], 2 * NUMBER_LEN, number, sizeof(number)) != NUMBER_LEN) {
		shell_error(sh, "Give the site, main or preview, then its number: %d hex digits",
			    2 * NUMBER_LEN);
		return -EINVAL;
	}
	k_mutex_lock(&lock, K_FOREVER);
	err = gather(&walk);
	err = err ? err : seal(sh, site, number, walk.len);
	memset(data, 0, sizeof(data));
	k_mutex_unlock(&lock);
	if (err) {
		shell_error(sh, "Could not make the backup (err %d)", err);
	}
	return err;
}

/* ------------------------------------------------------ putting one back --- */

/*
 * lock held: len bytes at p, encrypted or decrypted where they are, the tag
 * after them. Decrypted, they are only to be used if this gives 0.
 */
static int crypt(bool encrypt, const uint8_t raw[KEY_LEN], const uint8_t *head, size_t head_len,
		 uint8_t *p, size_t len)
{
	static const uint8_t nonce[12] = { 0 }; /* a key is used once */
	psa_aead_operation_t op = PSA_AEAD_OPERATION_INIT;
	uint8_t out[LINE_BYTES + 16];
	psa_key_id_t key = 0;
	size_t n, tag_len, done = 0;
	psa_status_t status;
	int err = import_key(raw, encrypt ? PSA_KEY_USAGE_ENCRYPT : PSA_KEY_USAGE_DECRYPT, &key);

	if (err) {
		return err;
	}
	status = encrypt ? psa_aead_encrypt_setup(&op, key, PSA_ALG_GCM)
			 : psa_aead_decrypt_setup(&op, key, PSA_ALG_GCM);
	if (status == PSA_SUCCESS) {
		status = psa_aead_set_lengths(&op, head_len, len);
	}
	if (status == PSA_SUCCESS) {
		status = psa_aead_set_nonce(&op, nonce, sizeof(nonce));
	}
	if (status == PSA_SUCCESS && head_len) {
		status = psa_aead_update_ad(&op, head, head_len);
	}
	/* What comes out never gets ahead of what went in, so it can go in its place. */
	for (size_t at = 0; status == PSA_SUCCESS && at < len; at += LINE_BYTES) {
		status = psa_aead_update(&op, &p[at], MIN(LINE_BYTES, len - at), out, sizeof(out),
					 &n);
		if (status == PSA_SUCCESS) {
			memcpy(&p[done], out, n);
			done += n;
		}
	}
	if (status == PSA_SUCCESS) {
		status = encrypt ? psa_aead_finish(&op, out, sizeof(out), &n, &p[len], TAG_LEN,
						   &tag_len)
				 : psa_aead_verify(&op, out, sizeof(out), &n, &p[len], TAG_LEN);
	}
	if (status == PSA_SUCCESS) {
		memcpy(&p[done], out, n);
		done += n;
	}
	(void)psa_aead_abort(&op);
	psa_destroy_key(key);
	memset(out, 0, sizeof(out));
	return status == PSA_SUCCESS && done == len ? 0 : -EBADMSG;
}

/* One entry of a message's contents. */
struct entry {
	const uint8_t *name; /* not ended with a 0 */
	size_t name_len;
	const uint8_t *value;
	size_t len;
};

/* The entry at *at, which moves on to the next one: false after the last, or if it is cut short. */
static bool entry_next(size_t *at, size_t end, struct entry *entry)
{
	const uint8_t *p = &data[*at];

	if (*at + 3 > end || *at + 3 + p[0] + sys_get_le16(&p[1]) > end) {
		return false;
	}
	entry->name_len = p[0];
	entry->len = sys_get_le16(&p[1]);
	entry->name = &p[3];
	entry->value = &p[3 + entry->name_len];
	*at += 3 + entry->name_len + entry->len;
	return true;
}

/* A stored setting's name, with its 0: false if it is not one that a backup holds. */
static bool entry_name(const struct entry *entry, char name[SETTINGS_MAX_NAME_LEN + 1])
{
	if (entry->name_len == 0 || entry->name_len > SETTINGS_MAX_NAME_LEN || entry->len == 0 ||
	    memchr(entry->name, '\0', entry->name_len) != NULL) {
		return false;
	}
	memcpy(name, entry->name, entry->name_len);
	name[entry->name_len] = '\0';
	return !left_out(name);
}

/* The number at *p, which moves on past it and the '.' that follows. */
static unsigned int version_part(const char **p)
{
	char *after;
	const unsigned long value = strtoul(*p, &after, 10);

	*p = *after == '.' ? after + 1 : after;
	return value;
}

/* Settings are never read by older firmware than wrote them (decision 21). */
static bool version_newer(const char *text)
{
	const unsigned int mine[] = { APP_VERSION_MAJOR, APP_VERSION_MINOR, APP_PATCHLEVEL };

	ARRAY_FOR_EACH(mine, i) {
		const unsigned int its = version_part(&text);

		if (its != mine[i]) {
			return its > mine[i];
		}
	}
	return false;
}

/*
 * lock held: whether the len bytes of data are the contents of a backup that
 * this Cato can take. 0, with where the entries begin and how many there are.
 */
static int contents_check(size_t len, size_t *first, int *count, char version[16])
{
	char name[SETTINGS_MAX_NAME_LEN + 1];
	uint8_t id[ID_LEN];
	struct entry entry;
	size_t at = 1 + ID_LEN + SECRET_LEN + 8;

	version[0] = '\0';
	if (len <= at || data[0] != FORMAT || hwinfo_get_device_id(id, sizeof(id)) != ID_LEN ||
	    memcmp(&data[1], id, ID_LEN) != 0) {
		return -EBADMSG;
	}
	for (int i = 0; i < 2; i++) { /* the version, and the build's name */
		const size_t n = at < len ? data[at] : len;

		if (at + 1 + n > len) {
			return -EBADMSG;
		}
		if (i == 0 && n < 16) {
			memcpy(version, &data[at + 1], n);
			version[n] = '\0';
		}
		at += 1 + n;
	}
	if (version[0] == '\0') {
		return -EBADMSG;
	}
	*first = at;
	*count = 0;
	while (at < len) {
		if (!entry_next(&at, len, &entry) || !entry_name(&entry, name)) {
			return -EBADMSG;
		}
		(*count)++;
	}
	if (*count == 0) {
		return -EBADMSG; /* it would be a factory reset */
	}
	return version_newer(version) ? -ENOTSUP : 0;
}

/* lock held: the len bytes of data into a file of the firmware's own, with a new key. */
static int file_put(const char *file, size_t len, uint8_t key[KEY_LEN])
{
	int err = psa_generate_random(key, KEY_LEN) == PSA_SUCCESS ? 0 : -EIO;

	err = err ? err : crypt(true, key, NULL, 0, data, len);
	return err ? err : files_write(file, data, len + TAG_LEN);
}

/* lock held: such a file, into data. */
static int file_get(const char *file, const uint8_t key[KEY_LEN], size_t *len)
{
	size_t got = 0;
	int err = files_read(file, data, sizeof(data), &got);

	if (err) {
		return err;
	}
	if (got <= TAG_LEN) {
		return -EBADMSG;
	}
	*len = got - TAG_LEN;
	return crypt(false, key, NULL, 0, data, *len);
}

/* "backup put 120 c2V0dGluZ3M=": the pieces in order; one can be sent again. */
static int cmd_put(const struct shell *sh, size_t argc, char **argv)
{
	char *end;
	const unsigned long at = strtoul(argv[1], &end, 10);
	size_t len = 0;
	int err = 0;

	k_mutex_lock(&lock, K_FOREVER);
	if (*end != '\0' || end == argv[1] || at > arrived) {
		err = -EINVAL;
	} else if (base64_decode(&data[at], sizeof(data) - at, &len, argv[2], strlen(argv[2])) != 0 ||
		   len == 0) {
		err = -EMSGSIZE;
	} else {
		arrived = at + len;
	}
	len = arrived;
	k_mutex_unlock(&lock);
	if (err) {
		shell_error(sh, "%s: %u bytes so far",
			    err == -EINVAL ? "Not the next piece" : "Not a piece of a backup",
			    (unsigned int)len);
		return err;
	}
	shell_print(sh, "%u bytes so far", (unsigned int)len);
	return 0;
}

/* lock held: "bk/go" set, for backup_apply() after the restart. */
static int go_set(enum what what, const uint8_t key[KEY_LEN])
{
	struct go next = { .what = what };

	memcpy(next.key, key, KEY_LEN);
	return settings_save_one("bk/go", &next, sizeof(next));
}

static void restart_for(const struct shell *sh, const char *text, int count)
{
	shell_print(sh, "%s %d settings: restarting", text, count);
	k_msleep(500); /* for the message to get out before the link drops */
	sys_reboot(SYS_REBOOT_COLD);
}

static int cmd_restore(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t key[KEY_LEN], old_key[KEY_LEN];
	char version[16] = "";
	struct walk walk;
	size_t first, len;
	int count = 0;
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	if (arrived <= 1 + TAG_LEN || data[0] != FORMAT) {
		err = -ENODATA;
	} else if (answer_until == 0 || k_uptime_get() > answer_until) {
		err = -ETIMEDOUT;
	} else {
		len = arrived - 1 - TAG_LEN;
		err = crypt(false, answer_key, data, 1, &data[1], len);
		if (!err) {
			memmove(data, &data[1], len);
			err = contents_check(len, &first, &count, version);
		}
		answer_until = 0; /* good once, and no use if it failed */
		arrived = 0;
		err = err ? err : file_put(RESTORE_FILE, len, key);
		/* The key of what is in the file now goes in last: until then, no undo. */
		if (!err && have_undo) {
			err = settings_delete("bk/undo");
			have_undo = err != 0;
		}
		err = err ? err : gather(&walk);
		err = err ? err : file_put(UNDO_FILE, walk.len, old_key);
		err = err ? err : settings_save_one("bk/undo", old_key, sizeof(old_key));
		err = err ? err : go_set(RESTORE, key);
	}
	memset(data, 0, sizeof(data));
	arrived = 0;
	memset(key, 0, sizeof(key));
	memset(old_key, 0, sizeof(old_key));
	if (!err) {
		restart_for(sh, "restoring", count); /* the lock held: nothing in between */
	}
	k_mutex_unlock(&lock);

	if (err == -ENODATA) {
		shell_error(sh, "No backup has been sent");
	} else if (err == -ETIMEDOUT) {
		shell_error(sh, "It took too long, or another was made since. Try again");
	} else if (err == -ENOTSUP) {
		shell_error(sh, "Upgrade the Cato first: this backup is from firmware %s", version);
	} else if (err == -EBADMSG) {
		shell_error(sh, "Not a whole backup for this Cato. Nothing was changed");
	} else {
		shell_error(sh, "Could not restore it (err %d). Nothing was changed", err);
	}
	return err;
}

static int cmd_undo(const struct shell *sh, size_t argc, char **argv)
{
	char version[16];
	size_t first, len;
	int count = 0;
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	arrived = 0;
	err = have_undo ? file_get(UNDO_FILE, undo_key, &len) : -ENOENT;
	err = err ? err : contents_check(len, &first, &count, version);
	memset(data, 0, sizeof(data));
	err = err ? err : go_set(UNDO, undo_key);
	if (!err) {
		restart_for(sh, "undoing", count);
	}
	k_mutex_unlock(&lock);

	if (err == -ENOENT) {
		shell_error(sh, "There is no restore to undo");
	} else {
		shell_error(sh, "Could not undo it (err %d). Nothing was changed", err);
	}
	return err;
}

struct lookup {
	size_t first, end;                    /* the backup's entries, in data */
	char name[SETTINGS_MAX_NAME_LEN + 1]; /* found: stored, and not in the backup */
	uint8_t id[CONFIG_BT_ID_MAX * sizeof(bt_addr_le_t)]; /* what "bt/id" is now */
	size_t id_len;
};

static int find_extra(const char *key, size_t len, settings_read_cb read_cb, void *arg, void *param)
{
	struct lookup *look = param;
	const size_t n = key ? strlen(key) : 0;
	struct entry entry;

	if (look->name[0] != '\0' || n == 0 || n > SETTINGS_MAX_NAME_LEN || left_out(key)) {
		return 0;
	}
	for (size_t at = look->first; entry_next(&at, look->end, &entry);) {
		if (entry.name_len == n && memcmp(entry.name, key, n) == 0) {
			return 0;
		}
	}
	strcpy(look->name, key);
	return 0;
}

static int read_id(const char *key, size_t len, settings_read_cb read_cb, void *arg, void *param)
{
	struct lookup *look = param;

	/* The whole name was asked for: nothing is left of it here. */
	if ((key == NULL || *key == '\0') && len <= sizeof(look->id) &&
	    read_cb(arg, look->id, len) == (ssize_t)len) {
		look->id_len = len;
	}
	return 0;
}

/* lock held: the settings made the same as the backup in data. Can be done over again. */
static int put_back(size_t first, size_t end)
{
	static struct lookup look; /* too big for the stack, with what settings needs */
	char name[SETTINGS_MAX_NAME_LEN + 1];
	struct entry entry;
	int err;

	look = (struct lookup){ .first = first, .end = end };
	/* One at a time, from the start again: nothing is deleted while the list is read. */
	for (;;) {
		look.name[0] = '\0';
		(void)settings_load_subtree_direct(NULL, find_extra, &look);
		if (look.name[0] == '\0') {
			break;
		}
		err = settings_delete(look.name);
		if (err) {
			return err;
		}
	}
	(void)settings_load_subtree_direct("bt/id", read_id, &look);
	for (size_t at = first; entry_next(&at, end, &entry);) {
		if (!entry_name(&entry, name)) {
			return -EBADMSG;
		}
		if (strcmp(name, "bt/id") == 0 && entry.len == sizeof(bt_addr_le_t) &&
		    look.id_len > entry.len) {
			/* The usual identity's address; the Admin Link's stays as it is. */
			memcpy(look.id, entry.value, entry.len);
			err = settings_save_one(name, look.id, look.id_len);
		} else {
			err = settings_save_one(name, entry.value, entry.len);
		}
		if (err) {
			return err;
		}
	}
	/* The secret it was made under: its online backups are this Cato's again. */
	return settings_save_one("bk/secret", &data[1 + ID_LEN], SECRET_LEN);
}

void backup_apply(void)
{
	const uint8_t what = go.what;
	const char *file = what == UNDO ? UNDO_FILE : RESTORE_FILE;
	char version[16];
	size_t first = 0, len = 0;
	int count = 0;
	int err;

	if (what == NOTHING) {
		return;
	}
	k_mutex_lock(&lock, K_FOREVER);
	/* Counted first: one that crashes the Cato is not tried for ever. */
	go.tries++;
	err = go.tries > TRIES_MAX ? -ECANCELED : psa_crypto_init() != PSA_SUCCESS ? -EIO
			: settings_save_one("bk/go", &go, sizeof(go));
	err = err ? err : file_get(file, go.key, &len);
	err = err ? err : contents_check(len, &first, &count, version);
	if (!err) {
		err = put_back(first, len);
		if (!err) {
			/* The devices are known again: they may connect (reset.c). */
			err = settings_delete("app/wait");
		}
		if (err) {
			LOG_ERR("Restoring failed (err %d): trying again", err);
			memset(data, 0, sizeof(data));
			k_msleep(100); /* for the log */
			sys_reboot(SYS_REBOOT_COLD);
		}
	}
	memset(data, 0, sizeof(data));
	if (err) {
		LOG_ERR("Restoring given up (err %d)", err);
	}
	/* Last, so that all of it is done again if power is lost before. */
	(void)settings_delete("bk/go");
	if (what == UNDO && !err) {
		(void)settings_delete("bk/undo"); /* used up */
	}
	if (what == RESTORE || !err) {
		(void)files_remove(file);
	}
	memset(&go, 0, sizeof(go));
	k_mutex_unlock(&lock);
	if (!err) {
		/* The settings loaded so far are the old ones: start again with these. */
		LOG_INF("%s: %d settings put back", what == UNDO ? "Undone" : "Restored", count);
		k_msleep(100);
		sys_reboot(SYS_REBOOT_COLD);
	}
}

SHELL_STATIC_SUBCMD_SET_CREATE(backup_cmds,
	SHELL_CMD(off, NULL, "No online backups of this Cato", cmd_off),
	SHELL_CMD(on, NULL, "Let MyCato back it up online by itself", cmd_on),
	SHELL_CMD_ARG(put, NULL, "<at> <base64>  A piece of a backup from the site, from byte <at>",
		      cmd_put, 3, 0),
	SHELL_CMD(restore, NULL, "Put back the backup that was sent, and restart", cmd_restore),
	SHELL_CMD_ARG(seal, NULL, "<main | preview> <number>  Everything stored, readable only by "
		      "that site, which gave the number", cmd_seal, 3, 0),
	SHELL_CMD(undo, NULL, "Put back what the last restore replaced, and restart", cmd_undo),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(backup, &backup_cmds, "Online backup: whether it is on, and what changed",
		   cmd_backup);
