/*
 * SPDX-License-Identifier: MIT
 *
 * Button 1: normally the blue button, subject to customization (a Cato may
 * have another button wired here). As the legacy firmware (z_cato) had it,
 * it is wired across D6 (P1.11), which reads it with its pull-up, and D5
 * (P0.05), held low here as its ground (app.overlay). Without a button
 * nothing is pressed.
 *
 * A double press, two short presses close together, puts the Cato to sleep:
 * the light blinks magenta for WARN_MS first, and a press meanwhile calls it
 * off. It then sleeps until the button is pressed again, or the reset button
 * (sleep_until_button()).
 *
 * The pin's interrupt only schedules a read DEBOUNCE_MS later, on the system
 * work queue, where all of this runs: the presses, the warning and the sleep.
 */

#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/init.h>
#include <zephyr/logging/log.h>
#include <zephyr/shell/shell.h>

#include "app.h"

LOG_MODULE_REGISTER(button, LOG_LEVEL_INF);

#define DEBOUNCE_MS   20
#define PRESS_MAX_MS  500  /* a longer press is not part of a double press */
#define DOUBLE_GAP_MS 500  /* from the first press's release to the second's press */
#define WARN_MS       6000

/*
 * The warning: magenta, on and off. With one colour, blink_code()'s pause
 * is the only dark time, so it is the off time too (before firmware 0.18.1
 * 20 ms: nearly steady).
 */
#define WARN_COLOURS  "m"
#define WARN_ON_MS    400
#define WARN_OFF_MS   400
#define WARN_PAUSE_MS WARN_OFF_MS

static const struct gpio_dt_spec button = GPIO_DT_SPEC_GET(DT_PATH(zephyr_user), button1_gpios);
static const struct gpio_dt_spec ground = GPIO_DT_SPEC_GET(DT_PATH(zephyr_user), button1_ground_gpios);

static struct gpio_callback callback;
static bool ready;

/* The system work queue's only. */
static bool down;          /* pressed, as last read */
static bool ignore;        /* this press calls off a warning, or was down at start */
static uint32_t down_ms;   /* when it was pressed */
static bool first;         /* a short press has been, and a second may make it double */
static uint32_t first_up_ms;
static bool warning;       /* the sleep warning is on */
static uint32_t doubles;   /* double presses seen, for "button" */

static void warn_end(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(warn_work, warn_end);

static void warn_end(struct k_work *work)
{
	int err;

	if (!warning) {
		return;
	}
	warning = false;
	LOG_INF("Button 1: sleeping until it is pressed again");
	err = sleep_until_button();
	blink_code_done();
	LOG_ERR("Button 1: could not sleep (err %d)", err);
}

static void pressed(uint32_t now)
{
	/* Someone at the Cato: MyCato may be about to connect (control.c). */
	control_hurry();
	down = true;
	down_ms = now;
	ignore = false;
	if (warning) {
		warning = false;
		ignore = true;
		first = false;
		k_work_cancel_delayable(&warn_work);
		blink_code_done();
		LOG_INF("Button 1: sleep called off");
	}
}

static void released(uint32_t now)
{
	uint32_t held = now - down_ms;

	down = false;
	if (ignore || held > PRESS_MAX_MS) {
		first = false;
		return;
	}
	if (first && down_ms - first_up_ms <= DOUBLE_GAP_MS) {
		first = false;
		doubles++;
		warning = true;
		blink_code(WARN_COLOURS, WARN_ON_MS, WARN_OFF_MS, WARN_PAUSE_MS, false);
		k_work_reschedule(&warn_work, K_MSEC(WARN_MS));
		LOG_INF("Button 1: double press, sleeping in %d s unless pressed",
			WARN_MS / 1000);
		return;
	}
	first = true;
	first_up_ms = now;
}

static void debounced(struct k_work *work)
{
	int level = gpio_pin_get_dt(&button);
	uint32_t now = k_uptime_get_32();

	if (level < 0) {
		return;
	}
	if (level && !down) {
		pressed(now);
	} else if (!level && down) {
		released(now);
	}
}

static K_WORK_DELAYABLE_DEFINE(debounce_work, debounced);

static void on_edge(const struct device *port, struct gpio_callback *cb, uint32_t pins)
{
	k_work_reschedule(&debounce_work, K_MSEC(DEBOUNCE_MS));
}

static int button_init(void)
{
	int err;

	if (!gpio_is_ready_dt(&button) || !gpio_is_ready_dt(&ground)) {
		LOG_ERR("Button 1 pins not ready");
		return 0;
	}
	err = gpio_pin_configure_dt(&ground, GPIO_OUTPUT_INACTIVE);
	if (!err) {
		err = gpio_pin_configure_dt(&button, GPIO_INPUT);
	}
	if (!err) {
		gpio_init_callback(&callback, on_edge, BIT(button.pin));
		err = gpio_add_callback_dt(&button, &callback);
	}
	if (!err) {
		err = gpio_pin_interrupt_configure_dt(&button, GPIO_INT_EDGE_BOTH);
	}
	if (err) {
		LOG_ERR("Button 1 not set up (err %d)", err);
		return 0;
	}
	ready = true;
	/* Held at start (it may have just woken the Cato): not a press. */
	if (gpio_pin_get_dt(&button) == 1) {
		down = true;
		ignore = true;
		down_ms = k_uptime_get_32();
	}
	return 0;
}

SYS_INIT(button_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);

static int cmd_button(const struct shell *sh, size_t argc, char **argv)
{
	int level = ready ? gpio_pin_get_dt(&button) : -ENODEV;

	if (level < 0) {
		shell_error(sh, "Button 1 cannot be read (err %d)", level);
		return level;
	}
	shell_print(sh, "button %s, %u double presses%s", level ? "pressed" : "released", doubles,
		    warning ? ", sleeping soon unless pressed" : "");
	return 0;
}

SHELL_CMD_REGISTER(button, NULL,
		   "Button 1 (normally the blue button; D5, D6): a double press puts the Cato to sleep", cmd_button);
