/*
 * SPDX-License-Identifier: MIT
 *
 * LSM6DS3TR-C accelerometer/gyroscope, driven directly over I2C so that every
 * register is reachable from the shell.
 *
 * The chip's registers are the only copy of the configuration: status and
 * readings are decoded from what the chip currently holds, so raw register
 * writes and the named commands can be mixed freely. "imu save" stores the
 * configuration registers in settings; they are applied again at boot.
 *
 * On top of whatever configuration is applied, the chip's 6D orientation
 * detection is kept on: it tells which of the six axis directions points up
 * (within 30 degrees), and raises INT1 when that changes. The position is
 * read then, and only then, is what imu_6d_face() gives (see app.h), and is
 * passed on at once with hid_6d_changed().
 *
 * While hid.c streams the readings, the chip keeps every one in its FIFO and
 * raises INT1 as each is ready (firmware 0.20.1; before, they were polled).
 * See "FIFO", below.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/i2c.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/byteorder.h>

#include "app.h"

LOG_MODULE_REGISTER(imu, LOG_LEVEL_INF);

#define IMU_NODE DT_NODELABEL(lsm6ds3tr_c)

#define REG_WHO_AM_I    0x0f
#define REG_CTRL1_XL    0x10
#define REG_CTRL2_G     0x11
#define REG_CTRL3_C     0x12
#define REG_CTRL6_C     0x15
#define REG_CTRL7_G     0x16
#define REG_WAKE_UP_SRC 0x1b
#define REG_TAP_SRC     0x1c
#define REG_D6D_SRC     0x1d
#define REG_OUT_TEMP_L  0x20
#define REG_OUTX_L_G    0x22
#define REG_OUTX_L_XL   0x28
#define REG_TAP_CFG     0x58
#define REG_TAP_THS_6D  0x59
#define REG_INT_DUR2    0x5a
#define REG_WAKE_UP_THS 0x5b
#define REG_WAKE_UP_DUR 0x5c
#define REG_MD1_CFG     0x5e
#define REG_INT1_CTRL   0x0d
#define REG_CTRL10_C    0x19
#define REG_STEP_COUNTER_L 0x4b
#define REG_FUNC_SRC1   0x53
#define REG_FREE_FALL   0x5d
#define REG_FIFO_CTRL1  0x06
#define REG_FIFO_CTRL2  0x07
#define REG_FIFO_CTRL3  0x08
#define REG_FIFO_CTRL4  0x09
#define REG_FIFO_CTRL5  0x0a
#define REG_FIFO_STATUS1 0x3a
#define REG_FIFO_DATA_OUT_L 0x3e
#define REG_LAST        0x7f

#define WHO_AM_I_VALUE 0x6a

#define CTRL_ODR_SHIFT 4
#define CTRL_FS_SHIFT  2
#define CTRL_FS_MASK   (0x3 << CTRL_FS_SHIFT)
#define CTRL2_FS_125   BIT(1)

#define CTRL3_BOOT     BIT(7)
#define CTRL3_BDU      BIT(6)
#define CTRL3_IF_INC   BIT(2)
#define CTRL3_SW_RESET BIT(0)

#define CTRL6_XL_LOW_POWER BIT(4)
#define CTRL7_G_LOW_POWER  BIT(7)

#define TAP_CFG_INT_EN    BIT(7)
#define TAP_CFG_LATCH     BIT(0)
#define MD1_CFG_INT1_WU   BIT(5)
#define MD1_CFG_INT1_SINGLE_TAP BIT(6)

/* Taps (tap.c): on every axis, single taps only, on INT1 with the 6D position. */
#define TAP_CFG_XYZ_EN       (BIT(3) | BIT(2) | BIT(1))
#define TAP_THS_MASK         0x1f
#define WAKE_UP_THS_DOUBLE   BIT(7) /* the chip's own double taps too: never (tap.c counts them) */
#define TAP_SRC_SINGLE       BIT(5)
#define TAP_SRC_NEGATIVE     BIT(3)
#define TAP_SRC_X            BIT(2)
#define TAP_SRC_Y            BIT(1)
#define TAP_SRC_Z            BIT(0)
/*
 * At 416 Hz, as tap detection is made for: SHOCK 2 (16/ODR, 38 ms) for the
 * tap to rise and fall, QUIET 1 (4/ODR, 10 ms) of stillness after it.
 */
#define TAP_ODR              6 /* the ODR field for 416 Hz */
#define TAP_INT_DUR2         ((1 << 2) | 2)
#define MD1_CFG_INT1_6D   BIT(2)

/*
 * The chip's own gestures (imu_gestures_set()): free fall (below the level
 * tuned, for the time tuned, in steps of 1/ODR), and the embedded functions:
 * tilt (35 degrees from where it was), significant motion (as many steps as
 * tuned), and the step counter. See imu_gestures_tune().
 */
#define WAKE_UP_SRC_FF        BIT(5)
#define FREE_FALL_DUR_SHIFT   3
#define FREE_FALL_DUR_MAX     63
#define WAKE_UP_DUR_FF_DUR5   BIT(7)
#define MD1_CFG_INT1_TILT     BIT(1)
#define MD1_CFG_INT1_FF       BIT(4)
#define MD1_CFG_GESTURES      (MD1_CFG_INT1_TILT | MD1_CFG_INT1_FF)
#define INT1_CTRL_SIGN_MOT    BIT(6)
#define INT1_CTRL_STEP        BIT(7)
#define INT1_CTRL_GESTURES    (INT1_CTRL_SIGN_MOT | INT1_CTRL_STEP)
#define CTRL10_SIGN_MOTION_EN BIT(0)
#define CTRL10_PEDO_RST_STEP  BIT(1)
#define CTRL10_FUNC_EN        BIT(2)
#define CTRL10_TILT_EN        BIT(3)
#define CTRL10_PEDO_EN        BIT(4)
#define CTRL10_GESTURES       (CTRL10_SIGN_MOTION_EN | CTRL10_FUNC_EN | CTRL10_TILT_EN | \
			       CTRL10_PEDO_EN)
/*
 * How many steps make a significant motion (SM_THS), and how many in a row the
 * chip leaves uncounted at first (PEDO_DEB_REG: the next brings them all), both
 * 6 as it comes. In a bank of registers of their own, at the addresses of the
 * usual ones, and which a software reset leaves as they are.
 */
#define REG_FUNC_CFG_ACCESS   0x01
#define FUNC_CFG_BANK_A       BIT(7)
#define BANK_A_SM_THS         0x13 /* PEDO_DEB_REG comes next */
#define PEDO_DEB_STEP_MAX     6    /* as it comes */
#define PEDO_DEB_TIME         (13 << 3) /* 1.04 s without a step, and it starts anew: as it comes */
#define FUNC_SRC1_STEP        BIT(4)
#define FUNC_SRC1_TILT        BIT(5)
#define FUNC_SRC1_SIGN_MOTION BIT(6)

/* The FIFO (see "FIFO", below). */
#define FIFO_MODE_BYPASS      0 /* off, and emptied */
#define FIFO_MODE_CONTINUOUS  6 /* the newest readings kept, the oldest let go when full */
#define FIFO_ODR_SHIFT        3
#define FIFO_ODR_MAX          4 /* the ODR field for 104 Hz */
#define FIFO_CTRL3_EVERY_ONE  ((1 << 3) | 1) /* gyroscope and accelerometer, no decimation */
#define FIFO_STATUS2_DIFF     0x07
#define FIFO_STATUS2_OVER_RUN BIT(6)
#define FIFO_STATUS4_PATTERN  0x03
#define FIFO_SET_WORDS        6 /* one reading: gyroscope x, y, z, then accelerometer x, y, z */
#define FIFO_SET_BYTES        (2 * FIFO_SET_WORDS)
#define INT1_CTRL_FTH         BIT(3)
/* Data-ready, boot and FIFO signals: never INT1's but for streaming's FIFO threshold. */
#define INT1_CTRL_DATA        0x3f

