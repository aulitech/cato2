/*
 * SPDX-License-Identifier: MIT
 *
 * Bluetooth pairing policy and the "bonds" shell command.
 *
 * The console and OTA services need an encrypted link, so a phone or computer
 * has to pair (bond) with the board before it can use them. Up to
 * CONFIG_BT_MAX_PAIRED bonds are kept across resets. New pairings are always
 * accepted while there is a free slot; four devices at most are connected at
 * once (main.c), besides MyCato on the Admin Link.
 *
 * The board has no display or buttons, so pairing is "Just Works": the link is
 * encrypted, but nothing proves who is pairing.
 *
 * A bond is known by its address, which says little, so each can be given a
 * name of up to BOND_NAME_MAX characters ("bonds name"), kept with it. A bond
 * without one takes the name the device itself gives: phones and computers
 * have a Device Name characteristic, which is read when they connect. What else
 * a device says of itself is read once it has paired (peerinfo.c, "bonds info").
 */

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>

#include "app.h"

LOG_MODULE_REGISTER(bonds, LOG_LEVEL_INF);

#define BOND_NAME_MAX 14

/* A name given to a bonded device. Stored as it is, under "app/bond/<slot>". */
struct bond_name {
	bt_addr_le_t addr;
	char name[BOND_NAME_MAX + 1]; /* empty: the slot is free */
} __packed;

static struct bond_name bond_names[CONFIG_BT_MAX_PAIRED];

/*
 * The name each connected device gives itself, read when it connects, paired
 * or not: for "link buffers" and "link info" (bonds_link_name()).
 */
static char link_names[CONFIG_BT_MAX_CONN][BOND_NAME_MAX + 1];

/* Names are written in the Bluetooth thread and the shell's, and read in the shell's. */
static struct k_spinlock names_lock;

static struct bond_name *bond_name_find(const bt_addr_le_t *addr)
{
	ARRAY_FOR_EACH_PTR(bond_names, entry) {
		if (entry->name[0] != '\0' && bt_addr_le_eq(&entry->addr, addr)) {
			return entry;
		}
	}
	return NULL;
}

const char *bonds_name(const bt_addr_le_t *addr)
{
	const struct bond_name *entry = bond_name_find(addr);

	return entry != NULL ? entry->name : NULL;
}

static int bond_name_store(const struct bond_name *entry)
{
	char key[sizeof("app/bond/") + 3];

	snprintf(key, sizeof(key), "app/bond/%u", (unsigned int)(entry - bond_names) & 0xff);
	control_changed(CHANGED_BONDS);

	return entry->name[0] != '\0' ? settings_save_one(key, entry, sizeof(*entry))
				      : settings_delete(key);
}

/* Sets the name of a bonded device; an empty name takes it away. */
static int bond_name_set(const bt_addr_le_t *addr, const char *name)
{
	struct bond_name *entry = bond_name_find(addr);

	if (entry == NULL) {
		if (name[0] == '\0') {
			return 0;
		}
		ARRAY_FOR_EACH_PTR(bond_names, candidate) {
			if (candidate->name[0] == '\0') {
				entry = candidate;
				break;
			}
		}
		if (entry == NULL) {
			/* One slot per bond, and names go when bonds do. */
			return -ENOMEM;
		}
		bt_addr_le_copy(&entry->addr, addr);
	}

	k_spinlock_key_t key = k_spin_lock(&names_lock);

	strncpy(entry->name, name, sizeof(entry->name) - 1);
	entry->name[sizeof(entry->name) - 1] = '\0';
	k_spin_unlock(&names_lock, key);

	/* To name it should its link break (stale.c). Not an emptied one: the old name stays. */
	stale_remember(addr, name);

	return bond_name_store(entry);
}

/*
 * A removed bond takes its name with it, but the board remembers it for a
 * while: a device that still has its side of the bond keeps trying to
 * connect, and is then named on the broken links (stale.c).
 */
static void bond_deleted(uint8_t id, const bt_addr_le_t *peer)
{
	stale_remember(peer, bonds_name(peer));
	(void)bond_name_set(peer, "");
	peerinfo_forget(peer);
	control_changed(CHANGED_BONDS);
}

