/*
 * SPDX-License-Identifier: MIT
 */

#include <ctype.h>
#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/hci.h>
#include <zephyr/dfu/mcuboot.h>
#include <zephyr/drivers/hwinfo.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/shell/shell_uart.h>
#include <zephyr/storage/flash_map.h>
#include <zephyr/sys/reboot.h>
#include <hal/nrf_power.h>
#include <app_version.h>

#include "app.h"

LOG_MODULE_REGISTER(app, LOG_LEVEL_INF);

/* Value the Adafruit bootloader looks for in GPREGRET to stay in UF2 mode. */
#define UF2_BOOTLOADER_MAGIC 0x57

/* How long a new connection gets to encrypt the link before it is dropped. */
#define SECURITY_TIMEOUT_MS 30000

static struct k_work adv_work;
static struct k_work_delayable security_timeout_work;

/* Connections that have not encrypted the link yet, and when they run out of time. */
static struct {
	struct bt_conn *conn;
	int64_t deadline;
} unsecured[CONFIG_BT_MAX_CONN];
static K_MUTEX_DEFINE(unsecured_lock);

static const uint8_t ad_flags[] = { BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR };

/*
 * The keyboard appearance, for TVs: the kind of device every TV's pairing
 * menu lists. The Cato says mouse the rest of the time
 * (CONFIG_BT_DEVICE_APPEARANCE), for which a Mac gives a shorter connection
 * interval, and keyboard while pairing is open for a TV: in the advertising,
 * and in the GAP Appearance a TV reads after connecting.
 */
#define APPEARANCE_KEYBOARD 961

/* Scan response: the services hosts look for, and what kind of device this is. */
static const struct bt_data sd[] = {
	BT_DATA_BYTES(BT_DATA_UUID16_ALL, BT_UUID_16_ENCODE(BT_UUID_HIDS_VAL)),
	BT_DATA_BYTES(BT_DATA_GAP_APPEARANCE,
		      BT_BYTES_LIST_LE16(CONFIG_BT_DEVICE_APPEARANCE)),
};
static const struct bt_data sd_tv[] = {
	BT_DATA_BYTES(BT_DATA_UUID16_ALL, BT_UUID_16_ENCODE(BT_UUID_HIDS_VAL)),
	BT_DATA_BYTES(BT_DATA_GAP_APPEARANCE, BT_BYTES_LIST_LE16(APPEARANCE_KEYBOARD)),
};

/*
 * While pairing is open for a TV ("tv pair") the advertising packet itself
 * also says HID and keyboard, for TVs that list only what it holds without
 * asking for the scan response. The name is then cut to what fits.
 */
static const uint8_t tv_appearance[] = { BT_BYTES_LIST_LE16(APPEARANCE_KEYBOARD) };
static const uint8_t tv_uuids[] = { BT_UUID_16_ENCODE(BT_UUID_HIDS_VAL) };
#define AD_MAX         4
#define AD_TV_NAME_MAX (BT_GAP_ADV_MAX_ADV_DATA_LEN - 3 - 4 - 4 - 2)

/*
 * The advertised name can change at run time, so the data is built on demand.
 * Returns how many elements it filled.
 */
static size_t build_ad(struct bt_data ad[AD_MAX])
{
	const char *name = bt_get_name();
	size_t len = strlen(name);
	size_t n = 0;

	ad[n++] = (struct bt_data)BT_DATA(BT_DATA_FLAGS, ad_flags, sizeof(ad_flags));
	if (tv_pairing_open()) {
		ad[n++] = (struct bt_data)BT_DATA(BT_DATA_GAP_APPEARANCE, tv_appearance,
						  sizeof(tv_appearance));
		ad[n++] = (struct bt_data)BT_DATA(BT_DATA_UUID16_ALL, tv_uuids, sizeof(tv_uuids));
		if (len > AD_TV_NAME_MAX) {
			ad[n++] = (struct bt_data)BT_DATA(BT_DATA_NAME_SHORTENED, name,
							  AD_TV_NAME_MAX);
			return n;
		}
	}
	ad[n++] = (struct bt_data)BT_DATA(BT_DATA_NAME_COMPLETE, name, len);
	return n;
}