/* 6D: an axis counts as pointing up within 30 degrees of vertical. */
#define TAP_THS_6D_SIXD_MASK (0x3 << 5)
#define TAP_THS_6D_SIXD_60   (0x2 << 5)
#define D6D_SRC_POSITION     0x3f /* ZH ZL YH YL XH XL */
/* Read again this long after a failed read of the position. */
#define D6D_RETRY_MS 100
/*
 * The first read, this long after detection is turned on: the chip finds the
 * position from a few samples, and interrupts only when it changes, not for
 * the first one found.
 */
#define D6D_SETTLE_MS 250

/* Used when nothing has been saved: both sensors at 104 Hz, +-2 g, +-250 dps. */
#define DEFAULT_CTRL1_XL (4 << CTRL_ODR_SHIFT)
#define DEFAULT_CTRL2_G  (4 << CTRL_ODR_SHIFT)
#define DEFAULT_CTRL3_C  (CTRL3_BDU | CTRL3_IF_INC)

/*
 * Waking from System OFF, low-power accelerometer, +-2 g: 12.5 Hz for motion
 * ("sleep motion", firmware 0.16.2; 26 Hz until then), which halves the
 * samples; 26 Hz for significant motion, the least its pedometer runs at.
 */
#define MOTION_CTRL1_XL (1 << CTRL_ODR_SHIFT)
#define WAKE_CTRL1_XL   (2 << CTRL_ODR_SHIFT)
#define WAKE_MG_PER_LSB 31.25
#define WAKE_THS_MAX    63

#define STANDARD_GRAVITY 9.80665

enum sensor { ACCEL, GYRO };

static const struct i2c_dt_spec bus = I2C_DT_SPEC_GET(IMU_NODE);

/* Output data rates, indexed by the ODR field of CTRL1_XL / CTRL2_G. */
static const char *const odr_names[] = {
	"0", "12.5", "26", "52", "104", "208", "416", "833", "1660", "3330", "6660",
};

/* Full-scale ranges and sensitivities, indexed by the FS field. */
static const uint8_t accel_range_g[] = { 2, 16, 4, 8 };
static const double accel_mg_per_lsb[] = { 0.061, 0.488, 0.122, 0.244 };
static const uint16_t gyro_range_dps[] = { 250, 500, 1000, 2000 };
static const double gyro_mdps_per_lsb[] = { 8.75, 17.5, 35.0, 70.0 };
#define GYRO_125_MDPS_PER_LSB 4.375

/*
 * Configuration registers kept by "imu save": FIFO control, interrupt pin
 * routing, CTRL1_XL to MASTER_CONFIG, and the tap/wake-up/free-fall block.
 */
static const struct {
	uint8_t start;
	uint8_t count;
} saved_ranges[] = {
	{ 0x06, 5 },
	{ 0x0d, 2 },
	{ 0x10, 11 },
	{ 0x58, 8 },
};

#define SAVED_SIZE (5 + 2 + 11 + 8)

static uint8_t saved_config[SAVED_SIZE];
static bool have_saved_config;
static bool ready;

static const struct gpio_dt_spec int1 = GPIO_DT_SPEC_GET(IMU_NODE, irq_gpios);

static int reg_read(uint8_t reg, uint8_t *value)
{
	return i2c_reg_read_byte_dt(&bus, reg, value);
}

static int reg_write(uint8_t reg, uint8_t value)
{
	return i2c_reg_write_byte_dt(&bus, reg, value);
}

static int reg_update(uint8_t reg, uint8_t mask, uint8_t value)
{
	return i2c_reg_update_byte_dt(&bus, reg, mask, value);
}

/*
 * A register's value as it is saved and applied: the FIFO and INT1's data
 * signals are streaming's alone (see "FIFO", below), never the configuration's.
 * Saved with them, the FIFO would run from boot with nothing to read it, and
 * hold INT1 high.
 */
static uint8_t saved_value(uint8_t reg, uint8_t value)
{
	if (reg == REG_FIFO_CTRL5) {
		return FIFO_MODE_BYPASS;
	}
	if (reg == REG_INT1_CTRL) {
		return value & ~INT1_CTRL_DATA;
	}
	return value;
}

static int apply_saved_config(void)
{
	const uint8_t *p = saved_config;
	int err;

	ARRAY_FOR_EACH(saved_ranges, i) {
		for (uint8_t n = 0; n < saved_ranges[i].count; n++, p++) {
			uint8_t reg = saved_ranges[i].start + n;
			uint8_t value = *p;

			if (reg == REG_CTRL3_C) {
				value &= ~(CTRL3_BOOT | CTRL3_SW_RESET);
			}
			value = saved_value(reg, value);
			err = reg_write(reg, value);
			if (err) {
				return err;
			}
		}
	}

	return 0;
}

static int apply_default_config(void)
{
	int err = reg_write(REG_CTRL3_C, DEFAULT_CTRL3_C);

	if (!err) {
		err = reg_write(REG_CTRL1_XL, DEFAULT_CTRL1_XL);
	}
	if (!err) {
		err = reg_write(REG_CTRL2_G, DEFAULT_CTRL2_G);
	}
	return err;
}

/* Back to the chip's power-on register values. */
static int software_reset(void)
{
	uint8_t ctrl3 = CTRL3_SW_RESET;
	int err = reg_write(REG_CTRL3_C, CTRL3_SW_RESET);

	for (int i = 0; !err && (ctrl3 & CTRL3_SW_RESET) && i < 10; i++) {
		k_msleep(1);
		err = reg_read(REG_CTRL3_C, &ctrl3);
	}
	if (!err && (ctrl3 & CTRL3_SW_RESET)) {
		err = -ETIMEDOUT;
	}
	return err;
}

/*
 * How many steps make a significant motion. A threshold below the number that the
 * chip leaves uncounted at first does nothing by itself (ST's AN5040, 6.2), so that
 * is lowered too: the last of the steps brings those before it, and the significant
 * motion comes with that very step. The step counter begins as soon.
 *
 * With both sensors off, as ST asks (2.1). While the registers' bank is open, whatever
 * any other thread reads or writes of the chip would land in it: so it is opened,
 * written and closed in one transfer, for which the bus is this one's alone.
 */
static int motion_steps_set(uint8_t steps)
{
	uint8_t uncounted = CLAMP(steps - 1, 0, PEDO_DEB_STEP_MAX);
	uint8_t open[] = { REG_FUNC_CFG_ACCESS, FUNC_CFG_BANK_A };
	uint8_t set[] = { BANK_A_SM_THS, steps, PEDO_DEB_TIME | uncounted };
	uint8_t close[] = { REG_FUNC_CFG_ACCESS, 0 };
	struct i2c_msg msgs[] = {
		{ .buf = open, .len = sizeof(open), .flags = I2C_MSG_WRITE | I2C_MSG_STOP },
		{ .buf = set, .len = sizeof(set), .flags = I2C_MSG_WRITE | I2C_MSG_STOP },
		{ .buf = close, .len = sizeof(close), .flags = I2C_MSG_WRITE | I2C_MSG_STOP },
	};
	int err = i2c_transfer_dt(&bus, msgs, ARRAY_SIZE(msgs));

	/* Never left open. */
	for (int i = 0; err && i < 3 && reg_write(REG_FUNC_CFG_ACCESS, 0) != 0; i++) {
		k_msleep(1);
	}
	return err;
}

/* ------------------------------------------------------------------ 6D --- */
/*
 * INT1 is latched (TAP_CFG LIR) and taken as a level, not an edge: an edge
 * missed while the interrupt was off would otherwise leave the latch set and
 * INT1 high for good. The interrupt is switched off in the handler, and on
 * again once the position has been read, which clears the latch.
 *
 * d6d_lock orders starting, stopping and the read, so that nothing switches
 * the interrupt back on after d6d_stop(): the sleep commands rearm INT1 for a
 * motion wake-up, and that must not be undone.
 */

static atomic_t d6d_running;

/* Taps: wanted (tap.c), and the accelerometer rate they replaced, if they raised it. */
static atomic_t tap_wanted;
/* The chip's own gestures (imu_gestures_set()), which want that rate too, and their tuning. */
static atomic_t chip_gestures;
static atomic_t fall_mg = ATOMIC_INIT(312);
static atomic_t fall_ms = ATOMIC_INIT(120);
static atomic_t motion_steps = ATOMIC_INIT(6);

