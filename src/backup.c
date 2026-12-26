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
 * The chip's ID is no secret (it is the serial number), so it proves nothing.
 * The Cato's own secret does: 16 random bytes, made at the first start and
 * after each factory reset, which leave the Cato only in here.
 */

#include <errno.h>
#include <string.h>

#include <psa/crypto.h>
#include <zephyr/drivers/hwinfo.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/base64.h>
#include <zephyr/sys/byteorder.h>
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
 * Everything a Cato can store, with five devices each with settings of its
 * own, comes to about 4.5 kB.
 */
#define SIZE_MAX_B 6144
#define LINE_BYTES 48 /* 64 characters of base64: a whole number of AES blocks */

static const char INFO[] = "cato archive v1";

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
static const char *const LEFT_OUT[] = { "app/cc/", "app/ccu", "app/owner", "app/removed", "bk/", "crash/" };

enum choice { NOT_CHOSEN, OFF, ON };
static const char *const CHOICES[] = { "not chosen", "off", "on" };

static K_MUTEX_DEFINE(lock); /* both consoles can ask at once */
static uint8_t data[SIZE_MAX_B];
static uint8_t secret[SECRET_LEN];
static bool have_secret;
static uint8_t choice;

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

static int take(const char *key, size_t len, settings_read_cb read_cb, void *arg, void *param)
{
	struct walk *walk = param;
	const size_t n = key ? strlen(key) : 0;
	uint8_t *p = &data[walk->len];
	uint8_t hash[32];
	size_t hash_len;

	if (n == 0 || len == 0) {
		return 0;
	}
	ARRAY_FOR_EACH(LEFT_OUT, i) {
		if (strncmp(key, LEFT_OUT[i], strlen(LEFT_OUT[i])) == 0) {
			return 0;
		}
	}
	if (n > UINT8_MAX || len > UINT16_MAX || walk->len + 3 + n + len > sizeof(data)) {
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

/* The key for one message: 0, and the Cato's public key for it. */
static int message_key(const uint8_t *site_pub, const uint8_t number[NUMBER_LEN],
		       uint8_t my_pub[PUB_LEN], psa_key_id_t *key)
{
	psa_key_attributes_t attr = PSA_KEY_ATTRIBUTES_INIT;
	psa_key_id_t mine = 0;
	uint8_t salt[NUMBER_LEN + 2 * PUB_LEN];
	uint8_t shared[32];
	uint8_t raw[16];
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
	if (!err) {
		attr = psa_key_attributes_init();
		psa_set_key_type(&attr, PSA_KEY_TYPE_AES);
		psa_set_key_bits(&attr, 128);
		psa_set_key_algorithm(&attr, PSA_ALG_GCM);
		psa_set_key_usage_flags(&attr, PSA_KEY_USAGE_ENCRYPT);
		err = psa_import_key(&attr, raw, sizeof(raw), key) == PSA_SUCCESS ? 0 : -EIO;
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

/* "backup": backup on, 21 settings, 812 bytes, mark 1f0c5e7a90b1c2d3 */
static int cmd_backup(const struct shell *sh, size_t argc, char **argv)
{
	struct walk walk = { 0 };
	uint8_t is;
	int err;

	k_mutex_lock(&lock, K_FOREVER);
	err = collect(&walk);
	memset(data, 0, sizeof(data)); /* pairing keys among it */
	is = choice;
	k_mutex_unlock(&lock);
	if (err) {
		shell_error(sh, "Could not read the settings (err %d)", err);
		return err;
	}
	shell_print(sh, "backup %s, %d settings, %u bytes, mark %08x%08x", CHOICES[is], walk.count,
		    (unsigned int)walk.len, (unsigned int)(walk.mark >> 32), (unsigned int)walk.mark);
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
	struct walk walk = { 0 };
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
	if (!have_secret || hwinfo_get_device_id(&data[1], ID_LEN) != ID_LEN) {
		err = -ENODEV;
	} else {
		data[0] = FORMAT;
		memcpy(&data[1 + ID_LEN], secret, SECRET_LEN);
		walk.len = put_text(1 + ID_LEN + SECRET_LEN + 8, APP_VERSION_STRING);
		walk.len = put_text(walk.len, CONFIG_APP_BUILD_NAME);
		err = collect(&walk);
		sys_put_le64(walk.mark, &data[1 + ID_LEN + SECRET_LEN]);
		err = err ? err : seal(sh, site, number, walk.len);
	}
	memset(data, 0, sizeof(data));
	k_mutex_unlock(&lock);
	if (err) {
		shell_error(sh, "Could not make the backup (err %d)", err);
	}
	return err;
}

SHELL_STATIC_SUBCMD_SET_CREATE(backup_cmds,
	SHELL_CMD(off, NULL, "No online backups of this Cato", cmd_off),
	SHELL_CMD(on, NULL, "Let MyCato back it up online by itself", cmd_on),
	SHELL_CMD_ARG(seal, NULL, "<main | preview> <number>  Everything stored, readable only by "
		      "that site, which gave the number", cmd_seal, 3, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(backup, &backup_cmds, "Online backup: whether it is on, and what changed",
		   cmd_backup);
