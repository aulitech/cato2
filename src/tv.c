/*
 * SPDX-License-Identifier: MIT
 *
 * TV remote: the board pairs with a TV as a Bluetooth keyboard and remote
 * (HID over GATT), and passes on what MyCato, or anything else that has the
 * shell, asks it to press: any consumer control usage (volume, play/pause,
 * home, back, power...) or keyboard key. The TV is one of the bonds, chosen
 * with "tv peer" or by pairing it with "tv pair", and is sent keys on its own
 * connection while MyCato stays connected on another.
 *
 *   tv                           which TV, whether it is connected, pairing
 *   tv peer <number|none>        choose the TV among the bonds ("bonds")
 *   tv pair [seconds|stop]       open pairing for a TV, 120 s by default
 *   tv tap <usage> [ms]          press and release a consumer control
 *   tv tap key <key> [ms]        ... or a keyboard key ("hid key" names)
 *   tv press <usage>|key <key>   press and hold
 *   tv release                   let go
 *
 * A usage is a name ("volup", "home", see hid.c) or a number up to 0x3ff.
 *
 * Pairing: "tv pair" puts
 * the board's HID service and appearance (keyboard) in its advertising, where
 * TVs that do not ask for more look, and closes when the first device pairs,
 * which becomes the TV, or when its time is up. In the TV, open the Bluetooth
 * keyboard / remote / accessory pairing menu while it is open.
 *
 * A key that is held lets go by itself HOLD_MAX_MS after the last "tv press",
 * so that a page that goes away mid-press cannot leave the TV with a key
 * stuck down: hold longer by repeating the press.
 */

#include <stdlib.h>
#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>

#include "app.h"

LOG_MODULE_REGISTER(tv, LOG_LEVEL_INF);

#define TAP_MS_DEFAULT   60
#define TAP_MS_MAX       2000
#define HOLD_MAX_MS      3000
#define PAIR_S_DEFAULT   120
#define PAIR_S_MIN       10
#define PAIR_S_MAX       600
/* How soon a release the link could not take is tried again. */
#define RETRY_MS         20

/*
 * The TV's address. Read anywhere, from Bluetooth callbacks too, so a spin
 * lock guards it; it is saved under "tv/peer".
 */
static struct k_spinlock tv_spin;
static bt_addr_le_t tv_addr;
static bool tv_set;

/*
 * What is held down, and the sending of reports, under a mutex: the two
 * shells (USB and Bluetooth) each run commands on a thread of their own, and
 * the release timer runs on the system work queue.
 */
enum held_kind { HELD_NONE, HELD_CONSUMER, HELD_KEY };

static K_MUTEX_DEFINE(tv_lock);
static struct {
	enum held_kind kind;
	uint16_t usage;
	uint8_t modifiers;
	bt_addr_le_t to; /* the TV it was pressed on */
} held;

