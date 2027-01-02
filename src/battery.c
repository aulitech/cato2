/*
 * SPDX-License-Identifier: MIT
 *
 * Battery level: measured from the battery's voltage and offered to connected
 * devices as the standard Bluetooth Battery Service, which is where phones and
 * computers look for the level they show beside a mouse or keyboard. The
 * "battery" shell command shows the same.
 *
 * The board (as every XIAO nRF52840) puts the battery on a 1 M / 510 k divider
 * to analog input 7 (P0.31). The divider's lower end is P0.14, which has to be
 * held low for it to divide. The charger's status output is P0.17, low while
 * it charges. See app.overlay.
 *
 * That output only pulls low: nothing on the board pulls it high, and off USB
 * the charger has no power and does not drive it at all. Read as a bare input
 * it floats low there, which looks like charging. So the pin has the chip's
 * pull-up, and it is only believed while there is USB power to charge from.
 *
 * The level is the legacy Cato firmware's (z_cato): a straight line from 0 %
 * at 3.3 V to 100 % at 4.2 V. While the board is on USB the charger holds the
 * battery pin up, so the level reads high until it is unplugged; with no
 * battery fitted it reads as full.
 *
 * Whether it charges is looked at every CHARGE_POLL, a pin read, and a change
 * is sent to MyCato in the Control channel's status (firmware 0.16.4), so its
 * battery gauge shows charging within a second of the Cato being plugged in.
 *
 * Off USB, a battery at CUTOFF_MV or below for CUTOFF_READINGS in a row puts
 * the Cato to sleep (firmware 0.33.5): emptied further, it would be harmed.
 * USB power wakes it, and so does the reset button, which gives it as long
 * again. Readings below READABLE_MV are none of a battery that runs a Cato.
 *
 * Who touches what: a measurement is made from the system work queue every
 * SAMPLE_PERIOD and from either shell (USB, Bluetooth) on command. They share
 * the converter and its buffer, so one mutex covers a whole measurement, from
 * the conversion to the level being published. The level itself is read from
 * the Bluetooth thread whenever a device asks for it: it is a single atomic
 * value, written before the notification that announces it.
 */

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/drivers/adc.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/logging/log.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/atomic.h>
#include <zephyr/sys/util.h>

#include <hal/nrf_power.h>

#include "app.h"

LOG_MODULE_REGISTER(battery, LOG_LEVEL_INF);

#define SAMPLE_PERIOD K_SECONDS(20)
#define CHARGE_POLL   K_SECONDS(1)

/* The divider, in kilohms. */
#define DIVIDER_UPPER 1000
#define DIVIDER_LOWER 510

#define EMPTY_MV 3300
#define FULL_MV  4200

#define CUTOFF_MV       EMPTY_MV
#define CUTOFF_READINGS 6 /* two minutes: a moment's load doesn't count */
#define READABLE_MV     2500

#define USER_NODE DT_PATH(zephyr_user)

static const struct adc_dt_spec adc = ADC_DT_SPEC_GET(USER_NODE);
static const struct gpio_dt_spec read_enable =
	GPIO_DT_SPEC_GET(USER_NODE, battery_read_gpios);
static const struct gpio_dt_spec charging =
	GPIO_DT_SPEC_GET(USER_NODE, battery_charging_gpios);

bool battery_on_usb(void)
{
	return nrf_power_usbregstatus_vbusdet_get(NRF_POWER);
}

/* See the top of this file for why the pin alone is not enough. */
static bool is_charging(void)
{
	return battery_on_usb() && gpio_pin_get_dt(&charging) > 0;
}

/* Charging or not, as last looked at (charge_handler(), system work queue). */
static atomic_t charging_now;

bool battery_charging(void)
{
	return atomic_get(&charging_now) != 0;
}

static K_MUTEX_DEFINE(lock);
static bool ready;       /* set once, before anything else can run */
static int32_t smooth_mv; /* under the lock; 0 until the first measurement */

/* What a device is told until the first measurement, as in z_cato. */
static atomic_t level = ATOMIC_INIT(100);

static ssize_t read_level(struct bt_conn *conn, const struct bt_gatt_attr *attr,
			  void *buf, uint16_t len, uint16_t offset)
{
	uint8_t value = (uint8_t)atomic_get(&level);

	return bt_gatt_attr_read(conn, attr, buf, len, offset, &value, sizeof(value));
}

/* Paired devices only, as with everything else the board offers. */
BT_GATT_SERVICE_DEFINE(battery_service,
	BT_GATT_PRIMARY_SERVICE(BT_UUID_BAS),
	BT_GATT_CHARACTERISTIC(BT_UUID_BAS_BATTERY_LEVEL,
			       BT_GATT_CHRC_READ | BT_GATT_CHRC_NOTIFY,
			       BT_GATT_PERM_READ_ENCRYPT, read_level, NULL, NULL),
	BT_GATT_CCC(NULL, BT_GATT_PERM_READ | BT_GATT_PERM_WRITE_ENCRYPT),
);