/* The free fall levels the chip has (FF_THS 0 to 7), in mg. */
static const uint16_t fall_levels_mg[] = { 156, 219, 250, 312, 344, 406, 469, 500 };
/* Output data rates in Hz, rounded, by the ODR field. */
static const uint16_t odr_hz[] = { 0, 13, 26, 52, 104, 208, 416, 833, 1660, 3330, 6660 };

static uint8_t fall_level(uint32_t mg)
{
	uint8_t best = 0;

	for (uint8_t i = 1; i < ARRAY_SIZE(fall_levels_mg); i++) {
		if (abs((int)fall_levels_mg[i] - (int)mg) < abs((int)fall_levels_mg[best] - (int)mg)) {
			best = i;
		}
	}
	return best;
}

/* ms as a number of readings at hz, rounded, from 1 to max. */
static uint32_t in_readings(uint32_t ms, uint32_t hz, uint32_t max)
{
	uint32_t readings = hz ? (ms * hz + 500) / 1000 : 1;

	return CLAMP(readings, 1, max);
}
static atomic_t tap_threshold = ATOMIC_INIT(9);
static int tap_raised_from = -1; /* d6d_lock */
static atomic_t d6d_bits; /* D6D_SRC position bits; 0 if none or not known */
static struct gpio_callback int1_callback;
static bool int1_callback_added;
static K_MUTEX_DEFINE(d6d_lock);

