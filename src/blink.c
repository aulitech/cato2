/*
 * SPDX-License-Identifier: MIT
 *
 * RGB LED blinker with a shell command to change its pattern, kept in the
 * settings storage partition across resets.
 *
 * The pattern is the Cato's colours: 1 to PATTERN_MAX_LEN of red, green,
 * blue, yellow, cyan, magenta and white, each a step of STEP_MS (lit for
 * STEP_ON_MS, then dark, so that a colour twice in a row shows as two
 * blinks), then PAUSE_MS dark before it starts over. MyCato shows them
 * beside the Cato's name, to tell Catos apart. Until firmware 0.16.5 the step
 * time could be changed and the pattern had up to 32 steps, "-" for dark: a
 * pattern stored then is made to fit (blink_settings_set()).
 *
 * While a file transfer is under way the LED shows that instead: see
 * blink_transfer().
 *
 * The configured pattern shows only while the usual identity is advertising
 * (blink_advertising(), from main.c), at half brightness: at those times
 * while MyCato's Admin Link advertises slowly, and FAST_DIVISOR times
 * as fast while it advertises fast (blink_admin_fast(), from control.c:
 * 2 minutes after start-up, after MyCato connects, and after any connection
 * ends). While it is not
 * (four devices connected), four blue blinks of rising brightness repeat.
 * Above both come key setup (blink_code(), from control.c: colours chosen
 * for it at random, the same steps at full brightness, until they are
 * entered or the Cato is shaken; then green), the warning before button 1's
 * sleep (blink_code() too, from button.c: magenta), an upgrade being uploaded
 * over Bluetooth (fast red, from MCUmgr's upload events) and a file
 * transfer, at full brightness. MCUboot pulses it yellow itself while it
 * swaps images (mcuboot_hooks/swap_led.c).
 *
 * While a device is connected (its link encrypted: blink_connected(), from
 * main.c), all of it is at a quarter of full brightness at most; while the Cato
 * snoozes (hid.c), at a tenth at most. The four blue blinks are scaled to
 * that, so they still rise. Key setup alone is always at full brightness: its
 * colours have to be read off the light. For the same reason nothing that
 * happens meanwhile, such as a device connecting, starts them over
 * (beneath_changed()).
 *
 * Half brightness is the PWM's (PWM1, which nothing else uses): each LED
 * low for half of a 1 ms period. The PWM keeps the 16 MHz clock running, so
 * it runs only while a dimmed step is lit; everything else is plain GPIO.
 */

#include <string.h>

#include <zephyr/init.h>
#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/random/random.h>
#include <zephyr/mgmt/mcumgr/mgmt/callbacks.h>
#include <hal/nrf_gpio.h>
#include <hal/nrf_pwm.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>

#include "app.h"

LOG_MODULE_REGISTER(blink, LOG_LEVEL_INF);

/* blink_code()'s times. */
#define RATE_MIN_MS     20
#define RATE_MAX_MS     60000

/* The pattern: each step lit STEP_ON_MS of STEP_MS, and PAUSE_MS dark after the last. */
#define STEP_MS    1000
#define STEP_ON_MS 800
#define PAUSE_MS   2000

#define PATTERN_MIN_LEN 1
/* PATTERN_MAX_LEN is in app.h: control.c checks the colours entered. */
#define PATTERN_DEFAULT "rgb"
/* The colours of a random pattern (blink_pattern_random()), and how many. */
#define RANDOM_COLOURS "rgbycmw"
#define RANDOM_LEN     4
#define PATTERN_HELP \
	"r g b = red green blue, y c m = yellow cyan magenta, w = white"
/* Longer than any pattern: blink_code()'s, and those stored before firmware 0.16.5. */
#define CODE_MAX_LEN 32

/*
 * During a file transfer: one step for every TRANSFER_STEP_BYTES, so the
 * colour changes as fast as the transfer goes, once a second at 3 kB/s. A
 * transfer that says nothing for TRANSFER_QUIET_MS is taken to be over, in
 * case its end is never reported.
 */
#define TRANSFER_PATTERN    "bwcw"
#define TRANSFER_STEP_BYTES (3 * 1024)
#define TRANSFER_QUIET_MS   6000

/*
 * The configured pattern while the Admin Link advertises fast: steps and
 * pause this many times shorter (firmware 0.16.3 and 0.16.4: 4).
 */