/*
 * Advertises whenever there is room for another connection, with the data
 * of the moment: already advertising, only the data changes. On the system
 * work queue, so one change at a time.
 */
/* HOSTS_MAX devices at once on the usual identity; the rest of CONFIG_BT_MAX_CONN is MyCato's. */
BUILD_ASSERT(CONFIG_BT_MAX_CONN >= HOSTS_MAX + 2);

static void count_host(struct bt_conn *conn, void *data)
{
	struct bt_conn_info info;

	if (!control_owns(conn) && bt_conn_get_info(conn, &info) == 0 &&
	    info.state == BT_CONN_STATE_CONNECTED) {
		(*(int *)data)++;
	}
}

int hosts_connected(void)
{
	int hosts = 0;

	bt_conn_foreach(BT_CONN_TYPE_LE, count_host, &hosts);
	return hosts;
}

/* A device that can be used: connected, and its link encrypted. */
static void count_secured(struct bt_conn *conn, void *data)
{
	struct bt_conn_info info;

	if (!control_owns(conn) && bt_conn_get_info(conn, &info) == 0 &&
	    info.state == BT_CONN_STATE_CONNECTED && bt_conn_get_security(conn) >= BT_SECURITY_L2) {
		(*(int *)data)++;
	}
}

/* How long one device is called by name, and how often: slowly enough for the Admin Link beside it. */
#define CALL_MS 3000