uint8_t battery_level(void)
{
	return (uint8_t)atomic_get(&level);
}

static uint8_t percent_of(int32_t mv)
{
	return (uint8_t)(CLAMP(mv - EMPTY_MV, 0, FULL_MV - EMPTY_MV) * 100 /
			 (FULL_MV - EMPTY_MV));
}

/*
 * One measurement: the battery's voltage now and the level published, which
 * follows a running average so that it does not flicker between two values.
 */
static int measure(int32_t *now_mv, uint8_t *percent)
{
	int16_t raw = 0;
	struct adc_sequence sequence = {
		.buffer = &raw,
		.buffer_size = sizeof(raw),
	};
	int32_t mv;
	uint8_t value;
	int err;

	if (!ready) {
		return -ENODEV;
	}

	k_mutex_lock(&lock, K_FOREVER);

	(void)adc_sequence_init_dt(&adc, &sequence);
	err = adc_read_dt(&adc, &sequence);
	if (!err) {
		mv = MAX(raw, 0);
		err = adc_raw_to_millivolts_dt(&adc, &mv);
	}
	if (err) {
		k_mutex_unlock(&lock);
		return err;
	}

	mv = mv * (DIVIDER_UPPER + DIVIDER_LOWER) / DIVIDER_LOWER;
	smooth_mv = smooth_mv ? (3 * smooth_mv + mv + 2) / 4 : mv;
	value = percent_of(smooth_mv);

	if (atomic_set(&level, value) != value) {
		/* Fails when nothing is connected, or before Bluetooth is up. */
		(void)bt_gatt_notify(NULL, &battery_service.attrs[1], &value, sizeof(value));
		/* And MyCato, in the Control channel's status. */
		control_status_changed();
	}

	k_mutex_unlock(&lock);

	*now_mv = mv;
	*percent = value;

	return 0;
}

static void sample_handler(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(sample_work, sample_handler);

/* Sleeps if the battery is empty. On the system work queue, after each measurement. */
static void cutoff_check(int32_t mv)
{
	static int low;

	if (battery_on_usb() || mv > CUTOFF_MV || mv < READABLE_MV) {
		low = 0;
		return;
	}
	if (++low < CUTOFF_READINGS) {
		return;
	}
	LOG_WRN("The battery is empty (%d mV): sleeping until the Cato is on USB", (int)mv);
	sleep_until_reset();
}

static void sample_handler(struct k_work *work)
{
	int32_t mv;
	uint8_t percent;
	int err = measure(&mv, &percent);

	if (err) {
		LOG_ERR("Could not measure the battery (err %d)", err);
	} else {
		cutoff_check(mv);
	}
	k_work_schedule(&sample_work, SAMPLE_PERIOD);
}

static void charge_handler(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(charge_work, charge_handler);

static void charge_handler(struct k_work *work)
{
	bool now = is_charging();

	if (atomic_set(&charging_now, now) != (atomic_val_t)now) {
		LOG_INF("%s", now ? "Charging" : "Not charging");
		control_status_changed();
	}
	k_work_schedule(&charge_work, CHARGE_POLL);
}

int battery_now(int32_t *mv, uint8_t *percent)
{
	return measure(mv, percent);
}

int battery_init(void)
{
	int err;

	if (!adc_is_ready_dt(&adc) || !gpio_is_ready_dt(&read_enable) ||
	    !gpio_is_ready_dt(&charging)) {
		LOG_ERR("Battery measurement not ready");
		return -ENODEV;
	}

	/*
	 * Held low from here on, in sleep too: left to float, the analog input
	 * would sit at the battery's full voltage, above the chip's supply. The
	 * divider then draws under 3 uA.
	 */
	err = gpio_pin_configure_dt(&read_enable, GPIO_OUTPUT_ACTIVE);
	if (!err) {
		err = gpio_pin_configure_dt(&charging, GPIO_INPUT | GPIO_PULL_UP);
	}
	if (!err) {
		err = adc_channel_setup_dt(&adc);
	}
	if (err) {
		LOG_ERR("Could not set up battery measurement (err %d)", err);
		return err;
	}

	ready = true;
	/* The first one shortly, once the divider has settled. */
	k_work_schedule(&sample_work, K_MSEC(100));
	k_work_schedule(&charge_work, K_MSEC(100));

	return 0;
}

static int cmd_battery(const struct shell *sh, size_t argc, char **argv)
{
	int32_t mv;
	uint8_t percent;
	int err = measure(&mv, &percent);

	if (err) {
		shell_error(sh, "Could not measure the battery (err %d)", err);
		return err;
	}

	shell_print(sh, "battery %d mV, %u%%, %s", (int)mv, percent,
		    is_charging() ? "charging" : "not charging");

	return 0;
}

SHELL_CMD_REGISTER(battery, NULL, "Show the battery's voltage and level", cmd_battery);