#define FAST_DIVISOR 2

/* The configured pattern while advertising: half brightness (above). */
#define DIM_PWM   NRF_PWM1
#define DIM_TOP   1000 /* 1 MHz / 1000: a 1 ms period, no flicker */
#define DIM_LEVEL 500  /* lit for half of it */

/*
 * Not advertising (four devices connected, none more can be): four blue
 * blinks at a quarter, half, three quarters and full brightness, each
 * FULL_ON_MS with FULL_OFF_MS between, then FULL_REST_MS dark.
 */
static const uint16_t full_levels[] = { DIM_TOP / 4, DIM_TOP / 2, DIM_TOP * 3 / 4, DIM_TOP };

/* The brightest anything shows while a device is connected, and while snoozing. */
#define CONNECTED_LEVEL (DIM_TOP / 4)
#define SNOOZE_LEVEL    (DIM_TOP / 10)
#define FULL_ON_MS   300
#define FULL_OFF_MS  100
#define FULL_REST_MS 500

/*
 * While an upgrade is uploaded: red, UPGRADE_MS on and UPGRADE_MS off. An
 * upload that says nothing for UPGRADE_QUIET_MS is taken to be over.
 */
#define UPGRADE_MS       100
#define UPGRADE_QUIET_MS 3000

#define RED   BIT(0)
#define GREEN BIT(1)
#define BLUE  BIT(2)

/* Indexed by the bits above. */
static const struct gpio_dt_spec leds[] = {
	GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios),
	GPIO_DT_SPEC_GET(DT_ALIAS(led1), gpios),
	GPIO_DT_SPEC_GET(DT_ALIAS(led2), gpios),
};

static K_MUTEX_DEFINE(lock);
static K_SEM_DEFINE(changed, 0, 1);
static char pattern[PATTERN_MAX_LEN + 1] = PATTERN_DEFAULT;
/* Guarded by the lock: blink_connected(). */
static bool connected;

/* Guarded by the lock, like the one above. */
static char code[CODE_MAX_LEN + 1]; /* blink_code(): shown instead, while set */
static bool code_bright; /* it is at full brightness, whatever is connected */
static uint32_t code_on_ms;
static uint32_t code_off_ms;
static uint32_t code_pause_ms;
static bool advertising; /* the usual identity is (main.c) */
static bool admin_fast; /* the Admin Link advertises fast (control.c) */
static bool upgrade_on;
static int64_t upgrade_seen_ms;
static bool draining;
static bool transfer_on;
static uint32_t transfer_step;
static int64_t transfer_seen_ms;

/* LEDs lit for one pattern character, or -1 if the character is not valid. */
static int step_leds(char c)
{
	switch (c) {
	case 'r': return RED;
	case 'g': return GREEN;
	case 'b': return BLUE;
	case 'y': return RED | GREEN;
	case 'c': return GREEN | BLUE;
	case 'm': return RED | BLUE;
	case 'w': return RED | GREEN | BLUE;
	case '-': return 0;
	default:  return -1;
	}
}

static bool rate_valid(uint32_t ms)
{
	return ms >= RATE_MIN_MS && ms <= RATE_MAX_MS;
}

/* Colours only (no "-"), min_len to max_len of them. */
static bool colours_valid(const char *p, size_t min_len, size_t max_len)
{
	size_t len = strlen(p);

	if (len < min_len || len > max_len) {
		return false;
	}
	for (size_t i = 0; i < len; i++) {
		if (step_leds(p[i]) <= 0) {
			return false;
		}
	}
	return true;
}

static bool pattern_valid(const char *p)
{
	return colours_valid(p, PATTERN_MIN_LEN, PATTERN_MAX_LEN);
}

/*
 * With the lock held: what shows beneath blink_code()'s colours has changed.
 * It is shown at once, or, while they show, once they are done
 * (blink_code_done()): giving changed would start them over, and whoever is
 * reading them off the light would see some of them twice.
 */
static void beneath_changed(void)
{
	if (!code[0]) {
		k_sem_give(&changed);
	}
}

static void apply_pattern(const char *p)
{
	k_mutex_lock(&lock, K_FOREVER);
	strcpy(pattern, p);
	beneath_changed();
	k_mutex_unlock(&lock);
}