static void count_bond(const struct bt_bond_info *info, void *user_data)
{
	(*(int *)user_data)++;
}

static int bond_count(void)
{
	int count = 0;

	bt_foreach_bond(BT_ID_DEFAULT, count_bond, &count);
	return count;
}

/* -------------------------------------------- the device's own name --- */

static void find_bond(const struct bt_bond_info *info, void *user_data)
{
	const bt_addr_le_t **wanted = user_data;

	if (*wanted != NULL && bt_addr_le_eq(&info->addr, *wanted)) {
		*wanted = NULL;
	}
}

bool bonds_paired(const bt_addr_le_t *addr)
{
	const bt_addr_le_t *wanted = addr;

	bt_foreach_bond(BT_ID_DEFAULT, find_bond, &wanted);
	return wanted == NULL;
}

/* One read at a time for each connection. */
static struct bt_gatt_read_params name_reads[CONFIG_BT_MAX_CONN];
static bool name_read_busy[CONFIG_BT_MAX_CONN];

static uint8_t peer_name_read(struct bt_conn *conn, uint8_t err,
			      struct bt_gatt_read_params *params, const void *data,
			      uint16_t length)
{
	const bt_addr_le_t *addr = bt_conn_get_dst(conn);
	const uint8_t *bytes = data;
	char name[BOND_NAME_MAX + 1];
	size_t len = 0;

	name_read_busy[bt_conn_index(conn)] = false;

	if (err || data == NULL) {
		/* No such characteristic, or the device keeps it to itself. */
		return BT_GATT_ITER_STOP;
	}

	/*
	 * As much as fits, and only what "bonds" can show: plain characters.
	 * Names are UTF-8, so anything else (a curly apostrophe, say) is left out.
	 */
	for (uint16_t i = 0; i < length && len < BOND_NAME_MAX; i++) {
		if (bytes[i] >= ' ' && bytes[i] < 0x7f && bytes[i] != '"') {
			name[len++] = bytes[i];
		}
	}
	while (len > 0 && name[len - 1] == ' ') {
		len--;
	}
	name[len] = '\0';

	k_spinlock_key_t key = k_spin_lock(&names_lock);

	strcpy(link_names[bt_conn_index(conn)], name);
	k_spin_unlock(&names_lock, key);

	/* Only a default: a name already given stays. */
	if (len > 0 && bonds_paired(addr) && bond_name_find(addr) == NULL) {
		if (bond_name_set(addr, name) == 0) {
			LOG_INF("Paired device named \"%s\", as it calls itself", name);
		}
	}

	/*
	 * The link is encrypted: remembered by the name it goes by here, should
	 * its link break (stale.c).
	 */
	key = k_spin_lock(&names_lock);
	if (bond_name_find(addr) != NULL) {
		strcpy(name, bond_name_find(addr)->name);
	}
	k_spin_unlock(&names_lock, key);
	stale_remember(addr, name);

	return BT_GATT_ITER_STOP;
}

/*
 * Asks a device what it calls itself, once its link is encrypted. A bonded
 * one without a name takes it as its name; any other keeps it for as long as
 * it is connected. Never on a link that isn't encrypted: a host may answer
 * that it needs encryption, and the stack then asked the host to pair, which on
 * the Admin Link, never paired, broke the connection (firmware 0.14.1; it no
 * longer asks: BT_ATT_RETRY_ON_SEC_ERR, prj.conf). Such a link is named after a bond at the same
 * address, if any (bonds_link_name()).
 */
static void peer_name_request(struct bt_conn *conn)
{
	uint8_t index = bt_conn_index(conn);
	struct bt_gatt_read_params *params = &name_reads[index];
	const bt_addr_le_t *addr = bt_conn_get_dst(conn);

	if (name_read_busy[index] || bt_conn_get_security(conn) < BT_SECURITY_L2 ||
	    (link_names[index][0] != '\0' && (!bonds_paired(addr) || bond_name_find(addr) != NULL))) {
		return;
	}

	*params = (struct bt_gatt_read_params){
		.func = peer_name_read,
		.handle_count = 0,
		.by_uuid = {
			.start_handle = BT_ATT_FIRST_ATTRIBUTE_HANDLE,
			.end_handle = BT_ATT_LAST_ATTRIBUTE_HANDLE,
			.uuid = BT_UUID_GAP_DEVICE_NAME,
		},
	};

	name_read_busy[index] = true;
	if (bt_gatt_read(conn, params) != 0) {
		name_read_busy[index] = false;
	}
}

