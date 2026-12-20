/*
 * SPDX-License-Identifier: MIT
 *
 * "sleep" shell command: power the SoC off (System OFF) until the reset
 * button is pressed, until the IMU detects motion or significant motion, or
 * until button 1 (button.c, normally the blue button) is pressed. Waking is a
 * reset, so the firmware starts from the beginning. And "sleep snooze", which
 * keeps the Cato on but sends nothing to its devices until it is moved
 * (hid.c).
 */

#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/poweroff.h>

#include "app.h"

#define WAKE_DEFAULT_MG 125
#define WAKE_MIN_MG     32
#define WAKE_MAX_MG     1968

static const struct gpio_dt_spec imu_int1 =
	GPIO_DT_SPEC_GET(DT_NODELABEL(lsm6ds3tr_c), irq_gpios);
static const struct gpio_dt_spec button1 =
	GPIO_DT_SPEC_GET(DT_PATH(zephyr_user), button1_gpios);

static void power_off(void)
{
	/* Let the message reach the terminal before the link drops. */
	k_msleep(500);
	blink_stop();
	/* Its power pin would stay on through System OFF. */
	mic_off();
	sys_poweroff();
}

/* Deep sleep until the reset button: no return. */
void sleep_until_reset(void)
{
	(void)imu_power_down();
	/* Make sure a previous motion sleep cannot wake this one. */
	gpio_pin_interrupt_configure_dt(&imu_int1, GPIO_INT_DISABLE);
	gpio_pin_configure_dt(&imu_int1, GPIO_DISCONNECTED);
	power_off();
}

/* Sleep until button 1 is pressed (its ground stays low through System OFF). */
int sleep_until_button(void)
{
	int err;

	if (!gpio_is_ready_dt(&button1)) {
		return -ENODEV;
	}
	(void)imu_power_down();
	gpio_pin_interrupt_configure_dt(&imu_int1, GPIO_INT_DISABLE);
	gpio_pin_configure_dt(&imu_int1, GPIO_DISCONNECTED);
	/* A press (low) wakes the SoC from System OFF. */
	err = gpio_pin_configure_dt(&button1, GPIO_INPUT);
	if (!err) {
		err = gpio_pin_interrupt_configure_dt(&button1, GPIO_INT_LEVEL_ACTIVE);
	}
	if (!err) {
		power_off();
	}
	return err;
}

/* Sleep until motion above *threshold_mg (rounded to what the IMU takes); returns only on failure. */
int sleep_until_motion(uint32_t *threshold_mg)
{
	int err;

	if (!gpio_is_ready_dt(&imu_int1)) {
		return -ENODEV;
	}
	err = imu_arm_wake(threshold_mg);
	/* A high level on the IMU's INT1 pin wakes the SoC from System OFF. */
	if (!err) {
		err = gpio_pin_configure_dt(&imu_int1, GPIO_INPUT);
	}
	if (!err) {
		err = gpio_pin_interrupt_configure_dt(&imu_int1, GPIO_INT_LEVEL_ACTIVE);
	}
	if (!err) {
		power_off();
	}
	return err;
}

/* Sleep until the IMU's significant motion (several steps); returns only on failure. */
int sleep_until_significant_motion(void)
{
	int err;

	if (!gpio_is_ready_dt(&imu_int1)) {
		return -ENODEV;
	}
	err = imu_arm_significant_motion();
	if (!err) {
		err = gpio_pin_configure_dt(&imu_int1, GPIO_INPUT);
	}
	if (!err) {
		err = gpio_pin_interrupt_configure_dt(&imu_int1, GPIO_INT_LEVEL_ACTIVE);
	}
	if (!err) {
		power_off();
	}
	return err;
}

static int cmd_sleep_off(const struct shell *sh, size_t argc, char **argv)
{
	shell_print(sh, "Sleeping until the reset button is pressed...");
	sleep_until_reset();
	return 0;
}