/* Called when main() loads settings, for each stored "blink/..." value. */
static int blink_settings_set(const char *name, size_t len, settings_read_cb read_cb,
			      void *cb_arg)
{
	ssize_t rc;

	if (settings_name_steq(name, "rate", NULL)) {
		/* Firmware before 0.16.5's step time: the steps are STEP_MS now. */
		return 0;
	}

	if (settings_name_steq(name, "pattern", NULL)) {
		char buf[CODE_MAX_LEN + 1] = { 0 };
		size_t n = 0;

		if (len > CODE_MAX_LEN) {
			return -EINVAL;
		}
		rc = read_cb(cb_arg, buf, len);
		if (rc < 0) {
			return rc;
		}
		/*
		 * One stored before firmware 0.16.5 may have dark steps ("-")
		 * and be longer: its colours are kept, the first PATTERN_MAX_LEN
		 * of them. Too few left: the default. Saved again the next time
		 * the pattern is changed.
		 */
		for (size_t i = 0; buf[i] && n < PATTERN_MAX_LEN; i++) {
			if (step_leds(buf[i]) > 0) {
				buf[n++] = buf[i];
			}
		}
		buf[n] = '\0';
		if (pattern_valid(buf)) {
			apply_pattern(buf);
		}
		return 0;
	}

	return -ENOENT;
}

SETTINGS_STATIC_HANDLER_DEFINE(blink, "blink", NULL, blink_settings_set, NULL, NULL);

/* ---------------------------------------------------- half brightness --- */

#define LED_PIN(alias)                                                                  \
	NRF_GPIO_PIN_MAP(DT_PROP(DT_GPIO_CTLR(DT_ALIAS(alias), gpios), port),          \
			 DT_GPIO_PIN(DT_ALIAS(alias), gpios))

/* Indexed as leds[]. */
static const uint32_t led_pins[] = { LED_PIN(led0), LED_PIN(led1), LED_PIN(led2) };

/*
 * One value per channel, read by the PWM every period, so a change shows at
 * once. The LEDs light while their pin is low: with the polarity bit clear
 * the output is low until the counter reaches the value.
 */
static uint16_t dim_values[NRF_PWM_CHANNEL_COUNT];
static bool dim_running; /* the blink thread's */

static void dim_on(int lit, uint16_t level)
{
	ARRAY_FOR_EACH(led_pins, i) {
		dim_values[i] = (lit & BIT(i)) ? level : 0;
	}
	if (dim_running) {
		return;
	}
	uint32_t pins[NRF_PWM_CHANNEL_COUNT] = {
		led_pins[0], led_pins[1], led_pins[2], NRF_PWM_PIN_NOT_CONNECTED,
	};

	/* The GPIOs dark beneath: what shows once the PWM lets go. */
	ARRAY_FOR_EACH(leds, i) {
		gpio_pin_set_dt(&leds[i], 0);
	}
	nrf_pwm_pins_set(DIM_PWM, pins);
	nrf_pwm_enable(DIM_PWM);
	nrf_pwm_configure(DIM_PWM, NRF_PWM_CLK_1MHz, NRF_PWM_MODE_UP, DIM_TOP);
	nrf_pwm_decoder_set(DIM_PWM, NRF_PWM_LOAD_INDIVIDUAL, NRF_PWM_STEP_AUTO);
	for (uint8_t seq = 0; seq < 2; seq++) {
		nrf_pwm_seq_ptr_set(DIM_PWM, seq, dim_values);
		nrf_pwm_seq_cnt_set(DIM_PWM, seq, ARRAY_SIZE(dim_values));
		nrf_pwm_seq_refresh_set(DIM_PWM, seq, 0);
		nrf_pwm_seq_end_delay_set(DIM_PWM, seq, 0);
	}
	/* Both sequences, then again: until stopped. */
	nrf_pwm_loop_set(DIM_PWM, 1);
	nrf_pwm_shorts_set(DIM_PWM, NRF_PWM_SHORT_LOOPSDONE_SEQSTART0_MASK);
	nrf_pwm_task_trigger(DIM_PWM, NRF_PWM_TASK_SEQSTART0);
	dim_running = true;
}

