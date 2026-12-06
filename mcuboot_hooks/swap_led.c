/*
 * SPDX-License-Identifier: MIT
 *
 * The LED pulses yellow while MCUboot swaps images (an upgrade being
 * installed, or a failed one put back), about 40 s with nothing else to show
 * the board is alive. Yellow is the red and green LEDs together.
 *
 * MCUboot is built with no GPIO or PWM drivers, no clock and no threads, and
 * is busy with flash all through the swap, so the pulse is left to the PWM
 * peripheral: it plays a rise and fall of brightness from RAM over and over by
 * itself. It is stopped, and the pins handed back, before the firmware starts
 * (or MCUboot gives up), which then drives the LEDs as GPIOs (blink.c).
 */

#include <stdbool.h>
#include <stdint.h>

#include <zephyr/devicetree.h>
#include <zephyr/sys/util.h>
#include <hal/nrf_gpio.h>
#include <hal/nrf_pwm.h>
#include <bootutil/mcuboot_status.h>

#define LED_PIN(alias)                                                                  \
	NRF_GPIO_PIN_MAP(DT_PROP(DT_GPIO_CTLR(DT_ALIAS(alias), gpios), port),          \
			 DT_GPIO_PIN(DT_ALIAS(alias), gpios))

#define RED   LED_PIN(led0)
#define GREEN LED_PIN(led1)

#define TOP   1000 /* 125 kHz / 1000: a period of 8 ms */
#define STEPS 50   /* each way: 100 values, each two periods, 1.6 s a pulse */

/*
 * One value for both channels (common load). The LEDs light when their pin is
 * low: with the polarity bit clear the output is low until the counter
 * reaches the value, so the value is how long they are lit, out of TOP.
 */
static uint16_t ramp[2 * STEPS];
static bool running;

static void pulse_start(void)
{
	uint32_t pins[NRF_PWM_CHANNEL_COUNT] = {
		RED, GREEN, NRF_PWM_PIN_NOT_CONNECTED, NRF_PWM_PIN_NOT_CONNECTED,
	};

	/* Brightness as the eye has it: the square of the step. */
	for (int i = 0; i < STEPS; i++) {
		uint16_t value = (uint16_t)((uint32_t)i * i * TOP / ((STEPS - 1) * (STEPS - 1)));

		ramp[i] = value;
		ramp[2 * STEPS - 1 - i] = value;
	}

	/* Dark until the PWM takes the pins. */
	nrf_gpio_pin_set(RED);
	nrf_gpio_pin_set(GREEN);
	nrf_gpio_cfg_output(RED);
	nrf_gpio_cfg_output(GREEN);

	nrf_pwm_pins_set(NRF_PWM0, pins);
	nrf_pwm_enable(NRF_PWM0);
	nrf_pwm_configure(NRF_PWM0, NRF_PWM_CLK_125kHz, NRF_PWM_MODE_UP, TOP);
	nrf_pwm_decoder_set(NRF_PWM0, NRF_PWM_LOAD_COMMON, NRF_PWM_STEP_AUTO);
	for (uint8_t seq = 0; seq < 2; seq++) {
		nrf_pwm_seq_ptr_set(NRF_PWM0, seq, ramp);
		nrf_pwm_seq_cnt_set(NRF_PWM0, seq, ARRAY_SIZE(ramp));
		nrf_pwm_seq_refresh_set(NRF_PWM0, seq, 1);
		nrf_pwm_seq_end_delay_set(NRF_PWM0, seq, 0);
	}
	/* Both sequences once, then from the start again: for ever. */
	nrf_pwm_loop_set(NRF_PWM0, 1);
	nrf_pwm_shorts_set(NRF_PWM0, NRF_PWM_SHORT_LOOPSDONE_SEQSTART0_MASK);
	nrf_pwm_task_trigger(NRF_PWM0, NRF_PWM_TASK_SEQSTART0);
	running = true;
}

static void pulse_stop(void)
{
	uint32_t none[NRF_PWM_CHANNEL_COUNT] = {
		NRF_PWM_PIN_NOT_CONNECTED, NRF_PWM_PIN_NOT_CONNECTED,
		NRF_PWM_PIN_NOT_CONNECTED, NRF_PWM_PIN_NOT_CONNECTED,
	};

	if (!running) {
		return;
	}
	nrf_pwm_shorts_set(NRF_PWM0, 0);
	nrf_pwm_event_clear(NRF_PWM0, NRF_PWM_EVENT_STOPPED);
	nrf_pwm_task_trigger(NRF_PWM0, NRF_PWM_TASK_STOP);
	while (!nrf_pwm_event_check(NRF_PWM0, NRF_PWM_EVENT_STOPPED)) {
	}
	nrf_pwm_disable(NRF_PWM0);
	nrf_pwm_pins_set(NRF_PWM0, none);
	/* Dark, for the firmware to take over. */
	nrf_gpio_pin_set(RED);
	nrf_gpio_pin_set(GREEN);
	running = false;
}

void mcuboot_status_change(mcuboot_status_type_t status)
{
	switch (status) {
	case MCUBOOT_STATUS_UPGRADING:
		pulse_start();
		break;
	case MCUBOOT_STATUS_BOOTABLE_IMAGE_FOUND:
	case MCUBOOT_STATUS_NO_BOOTABLE_IMAGE_FOUND:
	case MCUBOOT_STATUS_BOOT_FAILED:
		pulse_stop();
		break;
	default:
		break;
	}
}