static void call_over(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(call_work, call_over);
/* Whom the advertising that runs answers; adv_runs: cleared by a connection, which ends it. */
static struct answers answers;
static atomic_t adv_runs;

/* That one has not come: the others again. */
static void call_over(struct k_work *work)
{
	if (answers.call) {
		profile_called(&answers.who[0]);
		k_work_submit(&adv_work);
	}
}

static bool same_answers(const struct answers *a, const struct answers *b)
{
	return a->call == b->call && a->count == b->count &&
	       memcmp(a->who, b->who, a->count * sizeof(a->who[0])) == 0;
}

/* The radio's list of whom to answer. Only while no advertising goes by it. */
static int list_answers(const struct answers *to)
{
	int err = bt_le_filter_accept_list_clear();

	for (int i = 0; !err && i < to->count; i++) {
		err = bt_le_filter_accept_list_add(&to->who[i]);
	}
	return err;
}

/* Starts it for these, or changes the data of the one that runs for them. */
static int advertise(const struct answers *to, const struct bt_data *ad, size_t n,
		     const struct bt_data *scan)
{
	struct bt_le_adv_param param = *BT_LE_ADV_CONN_FAST_2;
	int err = -EINVAL;

	if (to->call) {
		param.options |= BT_LE_ADV_OPT_DIR_MODE_LOW_DUTY;
		param.interval_min = BT_GAP_ADV_FAST_INT_MIN_1;
		param.interval_max = BT_GAP_ADV_FAST_INT_MAX_1;
		param.peer = &to->who[0];
		n = 0;
	} else if (to->count > 0) {
		param.options |= BT_LE_ADV_OPT_FILTER_CONN;
	}

	/* Twice: one may be running that adv_runs does not know of, or have just ended. */
	for (int i = 0; i < 2; i++) {
		const bool known = atomic_get(&adv_runs) && same_answers(to, &answers);

		if (!known) {
			if (atomic_get(&adv_runs) || i > 0) {
				(void)bt_le_adv_stop();
				atomic_clear(&adv_runs);
			}
			if (to->count > 0 && !to->call) {
				err = list_answers(to);
				if (err) {
					continue;
				}
			}
		}
		err = bt_le_adv_start(&param, n ? ad : NULL, n, n ? scan : NULL, n ? ARRAY_SIZE(sd) : 0);
		if (err == -EALREADY && known) {
			err = n ? bt_le_adv_update_data(ad, n, scan, ARRAY_SIZE(sd)) : 0;
		}
		if (!err) {
			answers = *to;
			atomic_set(&adv_runs, 1);
			return 0;
		}
		if (err != -EALREADY) {
			return err;
		}
	}
	return err;
}

static void adv_work_handler(struct k_work *work)
{
	static struct answers to; /* off the work queue's stack; it runs once at a time */
	struct bt_data ad[AD_MAX];
	size_t n = build_ad(ad);
	const bool tv = tv_pairing_open();
	const struct bt_data *scan = tv ? sd_tv : sd;
	int secured = 0;
	bool same;
	int err;

#if defined(CONFIG_BT_DEVICE_APPEARANCE_DYNAMIC)
	/* Stored by Bluetooth's settings: only when it changes. */
	if (bt_get_appearance() != (tv ? APPEARANCE_KEYBOARD : CONFIG_BT_DEVICE_APPEARANCE)) {
		(void)bt_set_appearance(tv ? APPEARANCE_KEYBOARD : CONFIG_BT_DEVICE_APPEARANCE);
	}
#endif

	/*
	 * Four devices at most: the other connections are MyCato's (control.c). And
	 * with a profile in use, at times only for some (profile.c).
	 */
	profile_answers(&to);

	/* Here, on every connection change: the LED is dimmer while any device is connected. */
	bt_conn_foreach(BT_CONN_TYPE_LE, count_secured, &secured);
	blink_connected(secured > 0);
	same = atomic_get(&adv_runs) && same_answers(&to, &answers);
	if (!to.call || !same) {
		(void)k_work_cancel_delayable(&call_work);
	}
	if (to.full || to.none) {
		(void)bt_le_adv_stop();
		atomic_clear(&adv_runs);
		/* The pattern tells which Cato it is: a wait for a backup isn't "no room". */
		blink_advertising(!to.full);
		return;
	}

	err = advertise(&to, ad, n, scan);
	if (err && err != -ENOMEM && to.count > 0) {
		/* Better anyone than nobody; one that can't be called is not called again. */
		LOG_WRN("Could not answer only some devices (err %d)", err);
		if (to.call) {
			profile_called(&to.who[0]);
			k_work_submit(&adv_work);
		}
		to.call = false;
		to.count = 0;
		err = advertise(&to, ad, n, scan);
	}
	if (!err && to.call) {
		k_work_schedule(&call_work, K_MSEC(CALL_MS)); /* no longer, if it runs already */
	}
	/* The LED shows the pattern while devices can find the board (blink.c). */
	blink_advertising(!err || err == -EALREADY);
	if (err && err != -EALREADY && err != -ENOMEM && err != -ECONNREFUSED) {
		LOG_ERR("Advertising failed to start (err %d)", err);
	}
}

void app_advertising_update(void)
{
	k_work_submit(&adv_work);
}

static void unsecured_remove(struct bt_conn *conn)
{
	k_mutex_lock(&unsecured_lock, K_FOREVER);
	ARRAY_FOR_EACH(unsecured, i) {
		if (unsecured[i].conn == conn) {
			bt_conn_unref(unsecured[i].conn);
			unsecured[i].conn = NULL;
		}
	}
	k_mutex_unlock(&unsecured_lock);
}

/* Drops connections that have not encrypted in time, so they cannot sit on a slot. */
static void security_timeout_handler(struct k_work *work)
{
	int64_t now = k_uptime_get();
	int64_t next = INT64_MAX;

	k_mutex_lock(&unsecured_lock, K_FOREVER);
	ARRAY_FOR_EACH(unsecured, i) {
		if (unsecured[i].conn == NULL) {
			continue;
		}
		if (unsecured[i].deadline <= now) {
			LOG_WRN("Link not encrypted in time, disconnecting");
			bt_conn_disconnect(unsecured[i].conn, BT_HCI_ERR_AUTH_FAIL);
			/* Removed from the list when the disconnection completes. */
			unsecured[i].deadline = INT64_MAX;
		} else {
			next = MIN(next, unsecured[i].deadline);
		}
	}
	k_mutex_unlock(&unsecured_lock);

	if (next != INT64_MAX) {
		k_work_reschedule(&security_timeout_work, K_MSEC(next - now));
	}
}

static void connected(struct bt_conn *conn, uint8_t err)
{
	if (err) {
		LOG_ERR("Connection failed, err 0x%02x %s", err, bt_hci_err_to_str(err));
		return;
	}

	{
		char addr[BT_ADDR_LE_STR_LEN];

		bt_addr_le_to_str(bt_conn_get_dst(conn), addr, sizeof(addr));
		LOG_INF("Connected: %s%s", addr, control_owns(conn) ? " (Admin Link)" : "");
	}

	/* A connection to the usual identity ends its advertising; adv_work starts it again. */
	if (!control_owns(conn)) {
		atomic_clear(&adv_runs);
		blink_advertising(false);
	}

	/* MyCato's Admin Link: never encrypted by Bluetooth, no HID (control.c). */
	if (control_owns(conn)) {
		control_connected(conn);
		(void)bt_conn_le_phy_update(conn, BT_CONN_LE_PHY_PARAM_2M);
		k_work_submit(&adv_work);
		return;
	}

	err = hid_connected(conn);
	if (err) {
		LOG_WRN("HID service could not take the connection (err %d)", err);
	}

	/*
	 * Ask the peer to encrypt the link: a bonded peer reuses its key, a new
	 * one pairs. The shell, OTA and HID services refuse access until then.
	 */
	err = bt_conn_set_security(conn, BT_SECURITY_L2);
	if (err) {
		LOG_WRN("Could not request encryption (err %d)", err);
	}

	k_mutex_lock(&unsecured_lock, K_FOREVER);
	ARRAY_FOR_EACH(unsecured, i) {
		if (unsecured[i].conn == NULL) {
			unsecured[i].conn = bt_conn_ref(conn);
			unsecured[i].deadline = k_uptime_get() + SECURITY_TIMEOUT_MS;
			break;
		}
	}
	k_mutex_unlock(&unsecured_lock);
	k_work_schedule(&security_timeout_work, K_MSEC(SECURITY_TIMEOUT_MS));

	/* Twice the data rate where the host supports it; harmless where not. */
	(void)bt_conn_le_phy_update(conn, BT_CONN_LE_PHY_PARAM_2M);

	/* Keep advertising for further devices. */
	k_work_submit(&adv_work);
}

static void security_changed(struct bt_conn *conn, bt_security_t level,
			     enum bt_security_err err)
{
	/*
	 * The Admin Link is never paired, nor needs to be (control.c): a
	 * computer that tries anyway (Windows does) is refused (bonds.c), and
	 * its connection, which needs no encryption, goes on.
	 */
	if (control_owns(conn)) {
		return;
	}
	if (err || level < BT_SECURITY_L2) {
		/* Logged, with which device it is, and dropped (stale.c). */
		stale_failed(conn, err);
		return;
	}

	LOG_INF("Link encrypted");
	unsecured_remove(conn);
	stale_secured(conn);
	hid_secured(conn);
	/* A device counts as connected once it can be used: its link encrypted. */
	control_changed(CHANGED_DEVICES);
	/* And the LED dims for it (adv_work_handler()). */
	k_work_submit(&adv_work);
}

static void disconnected(struct bt_conn *conn, uint8_t reason)
{
	LOG_INF("Disconnected, reason 0x%02x %s", reason, bt_hci_err_to_str(reason));

	unsecured_remove(conn);
	if (control_owns(conn)) {
		control_disconnected(conn);
	} else {
		hid_disconnected(conn);
		/* Only one that was in use: not the stale ones dropped (stale.c). */
		if (bt_conn_get_security(conn) >= BT_SECURITY_L2) {
			control_changed(CHANGED_DEVICES);
		}
	}
}

/* The chip's unique ID in hex, once set_serial_number() has read it. */
static char serial[2 * 8 + 1];

/* Device Information Service serial number: the chip's unique ID, in hex. */
static void set_serial_number(void)
{
	uint8_t id[(sizeof(serial) - 1) / 2];
	ssize_t len = hwinfo_get_device_id(id, sizeof(id));
	int err;

	if (len <= 0) {
		LOG_WRN("No device ID for the serial number (err %d)", (int)len);
		return;
	}

	bin2hex(id, len, serial, sizeof(serial));
	err = settings_runtime_set("bt/dis/serial", serial, strlen(serial));
	if (err) {
		LOG_WRN("Could not set the serial number (err %d)", err);
	} else {
		LOG_INF("Serial number %s", serial);
	}
}

/*
 * Both shells prompt with the board's name, so it is plain which board
 * answers. A shell that is busy refuses the change, after making the caller
 * wait for it: the USB one is busy from boot until a terminal opens its port,
 * which on a board running from its battery is never. So it is tried again
 * until both have it, and from a thread of its own. (It used to be tried from
 * the system work queue, which the Bluetooth stack does its sending on: every
 * try held that up for as long as the shell made it wait.)
 */
#define PROMPT_RETRY_MS 500

static K_SEM_DEFINE(prompt_stale, 0, 1);

/* The name has changed, or the shells have just started. */
static void update_prompt(void)
{
	k_sem_give(&prompt_stale);
}

static void prompt_thread(void *p1, void *p2, void *p3)
{
	char prompt[CONFIG_BT_DEVICE_NAME_MAX + sizeof(":~$ ")];
	bool cc_done = true;
	bool usb_done = true;

	while (1) {
		/* Asked again while still trying: start over with the new name. */
		if (k_sem_take(&prompt_stale, cc_done && usb_done ? K_FOREVER
								   : K_MSEC(PROMPT_RETRY_MS)) == 0) {
			cc_done = false;
			usb_done = !IS_ENABLED(CONFIG_SHELL_BACKEND_SERIAL);
		}

		snprintk(prompt, sizeof(prompt), "%s:~$ ", bt_get_name());
		if (!cc_done) {
			cc_done = control_set_prompt(prompt) == 0;
		}
#if defined(CONFIG_SHELL_BACKEND_SERIAL)
		if (!usb_done) {
			usb_done = shell_prompt_change(shell_backend_uart_get_ptr(), prompt) == 0;
		}
#endif
	}
}

K_THREAD_DEFINE(prompt_tid, 1024, prompt_thread, NULL, NULL, NULL,
		K_LOWEST_APPLICATION_THREAD_PRIO, 0, 0);

/*
 * The name of a Cato that has not been given one: Cato_xxxx, the last four
 * digits of its serial number, so that Catos side by side can be told apart.
 */
static void default_name(char name[sizeof("Cato_xxxx")])
{
	size_t len = strlen(serial);

	if (len < 4) {
		strcpy(name, CONFIG_BT_DEVICE_NAME); /* no serial number */
		return;
	}
	snprintk(name, sizeof("Cato_xxxx"), "Cato_%s", &serial[len - 4]);
	for (char *c = &name[5]; *c != '\0'; c++) {
		*c = toupper((unsigned char)*c);
	}
}

BUILD_ASSERT(sizeof(CONFIG_BT_DEVICE_NAME) <= sizeof("Cato_xxxx"));

/*
 * Call after the Bluetooth settings, which hold a name given with "name", are
 * loaded.
 */
static void set_default_name(void)
{
	char name[sizeof("Cato_xxxx")];
	int err;

	if (strcmp(bt_get_name(), CONFIG_BT_DEVICE_NAME) != 0) {
		return;
	}
	default_name(name);

	err = bt_set_name(name);
	if (err) {
		LOG_WRN("Could not set the default name (err %d)", err);
	}
}

static void le_param_updated(struct bt_conn *conn, uint16_t interval, uint16_t latency,
			     uint16_t timeout)
{
	LOG_INF("Connection interval %u.%02u ms, latency %u, timeout %u ms", interval * 5 / 4,
		(interval * 125) % 100, latency, timeout * 10);
}

static void recycled(void)
{
	/* The connection object is free again: resume advertising. */
	k_work_submit(&adv_work);
	control_advertise();
}

BT_CONN_CB_DEFINE(conn_callbacks) = {
	.connected = connected,
	.disconnected = disconnected,
	.security_changed = security_changed,
	.le_param_updated = le_param_updated,
	.recycled = recycled,
};

/*
 * A computer reads a device's name some seconds after it connects, and keeps
 * it until it connects again. So after a rename each device is let go: it
 * comes back by itself, and reads the new one. MyCato's Admin Link too, which
 * a Mac lists by name like the others. Not a device still pairing (no bond
 * yet), whose pairing would be lost; and not during a transfer or an upgrade,
 * but once it is over.
 */
#define RENAME_DROP_MS  1000 /* for the answer, and MyCato's reading the name back */
#define RENAME_RETRY_MS 5000 /* a transfer is under way: looked at again */

static void rename_drop(struct bt_conn *conn, void *data)
{
	struct bt_conn_info info;

	ARG_UNUSED(data);
	if (control_owns(conn) || bt_conn_get_info(conn, &info) != 0 ||
	    info.state != BT_CONN_STATE_CONNECTED ||
	    bt_conn_get_security(conn) < BT_SECURITY_L2 ||
	    !bt_le_bond_exists(info.id, info.le.dst)) {
		return;
	}
	LOG_INF("Renamed: letting a device reconnect, to read the name");
	(void)bt_conn_disconnect(conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
}

static void rename_work_handler(struct k_work *work)
{
	if (link_mcumgr_active()) {
		k_work_reschedule(k_work_delayable_from_work(work), K_MSEC(RENAME_RETRY_MS));
		return;
	}
	bt_conn_foreach(BT_CONN_TYPE_LE, rename_drop, NULL);
	control_let_go();
}

static K_WORK_DELAYABLE_DEFINE(rename_work, rename_work_handler);

static int cmd_name(const struct shell *sh, size_t argc, char **argv)
{
	char name[CONFIG_BT_DEVICE_NAME_MAX + 1] = "";
	size_t len = 0;
	bool changed;
	int err;

	if (argc == 1) {
		shell_print(sh, "%s", bt_get_name());
		return 0;
	}

	/* Unquoted words are joined with single spaces. */
	for (size_t i = 1; i < argc; i++) {
		size_t word = strlen(argv[i]);

		if (len + (i > 1) + word > CONFIG_BT_DEVICE_NAME_MAX) {
			shell_error(sh, "Name must be at most %d characters",
				    CONFIG_BT_DEVICE_NAME_MAX);
			return -EINVAL;
		}
		if (i > 1) {
			name[len++] = ' ';
		}
		memcpy(&name[len], argv[i], word);
		len += word;
	}

	for (size_t i = 0; i < len; i++) {
		if (!isprint((unsigned char)name[i])) {
			shell_error(sh, "Name must be plain printable characters");
			return -EINVAL;
		}
	}
	if (len == 0) {
		/* Blank: its own name again. With none it could not be told apart. */
		default_name(name);
	}

	changed = strcmp(name, bt_get_name()) != 0;
	err = bt_set_name(name);
	if (err) {
		shell_error(sh, "Could not set the name (err %d)", err);
		return err;
	}
	control_changed(CHANGED_NAME);

	/* Takes effect now if advertising; otherwise when advertising next starts. */
	app_advertising_update();
	update_prompt();
	if (changed) {
		/* Once the answer is out; several renames in a row count as one. */
		k_work_reschedule(&rename_work, K_MSEC(RENAME_DROP_MS));
	}

	/* Bluetooth stores the name in settings itself. */
	return 0;
}

SHELL_CMD_ARG_REGISTER(name, NULL, "[new name]  Show or change the Cato's Bluetooth name (\"\": its first one)",
		       cmd_name, 1, SHELL_OPT_ARG_CHECK_SKIP);

/*
 * Without USB power the bootloader's drive cannot appear, and the board would
 * wait in it, its Bluetooth gone, until its button is pressed: so it is not
 * entered then, unless forced.
 */
static int cmd_bootloader(const struct shell *sh, size_t argc, char **argv)
{
	if (argc > 1 && strcmp(argv[1], "force") != 0) {
		shell_error(sh, "Use force, or nothing");
		return -EINVAL;
	}
	if (argc == 1 && !nrf_power_usbregstatus_vbusdet_get(NRF_POWER)) {
		shell_error(sh, "Not plugged into USB: plug the Cato into a computer first "
			    "(or \"bootloader force\")");
		return -ENODEV;
	}
	shell_print(sh, "Resetting into the UF2 bootloader...");
	/* Let the message reach the terminal before the link drops. */
	k_msleep(500);

	nrf_power_gpregret_set(NRF_POWER, 0, UF2_BOOTLOADER_MAGIC);
	sys_reboot(SYS_REBOOT_COLD);

	return 0;
}

SHELL_CMD_ARG_REGISTER(bootloader, NULL,
		       "[force]  Reset into the UF2 bootloader (USB drive) for flashing over USB; "
		       "only when plugged into USB, unless forced",
		       cmd_bootloader, 1, 1);

/*
 * Settings subtrees that belong to the application, each loaded at start-up;
 * "bt" is Bluetooth's, loaded once it is enabled. One left out is saved but
 * never read back: "tap", "gesture" and "start" were, until firmware 0.19.1.
 * "crash" is read by crash.c itself.
 */
static const char *const own_subtrees[] = {
	"app", "bk", "blink", "imu", "hid", "mic", "tv", "tap", "gesture", "pad", "profile",
	"start",
};

/* In GPREGRET2 across the restart that follows erasing foreign storage (reset.c has its own). */
#define STORAGE_ERASED_MAGIC 0xA5

static int count_setting(const char *key, size_t len, settings_read_cb read_cb, void *cb_arg,
			 void *param)
{
	(*(int *)param)++;
	return 0;
}

static int cmd_reboot(const struct shell *sh, size_t argc, char **argv)
{
	shell_print(sh, "Restarting...");
	/* Let the message reach the terminal before the link drops. */
	k_msleep(500);

	sys_reboot(SYS_REBOOT_COLD);

	return 0;
}

SHELL_CMD_REGISTER(reboot, NULL, "Restart the Cato", cmd_reboot);

static int cmd_version(const struct shell *sh, size_t argc, char **argv)
{
	shell_print(sh, "firmware %s", APP_VERSION_STRING);
	/*
	 * Which catalog build this is, and its optional parts (Kconfig).
	 * MyCato's Builds tab reads it. Firmware that does not print it is a
	 * standard build from before the catalog.
	 */
	shell_print(sh, "build %s:%s%s%s", CONFIG_APP_BUILD_NAME,
		    IS_ENABLED(CONFIG_APP_MIC) ? " mic" : "",
		    IS_ENABLED(CONFIG_APP_TV) ? " tv" : "",
		    IS_ENABLED(CONFIG_APP_MIC) || IS_ENABLED(CONFIG_APP_TV) ? "" : " none");
	/*
	 * Where in flash the image runs from. An image built for another flash
	 * layout runs from somewhere else and cannot be installed over
	 * Bluetooth: MyCato reads this to tell. Firmware that does not print it
	 * is at 0x33000.
	 */
	shell_print(sh, "image slot at 0x%x", (unsigned int)PARTITION_OFFSET(slot0_partition));

	return 0;
}

SHELL_CMD_REGISTER(version, NULL, "Show the firmware version", cmd_version);

int main(void)
{
	uint32_t reset_cause;
	int own_settings = 0;
	bool fresh;
	int err;

	LOG_INF("XIAO nRF52840 Sense Plus, firmware %s", APP_VERSION_STRING);

	storage_follow_layout();
	/* A factory reset is made here, before anything is read of what it erases. */
	fresh = reset_finish();

	/*
	 * Application settings first; the Bluetooth ones (bonds, name) can only
	 * be loaded once Bluetooth is enabled.
	 */
	err = settings_subsys_init();
	if (!err) {
		for (size_t i = 0; i < ARRAY_SIZE(own_subtrees); i++) {
			(void)settings_load_subtree_direct(own_subtrees[i], count_setting,
							   &own_settings);
		}
	}

	/*
	 * A board that ran other firmware before, such as a legacy Cato, has
	 * that firmware's data where the settings live: unreadable, or readable
	 * but not ours, with Bluetooth bonds and a name that are not this
	 * firmware's. Either way none of this firmware's own settings are in
	 * it, so it is erased, once, and the board restarts with a clean slate.
	 * The marker in a retained register stops that from repeating.
	 */
	fresh |= nrf_power_gpregret_get(NRF_POWER, 1) == STORAGE_ERASED_MAGIC;
	nrf_power_gpregret_set(NRF_POWER, 1, 0);
	if ((err || own_settings == 0) && !fresh) {
		LOG_WRN("No settings of this firmware in storage: erasing it");
		if (reset_erase_settings() == 0) {
			nrf_power_gpregret_set(NRF_POWER, 1, STORAGE_ERASED_MAGIC);
			sys_reboot(SYS_REBOOT_COLD);
		}
	}
	if (!err && own_settings == 0) {
		/* From now on the storage is recognisably this firmware's. */
		uint8_t owner = 1;

		(void)settings_save_one("app/owner", &owner, sizeof(owner));
		/*
		 * Its own colours, so that Catos side by side differ, and so that
		 * they are not known before anyone has seen it (blink.c).
		 */
		err = blink_pattern_random();
		if (err) {
			LOG_WRN("No random blink pattern (err %d)", err);
			err = 0;
		}
	}

	for (size_t i = 0; !err && i < ARRAY_SIZE(own_subtrees); i++) {
		err = settings_load_subtree(own_subtrees[i]);
	}
	if (err) {
		LOG_ERR("Could not load settings, using defaults (err %d)", err);
	}

	/* Why the last restart, if a crash: logged and kept (before the cause is cleared below). */
	crash_report();

	/* The pins armed to wake the SoC from sleep: the IMU's interrupt, or button 1. */
	if (hwinfo_get_reset_cause(&reset_cause) == 0) {
		if (reset_cause & RESET_LOW_POWER_WAKE) {
			LOG_INF("Woken from sleep by motion or button 1");
		}
		hwinfo_clear_reset_cause();
	}

	imu_init();
	/* The board works without its battery level: the failure is logged there. */
	(void)battery_init();
	/* The board works without its files: the failure is logged there. */
	(void)files_init();
	/* Before anything uses the settings it may replace. */
	backup_apply();
	/* A backup that was put back has restarted the Cato, and ended this. */
	reset_wait_start();
	/* The names of devices once linked (stale.c), before any can connect. */
	stale_init();
	link_init();

	k_work_init(&adv_work, adv_work_handler);
	k_work_init_delayable(&security_timeout_work, security_timeout_handler);

	err = bonds_init();
	if (err) {
		LOG_ERR("Could not set up pairing (err %d)", err);
		return 0;
	}

	err = hid_init();
	if (err) {
		LOG_ERR("Could not set up the HID service (err %d)", err);
		return 0;
	}

	err = bt_enable(NULL);
	if (err) {
		LOG_ERR("Bluetooth enable failed (err %d)", err);
		return 0;
	}

	err = settings_load_subtree("bt");
	if (err) {
		LOG_ERR("Could not load Bluetooth settings (err %d)", err);
	} else {
		hid_old_settings();
	}
	set_serial_number();
	set_default_name();

	k_work_submit(&adv_work);
	/*
	 * MyCato's own identity, after the usual one's settings are loaded: its
	 * shell, MCUmgr, orientation, status and audio all go over it.
	 */
	err = control_init();
	if (err) {
		LOG_ERR("Control channel not started (err %d)", err);
	}
	err = backup_init();
	if (err) {
		LOG_ERR("Online backup not available (err %d)", err);
	}
	update_prompt();

	/*
	 * Bluetooth is up, so this image can receive another OTA update: mark
	 * it as good. An image that never gets here is reverted by MCUboot on
	 * the next reset.
	 */
	if (!boot_is_img_confirmed()) {
		err = boot_write_img_confirmed();
		if (err) {
			LOG_ERR("Failed to confirm image (err %d)", err);
		} else {
			LOG_INF("New image confirmed");
		}
	}
	/* The old image in the standby slot is no longer needed: cleared for the next upgrade. */
	standby_erase_soon();

	/* The LED is driven from its own thread, see blink.c. */
	return 0;
}