/* force: whatever dim_running says (blink_stop(), the thread stopped anywhere). */
static void dim_off(bool force)
{
	uint32_t none[NRF_PWM_CHANNEL_COUNT] = {
		NRF_PWM_PIN_NOT_CONNECTED, NRF_PWM_PIN_NOT_CONNECTED,
		NRF_PWM_PIN_NOT_CONNECTED, NRF_PWM_PIN_NOT_CONNECTED,
	};

	if (!dim_running && !force) {
		return;
	}
	nrf_pwm_shorts_set(DIM_PWM, 0);
	nrf_pwm_event_clear(DIM_PWM, NRF_PWM_EVENT_STOPPED);
	nrf_pwm_task_trigger(DIM_PWM, NRF_PWM_TASK_STOP);
	/* At the end of the current period: a millisecond at most. */
	for (int i = 0; i < 20 && !nrf_pwm_event_check(DIM_PWM, NRF_PWM_EVENT_STOPPED); i++) {
		k_busy_wait(100);
	}
	nrf_pwm_disable(DIM_PWM);
	nrf_pwm_pins_set(DIM_PWM, none);
	dim_running = false;
}

/* The LEDs in lit, at level out of DIM_TOP (DIM_TOP: full, by GPIO); all dark for 0. */
static void show(int lit, uint16_t level)
{
	if (lit && level < DIM_TOP) {
		dim_on(lit, level);
		return;
	}
	dim_off(false);
	ARRAY_FOR_EACH(leds, i) {
		gpio_pin_set_dt(&leds[i], (lit & BIT(i)) != 0);
	}
}

/* The pattern's times, as fast as the Admin Link advertises (lock held). */
static uint32_t paced(uint32_t ms)
{
	return admin_fast ? ms / FAST_DIVISOR : ms;
}

/*
 * Step step of the pattern, in pattern[]'s colours: the LEDs lit (*lit) and
 * for how long (the return), with times divided by divisor. Even steps lit,
 * odd steps dark, the last dark step the pause. Starts over at 0 (*step).
 */
static uint32_t pattern_step(size_t *step, int *lit, uint32_t divisor)
{
	size_t n = strlen(pattern);

	if (*step >= 2 * n) {
		*step = 0;
	}
	*lit = *step % 2 ? 0 : step_leds(pattern[*step / 2]);
	return (*step % 2 == 0 ? STEP_ON_MS
		: *step == 2 * n - 1 ? PAUSE_MS : STEP_MS - STEP_ON_MS) / divisor;
}

static void blink_thread(void *p1, void *p2, void *p3)
{
	size_t step = 0;

	ARRAY_FOR_EACH(leds, i) {
		if (gpio_is_ready_dt(&leds[i])) {
			gpio_pin_configure_dt(&leds[i], GPIO_OUTPUT_INACTIVE);
		}
	}

	while (1) {
		int64_t quiet_ms;
		uint32_t ms;
		uint16_t level = DIM_TOP;
		uint16_t most;
		int lit;

		k_mutex_lock(&lock, K_FOREVER);
		/* The snooze read here, not passed in: its latest state, whatever the order of changes. */
		most = hid_snoozing() ? SNOOZE_LEVEL : connected ? CONNECTED_LEVEL : DIM_TOP;
		if (upgrade_on && k_uptime_get() - upgrade_seen_ms >= UPGRADE_QUIET_MS) {
			/* Its end was never reported. */
			upgrade_on = false;
		}
		quiet_ms = k_uptime_get() - transfer_seen_ms;
		if (transfer_on && quiet_ms >= TRANSFER_QUIET_MS) {
			/* Its end was never reported. Colours over it carry on (beneath_changed()). */
			transfer_on = false;
			if (!code[0]) {
				step = 0;
			}
		}
		if (code[0]) {
			/*
			 * Colours to compare with MyCato's (control.c), before all
			 * else: even steps lit, odd steps dark, the last dark step
			 * the pause.
			 */
			size_t n = strlen(code);

			if (step >= 2 * n) {
				step = 0;
			}
			lit = step % 2 ? 0 : step_leds(code[step / 2]);
			ms = step % 2 == 0 ? code_on_ms : step == 2 * n - 1 ? code_pause_ms : code_off_ms;
			if (code_bright) {
				most = DIM_TOP;
			}
		} else if (upgrade_on) {
			/* Fast red: on at even steps, off at odd. */
			lit = step % 2 ? 0 : RED;
			ms = UPGRADE_MS;
		} else if (transfer_on) {
			/* Until the transfer moves on, ends or goes quiet. */
			lit = step_leds(TRANSFER_PATTERN[transfer_step %
							 (sizeof(TRANSFER_PATTERN) - 1)]);
			ms = TRANSFER_QUIET_MS - quiet_ms;
		} else if (IS_ENABLED(CONFIG_APP_BATTERY_TEST) && draining) {
			/* The battery being emptied (drain.c): all there is, until it ends. */
			lit = RED | GREEN | BLUE;
			most = DIM_TOP;
			ms = RATE_MAX_MS;
		} else if (advertising) {
			ms = pattern_step(&step, &lit, admin_fast ? FAST_DIVISOR : 1);
			level = DIM_LEVEL;
		} else {
			/*
			 * Not advertising, so no device can connect (four are):
			 * four blue blinks, each brighter, then a rest.
			 */
			size_t n = ARRAY_SIZE(full_levels);

			if (step >= 2 * n) {
				step = 0;
			}
			lit = step % 2 ? 0 : BLUE;
			level = step % 2 ? 0 : full_levels[step / 2];
			/* Still rising, up to the most. */
			level = level * most / DIM_TOP;
			ms = step % 2 == 0 ? FULL_ON_MS : step == 2 * n - 1 ? FULL_REST_MS : FULL_OFF_MS;
		}
		k_mutex_unlock(&lock);

		level = MIN(level, most);

		show(lit, level);

		step++;
		if (k_sem_take(&changed, K_MSEC(ms)) == 0) {
			/*
			 * Other colours, or what shows beneath them has changed
			 * (beneath_changed()): what shows now starts over.
			 */
			step = 0;
		}
	}
}