static int cmd_sleep_button(const struct shell *sh, size_t argc, char **argv)
{
	int err;

	shell_print(sh, "Sleeping until button 1 (D5, D6) or the reset button...");
	err = sleep_until_button();
	shell_error(sh, "Could not sleep (err %d)", err);
	return err;
}

static int cmd_sleep_motion(const struct shell *sh, size_t argc, char **argv)
{
	uint32_t threshold_mg = WAKE_DEFAULT_MG;
	int err = 0;

	if (argc > 1) {
		threshold_mg = shell_strtoul(argv[1], 10, &err);
		if (err || threshold_mg < WAKE_MIN_MG || threshold_mg > WAKE_MAX_MG) {
			shell_error(sh, "Threshold must be %d to %d mg", WAKE_MIN_MG, WAKE_MAX_MG);
			return -EINVAL;
		}
	}

	shell_print(sh, "Sleeping until motion above about %u mg, or the reset button...",
		    threshold_mg);
	err = sleep_until_motion(&threshold_mg);
	shell_error(sh, "Could not sleep (err %d)", err);
	return err;
}

static int cmd_sleep_nap(const struct shell *sh, size_t argc, char **argv)
{
	int err;

	shell_print(sh, "Napping until significant motion (carried several steps), "
		    "or the reset button...");
	err = sleep_until_significant_motion();
	shell_error(sh, "Could not nap (err %d)", err);
	return err;
}

#define SNOOZE_MIN_DPS 2
#define SNOOZE_MAX_DPS 100

static int cmd_sleep_snooze(const struct shell *sh, size_t argc, char **argv)
{
	uint32_t dps = 0;
	int err = 0;

	if (argc > 1 && strcmp(argv[1], "off") == 0) {
		hid_snooze(false, 0);
		shell_print(sh, "Awake: sending to devices again");
		return 0;
	}
	if (argc > 1) {
		dps = shell_strtoul(argv[1], 10, &err);
		if (err || dps < SNOOZE_MIN_DPS || dps > SNOOZE_MAX_DPS) {
			shell_error(sh, "The wake rate must be %d to %d deg/s, or off",
				    SNOOZE_MIN_DPS, SNOOZE_MAX_DPS);
			return -EINVAL;
		}
	}
	hid_snooze(true, dps);
	shell_print(sh, "Snoozing: nothing sent to devices until the Cato is moved");
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(sleep_cmds,
	SHELL_CMD(off, NULL, "Deep sleep until the reset button is pressed", cmd_sleep_off),
	SHELL_CMD_ARG(motion, NULL,
		      "[mg]  Sleep until the Cato is moved (default 125 mg) or reset",
		      cmd_sleep_motion, 1, 1),
	SHELL_CMD(button, NULL, "Deep sleep until button 1 (D5, D6) or reset",
		  cmd_sleep_button),
	SHELL_CMD(nap, NULL, "Power down until significant motion (carried several steps) "
		  "or reset", cmd_sleep_nap),
	SHELL_CMD_ARG(snooze, NULL, "[deg/s | off]  Stay on, but send devices nothing until the "
		      "Cato is moved (turned faster than 10 deg/s)", cmd_sleep_snooze, 1, 1),
	SHELL_SUBCMD_SET_END
);

/*
 * "sleep" alone: whether the Cato is snoozing (firmware 0.18.2). "hid" says
 * so too, but only once a paired device is chosen; MyCato's Sleep button
 * needs it whatever is paired.
 */
static int cmd_sleep(const struct shell *sh, size_t argc, char **argv)
{
	shell_print(sh, "snooze %s", hid_snoozing() ? "on" : "off");
	return 0;
}

SHELL_CMD_ARG_REGISTER(sleep, &sleep_cmds, "Whether the Cato snoozes; or snooze, or power down "
		       "until motion or reset", cmd_sleep, 1, 0);