static void d6d_read(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(d6d_work, d6d_read);
static int motion_steps_apply_locked(void);

/*
 * The chip goes on telling of one tap for the stillness after it (QUIET), and may
 * of one fall until it ends: read, it is latched again at once, and INT1 comes
 * back every millisecond or so. Reports this close to the last are of the same one:
 * no two taps by hand are. d6d_read()'s alone.
 */
#define SAME_EVENT_MS 50

static bool another(int64_t *last_ms)
{
	int64_t now = k_uptime_get();
	bool is = now - *last_ms >= SAME_EVENT_MS;

	*last_ms = now;
	return is;
}

static void d6d_read(struct k_work *work)
{
	static int64_t tap_ms = -SAME_EVENT_MS, fall_told_ms = -SAME_EVENT_MS;
	bool changed = false;
	uint8_t source;

	uint8_t tap = 0;
	uint8_t wake = 0;
	uint8_t func = 0;
	uint16_t steps = 0;
	bool gestures = atomic_get(&chip_gestures);

	k_mutex_lock(&d6d_lock, K_FOREVER);
	if (atomic_get(&d6d_running)) {
		/* A tap's source first: reading it clears its part of the latch. */
		if (atomic_get(&tap_wanted) && reg_read(REG_TAP_SRC, &tap) != 0) {
			tap = 0;
		}
		/* The chip's gestures' sources, which clear theirs. */
		if (gestures) {
			if (reg_read(REG_WAKE_UP_SRC, &wake) != 0) {
				wake = 0;
			}
			if (reg_read(REG_FUNC_SRC1, &func) != 0) {
				func = 0;
			}
			if ((func & FUNC_SRC1_STEP) && imu_step_count(&steps) != 0) {
				func &= ~FUNC_SRC1_STEP;
			}
			if (func & FUNC_SRC1_SIGN_MOTION) {
				/* Once, until switched on again. */
				(void)reg_update(REG_CTRL10_C, CTRL10_SIGN_MOTION_EN, 0);
				(void)reg_update(REG_CTRL10_C, CTRL10_SIGN_MOTION_EN,
						 CTRL10_SIGN_MOTION_EN);
			}
		}
		if (reg_read(REG_D6D_SRC, &source) == 0) {
			uint8_t bits = source & D6D_SRC_POSITION;

			changed = atomic_set(&d6d_bits, bits) != bits;
			(void)gpio_pin_interrupt_configure_dt(&int1, GPIO_INT_LEVEL_ACTIVE);
		} else {
			/* INT1 stays high until the read works: not on again yet. */
			k_work_reschedule(&d6d_work, K_MSEC(D6D_RETRY_MS));
		}
	}
	k_mutex_unlock(&d6d_lock);

	if (changed) {
		LOG_DBG("6D position %s", imu_face_name(imu_6d_face()));
		hid_6d_changed();
	}
	char axis = (tap & TAP_SRC_X) ? 'x' : (tap & TAP_SRC_Y) ? 'y' : (tap & TAP_SRC_Z) ? 'z' : '?';
	char detail[16];

	if ((tap & TAP_SRC_SINGLE) && atomic_get(&tap_wanted) && another(&tap_ms)) {
		tap_detected(axis, (tap & TAP_SRC_NEGATIVE) != 0);
	}
	if (!gestures) {
		return;
	}
	if ((wake & WAKE_UP_SRC_FF) && another(&fall_told_ms)) {
		gesture_chip_event("free-fall", NULL);
	}
	if (func & FUNC_SRC1_TILT) {
		gesture_chip_event("tilt", NULL);
	}
	if (func & FUNC_SRC1_SIGN_MOTION) {
		gesture_chip_event("significant-motion", NULL);
	}
	if (func & FUNC_SRC1_STEP) {
		snprintf(detail, sizeof(detail), "%u", steps);
		gesture_chip_event("step", detail);
	}
}

/*
 * With d6d_lock held: taps and the chip's gestures detected as wanted, over
 * whatever the configuration is. The accelerometer is raised to 416 Hz while
 * either is, if slower, and put back when neither is, if nothing has changed
 * the rate since.
 */
static int tap_apply_locked(void)
{
	uint8_t ctrl1;
	int err = reg_read(REG_CTRL1_XL, &ctrl1);
	int odr = ctrl1 >> CTRL_ODR_SHIFT;

	bool taps = atomic_get(&tap_wanted);
	bool gestures = atomic_get(&chip_gestures);
	/* The rate both run at: raised to TAP_ODR below if slower. */
	uint32_t hz = odr_hz[MIN(MAX(odr, TAP_ODR), ARRAY_SIZE(odr_hz) - 1)];
	uint32_t fall_dur = in_readings(atomic_get(&fall_ms), hz, FREE_FALL_DUR_MAX);

	if (err) {
		return err;
	}
	/* The chip's gestures, on or off as wanted. */
	err = reg_update(REG_MD1_CFG, MD1_CFG_GESTURES, gestures ? MD1_CFG_GESTURES : 0);
	if (!err) {
		err = reg_update(REG_INT1_CTRL, INT1_CTRL_GESTURES, gestures ? INT1_CTRL_GESTURES : 0);
	}
	if (!err && gestures) {
		err = reg_write(REG_FREE_FALL, ((fall_dur & 0x1f) << FREE_FALL_DUR_SHIFT) |
					       fall_level(atomic_get(&fall_mg)));
	}
	if (!err && gestures) {
		err = reg_update(REG_WAKE_UP_DUR, WAKE_UP_DUR_FF_DUR5,
				 (fall_dur >> 5) ? WAKE_UP_DUR_FF_DUR5 : 0);
	}
	if (!err) {
		err = reg_update(REG_CTRL10_C, CTRL10_GESTURES, gestures ? CTRL10_GESTURES : 0);
	}
	if (err) {
		return err;
	}
	if ((taps || gestures) && odr < TAP_ODR) {
		err = reg_update(REG_CTRL1_XL, 0xf0, TAP_ODR << CTRL_ODR_SHIFT);
		if (err) {
			return err;
		}
		if (tap_raised_from < 0) {
			tap_raised_from = odr;
		}
	}
	if (taps) {
		err = reg_update(REG_TAP_THS_6D, TAP_THS_MASK, atomic_get(&tap_threshold));
		if (!err) {
			err = reg_write(REG_INT_DUR2, TAP_INT_DUR2);
		}
		if (!err) {
			err = reg_update(REG_WAKE_UP_THS, WAKE_UP_THS_DOUBLE, 0);
		}
		if (!err) {
			err = reg_update(REG_TAP_CFG, TAP_CFG_XYZ_EN, TAP_CFG_XYZ_EN);
		}
		if (!err) {
			err = reg_update(REG_MD1_CFG, MD1_CFG_INT1_SINGLE_TAP, MD1_CFG_INT1_SINGLE_TAP);
		}
		return err;
	}
	err = reg_update(REG_MD1_CFG, MD1_CFG_INT1_SINGLE_TAP, 0);
	if (!err) {
		err = reg_update(REG_TAP_CFG, TAP_CFG_XYZ_EN, 0);
	}
	if (gestures) {
		return err;
	}
	if (!err && tap_raised_from >= 0 && odr == TAP_ODR) {
		err = reg_update(REG_CTRL1_XL, 0xf0, tap_raised_from << CTRL_ODR_SHIFT);
	}
	if (!err) {
		tap_raised_from = -1;
	}
	return err;
}

int imu_tap_set(bool on, uint8_t threshold)
{
	int err = 0;

	atomic_set(&tap_wanted, on);
	atomic_set(&tap_threshold, MIN(MAX(threshold, 1), TAP_THS_MASK));
	k_mutex_lock(&d6d_lock, K_FOREVER);
	/* Not before the IMU is up, nor while it sleeps: d6d_start() applies it then. */
	if (ready && atomic_get(&d6d_running)) {
		err = tap_apply_locked();
	}
	k_mutex_unlock(&d6d_lock);
	if (err) {
		LOG_WRN("Tap detection not %s (err %d)", on ? "started" : "stopped", err);
	}
	return err;
}

int imu_gestures_set(bool on)
{
	int err = 0;

	atomic_set(&chip_gestures, on);
	k_mutex_lock(&d6d_lock, K_FOREVER);
	/* Not before the IMU is up, nor while it sleeps: d6d_start() applies it then. */
	if (ready && atomic_get(&d6d_running)) {
		if (on) {
			/* The steps counted from now. */
			err = reg_update(REG_CTRL10_C, CTRL10_PEDO_RST_STEP, CTRL10_PEDO_RST_STEP);
			if (!err) {
				err = reg_update(REG_CTRL10_C, CTRL10_PEDO_RST_STEP, 0);
			}
		}
		if (!err) {
			err = tap_apply_locked();
		}
	}
	k_mutex_unlock(&d6d_lock);
	if (err) {
		LOG_WRN("The chip's gestures not %s (err %d)", on ? "started" : "stopped", err);
	}
	return err;
}

int imu_gestures_tune(uint32_t fall, uint32_t fall_time, uint32_t steps)
{
	int err = 0;

	atomic_set(&fall_mg, fall);
	atomic_set(&fall_ms, fall_time);
	atomic_set(&motion_steps, steps);
	k_mutex_lock(&d6d_lock, K_FOREVER);
	if (ready && atomic_get(&d6d_running)) {
		err = motion_steps_apply_locked();
		if (!err && atomic_get(&chip_gestures)) {
			err = tap_apply_locked();
		}
	}
	k_mutex_unlock(&d6d_lock);
	return err;
}

int imu_step_count(uint16_t *steps)
{
	uint8_t raw[2];
	int err;

	if (!ready) {
		return -ENODEV;
	}
	err = i2c_burst_read_dt(&bus, REG_STEP_COUNTER_L, raw, sizeof(raw));
	if (!err) {
		*steps = sys_get_le16(raw);
	}
	return err;
}

/* Streaming from the FIFO (see "FIFO", below): set and cleared with d6d_lock held. */
static atomic_t fifo_on;
static K_SEM_DEFINE(fifo_ready, 0, 1);
/* The sensors off, or starting again (motion_steps_apply_locked()): nothing to go by. */
static atomic_t sensors_pause;
static uint8_t motion_steps_now; /* d6d_lock: what the chip has; 0 if not known */
static uint8_t fifo_odr; /* d6d_lock: the FIFO's ODR field */
/* The FIFO's rates in Hz, by its ODR field. */
static const float fifo_hz[] = { 0.0f, 12.5f, 26.0f, 52.0f, 104.0f };
static uint8_t fifo_raw[IMU_FIFO_MAX * FIFO_SET_BYTES]; /* the streaming thread's alone */

static void on_int1(const struct device *port, struct gpio_callback *callback, uint32_t pins)
{
	if (atomic_get(&d6d_running)) {
		(void)gpio_pin_interrupt_configure_dt(&int1, GPIO_INT_DISABLE);
		if (atomic_get(&fifo_on)) {
			/* Streaming reads the FIFO, then sees to the rest: fifo_rearm(). */
			k_sem_give(&fifo_ready);
		} else {
			k_work_reschedule(&d6d_work, K_NO_WAIT);
		}
	}
}

/* The FIFO off and emptied, and off INT1. */
static void fifo_hw_off(void)
{
	(void)reg_update(REG_INT1_CTRL, INT1_CTRL_FTH, 0);
	(void)reg_write(REG_FIFO_CTRL5, FIFO_MODE_BYPASS);
}

/* With d6d_lock held: streaming from the FIFO ended, if it was under way. */
static void fifo_off_locked(void)
{
	if (atomic_set(&fifo_on, 0)) {
		fifo_hw_off();
	}
}

/* Turns 6D detection on, over whatever configuration the chip has. */
static int d6d_start(void)
{
	int err;

	if (!gpio_is_ready_dt(&int1)) {
		return -ENODEV;
	}

	err = reg_update(REG_TAP_THS_6D, TAP_THS_6D_SIXD_MASK, TAP_THS_6D_SIXD_60);
	if (!err) {
		err = reg_update(REG_TAP_CFG, TAP_CFG_INT_EN | TAP_CFG_LATCH,
				 TAP_CFG_INT_EN | TAP_CFG_LATCH);
	}
	if (!err) {
		err = reg_update(REG_MD1_CFG, MD1_CFG_INT1_6D, MD1_CFG_INT1_6D);
	}
	if (!err) {
		err = gpio_pin_configure_dt(&int1, GPIO_INPUT);
	}
	if (!err && !int1_callback_added) {
		gpio_init_callback(&int1_callback, on_int1, BIT(int1.pin));
		err = gpio_add_callback_dt(&int1, &int1_callback);
		int1_callback_added = (err == 0);
	}
	if (err) {
		LOG_ERR("6D orientation detection not started (err %d)", err);
		return err;
	}

	k_mutex_lock(&d6d_lock, K_FOREVER);
	atomic_set(&d6d_running, 1);
	/* Set as the IMU came up, unless that failed or they were tuned since. */
	(void)motion_steps_apply_locked();
	/* Taps too, if wanted: on INT1 with the position, over the configuration. */
	if (tap_apply_locked() != 0) {
		LOG_WRN("Tap detection not started");
	}
	k_mutex_unlock(&d6d_lock);
	/* The position once found, which also clears the latch and turns INT1 on. */
	k_work_reschedule(&d6d_work, K_MSEC(D6D_SETTLE_MS));
	return 0;
}

/* Turns the reading of the position off, and leaves INT1 to its next user. */
static void d6d_stop(void)
{
	struct k_work_sync sync;

	k_mutex_lock(&d6d_lock, K_FOREVER);
	atomic_set(&d6d_running, 0);
	(void)gpio_pin_interrupt_configure_dt(&int1, GPIO_INT_DISABLE);
	/* Nor the FIFO, which would otherwise hold INT1 high once full. */
	fifo_off_locked();
	k_mutex_unlock(&d6d_lock);
	k_work_cancel_delayable_sync(&d6d_work, &sync);
	atomic_set(&d6d_bits, 0);
}

/* ---------------------------------------------------------------- FIFO --- */
/*
 * While hid.c streams, the chip keeps each reading in its FIFO, gyroscope and
 * accelerometer together, at the slower of their rates, 104 Hz at most. So
 * none is missed or read twice, and each comes with the chip's own spacing,
 * not the time the thread got round to it.
 *
 * The XIAO wires only INT1, which the 6D position, taps and the chip's
 * gestures already use (latched, taken as a level: see "6D", above). The FIFO
 * threshold, one whole reading, goes there too; it is not latched, and falls
 * once the FIFO is read. While streaming, an interrupt wakes the streaming
 * thread rather than the 6D read. Once the thread has read the FIFO,
 * fifo_rearm() looks at INT1: still high means an event is latched (or the
 * next reading came already), and the 6D read is run, which reads the events
 * and turns the interrupt on again; low, and the interrupt goes on at once.
 * Either way the interrupt is on again, or a read is under way that turns it
 * on, so that no event waits for good.
 */

/* With d6d_lock held: the FIFO emptied and started, at the rate the sensors allow. */
static int fifo_configure_locked(void)
{
	uint8_t ctrl[2];
	uint8_t odr;
	int err = i2c_burst_read_dt(&bus, REG_CTRL1_XL, ctrl, sizeof(ctrl));

	if (err) {
		return err;
	}
	/* No faster than either sensor, so that every entry has both. */
	odr = MIN(MIN(ctrl[0] >> CTRL_ODR_SHIFT, ctrl[1] >> CTRL_ODR_SHIFT), FIFO_ODR_MAX);
	if (odr == 0) {
		return -ENOTSUP; /* a sensor is off */
	}
	err = reg_write(REG_FIFO_CTRL5, FIFO_MODE_BYPASS);
	if (!err) {
		err = reg_write(REG_FIFO_CTRL1, FIFO_SET_WORDS);
	}
	if (!err) {
		err = reg_write(REG_FIFO_CTRL2, 0);
	}
	if (!err) {
		err = reg_write(REG_FIFO_CTRL3, FIFO_CTRL3_EVERY_ONE);
	}
	if (!err) {
		err = reg_write(REG_FIFO_CTRL4, 0);
	}
	if (!err) {
		err = reg_write(REG_FIFO_CTRL5, (odr << FIFO_ODR_SHIFT) | FIFO_MODE_CONTINUOUS);
	}
	if (!err) {
		err = reg_update(REG_INT1_CTRL, INT1_CTRL_FTH, INT1_CTRL_FTH);
	}
	if (!err) {
		fifo_odr = odr;
	}
	return err;
}

/*
 * With d6d_lock held: as many steps for a significant motion as tuned, if the chip
 * has another number. Both sensors pause for it (motion_steps_set()). What they give
 * as they start again is no movement and no tap: until they have settled, nothing
 * reads it, and what it set off is let go. So the pointer stands still meanwhile.
 */
static int motion_steps_apply_locked(void)
{
	static const uint8_t sources[] = { REG_TAP_SRC, REG_WAKE_UP_SRC, REG_FUNC_SRC1 };
	uint8_t steps = atomic_get(&motion_steps);
	uint8_t on[] = { REG_CTRL1_XL, 0, 0 }; /* and CTRL2_G: as they are */
	uint8_t off[] = { REG_CTRL1_XL, 0, 0 };
	uint8_t source;
	int err;

	if (steps == motion_steps_now) {
		return 0;
	}
	err = i2c_burst_read_dt(&bus, REG_CTRL1_XL, &on[1], sizeof(on) - 1);
	if (err) {
		return err;
	}
	(void)gpio_pin_interrupt_configure_dt(&int1, GPIO_INT_DISABLE);
	atomic_set(&sensors_pause, 1);
	if (atomic_get(&fifo_on)) {
		fifo_hw_off();
	}
	err = i2c_write_dt(&bus, off, sizeof(off));
	if (!err) {
		err = motion_steps_set(steps);
	}
	motion_steps_now = err ? 0 : steps;
	/* On again, whatever came of that. */
	for (int i = 0; i < 5 && i2c_write_dt(&bus, on, sizeof(on)) != 0; i++) {
		k_msleep(1);
	}
	k_msleep(D6D_SETTLE_MS);
	ARRAY_FOR_EACH(sources, i) {
		(void)reg_read(sources[i], &source);
	}
	if (atomic_get(&fifo_on)) {
		(void)fifo_configure_locked(); /* else the streaming thread starts it again */
	}
	atomic_set(&sensors_pause, 0);
	/* The position as it is now, which turns INT1 on again. */
	k_work_reschedule(&d6d_work, K_NO_WAIT);
	return err;
}

int imu_fifo_start(float *period_s)
{
	int err = -ENODEV;

	k_mutex_lock(&d6d_lock, K_FOREVER);
	/* Not while the IMU sleeps, nor before it is up. */
	if (ready && atomic_get(&d6d_running)) {
		err = fifo_configure_locked();
		if (err) {
			fifo_hw_off(); /* whatever part was done */
		} else {
			/*
			 * fifo_ready is not reset: a wake-up given just before (INT1
			 * already off for it) must not be lost. A stale one only
			 * makes for a read that finds nothing.
			 */
			atomic_set(&fifo_on, 1);
			*period_s = 1.0f / fifo_hz[fifo_odr];
		}
	}
	k_mutex_unlock(&d6d_lock);
	return err;
}

void imu_fifo_stop(void)
{
	k_mutex_lock(&d6d_lock, K_FOREVER);
	if (atomic_get(&fifo_on)) {
		fifo_off_locked();
		/* INT1 may be off, for a FIFO read that will not come: the 6D read turns it on. */
		if (atomic_get(&d6d_running)) {
			k_work_reschedule(&d6d_work, K_NO_WAIT);
		}
	}
	k_mutex_unlock(&d6d_lock);
}

int imu_fifo_wait(k_timeout_t timeout)
{
	return k_sem_take(&fifo_ready, timeout);
}

/* After a FIFO read: INT1's interrupt on again, or the 6D read to do it (see above). */
static void fifo_rearm(void)
{
	k_mutex_lock(&d6d_lock, K_FOREVER);
	if (atomic_get(&d6d_running) && atomic_get(&fifo_on)) {
		if (gpio_pin_get_dt(&int1) > 0) {
			k_work_reschedule(&d6d_work, K_NO_WAIT);
		} else {
			(void)gpio_pin_interrupt_configure_dt(&int1, GPIO_INT_LEVEL_ACTIVE);
		}
	}
	k_mutex_unlock(&d6d_lock);
}

/* With d6d_lock taken here: the FIFO started afresh, emptied, if it still streams. */
static int fifo_restart(float *period_s)
{
	int err = -ENODEV;

	k_mutex_lock(&d6d_lock, K_FOREVER);
	if (atomic_get(&fifo_on)) {
		err = fifo_configure_locked();
		if (!err) {
			*period_s = 1.0f / fifo_hz[fifo_odr];
		}
	}
	k_mutex_unlock(&d6d_lock);
	return err;
}

int imu_fifo_read(float accel_g[][3], float gyro_dps[][3], int max, float *period_s)
{
	uint8_t ctrl[2];
	uint8_t status[4];
	uint16_t words;
	uint16_t pattern;
	uint8_t odr;
	int sets = 0;
	int err;

	if (!atomic_get(&fifo_on)) {
		return -ENODEV;
	}
	max = MIN(max, IMU_FIFO_MAX);

	/* CTRL1_XL and CTRL2_G give the rates and scales. */
	err = i2c_burst_read_dt(&bus, REG_CTRL1_XL, ctrl, sizeof(ctrl));
	if (!err) {
		err = i2c_burst_read_dt(&bus, REG_FIFO_STATUS1, status, sizeof(status));
	}
	if (err) {
		fifo_rearm();
		return err;
	}
	words = status[0] | ((status[1] & FIFO_STATUS2_DIFF) << 8);
	pattern = status[2] | ((status[3] & FIFO_STATUS4_PATTERN) << 8);
	odr = MIN(MIN(ctrl[0] >> CTRL_ODR_SHIFT, ctrl[1] >> CTRL_ODR_SHIFT), FIFO_ODR_MAX);

	if (odr != fifo_odr || (status[1] & FIFO_STATUS2_OVER_RUN) ||
	    words > max * FIFO_SET_WORDS + FIFO_SET_WORDS - 1) {
		/*
		 * A sensor's rate changed (from the shell, say), which changes
		 * what each entry holds; or the thread fell far behind. Start
		 * afresh rather than land a late lump of movement all at once.
		 */
		err = fifo_restart(period_s);
		fifo_rearm();
		return err ? err : 0;
	}

	if (pattern != 0 && words > 0) {
		/* Part way through a reading (not expected): let the rest of it go. */
		uint16_t skip = MIN(FIFO_SET_WORDS - pattern, words);

		err = i2c_burst_read_dt(&bus, REG_FIFO_DATA_OUT_L, fifo_raw, 2 * skip);
		words -= skip;
	}
	sets = MIN(words / FIFO_SET_WORDS, max);
	if (!err && sets > 0) {
		/* The address goes back from FIFO_DATA_OUT_H to _L by itself: one read for all. */
		err = i2c_burst_read_dt(&bus, REG_FIFO_DATA_OUT_L, fifo_raw, sets * FIFO_SET_BYTES);
	}
	if (atomic_get(&sensors_pause)) {
		sets = 0; /* the FIFO was emptied under it, perhaps */
	}
	fifo_rearm();
	if (err) {
		return err;
	}

	float accel_scale =
		(float)accel_mg_per_lsb[(ctrl[0] & CTRL_FS_MASK) >> CTRL_FS_SHIFT] / 1000.0f;
	float gyro_scale = ((ctrl[1] & CTRL2_FS_125)
				    ? (float)GYRO_125_MDPS_PER_LSB
				    : (float)gyro_mdps_per_lsb[(ctrl[1] & CTRL_FS_MASK) >> CTRL_FS_SHIFT]) /
			   1000.0f;

	for (int n = 0; n < sets; n++) {
		const uint8_t *entry = &fifo_raw[n * FIFO_SET_BYTES];

		for (int i = 0; i < 3; i++) {
			gyro_dps[n][i] = (int16_t)sys_get_le16(&entry[2 * i]) * gyro_scale;
			accel_g[n][i] = (int16_t)sys_get_le16(&entry[6 + 2 * i]) * accel_scale;
		}
	}
	*period_s = 1.0f / fifo_hz[odr];
	return sets;
}

int imu_6d_face(void)
{
	switch (atomic_get(&d6d_bits)) {
	case BIT(1): return IMU_FACE_X_UP;
	case BIT(0): return IMU_FACE_X_DOWN;
	case BIT(3): return IMU_FACE_Y_UP;
	case BIT(2): return IMU_FACE_Y_DOWN;
	case BIT(5): return IMU_FACE_Z_UP;
	case BIT(4): return IMU_FACE_Z_DOWN;
	default: return IMU_FACE_UNKNOWN;
	}
}

uint8_t imu_6d_bits(void)
{
	return (uint8_t)atomic_get(&d6d_bits);
}

const char *imu_face_name(int face)
{
	static const char *const names[] = {
		[IMU_FACE_UNKNOWN] = "none", [IMU_FACE_X_UP] = "+x up",
		[IMU_FACE_X_DOWN] = "-x up", [IMU_FACE_Y_UP] = "+y up",
		[IMU_FACE_Y_DOWN] = "-y up", [IMU_FACE_Z_UP] = "+z up",
		[IMU_FACE_Z_DOWN] = "-z up",
	};

	return face >= 0 && face < ARRAY_SIZE(names) ? names[face] : names[0];
}

int imu_init(void)
{
	uint8_t id = 0;
	int err;

	if (!i2c_is_ready_dt(&bus)) {
		LOG_ERR("I2C bus not ready");
		return -ENODEV;
	}

	/*
	 * A restart takes the chip's power for a moment, its pin being let go, and with it
	 * all that was set, a nap's steps too. Only in case it ever holds on: with its other
	 * bank left open (motion_steps_set()), it would not be known by its id.
	 */
	(void)reg_write(REG_FUNC_CFG_ACCESS, 0);
	err = reg_read(REG_WHO_AM_I, &id);
	if (err || id != WHO_AM_I_VALUE) {
		LOG_ERR("IMU not found (err %d, id 0x%02x)", err, id);
		return err ? err : -ENODEV;
	}

	/* It may still hold a motion wake-up or other earlier configuration. */
	err = software_reset();
	/* Now, while the sensors are off. If it fails, d6d_start() sees to it. */
	if (!err) {
		uint8_t steps = atomic_get(&motion_steps);

		motion_steps_now = motion_steps_set(steps) == 0 ? steps : 0;
		err = have_saved_config ? apply_saved_config() : apply_default_config();
	}
	if (err) {
		LOG_ERR("IMU configuration failed (err %d)", err);
		return err;
	}

	ready = true;
	LOG_INF("IMU ready, %s configuration", have_saved_config ? "saved" : "default");
	(void)d6d_start();

	return 0;
}

int imu_power_down(void)
{
	int err;

	if (!ready) {
		return -ENODEV;
	}

	d6d_stop();
	err = reg_write(REG_CTRL1_XL, 0);
	if (!err) {
		err = reg_write(REG_CTRL2_G, 0);
	}
	return err;
}

int imu_arm_wake(uint32_t *threshold_mg)
{
	uint32_t ths = (uint32_t)(*threshold_mg / WAKE_MG_PER_LSB + 0.5);
	uint8_t source;
	int err;

	if (!ready) {
		return -ENODEV;
	}

	ths = CLAMP(ths, 1, WAKE_THS_MAX);
	*threshold_mg = (uint32_t)(ths * WAKE_MG_PER_LSB + 0.5);

	/* INT1 is the wake-up's from here on. */
	d6d_stop();

	/* Start from a known state so that no other interrupt source is routed. */
	err = software_reset();
	if (!err) {
		err = reg_write(REG_CTRL3_C, DEFAULT_CTRL3_C);
	}
	if (!err) {
		err = reg_write(REG_CTRL6_C, CTRL6_XL_LOW_POWER);
	}
	if (!err) {
		err = reg_write(REG_CTRL1_XL, MOTION_CTRL1_XL);
	}
	if (!err) {
		err = reg_write(REG_WAKE_UP_DUR, 0);
	}
	if (!err) {
		err = reg_write(REG_WAKE_UP_THS, ths);
	}
	if (!err) {
		err = reg_write(REG_TAP_CFG, TAP_CFG_INT_EN | TAP_CFG_LATCH);
	}
	if (!err) {
		err = reg_write(REG_MD1_CFG, MD1_CFG_INT1_WU);
	}
	if (err) {
		return err;
	}

	/* Let the filter settle, then discard anything latched while it did. */
	k_msleep(300);
	return reg_read(REG_WAKE_UP_SRC, &source);
}

int imu_arm_significant_motion(uint8_t steps)
{
	uint8_t source;
	int err;

	if (!ready) {
		return -ENODEV;
	}

	/* INT1 is the significant motion's from here on. */
	d6d_stop();

	/* From a known state, so that nothing else is routed to INT1. */
	err = software_reset();
	if (!err) {
		err = reg_write(REG_CTRL3_C, DEFAULT_CTRL3_C);
	}
	if (!err) {
		err = reg_write(REG_CTRL6_C, CTRL6_XL_LOW_POWER);
	}
	/* The nap's own number, not the gesture's, which comes back with the restart that ends it. */
	if (!err) {
		err = motion_steps_set(steps);
	}
	/* Kept on INT1 until it is read: else it is a pulse of 0.15 ms, lost before the chip is off. */
	if (!err) {
		err = reg_write(REG_TAP_CFG, TAP_CFG_LATCH);
	}
	/* 26 Hz, low power: what the embedded functions need, and no more. */
	if (!err) {
		err = reg_write(REG_CTRL1_XL, WAKE_CTRL1_XL);
	}
	/* The steps held at none meanwhile: those from before would count for this nap. */
	if (!err) {
		err = reg_write(REG_CTRL10_C, CTRL10_FUNC_EN | CTRL10_PEDO_EN |
					      CTRL10_SIGN_MOTION_EN | CTRL10_PEDO_RST_STEP);
	}
	if (!err) {
		err = reg_write(REG_INT1_CTRL, INT1_CTRL_SIGN_MOT);
	}
	if (err) {
		return err;
	}

	/* Let it start, then clear anything found while it did. */
	k_msleep(300);
	err = reg_write(REG_CTRL10_C, CTRL10_FUNC_EN | CTRL10_PEDO_EN | CTRL10_SIGN_MOTION_EN);
	return err ? err : reg_read(REG_FUNC_SRC1, &source);
}

int imu_sample(float accel_g[3], float gyro_dps[3])
{
	uint8_t ctrl[2];
	uint8_t raw[12];
	float accel_scale;
	float gyro_scale;
	int err;

	if (!ready) {
		return -ENODEV;
	}

	/* CTRL1_XL and CTRL2_G give the scales; the outputs are gyro then accel. */
	err = i2c_burst_read_dt(&bus, REG_CTRL1_XL, ctrl, sizeof(ctrl));
	if (!err) {
		err = i2c_burst_read_dt(&bus, REG_OUTX_L_G, raw, sizeof(raw));
	}
	if (!err && atomic_get(&sensors_pause)) {
		err = -EAGAIN;
	}
	if (err) {
		return err;
	}

	accel_scale = (float)accel_mg_per_lsb[(ctrl[0] & CTRL_FS_MASK) >> CTRL_FS_SHIFT] / 1000.0f;
	gyro_scale = ((ctrl[1] & CTRL2_FS_125)
			      ? (float)GYRO_125_MDPS_PER_LSB
			      : (float)gyro_mdps_per_lsb[(ctrl[1] & CTRL_FS_MASK) >> CTRL_FS_SHIFT]) /
		     1000.0f;

	for (int i = 0; i < 3; i++) {
		gyro_dps[i] = (int16_t)sys_get_le16(&raw[2 * i]) * gyro_scale;
		accel_g[i] = (int16_t)sys_get_le16(&raw[6 + 2 * i]) * accel_scale;
	}

	return 0;
}

/* ------------------------------------------------------------ settings --- */

static int imu_settings_set(const char *name, size_t len, settings_read_cb read_cb,
			    void *cb_arg)
{
	ssize_t rc;

	if (!settings_name_steq(name, "config", NULL)) {
		return -ENOENT;
	}
	if (len != sizeof(saved_config)) {
		/* Saved by a firmware with a different register list: ignore. */
		return 0;
	}

	rc = read_cb(cb_arg, saved_config, sizeof(saved_config));
	if (rc < 0) {
		return rc;
	}
	have_saved_config = true;

	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(imu, "imu", NULL, imu_settings_set, NULL, NULL);

/* --------------------------------------------------------------- shell --- */

static bool check_ready(const struct shell *sh)
{
	if (!ready) {
		shell_error(sh, "IMU not ready");
	}
	return ready;
}

static int report(const struct shell *sh, int err)
{
	if (err) {
		shell_error(sh, "IMU access failed (err %d)", err);
	}
	return err;
}

static double gyro_sensitivity(uint8_t ctrl2)
{
	if (ctrl2 & CTRL2_FS_125) {
		return GYRO_125_MDPS_PER_LSB;
	}
	return gyro_mdps_per_lsb[(ctrl2 & CTRL_FS_MASK) >> CTRL_FS_SHIFT];
}

static int read_axes(uint8_t reg, int16_t axes[3])
{
	uint8_t raw[6];
	int err = i2c_burst_read_dt(&bus, reg, raw, sizeof(raw));

	for (int i = 0; !err && i < 3; i++) {
		axes[i] = (int16_t)sys_get_le16(&raw[2 * i]);
	}
	return err;
}

static int print_accel(const struct shell *sh)
{
	uint8_t ctrl1;
	int16_t axes[3];
	double scale;
	int err = reg_read(REG_CTRL1_XL, &ctrl1);

	if (!err) {
		err = read_axes(REG_OUTX_L_XL, axes);
	}
	if (err) {
		return err;
	}

	scale = accel_mg_per_lsb[(ctrl1 & CTRL_FS_MASK) >> CTRL_FS_SHIFT] / 1000.0 *
		STANDARD_GRAVITY;
	shell_print(sh, "accel x=%.2f y=%.2f z=%.2f m/s^2",
		    axes[0] * scale, axes[1] * scale, axes[2] * scale);

	return 0;
}

static int cmd_accel(const struct shell *sh, size_t argc, char **argv)
{
	return check_ready(sh) ? report(sh, print_accel(sh)) : -ENODEV;
}

SHELL_CMD_REGISTER(accel, NULL, "Read the built-in accelerometer", cmd_accel);

static int cmd_read(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t ctrl2;
	uint8_t raw_temp[2];
	int16_t axes[3];
	double scale;
	int err;

	if (!check_ready(sh)) {
		return -ENODEV;
	}

	err = print_accel(sh);
	if (!err) {
		err = reg_read(REG_CTRL2_G, &ctrl2);
	}
	if (!err) {
		err = read_axes(REG_OUTX_L_G, axes);
	}
	if (!err) {
		err = i2c_burst_read_dt(&bus, REG_OUT_TEMP_L, raw_temp, sizeof(raw_temp));
	}
	if (err) {
		return report(sh, err);
	}

	scale = gyro_sensitivity(ctrl2) / 1000.0;
	shell_print(sh, "gyro  x=%.2f y=%.2f z=%.2f dps",
		    axes[0] * scale, axes[1] * scale, axes[2] * scale);
	shell_print(sh, "temp  %.1f C", 25.0 + (int16_t)sys_get_le16(raw_temp) / 256.0);
	shell_print(sh, "6d    %s", imu_face_name(imu_6d_face()));

	return 0;
}

static const char *odr_name(uint8_t ctrl)
{
	uint8_t code = ctrl >> CTRL_ODR_SHIFT;

	return code < ARRAY_SIZE(odr_names) ? odr_names[code] : "?";
}

static int cmd_status(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t ctrl1;
	uint8_t ctrl2;
	uint8_t ctrl6;
	uint8_t ctrl7;
	int err;

	if (!check_ready(sh)) {
		return -ENODEV;
	}

	err = reg_read(REG_CTRL1_XL, &ctrl1);
	if (!err) {
		err = reg_read(REG_CTRL2_G, &ctrl2);
	}
	if (!err) {
		err = reg_read(REG_CTRL6_C, &ctrl6);
	}
	if (!err) {
		err = reg_read(REG_CTRL7_G, &ctrl7);
	}
	if (err) {
		return report(sh, err);
	}

	shell_print(sh, "accel  odr %s Hz, range +-%u g, %s mode", odr_name(ctrl1),
		    accel_range_g[(ctrl1 & CTRL_FS_MASK) >> CTRL_FS_SHIFT],
		    (ctrl6 & CTRL6_XL_LOW_POWER) ? "low-power" : "high-performance");
	shell_print(sh, "gyro   odr %s Hz, range +-%u dps, %s mode", odr_name(ctrl2),
		    (ctrl2 & CTRL2_FS_125) ? 125
			: gyro_range_dps[(ctrl2 & CTRL_FS_MASK) >> CTRL_FS_SHIFT],
		    (ctrl7 & CTRL7_G_LOW_POWER) ? "low-power" : "high-performance");
	shell_print(sh, "saved  %s", have_saved_config ? "yes" : "no (defaults at boot)");

	return 0;
}

static int set_odr(const struct shell *sh, enum sensor sensor, const char *arg)
{
	if (!check_ready(sh)) {
		return -ENODEV;
	}

	ARRAY_FOR_EACH(odr_names, code) {
		if (strcmp(arg, odr_names[code]) == 0) {
			return report(sh, reg_update(sensor == ACCEL ? REG_CTRL1_XL : REG_CTRL2_G,
						     0xf0, code << CTRL_ODR_SHIFT));
		}
	}

	shell_error(sh, "Rate must be one of: 0 (off) 12.5 26 52 104 208 416 833 1660 3330 6660");
	return -EINVAL;
}

static int set_range(const struct shell *sh, enum sensor sensor, const char *arg)
{
	int err = 0;
	unsigned long range = shell_strtoul(arg, 10, &err);

	if (!check_ready(sh)) {
		return -ENODEV;
	}

	if (!err && sensor == ACCEL) {
		ARRAY_FOR_EACH(accel_range_g, fs) {
			if (range == accel_range_g[fs]) {
				return report(sh, reg_update(REG_CTRL1_XL, CTRL_FS_MASK,
							     fs << CTRL_FS_SHIFT));
			}
		}
	} else if (!err && range == 125) {
		return report(sh, reg_update(REG_CTRL2_G, CTRL_FS_MASK | CTRL2_FS_125,
					     CTRL2_FS_125));
	} else if (!err) {
		ARRAY_FOR_EACH(gyro_range_dps, fs) {
			if (range == gyro_range_dps[fs]) {
				return report(sh, reg_update(REG_CTRL2_G,
							     CTRL_FS_MASK | CTRL2_FS_125,
							     fs << CTRL_FS_SHIFT));
			}
		}
	}

	shell_error(sh, "%s", sensor == ACCEL ? "Range must be 2, 4, 8 or 16 (g)"
					      : "Range must be 125, 250, 500, 1000 or 2000 (dps)");
	return -EINVAL;
}

static int set_mode(const struct shell *sh, enum sensor sensor, const char *arg)
{
	bool low;

	if (!check_ready(sh)) {
		return -ENODEV;
	}

	if (strcmp(arg, "low") == 0) {
		low = true;
	} else if (strcmp(arg, "high") == 0) {
		low = false;
	} else {
		shell_error(sh, "Mode must be high (high-performance) or low (low-power)");
		return -EINVAL;
	}

	if (sensor == ACCEL) {
		return report(sh, reg_update(REG_CTRL6_C, CTRL6_XL_LOW_POWER,
					     low ? CTRL6_XL_LOW_POWER : 0));
	}
	return report(sh, reg_update(REG_CTRL7_G, CTRL7_G_LOW_POWER,
				     low ? CTRL7_G_LOW_POWER : 0));
}

static int cmd_accel_odr(const struct shell *sh, size_t argc, char **argv)
{
	return set_odr(sh, ACCEL, argv[1]);
}

static int cmd_accel_range(const struct shell *sh, size_t argc, char **argv)
{
	return set_range(sh, ACCEL, argv[1]);
}

static int cmd_accel_mode(const struct shell *sh, size_t argc, char **argv)
{
	return set_mode(sh, ACCEL, argv[1]);
}

static int cmd_gyro_odr(const struct shell *sh, size_t argc, char **argv)
{
	return set_odr(sh, GYRO, argv[1]);
}

static int cmd_gyro_range(const struct shell *sh, size_t argc, char **argv)
{
	return set_range(sh, GYRO, argv[1]);
}

static int cmd_gyro_mode(const struct shell *sh, size_t argc, char **argv)
{
	return set_mode(sh, GYRO, argv[1]);
}

static int parse_reg(const struct shell *sh, const char *arg, unsigned long max,
		     const char *what, unsigned long *value)
{
	int err = 0;

	*value = shell_strtoul(arg, 0, &err);
	if (err || *value > max) {
		shell_error(sh, "%s must be 0 to 0x%lx", what, max);
		return -EINVAL;
	}
	return 0;
}

static int cmd_reg_read(const struct shell *sh, size_t argc, char **argv)
{
	unsigned long reg;
	unsigned long count = 1;
	uint8_t value;
	int err;

	if (!check_ready(sh)) {
		return -ENODEV;
	}
	if (parse_reg(sh, argv[1], REG_LAST, "Register", &reg) ||
	    (argc > 2 && parse_reg(sh, argv[2], REG_LAST + 1, "Count", &count))) {
		return -EINVAL;
	}

	for (; count > 0 && reg <= REG_LAST; count--, reg++) {
		err = reg_read(reg, &value);
		if (err) {
			return report(sh, err);
		}
		shell_print(sh, "0x%02lx = 0x%02x", reg, value);
	}

	return 0;
}

static int cmd_reg_write(const struct shell *sh, size_t argc, char **argv)
{
	unsigned long reg;
	unsigned long value;

	if (!check_ready(sh)) {
		return -ENODEV;
	}
	if (parse_reg(sh, argv[1], REG_LAST, "Register", &reg) ||
	    parse_reg(sh, argv[2], 0xff, "Value", &value)) {
		return -EINVAL;
	}

	return report(sh, reg_write(reg, value));
}

static int cmd_save(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t config[SAVED_SIZE];
	uint8_t *p = config;
	int err;

	if (!check_ready(sh)) {
		return -ENODEV;
	}
	if (atomic_get(&chip_gestures)) {
		/* Their settings are in the registers kept, and are not the configuration. */
		shell_error(sh, "Not while MyCato's Gestures or Movement tab is open, nor while "
				"a movement acts for a connected device");
		return -EBUSY;
	}

	ARRAY_FOR_EACH(saved_ranges, i) {
		err = i2c_burst_read_dt(&bus, saved_ranges[i].start, p, saved_ranges[i].count);
		if (err) {
			return report(sh, err);
		}
		for (uint8_t n = 0; n < saved_ranges[i].count; n++) {
			p[n] = saved_value(saved_ranges[i].start + n, p[n]);
		}
		p += saved_ranges[i].count;
	}

	control_changed(CHANGED_IMU);
	err = settings_save_one("imu/config", config, sizeof(config));
	if (err) {
		shell_error(sh, "Could not save (err %d)", err);
		return err;
	}

	memcpy(saved_config, config, sizeof(config));
	have_saved_config = true;
	shell_print(sh, "Saved; applied again at every boot");

	return 0;
}

static int cmd_reset(const struct shell *sh, size_t argc, char **argv)
{
	int err;

	if (!check_ready(sh)) {
		return -ENODEV;
	}

	control_changed(CHANGED_IMU);
	err = settings_delete("imu/config");
	if (err) {
		shell_error(sh, "Could not delete the saved configuration (err %d)", err);
		return err;
	}
	have_saved_config = false;

	err = software_reset();
	if (!err) {
		err = apply_default_config();
	}
	if (!err) {
		err = d6d_start();
	}
	return report(sh, err);
}

#define SENSOR_SUBCMDS(name, unit, ranges)                                              \
	SHELL_STATIC_SUBCMD_SET_CREATE(name##_cmds,                                     \
		SHELL_CMD_ARG(odr, NULL,                                                \
			      "<Hz>  0 (off) 12.5 26 52 104 208 416 833 1660 3330 6660", \
			      cmd_##name##_odr, 2, 0),                                  \
		SHELL_CMD_ARG(range, NULL, "<" unit ">  " ranges, cmd_##name##_range, 2, 0), \
		SHELL_CMD_ARG(mode, NULL, "<high|low>  High-performance or low-power",  \
			      cmd_##name##_mode, 2, 0),                                 \
		SHELL_SUBCMD_SET_END                                                    \
	)

SENSOR_SUBCMDS(accel, "g", "2 4 8 16");
SENSOR_SUBCMDS(gyro, "dps", "125 250 500 1000 2000");

SHELL_STATIC_SUBCMD_SET_CREATE(reg_cmds,
	SHELL_CMD_ARG(read, NULL, "<register> [count]", cmd_reg_read, 2, 1),
	SHELL_CMD_ARG(write, NULL, "<register> <value>", cmd_reg_write, 3, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_STATIC_SUBCMD_SET_CREATE(imu_cmds,
	SHELL_CMD(read, NULL, "Read acceleration, rotation rate and temperature", cmd_read),
	SHELL_CMD(accel, &accel_cmds, "Accelerometer rate, range and power mode", NULL),
	SHELL_CMD(gyro, &gyro_cmds, "Gyroscope rate, range and power mode", NULL),
	SHELL_CMD(reg, &reg_cmds, "Read or write any register of the chip", NULL),
	SHELL_CMD(save, NULL, "Keep the current configuration across resets", cmd_save),
	SHELL_CMD(reset, NULL, "Return to the default configuration and forget the saved one",
		  cmd_reset),
	SHELL_SUBCMD_SET_END
);

SHELL_CMD_REGISTER(imu, &imu_cmds, "Show or change the IMU configuration", cmd_status);