K_THREAD_DEFINE(blink_tid, 2048, blink_thread, NULL, NULL, NULL,
		K_LOWEST_APPLICATION_THREAD_PRIO, 0, 0);

void blink_code(const char *colours, uint32_t on_ms, uint32_t off_ms, uint32_t pause_ms,
		bool bright)
{
	if (!colours_valid(colours, 1, CODE_MAX_LEN) || !rate_valid(on_ms) ||
	    !rate_valid(off_ms) || !rate_valid(pause_ms)) {
		return;
	}
	k_mutex_lock(&lock, K_FOREVER);
	strcpy(code, colours);
	code_on_ms = on_ms;
	code_off_ms = off_ms;
	code_pause_ms = pause_ms;
	code_bright = bright;
	k_mutex_unlock(&lock);
	k_sem_give(&changed);
}

void blink_code_done(void)
{
	bool was;

	k_mutex_lock(&lock, K_FOREVER);
	was = code[0] != '\0';
	code[0] = '\0';
	k_mutex_unlock(&lock);
	if (was) {
		k_sem_give(&changed);
	}
}

void blink_transfer(uint32_t bytes)
{
	k_mutex_lock(&lock, K_FOREVER);
	transfer_on = true;
	transfer_step = bytes / TRANSFER_STEP_BYTES;
	transfer_seen_ms = k_uptime_get();
	beneath_changed();
	k_mutex_unlock(&lock);
}

void blink_transfer_done(void)
{
	k_mutex_lock(&lock, K_FOREVER);
	if (transfer_on) {
		transfer_on = false;
		beneath_changed();
	}
	k_mutex_unlock(&lock);
}

void blink_drain(bool on)
{
	k_mutex_lock(&lock, K_FOREVER);
	draining = on;
	beneath_changed();
	k_mutex_unlock(&lock);
}

void blink_advertising(bool on)
{
	k_mutex_lock(&lock, K_FOREVER);
	if (advertising != on) {
		advertising = on;
		beneath_changed();
	}
	k_mutex_unlock(&lock);
}

int blink_pattern_random(void)
{
	char p[RANDOM_LEN + 1];
	size_t n = 0;

	BUILD_ASSERT(RANDOM_LEN >= PATTERN_MIN_LEN && RANDOM_LEN <= PATTERN_MAX_LEN);
	while (n < RANDOM_LEN) {
		uint8_t byte;
		int err = sys_csrand_get(&byte, sizeof(byte));

		if (err) {
			return err;
		}
		/* Below the largest multiple of 7 only: each colour as likely. */
		if (byte < 256 - 256 % (sizeof(RANDOM_COLOURS) - 1)) {
			p[n++] = RANDOM_COLOURS[byte % (sizeof(RANDOM_COLOURS) - 1)];
		}
	}
	p[n] = '\0';
	apply_pattern(p);
	LOG_INF("Blink pattern chosen at random: %s", p);
	return settings_save_one("blink/pattern", p, strlen(p));
}