static void release_expired(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(release_work, release_expired);

/* Pairing for a TV: open until pair_end_work runs, or the first bond. */
static atomic_t pair_open;
static int64_t pair_until;
static void pair_end(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(pair_end_work, pair_end);

/* A device that paired while pairing was open, to become the TV. */
static bt_addr_le_t adopted;
static bool adopt_pending;
static void adopt(struct k_work *work);
static K_WORK_DEFINE(adopt_work, adopt);

static bool tv_get(bt_addr_le_t *addr)
{
	k_spinlock_key_t key = k_spin_lock(&tv_spin);
	bool set = tv_set;

	if (set) {
		bt_addr_le_copy(addr, &tv_addr);
	}
	k_spin_unlock(&tv_spin, key);
	return set;
}

static int tv_store(const bt_addr_le_t *addr)
{
	k_spinlock_key_t key = k_spin_lock(&tv_spin);

	tv_set = addr != NULL;
	if (tv_set) {
		bt_addr_le_copy(&tv_addr, addr);
	}
	k_spin_unlock(&tv_spin, key);
	control_changed(CHANGED_TV);

	return addr != NULL ? settings_save_one("tv/peer", addr, sizeof(*addr))
			    : settings_delete("tv/peer");
}

bool tv_pairing_open(void)
{
	return atomic_get(&pair_open) != 0;
}

/* The TV's connection, referenced, if it is connected. */
static struct bt_conn *tv_conn(const bt_addr_le_t *addr)
{
	struct bt_conn *conn = bt_conn_lookup_addr_le(BT_ID_DEFAULT, addr);
	struct bt_conn_info info;

	if (conn != NULL && (bt_conn_get_info(conn, &info) != 0 ||
			     info.state != BT_CONN_STATE_CONNECTED)) {
		bt_conn_unref(conn);
		conn = NULL;
	}
	return conn;
}

/* Sends what is held now (or that nothing is) to the TV. Call with tv_lock held. */
static int send_held(void)
{
	struct bt_conn *conn = tv_conn(&held.to);
	int err = -ENOTCONN;

	if (conn != NULL) {
		switch (held.kind) {
		case HELD_CONSUMER:
			err = hid_send_consumer(conn, held.usage);
			break;
		case HELD_KEY:
			err = hid_send_key(conn, held.modifiers, held.usage);
			break;
		default:
			break;
		}
		bt_conn_unref(conn);
	}
	return err;
}

/* Lets go of whatever is held. Call with tv_lock held. */
static int release_held(void)
{
	int err = 0;

	if (held.kind == HELD_NONE) {
		return 0;
	}
	(void)k_work_cancel_delayable(&release_work);
	if (held.kind == HELD_CONSUMER) {
		held.usage = 0;
	} else {
		held.usage = 0;
		held.modifiers = 0;
	}
	err = send_held();
	held.kind = HELD_NONE;
	return err == -ENOTCONN ? 0 : err; /* a TV that has gone needs no release */
}

/*
 * On the system work queue, which must not wait: neither for the lock (a
 * shell may hold it through a tap) nor for a buffer. Either way, again soon.
 */
static void release_expired(struct k_work *work)
{
	struct bt_conn *conn;
	int err = 0;

	if (k_mutex_lock(&tv_lock, K_NO_WAIT) != 0) {
		k_work_reschedule(&release_work, K_MSEC(RETRY_MS));
		return;
	}
	if (held.kind != HELD_NONE) {
		conn = tv_conn(&held.to);
		if (conn != NULL) {
			err = held.kind == HELD_CONSUMER ? hid_send_consumer(conn, 0)
							 : hid_send_key(conn, 0, 0);
			bt_conn_unref(conn);
		}
		if (err == -ENOMEM || err == -ENOBUFS || err == -EAGAIN) {
			k_work_reschedule(&release_work, K_MSEC(RETRY_MS));
		} else {
			held.kind = HELD_NONE;
			LOG_INF("Key let go: not pressed again within %d ms", HOLD_MAX_MS);
		}
	}
	k_mutex_unlock(&tv_lock);
}

/* ----------------------------------------------------------- pairing --- */

static void pair_close(void)
{
	if (atomic_cas(&pair_open, 1, 0)) {
		app_advertising_update();
	}
}

static void pair_end(struct k_work *work)
{
	pair_close();
}

static void adopt(struct k_work *work)
{
	bt_addr_le_t addr;
	k_spinlock_key_t key = k_spin_lock(&tv_spin);
	bool pending = adopt_pending;
	int err;

	adopt_pending = false;
	bt_addr_le_copy(&addr, &adopted);
	k_spin_unlock(&tv_spin, key);

	if (!pending) {
		return;
	}
	err = tv_store(&addr);
	if (!err) {
		err = hid_tv_reports_on(&addr);
	}
	if (err) {
		LOG_WRN("TV paired, but not saved (err %d)", err);
	} else {
		LOG_INF("Paired with the TV");
	}
}

static void pairing_complete(struct bt_conn *conn, bool bonded)
{
	k_spinlock_key_t key;

	if (!bonded || !atomic_cas(&pair_open, 1, 0)) {
		return;
	}
	key = k_spin_lock(&tv_spin);
	bt_addr_le_copy(&adopted, bt_conn_get_dst(conn));
	adopt_pending = true;
	k_spin_unlock(&tv_spin, key);

	k_work_submit(&adopt_work);
	(void)k_work_cancel_delayable(&pair_end_work);
	app_advertising_update();
}

/* A forgotten TV is no longer the TV. */
static void bond_deleted(uint8_t id, const bt_addr_le_t *peer)
{
	k_spinlock_key_t key = k_spin_lock(&tv_spin);
	bool was_tv = tv_set && bt_addr_le_eq(&tv_addr, peer);

	if (was_tv) {
		tv_set = false;
	}
	k_spin_unlock(&tv_spin, key);
	if (was_tv) {
		(void)settings_delete("tv/peer");
		control_changed(CHANGED_TV);
	}
}

static struct bt_conn_auth_info_cb auth_info = {
	.pairing_complete = pairing_complete,
	.bond_deleted = bond_deleted,
};

static int tv_init(void)
{
	return bt_conn_auth_info_cb_register(&auth_info);
}

SYS_INIT(tv_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);

static int tv_settings_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	bt_addr_le_t addr;
	ssize_t rc;

	if (!settings_name_steq(name, "peer", NULL)) {
		return -ENOENT;
	}
	if (len != sizeof(addr)) {
		return 0;
	}
	rc = read_cb(cb_arg, &addr, sizeof(addr));
	if (rc < 0) {
		return rc;
	}
	bt_addr_le_copy(&tv_addr, &addr);
	tv_set = true;
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(tv, "tv", NULL, tv_settings_set, NULL, NULL);

/* ------------------------------------------------------------- shell --- */

struct bond_find {
	int index;
	int wanted;               /* number to find, or 0 to find addr */
	const bt_addr_le_t *addr;
	bt_addr_le_t found;
	int found_index;
	int count;
};

static void find_bond(const struct bt_bond_info *info, void *user_data)
{
	struct bond_find *find = user_data;

	find->index++;
	if (find->wanted != 0 ? find->index == find->wanted
			      : find->addr != NULL && bt_addr_le_eq(&info->addr, find->addr)) {
		bt_addr_le_copy(&find->found, &info->addr);
		find->found_index = find->index;
	}
}

static void count_conn(struct bt_conn *conn, void *user_data)
{
	(*(int *)user_data)++;
}

static int cmd_tv(const struct shell *sh, size_t argc, char **argv)
{
	bt_addr_le_t addr;
	struct bond_find find = { 0 };
	char text[BT_ADDR_LE_STR_LEN];
	struct bt_conn *conn;

	if (!tv_get(&addr)) {
		shell_print(sh, "tv none");
	} else {
		const char *name = bonds_name(&addr);

		find.addr = &addr;
		bt_foreach_bond(BT_ID_DEFAULT, find_bond, &find);
		bt_addr_le_to_str(&addr, text, sizeof(text));
		conn = tv_conn(&addr);
		shell_print(sh, "tv %d  %s%s%s%s  %s", find.found_index, text,
			    name ? "  \"" : "", name ? name : "", name ? "\"" : "",
			    conn == NULL ? "not connected"
			    : hid_consumer_listening(conn) ? "connected, listening"
			    : "connected");
		if (conn != NULL) {
			bt_conn_unref(conn);
		}
	}

	if (tv_pairing_open()) {
		int64_t left = pair_until - k_uptime_get();

		shell_print(sh, "pairing open, %d s left", (int)MAX(0, (left + 999) / 1000));
	} else {
		shell_print(sh, "pairing closed");
	}

	k_mutex_lock(&tv_lock, K_FOREVER);
	if (held.kind == HELD_CONSUMER) {
		shell_print(sh, "held consumer 0x%03x", held.usage);
	} else if (held.kind == HELD_KEY) {
		shell_print(sh, "held key 0x%02x modifiers 0x%02x", held.usage, held.modifiers);
	} else {
		shell_print(sh, "held none");
	}
	k_mutex_unlock(&tv_lock);
	return 0;
}

static int cmd_peer(const struct shell *sh, size_t argc, char **argv)
{
	struct bond_find find = { 0 };
	int err = 0;

	if (strcmp(argv[1], "none") == 0) {
		k_mutex_lock(&tv_lock, K_FOREVER);
		(void)release_held();
		k_mutex_unlock(&tv_lock);
		err = tv_store(NULL);
		if (err) {
			shell_error(sh, "Applied, but not saved (err %d)", err);
		}
		return err;
	}

	find.wanted = shell_strtol(argv[1], 10, &err);
	if (err || find.wanted < 1) {
		shell_error(sh, "Give a bond number from the \"bonds\" list, or none");
		return -EINVAL;
	}
	bt_foreach_bond(BT_ID_DEFAULT, find_bond, &find);
	if (find.found_index == 0) {
		shell_error(sh, "No bond %d", find.wanted);
		return -ENOENT;
	}

	k_mutex_lock(&tv_lock, K_FOREVER);
	(void)release_held();
	k_mutex_unlock(&tv_lock);
	err = tv_store(&find.found);
	if (!err) {
		/* A TV is sent consumer controls and keys, and nothing else unasked. */
		err = hid_tv_reports_on(&find.found);
	}
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	return err;
}

static void count_bond(const struct bt_bond_info *info, void *user_data)
{
	(*(int *)user_data)++;
}

static int cmd_pair(const struct shell *sh, size_t argc, char **argv)
{
	unsigned long seconds = PAIR_S_DEFAULT;
	int bonds = 0;
	int conns = 0;
	int err = 0;

	if (argc == 2 && strcmp(argv[1], "stop") == 0) {
		(void)k_work_cancel_delayable(&pair_end_work);
		pair_close();
		return 0;
	}
	if (argc == 2) {
		seconds = shell_strtoul(argv[1], 10, &err);
		if (err || seconds < PAIR_S_MIN || seconds > PAIR_S_MAX) {
			shell_error(sh, "Give how long to stay open, %d to %d seconds, or stop",
				    PAIR_S_MIN, PAIR_S_MAX);
			return -EINVAL;
		}
	}

	bt_foreach_bond(BT_ID_DEFAULT, count_bond, &bonds);
	if (bonds >= CONFIG_BT_MAX_PAIRED) {
		shell_error(sh, "All %d bonds are in use. Remove one first (bonds remove <number>)",
			    CONFIG_BT_MAX_PAIRED);
		return -ENOMEM;
	}
	bt_conn_foreach(BT_CONN_TYPE_LE, count_conn, &conns);
	if (conns >= CONFIG_BT_MAX_CONN) {
		shell_error(sh, "All %d connections are in use: disconnect a device first",
			    CONFIG_BT_MAX_CONN);
		return -EBUSY;
	}

	pair_until = k_uptime_get() + seconds * 1000;
	k_work_reschedule(&pair_end_work, K_SECONDS(seconds));
	atomic_set(&pair_open, 1);
	app_advertising_update();
	shell_print(sh, "Pairing open for %lu s: pair from the TV's Bluetooth menu now", seconds);
	return 0;
}

/*
 * Parses "<usage>" or "key <key>" at argv[first]. Returns the number of
 * arguments it took, or 0 after telling the user what is wrong.
 */
static int parse_target(const struct shell *sh, size_t argc, char **argv, size_t first,
			enum held_kind *kind, uint16_t *usage, uint8_t *modifiers)
{
	if (strcmp(argv[first], "key") == 0) {
		uint8_t key;

		if (first + 1 >= argc || !hid_parse_key(argv[first + 1], modifiers, &key)) {
			shell_error(sh, "Give a key, such as enter, esc, up, f5, a, or "
				    "ctrl/shift/alt/gui joined with +");
			return 0;
		}
		*kind = HELD_KEY;
		*usage = key;
		return 2;
	}
	if (!hid_parse_consumer(argv[first], usage)) {
		shell_error(sh, "Give a name such as volup, voldown, mute, power, home, back, "
			    "up, select, playpause, or a usage number from 1 to 0x3ff, "
			    "or key <key>");
		return 0;
	}
	*kind = HELD_CONSUMER;
	*modifiers = 0;
	return 1;
}

static int report_error(const struct shell *sh, int err)
{
	switch (err) {
	case 0:
		return 0;
	case -ENOENT:
		shell_error(sh, "No TV chosen: tv peer <number>, or pair one with tv pair");
		break;
	case -ENOTCONN:
		shell_error(sh, "The TV is not connected");
		break;
	case -EACCES:
		shell_error(sh, "The TV is connected but not listening to the board's keys yet");
		break;
	case -EPERM:
		shell_error(sh, "The consumer or keyboard report is off for the TV: "
			    "choose it again with tv peer <number>");
		break;
	default:
		shell_error(sh, "Not sent (err %d)", err);
		break;
	}
	return err;
}

/* Presses (and holds) a target on the TV. Call with tv_lock held. */
static int press(enum held_kind kind, uint16_t usage, uint8_t modifiers)
{
	bt_addr_le_t addr;
	int err;

	if (!tv_get(&addr)) {
		return -ENOENT;
	}
	/* Something else held, or on another TV, is let go first. */
	if (held.kind != HELD_NONE &&
	    (held.kind != kind || held.usage != usage || held.modifiers != modifiers ||
	     !bt_addr_le_eq(&held.to, &addr))) {
		(void)release_held();
	}
	held.kind = kind;
	held.usage = usage;
	held.modifiers = modifiers;
	bt_addr_le_copy(&held.to, &addr);
	err = send_held();
	if (err) {
		held.kind = HELD_NONE;
	}
	return err;
}

static int cmd_tap(const struct shell *sh, size_t argc, char **argv)
{
	enum held_kind kind;
	uint16_t usage;
	uint8_t modifiers;
	unsigned long ms = TAP_MS_DEFAULT;
	int used = parse_target(sh, argc, argv, 1, &kind, &usage, &modifiers);
	int err = 0;

	if (used == 0) {
		return -EINVAL;
	}
	if (argc > 1 + used) {
		ms = shell_strtoul(argv[1 + used], 10, &err);
		if (err || ms < 1 || ms > TAP_MS_MAX || argc > 2 + used) {
			shell_error(sh, "Give how long to hold it, 1 to %d ms", TAP_MS_MAX);
			return -EINVAL;
		}
	}

	k_mutex_lock(&tv_lock, K_FOREVER);
	err = press(kind, usage, modifiers);
	if (!err) {
		k_msleep(ms);
		err = release_held();
	}
	k_mutex_unlock(&tv_lock);
	return report_error(sh, err);
}

static int cmd_press(const struct shell *sh, size_t argc, char **argv)
{
	enum held_kind kind;
	uint16_t usage;
	uint8_t modifiers;
	int used = parse_target(sh, argc, argv, 1, &kind, &usage, &modifiers);
	int err;

	if (used == 0 || argc > 1 + used) {
		if (used != 0) {
			shell_error(sh, "One key at a time");
		}
		return -EINVAL;
	}

	k_mutex_lock(&tv_lock, K_FOREVER);
	err = press(kind, usage, modifiers);
	if (!err) {
		k_work_reschedule(&release_work, K_MSEC(HOLD_MAX_MS));
	}
	k_mutex_unlock(&tv_lock);
	return report_error(sh, err);
}

static int cmd_release(const struct shell *sh, size_t argc, char **argv)
{
	int err;

	k_mutex_lock(&tv_lock, K_FOREVER);
	err = release_held();
	k_mutex_unlock(&tv_lock);
	return report_error(sh, err);
}

SHELL_STATIC_SUBCMD_SET_CREATE(tv_cmds,
	SHELL_CMD_ARG(peer, NULL, "<number|none>  Choose the TV among the bonds (\"bonds\")",
		      cmd_peer, 2, 0),
	SHELL_CMD_ARG(pair, NULL, "[seconds|stop]  Let a TV pair, 120 s by default; the first "
		      "device that pairs becomes the TV", cmd_pair, 1, 1),
	SHELL_CMD_ARG(tap, NULL, "<usage> [ms] | key <key> [ms]  Press and release a consumer "
		      "control (volup, home, back, power, 0xe9...) or a key", cmd_tap, 2, 2),
	SHELL_CMD_ARG(press, NULL, "<usage> | key <key>  Press and hold; it lets go by itself "
		      "3 s after the last press", cmd_press, 2, 1),
	SHELL_CMD(release, NULL, "Let go of what is held", cmd_release),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(tv, &tv_cmds, "TV remote: keys and consumer controls to a paired TV", cmd_tv);