/* A bonded device reconnecting: the link is encrypted with its bond's key. */
static void security_changed(struct bt_conn *conn, bt_security_t level,
			     enum bt_security_err err)
{
	if (!err && level >= BT_SECURITY_L2) {
		peer_name_request(conn);
		peerinfo_secured(conn);
	}
}

static void forget_link_name(struct bt_conn *conn)
{
	k_spinlock_key_t key = k_spin_lock(&names_lock);

	link_names[bt_conn_index(conn)][0] = '\0';
	k_spin_unlock(&names_lock, key);
}

static void connected(struct bt_conn *conn, uint8_t err)
{
	if (err) {
		return;
	}
	forget_link_name(conn);
}

static void disconnected(struct bt_conn *conn, uint8_t reason)
{
	name_read_busy[bt_conn_index(conn)] = false;
	forget_link_name(conn);
}

/*
 * A connected device's name, into buf: the one given it with "bonds name",
 * else what it calls itself; empty if neither is known (yet).
 */
void bonds_link_name(struct bt_conn *conn, char *buf, size_t size)
{
	k_spinlock_key_t key = k_spin_lock(&names_lock);
	const struct bond_name *entry = bond_name_find(bt_conn_get_dst(conn));
	const char *name = entry != NULL ? entry->name : link_names[bt_conn_index(conn)];

	strncpy(buf, name, size - 1);
	buf[size - 1] = '\0';
	k_spin_unlock(&names_lock, key);
}

BT_CONN_CB_DEFINE(bond_conn_callbacks) = {
	.connected = connected,
	.disconnected = disconnected,
	.security_changed = security_changed,
};

/*
 * "bonds pair": anyone may connect for a while, also while the profile in use
 * keeps the last place for its own devices (profile.c). Until pair_until, or
 * the first device that pairs.
 */
#define PAIR_S     120
#define PAIR_S_MIN 10
#define PAIR_S_MAX 300