void blink_connected(bool on)
{
	k_mutex_lock(&lock, K_FOREVER);
	if (connected != on) {
		connected = on;
		beneath_changed();
	}
	k_mutex_unlock(&lock);
}

void blink_snooze_changed(void)
{
	/* Shown from the next step; this makes it now. */
	k_mutex_lock(&lock, K_FOREVER);
	beneath_changed();
	k_mutex_unlock(&lock);
}

void blink_admin_fast(bool fast)
{
	k_mutex_lock(&lock, K_FOREVER);
	if (admin_fast != fast) {
		admin_fast = fast;
		beneath_changed();
	}
	k_mutex_unlock(&lock);
}

/* MCUmgr's upload of an image (CONFIG_MCUMGR_GRP_IMG_STATUS_HOOKS). */
static enum mgmt_cb_return on_upgrade(uint32_t event, enum mgmt_cb_return prev_status,
				      int32_t *rc, uint16_t *group, bool *abort_more,
				      void *data, size_t data_size)
{
	bool on = event == MGMT_EVT_OP_IMG_MGMT_DFU_STARTED ||
		  event == MGMT_EVT_OP_IMG_MGMT_DFU_CHUNK ||
		  event == MGMT_EVT_OP_IMG_MGMT_DFU_CHUNK_WRITE_COMPLETE;
	bool off = event == MGMT_EVT_OP_IMG_MGMT_DFU_STOPPED ||
		   event == MGMT_EVT_OP_IMG_MGMT_DFU_PENDING;

	if (!on && !off) {
		return MGMT_CB_OK;
	}
	k_mutex_lock(&lock, K_FOREVER);
	upgrade_seen_ms = k_uptime_get();
	if (upgrade_on != on) {
		upgrade_on = on;
		beneath_changed();
	}
	k_mutex_unlock(&lock);
	return MGMT_CB_OK;
}

static struct mgmt_callback upgrade_callback = {
	.callback = on_upgrade,
	.event_id = MGMT_EVT_OP_IMG_MGMT_ALL,
};

static int upgrade_init(void)
{
	mgmt_callback_register(&upgrade_callback);
	return 0;
}

SYS_INIT(upgrade_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);

void blink_stop(void)
{
	k_thread_suspend(blink_tid);
	dim_off(true);

	ARRAY_FOR_EACH(leds, i) {
		gpio_pin_set_dt(&leds[i], 0);
	}
}

static int cmd_blink(const struct shell *sh, size_t argc, char **argv)
{
	char shown[sizeof(pattern)];
	bool fast;
	uint32_t step_ms;
	uint32_t pause_ms;

	/* Printed without the lock: the shell may wait for room, and the sensor thread uses it. */
	k_mutex_lock(&lock, K_FOREVER);
	strcpy(shown, pattern);
	fast = admin_fast;
	step_ms = paced(STEP_MS);
	pause_ms = paced(PAUSE_MS);
	k_mutex_unlock(&lock);
	/* The step time as firmware before 0.16.5 said it: MyCato reads this line. */
	shell_print(sh, "rate %u ms, pattern %s", STEP_MS, shown);
	shell_print(sh, "Admin Link advertising %s: steps of %u ms, %u ms dark after the last",
		    fast ? "fast" : "slow", step_ms, pause_ms);

	return 0;
}

static int cmd_blink_pattern(const struct shell *sh, size_t argc, char **argv)
{
	int err;

	if (!pattern_valid(argv[1])) {
		shell_error(sh, "Pattern must be %d to %d of: %s", PATTERN_MIN_LEN, PATTERN_MAX_LEN,
			    PATTERN_HELP);
		return -EINVAL;
	}

	apply_pattern(argv[1]);

	control_changed(CHANGED_BLINK);
	err = settings_save_one("blink/pattern", argv[1], strlen(argv[1]));
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
		return err;
	}

	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(blink_cmds,
	SHELL_CMD_ARG(pattern, NULL, "<colours>  1 to 6, one character each: " PATTERN_HELP,
		      cmd_blink_pattern, 2, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(blink, &blink_cmds, "Show or change the LED blink pattern",
		   cmd_blink);