static K_MUTEX_DEFINE(pair_lock); /* opened, closed and timed as one: else it could stay open for good */
static atomic_t pair_open;
static int64_t pair_until;
static void pair_over(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(pair_work, pair_over);

bool pairing_open(void)
{
	return atomic_get(&pair_open) || tv_pairing_open();
}

/* only_late: not if it was opened anew just as its time was up. */
static void pair_close(bool only_late)
{
	bool was = false;

	k_mutex_lock(&pair_lock, K_FOREVER);
	if (!only_late || k_uptime_get() >= pair_until) {
		was = atomic_cas(&pair_open, 1, 0);
		(void)k_work_cancel_delayable(&pair_work);
	}
	k_mutex_unlock(&pair_lock);
	if (was) {
		app_advertising_update();
		control_changed(CHANGED_BONDS);
	}
}

static void pair_over(struct k_work *work)
{
	pair_close(true);
}

static enum bt_security_err pairing_accept(struct bt_conn *conn,
					   const struct bt_conn_pairing_feat *const feat)
{
	/* The Admin Link is never paired (control.c). */
	if (control_owns(conn)) {
		LOG_INF("Pairing refused: the Admin Link is never paired");
		return BT_SECURITY_ERR_PAIR_NOT_ALLOWED;
	}
	if (bond_count() >= CONFIG_BT_MAX_PAIRED) {
		LOG_WRN("Pairing refused: all %d bonds in use", CONFIG_BT_MAX_PAIRED);
		return BT_SECURITY_ERR_PAIR_NOT_ALLOWED;
	}

	return BT_SECURITY_ERR_SUCCESS;
}

static void pairing_complete(struct bt_conn *conn, bool bonded)
{
	char addr[BT_ADDR_LE_STR_LEN];

	bt_addr_le_to_str(bt_conn_get_dst(conn), addr, sizeof(addr));
	LOG_INF("Paired with %s (%d of %d bonds)", addr, bond_count(), CONFIG_BT_MAX_PAIRED);
	control_changed(CHANGED_BONDS);

	/* The bond exists only now, after the link was encrypted. */
	if (bonded) {
		peer_name_request(conn);
		peerinfo_paired(conn);
		pair_close(false);
	}
}

static void pairing_failed(struct bt_conn *conn, enum bt_security_err reason)
{
	LOG_WRN("Pairing failed: %s", bt_security_err_to_str(reason));
}

static struct bt_conn_auth_cb auth_callbacks = {
	.pairing_accept = pairing_accept,
};

static struct bt_conn_auth_info_cb auth_info_callbacks = {
	.pairing_complete = pairing_complete,
	.pairing_failed = pairing_failed,
	.bond_deleted = bond_deleted,
};

int bonds_init(void)
{
	int err = bt_conn_auth_cb_register(&auth_callbacks);

	if (!err) {
		err = bt_conn_auth_info_cb_register(&auth_info_callbacks);
	}
	return err;
}

/* ------------------------------------------------------------ settings --- */

static int app_settings_set(const char *name, size_t len, settings_read_cb read_cb,
			    void *cb_arg)
{
	const char *slot;
	ssize_t rc;

	if (settings_name_steq(name, "bond", &slot) && slot != NULL) {
		struct bond_name entry;
		int index = atoi(slot);

		if (index < 0 || index >= ARRAY_SIZE(bond_names) || len != sizeof(entry)) {
			return 0;
		}
		rc = read_cb(cb_arg, &entry, sizeof(entry));
		if (rc < 0) {
			return rc;
		}
		entry.name[sizeof(entry.name) - 1] = '\0';
		bond_names[index] = entry;
		return 0;
	}

	/*
	 * Other "app/..." keys from older firmware are ignored: among them
	 * "app/pairing", the switch that once let pairing be turned off.
	 */
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(app, "app", NULL, app_settings_set, NULL, NULL);

/* --------------------------------------------------------------- shell --- */

struct bond_walk {
	const struct shell *sh;
	int index;        /* Numbering used by "bonds" and "bonds remove". */
	int wanted;       /* Index to look up, or 0 to print them all. */
	bt_addr_le_t found;
	bool have_found;
};

bool hosts_has(const bt_addr_le_t *addr)
{
	struct bt_conn *conn = bt_conn_lookup_addr_le(BT_ID_DEFAULT, addr);
	struct bt_conn_info info;
	bool connected = false;

	if (conn != NULL) {
		connected = bt_conn_get_info(conn, &info) == 0 &&
			    info.state == BT_CONN_STATE_CONNECTED;
		bt_conn_unref(conn);
	}
	return connected;
}

static void walk_bond(const struct bt_bond_info *info, void *user_data)
{
	struct bond_walk *walk = user_data;
	char addr[BT_ADDR_LE_STR_LEN];

	walk->index++;

	if (walk->wanted != 0) {
		if (walk->index == walk->wanted) {
			bt_addr_le_copy(&walk->found, &info->addr);
			walk->have_found = true;
		}
		return;
	}

	const struct bond_name *named = bond_name_find(&info->addr);

	bt_addr_le_to_str(&info->addr, addr, sizeof(addr));
	shell_print(walk->sh, "%d  %s%s%s%s%s", walk->index, addr,
		    hosts_has(&info->addr) ? "  (connected)" : "",
		    named ? "  \"" : "", named ? named->name : "", named ? "\"" : "");
}

bool bonds_address(int number, bt_addr_le_t *addr)
{
	struct bond_walk walk = { .wanted = number };

	if (number < 1) {
		return false;
	}
	bt_foreach_bond(BT_ID_DEFAULT, walk_bond, &walk);
	if (walk.have_found) {
		bt_addr_le_copy(addr, &walk.found);
	}
	return walk.have_found;
}

static int cmd_bonds(const struct shell *sh, size_t argc, char **argv)
{
	struct bond_walk walk = { .sh = sh };

	bt_foreach_bond(BT_ID_DEFAULT, walk_bond, &walk);

	/* "pairing on" stays in the line for MyCato before 0.11.2, which reads it. */
	shell_print(sh, "%d of %d bonds used, pairing %s", walk.index, CONFIG_BT_MAX_PAIRED,
		    walk.index >= CONFIG_BT_MAX_PAIRED ? "on (but no free slot)" : "on");

	return 0;
}

static int cmd_bonds_remove(const struct shell *sh, size_t argc, char **argv)
{
	struct bond_walk walk = { .sh = sh };
	char addr[BT_ADDR_LE_STR_LEN];
	int err = 0;

	if (strcmp(argv[1], "all") == 0) {
		err = bt_unpair(BT_ID_DEFAULT, BT_ADDR_LE_ANY);
		if (err) {
			shell_error(sh, "Could not remove the bonds (err %d)", err);
		}
		return err;
	}

	walk.wanted = shell_strtol(argv[1], 10, &err);
	if (err || walk.wanted < 1) {
		shell_error(sh, "Give a bond number from the \"bonds\" list, or \"all\"");
		return -EINVAL;
	}

	bt_foreach_bond(BT_ID_DEFAULT, walk_bond, &walk);
	if (!walk.have_found) {
		shell_error(sh, "No bond %d", walk.wanted);
		return -ENOENT;
	}

	/* Removing the bond of the connected device also disconnects it. */
	bt_addr_le_to_str(&walk.found, addr, sizeof(addr));
	shell_print(sh, "Removing %s", addr);

	err = bt_unpair(BT_ID_DEFAULT, &walk.found);
	if (err) {
		shell_error(sh, "Could not remove the bond (err %d)", err);
	}
	return err;
}

static int cmd_bonds_name(const struct shell *sh, size_t argc, char **argv)
{
	struct bond_walk walk = { .sh = sh };
	char name[BOND_NAME_MAX + 1] = "";
	size_t len = 0;
	int err = 0;

	walk.wanted = shell_strtol(argv[1], 10, &err);
	if (err || walk.wanted < 1) {
		shell_error(sh, "Give a bond number from the \"bonds\" list");
		return -EINVAL;
	}

	/* The name may contain spaces: join the remaining arguments. */
	for (size_t i = 2; i < argc; i++) {
		size_t word = strlen(argv[i]);

		if (len + (i > 2 ? 1 : 0) + word > BOND_NAME_MAX) {
			shell_error(sh, "The name can have up to %d characters", BOND_NAME_MAX);
			return -EINVAL;
		}
		if (i > 2) {
			name[len++] = ' ';
		}
		memcpy(&name[len], argv[i], word);
		len += word;
	}
	for (size_t i = 0; i < len; i++) {
		/* The list shows the name in quotes. */
		if (!isprint((unsigned char)name[i]) || name[i] == '"') {
			shell_error(sh, "The name can only have plain printable characters, "
				    "and no quotes");
			return -EINVAL;
		}
	}

	bt_foreach_bond(BT_ID_DEFAULT, walk_bond, &walk);
	if (!walk.have_found) {
		shell_error(sh, "No bond %d", walk.wanted);
		return -ENOENT;
	}

	err = bond_name_set(&walk.found, name);
	if (err) {
		shell_error(sh, "Could not save the name (err %d)", err);
	}
	return err;
}

/* Devices whose pairing with this board is gone, but not theirs (stale.c). */
static int cmd_bonds_broken(const struct shell *sh, size_t argc, char **argv)
{
	if (argc > 1) {
		if (strcmp(argv[1], "clear") != 0) {
			shell_error(sh, "Use clear, or nothing");
			return -EINVAL;
		}
		stale_clear();
		shell_print(sh, "Broken links list cleared");
		return 0;
	}
	stale_print(sh);
	return 0;
}

/*
 * "bonds info": each paired device, as "bonds" has it, and below it what it says
 * of itself (peerinfo.c). Not in "bonds" itself: MyCato refuses a list with more in it.
 */
static int cmd_bonds_info(const struct shell *sh, size_t argc, char **argv)
{
	char text[BT_ADDR_LE_STR_LEN];
	bt_addr_le_t addr;
	int err = 0;
	const int only = argc > 1 ? shell_strtol(argv[1], 10, &err) : 0;

	if (argc > 1 && (err || !bonds_address(only, &addr))) {
		shell_error(sh, "Give a bond number from the \"bonds\" list");
		return -EINVAL;
	}
	for (int i = only ? only : 1; bonds_address(i, &addr); i++) {
		char name[BOND_NAME_MAX + 1] = "";
		k_spinlock_key_t key = k_spin_lock(&names_lock);
		const struct bond_name *named = bond_name_find(&addr);

		if (named != NULL) {
			strcpy(name, named->name);
		}
		k_spin_unlock(&names_lock, key);

		bt_addr_le_to_str(&addr, text, sizeof(text));
		shell_print(sh, "%d  %s%s%s%s%s", i, text, hosts_has(&addr) ? "  (connected)" : "",
			    name[0] ? "  \"" : "", name, name[0] ? "\"" : "");
		peerinfo_print(sh, &addr);
		if (only) {
			return 0;
		}
	}
	if (bond_count() == 0) {
		shell_print(sh, "No paired devices");
	}
	return 0;
}

/*
 * "bonds pair" alone says how it is, for MyCato's Connections tab (shell.js,
 * parsePairing()): "pairing on" (anyone may connect), "pairing closed" (only the
 * missing devices of the profile in use may), "pairing open, 100 s left", or
 * "pairing waits, 870 s left" (nobody may: reset.c).
 */
static int cmd_bonds_pair(const struct shell *sh, size_t argc, char **argv)
{
	unsigned long seconds = PAIR_S;
	int err = 0;

	if (argc == 1) {
		if (atomic_get(&pair_open)) {
			shell_print(sh, "pairing open, %d s left",
				    (int)MAX((pair_until - k_uptime_get() + 999) / 1000, 0));
		} else if (reset_waits() && !pairing_open()) {
			shell_print(sh, "pairing waits, %d s left", reset_wait_left_s());
		} else {
			shell_print(sh, "pairing %s", !pairing_open() && profile_shuts_out() ? "closed" : "on");
		}
		return 0;
	}
	if (strcmp(argv[1], "stop") == 0) {
		pair_close(false);
		return 0;
	}
	if (strcmp(argv[1], "start") != 0) {
		seconds = shell_strtoul(argv[1], 10, &err);
		if (err || seconds < PAIR_S_MIN || seconds > PAIR_S_MAX) {
			shell_error(sh, "Give start, stop, or how long to stay open, %d to %d seconds",
				    PAIR_S_MIN, PAIR_S_MAX);
			return -EINVAL;
		}
	}
	if (bond_count() >= CONFIG_BT_MAX_PAIRED) {
		shell_error(sh, "All %d bonds are in use. Remove one first (bonds remove <number>)",
			    CONFIG_BT_MAX_PAIRED);
		return -ENOMEM;
	}
	if (hosts_connected() >= HOSTS_MAX && !profile_can_make_room()) {
		shell_error(sh, "%d devices are connected, the most at a time. Turn Bluetooth off on "
				"one of them first", HOSTS_MAX);
		return -EBUSY;
	}
	k_mutex_lock(&pair_lock, K_FOREVER);
	pair_until = k_uptime_get() + seconds * 1000;
	k_work_reschedule(&pair_work, K_SECONDS(seconds));
	profile_pairing_opened();
	atomic_set(&pair_open, 1);
	k_mutex_unlock(&pair_lock);
	app_advertising_update();
	control_changed(CHANGED_BONDS);
	shell_print(sh, "Pairing open for %lu s: choose the Cato in the device's Bluetooth settings",
		    seconds);
	return 0;
}

/*
 * The next device typed, taken off the arguments: its number, or its address
 * and "public" or "random", which stays its own if a bond is removed meanwhile.
 */
static bool next_device(const struct shell *sh, size_t *argc, char ***argv, bt_addr_le_t *addr)
{
	char **at = *argv;
	const bool typed = strchr(at[0], ':') != NULL;
	const size_t words = typed ? 2 : 1;

	if (*argc < words || (typed ? bt_addr_le_from_str(at[0], at[1], addr) != 0 || !bonds_paired(addr)
				    : !bonds_address(atoi(at[0]), addr))) {
		shell_error(sh, "No such paired device (see \"bonds\")");
		return false;
	}
	*argc -= words;
	*argv += words;
	return true;
}

/*
 * "bonds call" alone, for MyCato (shell.js, parseRoom()): how many are connected,
 * each with how long it has been unused, the longest first, then the one being
 * called, if one is.
 */
static int cmd_bonds_call(const struct shell *sh, size_t argc, char **argv)
{
	char text[BT_ADDR_LE_STR_LEN];
	bt_addr_le_t addr;
	bt_addr_le_t drop;
	struct room room;
	bool drops;
	int err;

	argc--;
	argv++;
	if (argc == 0) {
		profile_room(&room);
		shell_print(sh, "%d of %d connected", room.hosts, HOSTS_MAX);
		for (int i = 0; i < room.count; i++) {
			bt_addr_le_to_str(&room.who[i].addr, text, sizeof(text));
			shell_print(sh, "%s  unused %u s", text, room.who[i].unused_ms / 1000);
		}
		if (room.calling) {
			bt_addr_le_to_str(&room.called, text, sizeof(text));
			shell_print(sh, "calling %s, %u s left", text, (room.left_ms + 999) / 1000);
		}
		return 0;
	}
	if (!next_device(sh, &argc, &argv, &addr)) {
		return -ENOENT;
	}
	drops = argc > 0;
	if (drops && !next_device(sh, &argc, &argv, &drop)) {
		return -ENOENT;
	}
	err = profile_call(&addr, drops ? &drop : NULL);
	switch (err) {
	case 0:
		shell_print(sh, "Calling the device");
		break;
	case -EALREADY:
		shell_print(sh, "The device is connected");
		return 0;
	case -EPERM:
		shell_error(sh, "The device is not in the profile in use (see \"profile\")");
		break;
	case -EBUSY:
		shell_error(sh, "Pairing is open: a new device is waited for");
		break;
	case -ENOSPC:
		shell_error(sh, "%d devices are connected, the most at a time. Give a connected one to disconnect "
				"for it", HOSTS_MAX);
		break;
	default:
		shell_error(sh, "An upgrade or a file transfer is under way. Try again after it");
		break;
	}
	return err;
}

SHELL_STATIC_SUBCMD_SET_CREATE(bonds_cmds,
	SHELL_CMD_ARG(broken, NULL, "[clear]  Devices whose pairing with this Cato is gone, "
		      "which keep trying to connect: forget the Cato on each",
		      cmd_bonds_broken, 1, 1),
	SHELL_CMD_ARG(call, NULL, "[<device> [<device>]]  Let a paired device connect, in the place of the "
		      "second if all are taken (each its number, or its address and public or random); "
		      "alone: who is connected, the one used least recently first",
		      cmd_bonds_call, 1, 4),
	SHELL_CMD_ARG(info, NULL, "[<number>]  What each paired device says of itself: maker, model, versions "
		      "and more, as far as it offers them",
		      cmd_bonds_info, 1, 1),
	SHELL_CMD_ARG(name, NULL, "<number> [name]  Name a bonded device, or take its name away",
		      cmd_bonds_name, 2, SHELL_OPT_ARG_CHECK_SKIP),
	SHELL_CMD_ARG(pair, NULL, "[start|stop|<seconds>]  Let any device connect for a while, to pair, "
		      "when the profile in use keeps the last place for its own; alone: how it is",
		      cmd_bonds_pair, 1, 1),
	SHELL_CMD_ARG(remove, NULL, "<number|all>  Forget a bonded device, or all of them",
		      cmd_bonds_remove, 2, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(bonds, &bonds_cmds, "List bonded Bluetooth devices",
		   cmd_bonds);
