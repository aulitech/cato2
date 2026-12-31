/*
 * SPDX-License-Identifier: MIT
 *
 * Bluetooth HID (HID over GATT) with seven reports, in two HID services because
 * a service's report map is limited to 512 bytes: mouse, keyboard, the 6D
 * position and consumer control in one, the three sensors in the other.
 *
 *   1  mouse          5 buttons, relative X/Y (16 bit), wheel
 *   2  keyboard       modifiers and six keys, plus the LED output report
 *   3  accelerometer  HID Sensor "Accelerometer 3D", X/Y/Z in mg
 *   4  gyroscope      HID Sensor "Gyrometer 3D", X/Y/Z in 0.1 deg/s
 *   5  orientation    HID Sensor "Device Orientation", quaternion x/y/z/w
 *   6  6D position     vendor-defined: which way up the board is, from the
 *                     IMU's 6D detection (imu.c). An input report sent the
 *                     moment it changes, and a feature report to read it
 *   7  consumer       one consumer control usage (HID usage page 0x0C: volume,
 *                     play/pause, home, back, power...) or 0 for none. What a
 *                     TV takes from a remote (tv.c)
 *
 * Every report is off for every device until it is enabled with "hid enable"
 * (or, for the TV remote's two, by pairing a TV); the choice is kept across resets. The mouse and keyboard reports are driven from the "hid"
 * shell command. The enabled sensor reports are streamed to every connected
 * host: the IMU is sampled at 100 Hz, accelerometer and gyroscope are fused
 * into an orientation, and the reports are sent at the rate set with
 * "hid rate". Each sensor also has the HID Sensor property (feature) report
 * that operating system sensor drivers use to start, stop and pace it.
 *
 * The orientation and the 6D position also go to MyCato over its Control
 * channel (control.c), which is what its orientation viewer and 6D display
 * show: browsers keep web pages away from HID over GATT altogether.
 *
 * With "hid pointer on", turning the board moves the pointer. The gyroscope's
 * turn rates, smoothed ("hid pointer smooth"), are sent as mouse movement, about
 * 100 times a second.
 *
 * The readings come from the IMU's FIFO, each as the chip makes it, 104 a
 * second (imu.c, firmware 0.20.1). Should the FIFO not start, they are polled
 * instead, SAMPLE_HZ times a second, as before.
 */

#include <math.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/logging/log.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <zephyr/sys/byteorder.h>
#include <bluetooth/services/hids.h>

#include "app.h"

LOG_MODULE_REGISTER(hid, LOG_LEVEL_INF);

/* Report IDs, as in the report map. */
#define REPORT_ID_MOUSE       1
#define REPORT_ID_KEYBOARD    2
#define REPORT_ID_ACCEL       3
#define REPORT_ID_GYRO        4
#define REPORT_ID_ORIENTATION 5
#define REPORT_ID_6D          6
#define REPORT_ID_CONSUMER    7
#define REPORT_ID_GAMEPAD     8

/* Order in which the input reports are registered with the service. */
enum {
	INPUT_MOUSE,
	INPUT_KEYBOARD,
	INPUT_ACCEL,
	INPUT_GYRO,
	INPUT_ORIENTATION,
	INPUT_CONSUMER,
	INPUT_GAMEPAD,
	INPUT_COUNT,
};

/* Each input report's ID, by its INPUT_ index. */
static const uint8_t report_ids[INPUT_COUNT] = {
	REPORT_ID_MOUSE, REPORT_ID_KEYBOARD, REPORT_ID_ACCEL, REPORT_ID_GYRO,
	REPORT_ID_ORIENTATION, REPORT_ID_CONSUMER, REPORT_ID_GAMEPAD,
};

#define MOUSE_REPORT_LEN       6 /* buttons, X (2), Y (2), wheel */
#define KEYBOARD_REPORT_LEN    8 /* modifiers, reserved, 6 keys */
#define KEYBOARD_LED_LEN       1
#define SENSOR3_REPORT_LEN     8 /* state, event, 3 x int16 */
#define ORIENTATION_REPORT_LEN 10 /* state, event, 4 x int16 */
#define D6D_REPORT_LEN         2 /* enum imu_face, then the chip's position bits */
#define CONSUMER_REPORT_LEN    2 /* one usage, little endian */
#define GAMEPAD_REPORT_LEN     6 /* 16 buttons, X (2), Y (2) */

/*
 * Sensor property (feature) report: connection type, reporting state, power
 * state, sensor state (1 byte each), report interval in ms (4), then the
 * change sensitivity of the data field (2).
 */
#define SENSOR_FEATURE_LEN 10

#define FEATURE_CONNECTION_TYPE 0
#define FEATURE_REPORTING_STATE 1
#define FEATURE_POWER_STATE     2
#define FEATURE_SENSOR_STATE    3
#define FEATURE_REPORT_INTERVAL 4
#define FEATURE_SENSITIVITY     8

/* Selector values, as indices into the lists in the report map. */
#define CONNECTION_PC_EXTERNAL     2
#define REPORTING_NO_EVENTS        0
#define REPORTING_ALL_EVENTS       1
#define REPORTING_NO_EVENTS_WAKE   3
#define POWER_D0_FULL              1
#define POWER_D4_OFF               5
#define SENSOR_STATE_NOT_AVAILABLE 2

/* HID Sensor "state" and "event" selector values used in the reports. */
#define SENSOR_STATE_READY        1
#define SENSOR_EVENT_DATA_UPDATED 3

/* Readings a second when polled (without the FIFO); and the sensor reports' most. */
#define SAMPLE_HZ         100
#define SENSOR_RATE_MIN   1
#define SENSOR_RATE_MAX   SAMPLE_HZ
#define SENSOR_RATE_DEFAULT 50

/* Pull of the accelerometer on the gyro-integrated orientation, per second. */
#define FUSION_GAIN 1.0f

#define KEY_TAP_MS 15

/*
 * The selector lists (connection type, reporting state, power state, sensor
 * state, sensor event) are given as usage ranges to keep the map small.
 *
 * Sensor properties, as a feature report. data_usage is the low byte of the
 * sensor's data field usage (0x04xx), which the change sensitivity refers to,
 * in the same units (exponent) as the data.
 */
#define SENSOR_PROPERTIES(data_usage, exponent)                                     \
	0x0A, 0x09, 0x03,       /* Usage (Property: Sensor Connection Type) */     \
	0x15, 0x00,             /* Logical Minimum (0) */                          \
	0x25, 0x02,             /* Logical Maximum (2) */                          \
	0x75, 0x08,             /* Report Size (8) */                              \
	0x95, 0x01,             /* Report Count (1) */                             \
	0xA1, 0x02,             /* Collection (Logical) */                         \
	0x1A, 0x30, 0x08,       /*   Usage Minimum (Connection: PC Integrated) */  \
	0x2A, 0x32, 0x08,       /*   Usage Maximum (Connection: PC External) */    \
	0xB1, 0x00,             /*   Feature (Data, Array, Absolute) */            \
	0xC0,                   /* End Collection */                               \
	0x0A, 0x16, 0x03,       /* Usage (Property: Reporting State) */            \
	0x25, 0x05,             /* Logical Maximum (5) */                          \
	0xA1, 0x02,             /* Collection (Logical) */                         \
	0x1A, 0x40, 0x08,       /*   Usage Minimum (Reporting: No Events) */       \
	0x2A, 0x45, 0x08,       /*   Usage Maximum (Reporting: Threshold, Wake) */ \
	0xB1, 0x00,             /*   Feature (Data, Array, Absolute) */            \
	0xC0,                   /* End Collection */                               \
	0x0A, 0x19, 0x03,       /* Usage (Property: Power State) */                \
	0x25, 0x05,             /* Logical Maximum (5) */                          \
	0xA1, 0x02,             /* Collection (Logical) */                         \
	0x1A, 0x50, 0x08,       /*   Usage Minimum (Power: Undefined) */           \
	0x2A, 0x55, 0x08,       /*   Usage Maximum (Power: D4 Power Off) */        \
	0xB1, 0x00,             /*   Feature (Data, Array, Absolute) */            \
	0xC0,                   /* End Collection */                               \
	0x0A, 0x01, 0x02,       /* Usage (Sensor State) */                         \
	0x25, 0x06,             /* Logical Maximum (6) */                          \
	0xA1, 0x02,             /* Collection (Logical) */                         \
	0x1A, 0x00, 0x08,       /*   Usage Minimum (State: Undefined) */           \
	0x2A, 0x06, 0x08,       /*   Usage Maximum (State: Error) */               \
	0xB1, 0x00,             /*   Feature (Data, Array, Absolute) */            \
	0xC0,                   /* End Collection */                               \
	0x0A, 0x0E, 0x03,       /* Usage (Property: Report Interval), in ms */     \
	0x27, 0xFF, 0xFF, 0xFF, 0x7F, /* Logical Maximum (2147483647) */           \
	0x75, 0x20,             /* Report Size (32) */                             \
	0x55, 0x00,             /* Unit Exponent (0) */                            \
	0xB1, 0x02,             /* Feature (Data, Variable, Absolute) */           \
	0x0A, data_usage, 0x14, /* Usage (data field: Change Sensitivity, absolute) */ \
	0x26, 0xFF, 0x7F,       /* Logical Maximum (32767) */                      \
	0x75, 0x10,             /* Report Size (16) */                             \
	0x55, exponent,         /* Unit Exponent: as the data field */             \
	0xB1, 0x02              /* Feature (Data, Variable, Absolute) */

/* The state and event bytes that start every sensor input report. */
#define SENSOR_STATE_AND_EVENT                                                      \
	0x0A, 0x01, 0x02,       /* Usage (Sensor State) */                         \
	0x25, 0x06,             /* Logical Maximum (6) */                          \
	0x75, 0x08,             /* Report Size (8) */                              \
	0xA1, 0x02,             /* Collection (Logical) */                         \
	0x1A, 0x00, 0x08,       /*   Usage Minimum (State: Undefined) */           \
	0x2A, 0x06, 0x08,       /*   Usage Maximum (State: Error) */               \
	0x81, 0x00,             /*   Input (Data, Array, Absolute) */              \
	0xC0,                   /* End Collection */                               \
	0x0A, 0x02, 0x02,       /* Usage (Sensor Event) */                         \
	0x25, 0x05,             /* Logical Maximum (5) */                          \
	0xA1, 0x02,             /* Collection (Logical) */                         \
	0x1A, 0x10, 0x08,       /*   Usage Minimum (Event: Unknown) */             \
	0x2A, 0x15, 0x08,       /*   Usage Maximum (Event: Change Sensitivity) */  \
	0x81, 0x00,             /*   Input (Data, Array, Absolute) */              \
	0xC0                    /* End Collection */

/*
 * Game controller (firmware 0.20.2): a stick that the head's tilt from where
 * it rests moves (joy_update()), and 16 buttons that taps and gestures press
 * ("pad <1-16>"). Sent only while enabled for the device ("hid enable
 * gamepad"), and only then in the report map it reads (report_map_read()).
 */
#define GAMEPAD_COLLECTION \
	0x05, 0x01,             /* Usage Page (Generic Desktop) */			\
	0x09, 0x05,             /* Usage (Game Pad) */					\
	0xA1, 0x01,             /* Collection (Application) */				\
	0x85, REPORT_ID_GAMEPAD, /*   Report ID */					\
	0x05, 0x09,             /*   Usage Page (Button) */				\
	0x19, 0x01,             /*   Usage Minimum (1) */				\
	0x29, 0x10,             /*   Usage Maximum (16) */				\
	0x15, 0x00,             /*   Logical Minimum (0) */				\
	0x25, 0x01,             /*   Logical Maximum (1) */				\
	0x75, 0x01,             /*   Report Size (1) */					\
	0x95, 0x10,             /*   Report Count (16) */				\
	0x81, 0x02,             /*   Input (Data, Variable, Absolute) */		\
	0x05, 0x01,             /*   Usage Page (Generic Desktop) */			\
	0x09, 0x01,             /*   Usage (Pointer) */					\
	0xA1, 0x00,             /*   Collection (Physical) */				\
	0x09, 0x30,             /*     Usage (X) */					\
	0x09, 0x31,             /*     Usage (Y) */					\
	0x16, 0x01, 0x80,       /*     Logical Minimum (-32767) */			\
	0x26, 0xFF, 0x7F,       /*     Logical Maximum (32767) */			\
	0x75, 0x10,             /*     Report Size (16) */				\
	0x95, 0x02,             /*     Report Count (2) */				\
	0x81, 0x02,             /*     Input (Data, Variable, Absolute) */		\
	0xC0,                   /*   End Collection */					\
	0xC0                    /* End Collection */

#define GAMEPAD_MAP_LEN sizeof((const uint8_t[]){ GAMEPAD_COLLECTION })

/* Report map of the mouse and keyboard service. */
static const uint8_t pointer_report_map[] = {
	/* ------------------------------------------------------- Mouse --- */
	0x05, 0x01,             /* Usage Page (Generic Desktop) */
	0x09, 0x02,             /* Usage (Mouse) */
	0xA1, 0x01,             /* Collection (Application) */
	0x85, REPORT_ID_MOUSE,  /*   Report ID */
	0x09, 0x01,             /*   Usage (Pointer) */
	0xA1, 0x00,             /*   Collection (Physical) */
	0x05, 0x09,             /*     Usage Page (Button) */
	0x19, 0x01,             /*     Usage Minimum (1) */
	0x29, 0x05,             /*     Usage Maximum (5) */
	0x15, 0x00,             /*     Logical Minimum (0) */
	0x25, 0x01,             /*     Logical Maximum (1) */
	0x75, 0x01,             /*     Report Size (1) */
	0x95, 0x05,             /*     Report Count (5) */
	0x81, 0x02,             /*     Input (Data, Variable, Absolute) */
	0x75, 0x03,             /*     Report Size (3) */
	0x95, 0x01,             /*     Report Count (1) */
	0x81, 0x01,             /*     Input (Constant) */
	0x05, 0x01,             /*     Usage Page (Generic Desktop) */
	0x09, 0x30,             /*     Usage (X) */
	0x09, 0x31,             /*     Usage (Y) */
	0x16, 0x01, 0x80,       /*     Logical Minimum (-32767) */
	0x26, 0xFF, 0x7F,       /*     Logical Maximum (32767) */
	0x75, 0x10,             /*     Report Size (16) */
	0x95, 0x02,             /*     Report Count (2) */
	0x81, 0x06,             /*     Input (Data, Variable, Relative) */
	0x09, 0x38,             /*     Usage (Wheel) */
	0x15, 0x81,             /*     Logical Minimum (-127) */
	0x25, 0x7F,             /*     Logical Maximum (127) */
	0x75, 0x08,             /*     Report Size (8) */
	0x95, 0x01,             /*     Report Count (1) */
	0x81, 0x06,             /*     Input (Data, Variable, Relative) */
	0xC0,                   /*   End Collection */
	0xC0,                   /* End Collection */

	/* ---------------------------------------------------- Keyboard --- */
	0x05, 0x01,             /* Usage Page (Generic Desktop) */
	0x09, 0x06,             /* Usage (Keyboard) */
	0xA1, 0x01,             /* Collection (Application) */
	0x85, REPORT_ID_KEYBOARD, /* Report ID */
	0x05, 0x07,             /*   Usage Page (Keyboard) */
	0x19, 0xE0,             /*   Usage Minimum (Left Control) */
	0x29, 0xE7,             /*   Usage Maximum (Right GUI) */
	0x15, 0x00,             /*   Logical Minimum (0) */
	0x25, 0x01,             /*   Logical Maximum (1) */
	0x75, 0x01,             /*   Report Size (1) */
	0x95, 0x08,             /*   Report Count (8) */
	0x81, 0x02,             /*   Input (Data, Variable, Absolute) */
	0x75, 0x08,             /*   Report Size (8) */
	0x95, 0x01,             /*   Report Count (1) */
	0x81, 0x01,             /*   Input (Constant) */
	0x05, 0x08,             /*   Usage Page (LEDs) */
	0x19, 0x01,             /*   Usage Minimum (Num Lock) */
	0x29, 0x05,             /*   Usage Maximum (Kana) */
	0x75, 0x01,             /*   Report Size (1) */
	0x95, 0x05,             /*   Report Count (5) */
	0x91, 0x02,             /*   Output (Data, Variable, Absolute) */
	0x75, 0x03,             /*   Report Size (3) */
	0x95, 0x01,             /*   Report Count (1) */
	0x91, 0x01,             /*   Output (Constant) */
	0x05, 0x07,             /*   Usage Page (Keyboard) */
	0x19, 0x00,             /*   Usage Minimum (0) */
	0x29, 0x65,             /*   Usage Maximum (101) */
	0x15, 0x00,             /*   Logical Minimum (0) */
	0x25, 0x65,             /*   Logical Maximum (101) */
	0x75, 0x08,             /*   Report Size (8) */
	0x95, 0x06,             /*   Report Count (6) */
	0x81, 0x00,             /*   Input (Data, Array) */
	0xC0,                   /* End Collection */

	/*
	 * Which way up the board is: sent as an input report the moment it
	 * changes, and readable as a feature report at any time. Its own
	 * application collection, so that mouse, keyboard and sensor drivers,
	 * which do not know it, leave it alone. In this service's map because
	 * the sensor service's is near its 512 bytes.
	 */
	0x06, 0x00, 0xFF,       /* Usage Page (Vendor Defined 0xFF00) */
	0x09, 0x01,             /* Usage (Cato orientation) */
	0xA1, 0x01,             /* Collection (Application) */
	0x85, REPORT_ID_6D,     /*   Report ID */
	0x15, 0x00,             /*   Logical Minimum (0) */
	0x75, 0x08,             /*   Report Size (8) */
	0x95, 0x01,             /*   Report Count (1) */
	0x09, 0x02,             /*   Usage (6D position: 0 none, 1 +X up, 2 -X up, ... 6 -Z up) */
	0x25, 0x06,             /*   Logical Maximum (6) */
	0x81, 0x02,             /*   Input (Data, Variable, Absolute) */
	0x09, 0x03,             /*   Usage (6D position bits: ZH ZL YH YL XH XL) */
	0x25, 0x3F,             /*   Logical Maximum (63) */
	0x81, 0x02,             /*   Input (Data, Variable, Absolute) */
	0x09, 0x02,             /*   Usage (6D position) */
	0x25, 0x06,             /*   Logical Maximum (6) */
	0xB1, 0x03,             /*   Feature (Constant, Variable, Absolute): read only */
	0x09, 0x03,             /*   Usage (6D position bits) */
	0x25, 0x3F,             /*   Logical Maximum (63) */
	0xB1, 0x03,             /*   Feature (Constant, Variable, Absolute): read only */
	0xC0,                   /* End Collection */

	/*
	 * Consumer control: any usage of the consumer page up to 0x3FF, which
	 * holds every one a TV or computer acts on, as one 16-bit array entry:
	 * the key held, or 0 when none is. One at a time, as remotes send them.
	 */
	0x05, 0x0C,             /* Usage Page (Consumer) */
	0x09, 0x01,             /* Usage (Consumer Control) */
	0xA1, 0x01,             /* Collection (Application) */
	0x85, REPORT_ID_CONSUMER, /* Report ID */
	0x19, 0x00,             /*   Usage Minimum (0) */
	0x2A, 0xFF, 0x03,       /*   Usage Maximum (0x3FF) */
	0x15, 0x00,             /*   Logical Minimum (0) */
	0x26, 0xFF, 0x03,       /*   Logical Maximum (0x3FF) */
	0x75, 0x10,             /*   Report Size (16) */
	0x95, 0x01,             /*   Report Count (1) */
	0x81, 0x00,             /*   Input (Data, Array, Absolute) */
	0xC0,                   /* End Collection */

	/* Last: a device with its game controller off reads the map up to here (report_map_read()). */
	GAMEPAD_COLLECTION
};

/* Report map of the sensor service. */
static const uint8_t sensor_report_map[] = {
	0x05, 0x20,             /* Usage Page (Sensor) */
	0x09, 0x01,             /* Usage (Sensor: collection of sensors) */
	0xA1, 0x01,             /* Collection (Application) */

	0x85, REPORT_ID_ACCEL,  /*   Report ID */
	0x09, 0x73,             /*   Usage (Motion: Accelerometer 3D) */
	0xA1, 0x00,             /*   Collection (Physical) */
	SENSOR_PROPERTIES(0x52, 0x0D), /* data field: Acceleration, in mg */
	SENSOR_STATE_AND_EVENT,
	0x0A, 0x53, 0x04,       /*     Usage (Acceleration Axis X) */
	0x0A, 0x54, 0x04,       /*     Usage (Acceleration Axis Y) */
	0x0A, 0x55, 0x04,       /*     Usage (Acceleration Axis Z) */
	0x16, 0x01, 0x80,       /*     Logical Minimum (-32767) */
	0x26, 0xFF, 0x7F,       /*     Logical Maximum (32767) */
	0x75, 0x10,             /*     Report Size (16) */
	0x95, 0x03,             /*     Report Count (3) */
	0x81, 0x02,             /*     Input (Data, Variable, Absolute) */
	0xC0,                   /*   End Collection */

	0x85, REPORT_ID_GYRO,   /*   Report ID */
	0x09, 0x76,             /*   Usage (Motion: Gyrometer 3D) */
	0xA1, 0x00,             /*   Collection (Physical) */
	SENSOR_PROPERTIES(0x56, 0x0F), /* data field: Angular Velocity, 0.1 deg/s */
	SENSOR_STATE_AND_EVENT,
	0x0A, 0x57, 0x04,       /*     Usage (Angular Velocity X) */
	0x0A, 0x58, 0x04,       /*     Usage (Angular Velocity Y) */
	0x0A, 0x59, 0x04,       /*     Usage (Angular Velocity Z) */
	0x16, 0x01, 0x80,       /*     Logical Minimum (-32767) */
	0x26, 0xFF, 0x7F,       /*     Logical Maximum (32767) */
	0x75, 0x10,             /*     Report Size (16) */
	0x95, 0x03,             /*     Report Count (3) */
	0x81, 0x02,             /*     Input (Data, Variable, Absolute) */
	0xC0,                   /*   End Collection */

	0x85, REPORT_ID_ORIENTATION, /* Report ID */
	0x09, 0x8A,             /*   Usage (Orientation: Device Orientation) */
	0xA1, 0x00,             /*   Collection (Physical) */
	SENSOR_PROPERTIES(0x83, 0x0C), /* data field: Quaternion, 1/10000 */
	SENSOR_STATE_AND_EVENT,
	0x0A, 0x83, 0x04,       /*     Usage (Orientation: Quaternion) */
	0x16, 0xF0, 0xD8,       /*     Logical Minimum (-10000) */
	0x26, 0x10, 0x27,       /*     Logical Maximum (10000) */
	0x75, 0x10,             /*     Report Size (16) */
	0x95, 0x04,             /*     Report Count (4): x, y, z, w */
	0x81, 0x02,             /*     Input (Data, Variable, Absolute) */
	0xC0,                   /*   End Collection */

	0xC0,                   /* End Collection */
};

BUILD_ASSERT(sizeof(pointer_report_map) <= 512 && sizeof(sensor_report_map) <= 512,
	     "A HID over GATT report map cannot exceed 512 bytes");

/* Bytes of the mouse report that are relative (movement and wheel). */
static const uint8_t mouse_relative_mask[] = { 0x3E };

BT_HIDS_DEF(pointer_hids, MOUSE_REPORT_LEN, KEYBOARD_REPORT_LEN, D6D_REPORT_LEN,
	    CONSUMER_REPORT_LEN, GAMEPAD_REPORT_LEN, KEYBOARD_LED_LEN, D6D_REPORT_LEN);

/* The 6D, consumer and game controller input reports' places among the mouse and keyboard service's. */
#define D6D_INPUT_INDEX      2
#define CONSUMER_INPUT_INDEX 3
#define GAMEPAD_INPUT_INDEX  4
BT_HIDS_DEF(sensor_hids, SENSOR3_REPORT_LEN, SENSOR3_REPORT_LEN, ORIENTATION_REPORT_LEN,
	    SENSOR_FEATURE_LEN, SENSOR_FEATURE_LEN, SENSOR_FEATURE_LEN);

/* Which service each input report belongs to, and its position there. */
static const struct {
	struct bt_hids *service;
	uint8_t index;
} report_route[INPUT_COUNT] = {
	[INPUT_MOUSE] = { &pointer_hids, 0 },
	[INPUT_KEYBOARD] = { &pointer_hids, 1 },
	[INPUT_ACCEL] = { &sensor_hids, 0 },
	[INPUT_GYRO] = { &sensor_hids, 1 },
	[INPUT_ORIENTATION] = { &sensor_hids, 2 },
	[INPUT_CONSUMER] = { &pointer_hids, CONSUMER_INPUT_INDEX },
	[INPUT_GAMEPAD] = { &pointer_hids, GAMEPAD_INPUT_INDEX },
};

static const char *const report_names[INPUT_COUNT] = {
	"mouse", "keyboard", "accel", "gyro", "orientation", "consumer", "gamepad",
};

#define SENSOR_REPORTS (BIT(INPUT_ACCEL) | BIT(INPUT_GYRO) | BIT(INPUT_ORIENTATION))
#define ALL_REPORTS    BIT_MASK(INPUT_COUNT)

/*
 * The settings are kept for each paired device (peer) separately: which
 * reports it is sent, how often the sensor ones, and how the pointer behaves for
 * it. One host may want a mouse and another only the orientation.
 *
 * A peer without settings of its own has the defaults: every report off.
 */
/* Smoothing levels ("hid pointer smooth"): see smooth_rates(). */
#define POINTER_SMOOTH_MAX     10
#define POINTER_SMOOTH_DEFAULT 5
/* The joystick's settings ("hid pointer joystick"): see joy_update(). */
#define JOY_SPEED_MIN        1
#define JOY_SPEED_MAX        200
#define JOY_SPEED_DEFAULT    60
#define JOY_DEADZONE_MAX     200 /* tenths of a degree */
#define JOY_DEADZONE_DEFAULT 50
#define JOY_ACCEL_MAX        60
#define JOY_ACCEL_DEFAULT    10
#define JOY_RANGE_MIN        3
#define JOY_RANGE_MAX        60
#define JOY_RANGE_DEFAULT    15

struct pointer_config {
	uint8_t on;
	uint8_t speed;    /* pointer X counts per degree turned */
	uint8_t deadzone; /* turn rates below this, in tenths of a deg/s, are ignored */
	int8_t axis_x;    /* manual axes */
	int8_t axis_y;
	uint8_t manual;   /* 0: automatic axes */
	int8_t forward;   /* the board axis that points at the screen */
	uint8_t speed_y;  /* pointer Y counts per degree turned */
	uint8_t accel;    /* turn rate (deg/s) at which the speeds apply; 0: no acceleration */
	uint16_t floor;   /* past the dead zone, the pointer at least this fast (counts/s); 0: none */
	uint16_t ceiling; /* the pointer at most this fast (counts/s); 0: none */
	uint8_t smooth;   /* smoothing, 0 (none) to POINTER_SMOOTH_MAX */
	/* Joystick (firmware 0.20.2; joy_update()): */
	uint8_t mode;         /* POINTER_MODE_TURN or POINTER_MODE_JOYSTICK */
	uint8_t joy_speed;    /* pointer counts/s per degree of tilt past the dead zone */
	uint8_t joy_deadzone; /* tilts smaller than this, in tenths of a degree, move nothing */
	uint8_t joy_accel;    /* tilt (degrees past the dead zone) at which joy_speed applies; 0: none */
	uint8_t joy_range;    /* tilt (degrees past the dead zone) that is the game controller's full stick */
} __packed;

/* How turning the Cato moves the pointer ("hid pointer mode"). */
#define POINTER_MODE_TURN     0 /* the pointer moves as fast as the head turns */
#define POINTER_MODE_JOYSTICK 1 /* the further the head tilts from rest, the faster */

struct hid_profile {
	uint8_t enabled; /* reports switched on with "hid enable", bit per INPUT_ index */
	uint8_t rate;    /* sensor reports per second */
	struct pointer_config pointer;
} __packed;

/*
 * A peer's own settings. Stored as it is, under "hid/peer/<slot>". format:
 * PROFILE_FORMAT. Older records are shorter (see hid_settings_set()):
 * firmware 0.11.0 and before had no format and the dead zone in whole deg/s;
 * 0.11.1 had format 1, and no floor or ceiling; 0.11.2 to 0.20.0 had format 2,
 * and no smoothing; 0.20.1 had format 3, and no joystick.
 */
struct peer_profile {
	bt_addr_le_t addr;
	uint8_t used;
	struct hid_profile profile;
	uint8_t format;
} __packed;

#define PROFILE_FORMAT 4
/*
 * Records as earlier firmware kept them: format 3 without the joystick (5
 * bytes); format 2 without smoothing (1 byte) too; 0.11.1's without floor and
 * ceiling (4 bytes) too; 0.11.0's without format.
 */
#define PROFILE_JOY_BYTES    5
#define PROFILE_LEN_FORMAT_3 (sizeof(struct peer_profile) - PROFILE_JOY_BYTES)
#define PROFILE_LEN_FORMAT_2 (PROFILE_LEN_FORMAT_3 - sizeof(uint8_t))
#define PROFILE_LEN_0_11_1   (PROFILE_LEN_FORMAT_2 - 2 * sizeof(uint16_t))
#define PROFILE_LEN_0_11_0   (PROFILE_LEN_0_11_1 - 1)

/*
 * A peer whose pointer settings are kept the same as another's ("hid pointer
 * sync <bond>"): all but on, which is each device's own. The devices linked
 * this way, however many and in either direction, are a sync group: a change
 * on any of them changes them all (firmware 0.15.1; before, only the device
 * followed passed its changes on, and changing a follower ended its link).
 * Kept apart from the peer's settings, under "hid/follow/<slot>", so that
 * firmware from before reads those as ever.
 */
struct follow_link {
	uint8_t following;
	bt_addr_le_t follows;
} __packed;

static struct hid_profile defaults = {
	.enabled = 0,
	.rate = SENSOR_RATE_DEFAULT,
	.pointer = { .on = 0, .speed = 20, .deadzone = 20, .axis_x = -3, .axis_y = -1,
		     .manual = 0, .forward = 2, .speed_y = 20, .accel = 60, .floor = 0,
		     .ceiling = 0, .smooth = POINTER_SMOOTH_DEFAULT, .mode = POINTER_MODE_TURN,
		     .joy_speed = JOY_SPEED_DEFAULT, .joy_deadzone = JOY_DEADZONE_DEFAULT,
		     .joy_accel = JOY_ACCEL_DEFAULT, .joy_range = JOY_RANGE_DEFAULT },
};

/*
 * What firmware before 0.3.1 kept, one set for every host: read at the start,
 * handed to the devices paired then, and removed (hid_old_settings()).
 */
static struct {
	bool found;
	uint8_t enabled;
	uint8_t rate; /* 0: none */
} old_shared;

static struct peer_profile peers[CONFIG_BT_MAX_PAIRED];
static struct follow_link links[CONFIG_BT_MAX_PAIRED]; /* by the slot in peers[] */
/* What is stored of each (peers_lock): only a change is written. */
static struct follow_link links_stored[CONFIG_BT_MAX_PAIRED];

#define LINK(peer) (&links[(peer) - peers])

/*
 * Held while peers[] is changed or stored: by the shell commands (each shell,
 * USB and Bluetooth, has a thread of its own), by tv.c choosing a TV, and by a
 * bond being removed. The sensor thread only reads, a byte at a time.
 */
static K_MUTEX_DEFINE(peers_lock);

static struct peer_profile *peer_find(const bt_addr_le_t *addr)
{
	ARRAY_FOR_EACH_PTR(peers, peer) {
		if (peer->used && bt_addr_le_eq(&peer->addr, addr)) {
			return peer;
		}
	}
	return NULL;
}

/* The settings that apply to a peer: its own, or the defaults. */
static const struct hid_profile *profile_of(const bt_addr_le_t *addr)
{
	const struct peer_profile *peer = peer_find(addr);

	return peer != NULL ? &peer->profile : &defaults;
}

/* What applies to a device that is not in the profile in use (profile.c): nothing is on. */
static const struct hid_profile silent = { .rate = SENSOR_RATE_DEFAULT };

static const struct hid_profile *profile_for(struct bt_conn *conn)
{
	const bt_addr_le_t *addr = bt_conn_get_dst(conn);

	return profile_allows(addr) ? profile_of(addr) : &silent;
}

/*
 * What a host has asked of each sensor through its property report. A sensor
 * report is sent only if it is enabled here and the host has not turned its
 * events or power off.
 */
static struct {
	uint8_t reporting_state;
	uint8_t power_state;
} host_request[INPUT_COUNT] = {
	[INPUT_ACCEL] = { REPORTING_ALL_EVENTS, POWER_D0_FULL },
	[INPUT_GYRO] = { REPORTING_ALL_EVENTS, POWER_D0_FULL },
	[INPUT_ORIENTATION] = { REPORTING_ALL_EVENTS, POWER_D0_FULL },
};

/* Input reports that at least one host is currently subscribed to (bit per INPUT_ index). */
static atomic_t subscribed;
static atomic_t host_count;
/* A report interval a host asked for in a property report; 0 if none has. */
static atomic_t host_rate_hz;

static bool report_enabled(const struct hid_profile *profile, int index)
{
	return (profile->enabled & BIT(index)) != 0;
}

static int sensor_rate(const struct hid_profile *profile)
{
	int asked = atomic_get(&host_rate_hz);

	return asked != 0 ? asked : profile->rate;
}

/* A sensor report goes out if it is enabled and the host wants its events. */
static bool sensor_wanted(const struct hid_profile *profile, int index)
{
	uint8_t reporting = host_request[index].reporting_state;

	return report_enabled(profile, index) &&
	       host_request[index].power_state != POWER_D4_OFF &&
	       reporting != REPORTING_NO_EVENTS && reporting != REPORTING_NO_EVENTS_WAKE;
}
static uint8_t keyboard_leds;

/*
 * The pointer: turning the board moves it. Board axes are stored as
 * 1, 2, 3 for x, y, z and negative for the opposite direction.
 *
 * Automatic axes work the directions out from gravity, however the board is
 * held: turning about the vertical moves the pointer sideways, and tipping the
 * board's "forward" axis up or down moves it up or down. Manual axes tie each
 * pointer axis to one gyroscope axis instead.
 */
#define POINTER_SPEED_MIN     1
#define POINTER_SPEED_MAX     200
#define POINTER_DEADZONE_MAX  200 /* tenths of a deg/s */
#define POINTER_FLOOR_MAX     2000  /* counts/s */
#define POINTER_CEILING_MIN   100
#define POINTER_CEILING_MAX   30000
#define POINTER_ACCEL_MAX     250

static bool pointer_config_valid(const struct pointer_config *config)
{
	return config->on <= 1 &&
	       config->speed >= POINTER_SPEED_MIN && config->speed <= POINTER_SPEED_MAX &&
	       config->speed_y >= POINTER_SPEED_MIN && config->speed_y <= POINTER_SPEED_MAX &&
	       config->deadzone <= POINTER_DEADZONE_MAX &&
	       abs(config->axis_x) >= 1 && abs(config->axis_x) <= 3 &&
	       abs(config->axis_y) >= 1 && abs(config->axis_y) <= 3 &&
	       config->manual <= 1 &&
	       abs(config->forward) >= 1 && abs(config->forward) <= 3 &&
	       config->floor <= POINTER_FLOOR_MAX && config->smooth <= POINTER_SMOOTH_MAX &&
	       config->mode <= POINTER_MODE_JOYSTICK &&
	       config->joy_speed >= JOY_SPEED_MIN && config->joy_speed <= JOY_SPEED_MAX &&
	       config->joy_deadzone <= JOY_DEADZONE_MAX && config->joy_accel <= JOY_ACCEL_MAX &&
	       config->joy_range >= JOY_RANGE_MIN && config->joy_range <= JOY_RANGE_MAX &&
	       (config->ceiling == 0 ||
		(config->ceiling >= POINTER_CEILING_MIN && config->ceiling <= POINTER_CEILING_MAX &&
		 config->floor < config->ceiling));
}

static bool pointer_active(const struct hid_profile *profile)
{
	return profile->pointer.on && report_enabled(profile, INPUT_MOUSE);
}

/* ------------------------------------------------------------- sending --- */

/* No send buffer free: the stack's answer when every one is taken. */
static bool out_of_buffers(int err)
{
	return err == -ENOMEM || err == -ENOBUFS || err == -EAGAIN;
}

/* Each input report's sender, for "link buffers" (link.c). */
static const enum link_sender report_sender[INPUT_COUNT] = {
	[INPUT_MOUSE] = LINK_MOUSE, [INPUT_KEYBOARD] = LINK_KEYBOARD,
	[INPUT_ACCEL] = LINK_SENSOR, [INPUT_GYRO] = LINK_SENSOR, [INPUT_ORIENTATION] = LINK_SENSOR,
	[INPUT_CONSUMER] = LINK_CONSUMER, [INPUT_GAMEPAD] = LINK_GAMEPAD,
};

/*
 * Every input report goes out through send_lock, and the system work queue
 * waits for it SEND_LOCK_WORK_MS at most (firmware 0.17.3).
 *
 * Nordic's HID service holds a lock of its own through each send, and a
 * thread other than the system work queue waits there, with no time limit,
 * for a free send buffer: the sensor thread does, with the pointer on and every
 * buffer taken. A work item sending a report (the 6D position, Tapper) then
 * waited for that lock on the system work queue, and the work queue is where
 * Zephyr sends the notifications it packs together for hosts that take
 * several at once (CONFIG_BT_GATT_NOTIFY_MULTIPLE): those were never sent, no
 * buffer came free, and the watchdog restarted the Cato (Cato_A67E, firmware
 * 0.17.2's crash log). Now a work item that cannot have send_lock within
 * SEND_LOCK_WORK_MS gives up, as if no buffer were free, and the work queue
 * runs on. The wait is not none: the work queue's priority is above the
 * sensor thread's, and may find it in the middle of an ordinary send, which,
 * lifted to the work queue's priority while it holds the lock, ends at once.
 */
#define SEND_LOCK_WORK_MS 50

static K_MUTEX_DEFINE(send_lock);

/* Takes send_lock: on the system work queue within SEND_LOCK_WORK_MS or not at all. */
static bool send_lock_take(void)
{
	const bool work_queue = k_current_get() == k_work_queue_thread_get(&k_sys_work_q);

	return k_mutex_lock(&send_lock, work_queue ? K_MSEC(SEND_LOCK_WORK_MS) : K_FOREVER) == 0;
}

/*
 * Per connection, the reports that left something held down there: a button,
 * a key (bit per INPUT_ index). Set under send_lock, with the send.
 */
static atomic_t reports_down[CONFIG_BT_MAX_CONN];

/* Per connection, when it was last sent a report, or was made: the uptime in ms, 32 bits of it. */
static atomic_t used_at[CONFIG_BT_MAX_CONN];

uint32_t hid_unused_ms(struct bt_conn *conn)
{
	return k_uptime_get_32() - (uint32_t)atomic_get(&used_at[bt_conn_index(conn)]);
}

/* Whether a report says that something is held down; a movement or a sensor's says nothing of it. */
static bool report_holds(uint8_t index, const uint8_t *data, uint8_t len)
{
	switch (index) {
	case INPUT_MOUSE:
		return data[0] != 0;
	case INPUT_KEYBOARD:
	case INPUT_CONSUMER:
	case INPUT_GAMEPAD:
		for (int i = 0; i < len; i++) {
			if (data[i] != 0) {
				return true;
			}
		}
		return false;
	default:
		return false;
	}
}

/*
 * With send_lock held: whether this report may go to this host. One that is
 * not in the profile in use (profile.c) gets none, but for the one that lets
 * go of what an earlier report left held down: once.
 */
static bool report_may_go(struct bt_conn *conn, uint8_t index, const uint8_t *data, uint8_t len)
{
	return profile_allows(bt_conn_get_dst(conn)) ||
	       (atomic_test_bit(&reports_down[bt_conn_index(conn)], index) &&
		!report_holds(index, data, len));
}

/*
 * For a moment, while a device is told that its report map changed (map_check()):
 * movement and the sensors' reports, which can keep every send buffer taken,
 * are not sent. Movement is kept (keep_backlog()); clicks and keys go out.
 */
static atomic_t reports_held;

/*
 * Sends an input report to one host. Fails if it has not subscribed to it, if
 * it is not in the profile in use (-EPERM), or if no send buffer is free
 * (-EAGAIN also when the system work queue waited too long for send_lock).
 * "link buffers" counts both those sent and those that found no buffer.
 */
static int send_to(struct bt_conn *conn, uint8_t index, const uint8_t *data, uint8_t len)
{
	int err = -EAGAIN;

	if (atomic_get(&reports_held) &&
	    (index == INPUT_ACCEL || index == INPUT_GYRO || index == INPUT_ORIENTATION ||
	     (index == INPUT_MOUSE && !report_holds(index, data, len) &&
	      !atomic_test_bit(&reports_down[bt_conn_index(conn)], index)))) {
		return -EAGAIN;
	}
	if (send_lock_take()) {
		err = -EPERM;
		if (report_may_go(conn, index, data, len)) {
			err = bt_hids_inp_rep_send(report_route[index].service, conn,
						   report_route[index].index, data, len, NULL);
		}
		if (err == 0) {
			atomic_set(&used_at[bt_conn_index(conn)], (atomic_val_t)k_uptime_get_32());
			atomic_set_bit_to(&reports_down[bt_conn_index(conn)], index,
					  report_holds(index, data, len));
		}
		k_mutex_unlock(&send_lock);
	}

	if (err == 0) {
		link_sent(report_sender[index]);
	} else if (out_of_buffers(err)) {
		link_no_buffer(report_sender[index]);
	}
	return err;
}

/*
 * The peer that "hid" commands are about: the one chosen with "hid peer", or
 * the only one there is. See selected_peer().
 */
static bt_addr_le_t selected;
static bool have_selected;

/*
 * Sends an input report to the selected peer, for the commands that act as a
 * mouse or keyboard. Returns 1 if it took it, 0 if not (or not connected).
 */
static int send_report(uint8_t index, const uint8_t *data, uint8_t len)
{
	struct bt_conn *conn = bt_conn_lookup_addr_le(BT_ID_DEFAULT, &selected);
	int sent = 0;

	if (conn != NULL) {
		sent = send_to(conn, index, data, len) == 0;
		bt_conn_unref(conn);
	}
	return sent;
}

/*
 * A connection's place in the HID services, taken and given up on the system
 * work queue without waiting there for long (firmware 0.19.2).
 *
 * Nordic's HID services hold a lock of their own (each one's conn_ctx mutex)
 * through each send, and the sensor thread, sending with the pointer or motion
 * reports on, may hold it a long time, waiting for a free send buffer.
 * bt_hids_connected() and bt_hids_disconnected() take the same lock, with no
 * time limit, and were called from the connected and disconnected callbacks,
 * on the system work queue: the work queue waited, no send buffer came free
 * (they are freed there), and the watchdog restarted the Cato (Cato_A67E,
 * firmware 0.17.3's crash log: a disconnect while the sensor thread sent).
 *
 * Now the callbacks queue the change, holding a reference to the connection,
 * and hids_work makes the changes in order, each once it has both services'
 * locks within SEND_LOCK_WORK_MS; if not, it lets the work queue run on and
 * tries again HIDS_RETRY_MS later. The reference keeps the connection object
 * from being reused for another meanwhile, so a later connection never meets
 * an earlier one's place. The locks are recursive: the HID calls inside take
 * them again at once.
 */
#define HIDS_RETRY_MS 10
#define HIDS_OPS (2 * CONFIG_BT_MAX_CONN) /* at most one join and one leave each */

struct hids_op {
	struct bt_conn *conn; /* a reference, given up once done */
	bool join;
};

static struct hids_op hids_ops[HIDS_OPS]; /* hids_ops_lock */
static size_t hids_ops_head, hids_ops_count; /* hids_ops_lock */
static struct k_spinlock hids_ops_lock;

static void hids_work_handler(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(hids_work, hids_work_handler);

/* Both services' locks within SEND_LOCK_WORK_MS each, or neither. */
static bool hids_locks_take(void)
{
	struct k_mutex *pointer_lock = pointer_hids.conn_ctx->mutex;
	struct k_mutex *sensor_lock = sensor_hids.conn_ctx->mutex;

	if (k_mutex_lock(pointer_lock, K_MSEC(SEND_LOCK_WORK_MS)) != 0) {
		return false;
	}
	if (k_mutex_lock(sensor_lock, K_MSEC(SEND_LOCK_WORK_MS)) != 0) {
		k_mutex_unlock(pointer_lock);
		return false;
	}
	return true;
}

static void hids_locks_give(void)
{
	k_mutex_unlock(sensor_hids.conn_ctx->mutex);
	k_mutex_unlock(pointer_hids.conn_ctx->mutex);
}

/* Both locks held. */
static void hids_join(struct bt_conn *conn)
{
	int err = bt_hids_connected(&pointer_hids, conn);

	if (!err) {
		err = bt_hids_connected(&sensor_hids, conn);
		if (err) {
			bt_hids_disconnected(&pointer_hids, conn);
		}
	}
	if (err) {
		LOG_WRN("HID service could not take the connection (err %d)", err);
	} else {
		atomic_inc(&host_count);
	}
}

/* Both locks held. */
static void hids_leave(struct bt_conn *conn)
{
	bt_hids_disconnected(&sensor_hids, conn);
	if (bt_hids_disconnected(&pointer_hids, conn) == 0) {
		atomic_dec(&host_count);
	}
}

static void hids_work_handler(struct k_work *work)
{
	for (;;) {
		k_spinlock_key_t key = k_spin_lock(&hids_ops_lock);
		struct hids_op op;

		if (hids_ops_count == 0) {
			k_spin_unlock(&hids_ops_lock, key);
			return;
		}
		op = hids_ops[hids_ops_head];
		k_spin_unlock(&hids_ops_lock, key);

		if (!hids_locks_take()) {
			/* A send is waiting for a buffer: let the work queue free one. */
			k_work_reschedule(&hids_work, K_MSEC(HIDS_RETRY_MS));
			return;
		}
		if (op.join) {
			hids_join(op.conn);
		} else {
			hids_leave(op.conn);
		}
		hids_locks_give();

		/* Only this handler takes from the queue: the one at its head is op. */
		key = k_spin_lock(&hids_ops_lock);
		hids_ops_head = (hids_ops_head + 1) % HIDS_OPS;
		hids_ops_count--;
		k_spin_unlock(&hids_ops_lock, key);
		bt_conn_unref(op.conn);
	}
}

static int hids_queue(struct bt_conn *conn, bool join)
{
	k_spinlock_key_t key = k_spin_lock(&hids_ops_lock);

	if (hids_ops_count == HIDS_OPS) {
		k_spin_unlock(&hids_ops_lock, key);
		LOG_ERR("HID service changes queue full: connection %s dropped",
			join ? "join" : "leave");
		return -ENOMEM;
	}
	hids_ops[(hids_ops_head + hids_ops_count) % HIDS_OPS] = (struct hids_op){
		.conn = bt_conn_ref(conn), .join = join,
	};
	hids_ops_count++;
	k_spin_unlock(&hids_ops_lock, key);
	k_work_reschedule(&hids_work, K_NO_WAIT);
	return 0;
}

/*
 * The report map a device reads names the game controller only if it is on for
 * that device (firmware 0.31.1). iPadOS turns down a whole HID service that
 * has a game controller it does not know: the iPad took the pointer's reports
 * and moved nothing. A service of its own for it would not do, as Android
 * looks at a device's first HID service only.
 *
 * Devices keep the map they once read, for as long as they are paired. So one
 * whose map is no longer right is sent Service Changed for this service, on
 * which it is to forget what it kept (map_send()). If its game controller was
 * just switched and it does not read the map again by itself, it is
 * disconnected and called back, once.
 *
 * What each connection has read, by bt_conn_index(). A long map is read in
 * pieces: all of them are of the map the first was of.
 */
enum { MAP_UNREAD, MAP_PLAIN, MAP_GAMEPAD };
static atomic_t map_seen[CONFIG_BT_MAX_CONN];

/* Which map each paired device has, or was told to read again: stored as "hid/map". */
static struct map_told {
	bt_addr_le_t addr;
	uint8_t map;
} __packed map_told[CONFIG_BT_MAX_PAIRED]; /* map_lock */
static struct k_spinlock map_lock;

/* Each connection's Service Changed on its way: the map it is about, and what is sent. */
static struct {
	struct bt_gatt_indicate_params params;
	uint16_t range[2];
	atomic_t busy;
	atomic_t map;
	atomic_t tries;
	atomic_t switched; /* its game controller was switched: see that it reads the map */
} map_tell[CONFIG_BT_MAX_CONN];

/* After a device connected: one that is new reads the map by itself first. */
#define MAP_CONNECTED_MS 5000
/* After its game controller was switched. */
#define MAP_SWITCHED_MS  500
/* The pointer's and the sensors' reports wait this long, so that a send buffer comes free. */
#define MAP_HOLD_MS      60
#define MAP_RETRY_MS     2000
#define MAP_TRIES        5
/* How long a device has to read the map again before it is reconnected; and while busy. */
#define MAP_READ_MS      3000
#define MAP_BUSY_MS      5000

static void map_check(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(map_work, map_check);
static void map_send(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(map_send_work, map_send);
static void map_reconnect(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(map_reconnect_work, map_reconnect);
static void map_store(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(map_store_work, map_store);

/* The map this device is to have: by its own settings, whichever profile is in use. */
static int map_wanted(struct bt_conn *conn)
{
	return report_enabled(profile_of(bt_conn_get_dst(conn)), INPUT_GAMEPAD) ? MAP_GAMEPAD
										 : MAP_PLAIN;
}

static int map_told_get(const bt_addr_le_t *addr)
{
	k_spinlock_key_t key = k_spin_lock(&map_lock);
	int map = MAP_UNREAD;

	ARRAY_FOR_EACH_PTR(map_told, told) {
		if (told->map != MAP_UNREAD && bt_addr_le_eq(&told->addr, addr)) {
			map = told->map;
		}
	}
	k_spin_unlock(&map_lock, key);
	return map;
}

/* MAP_UNREAD forgets the device. Written a second later, on the system work queue. */
static void map_told_set(const bt_addr_le_t *addr, int map)
{
	struct map_told *place = NULL;
	k_spinlock_key_t key;

	if (map_told_get(addr) == map || (map != MAP_UNREAD && !bt_le_bond_exists(BT_ID_DEFAULT, addr))) {
		return;
	}
	key = k_spin_lock(&map_lock);
	ARRAY_FOR_EACH_PTR(map_told, told) {
		if (told->map != MAP_UNREAD && bt_addr_le_eq(&told->addr, addr)) {
			place = told;
			break;
		}
		if (told->map == MAP_UNREAD && place == NULL) {
			place = told;
		}
	}
	/* As many as can be paired, and a removed one is forgotten: there is a place. */
	if (place != NULL) {
		bt_addr_le_copy(&place->addr, addr);
		place->map = map;
	}
	k_spin_unlock(&map_lock, key);
	k_work_schedule(&map_store_work, K_SECONDS(1));
}

static void map_store(struct k_work *work)
{
	struct map_told copy[CONFIG_BT_MAX_PAIRED];
	k_spinlock_key_t key = k_spin_lock(&map_lock);
	int err;

	memcpy(copy, map_told, sizeof(copy));
	k_spin_unlock(&map_lock, key);
	err = settings_save_one("hid/map", copy, sizeof(copy));
	if (err) {
		LOG_WRN("Could not store which report maps were read (err %d)", err);
	}
}

static ssize_t report_map_read(struct bt_conn *conn, const struct bt_gatt_attr *attr, void *buf,
			       uint16_t len, uint16_t offset)
{
	atomic_t *seen = &map_seen[bt_conn_index(conn)];
	uint16_t size = sizeof(pointer_report_map);

	if (offset == 0 || atomic_get(seen) == MAP_UNREAD) {
		const int map = map_wanted(conn);

		atomic_set(seen, map);
		map_told_set(bt_conn_get_dst(conn), map);
		LOG_INF("Report map read: %s game controller", map == MAP_GAMEPAD ? "with" : "no");
		/* Switched since: map_check() may have looked before this was noted. */
		if (map_wanted(conn) != map) {
			k_work_schedule(&map_work, K_MSEC(MAP_SWITCHED_MS));
		}
	}
	if (atomic_get(seen) == MAP_PLAIN) {
		size -= GAMEPAD_MAP_LEN;
	}
	return bt_gatt_attr_read(conn, attr, buf, len, offset, pointer_report_map, size);
}

/* Puts report_map_read() in the place of the HID service's own. Before any device connects. */
static int report_map_init(void)
{
	for (size_t i = 0; i < pointer_hids.gp.svc.attr_count; i++) {
		struct bt_gatt_attr *attr = &pointer_hids.gp.svc.attrs[i];

		if (bt_uuid_cmp(attr->uuid, BT_UUID_HIDS_REPORT_MAP) == 0) {
			attr->read = report_map_read;
			return 0;
		}
	}
	return -ENOENT;
}

/* Whether this is a paired device, ready, whose map is not the one it is to have. */
static bool map_stale(struct bt_conn *conn)
{
	const bt_addr_le_t *addr = bt_conn_get_dst(conn);
	const int wanted = map_wanted(conn);
	struct bt_conn_info info;

	if (control_owns(conn) || bt_conn_get_info(conn, &info) != 0 ||
	    info.state != BT_CONN_STATE_CONNECTED || bt_conn_get_security(conn) < BT_SECURITY_L2 ||
	    !bt_le_bond_exists(BT_ID_DEFAULT, addr)) {
		return false;
	}
	if (atomic_get(&map_seen[bt_conn_index(conn)]) == wanted) {
		map_told_set(addr, wanted); /* read while it was still pairing */
		return false;
	}
	return map_told_get(addr) != wanted;
}

static bool map_to_tell(struct bt_conn *conn)
{
	const uint8_t index = bt_conn_index(conn);

	return map_stale(conn) && !atomic_get(&map_tell[index].busy) &&
	       atomic_get(&map_tell[index].tries) < MAP_TRIES;
}

static void map_check_one(struct bt_conn *conn, void *user_data)
{
	bool *any = user_data;

	*any |= map_to_tell(conn);
}

/* If a device is to be told, the reports that never stop wait a moment first. */
static void map_check(struct k_work *work)
{
	bool any = false;

	bt_conn_foreach(BT_CONN_TYPE_LE, map_check_one, &any);
	if (any) {
		atomic_set(&reports_held, 1);
		k_work_schedule(&map_send_work, K_MSEC(MAP_HOLD_MS));
	}
}

/* The device has confirmed (err 0), or is gone. */
static void map_confirmed(struct bt_conn *conn, struct bt_gatt_indicate_params *params, uint8_t err)
{
	const uint8_t index = bt_conn_index(conn);

	if (err) {
		return;
	}
	LOG_INF("A device was told to read the report map again");
	map_told_set(bt_conn_get_dst(conn), atomic_get(&map_tell[index].map));
	if (atomic_get(&map_tell[index].switched)) {
		k_work_reschedule(&map_reconnect_work, K_MSEC(MAP_READ_MS));
	}
	/* Switched again meanwhile? */
	k_work_schedule(&map_work, K_MSEC(MAP_SWITCHED_MS));
}

static void map_sent(struct bt_gatt_indicate_params *params)
{
	atomic_clear(&map_tell[CONTAINER_OF(params, __typeof__(map_tell[0]), params) - map_tell].busy);
}

static void map_send_one(struct bt_conn *conn, void *user_data)
{
	const uint8_t index = bt_conn_index(conn);
	const struct bt_gatt_attr *attrs = pointer_hids.gp.svc.attrs;
	bool *failed = user_data;
	int err;

	if (!map_to_tell(conn) || !atomic_cas(&map_tell[index].busy, 0, 1)) {
		return;
	}
	atomic_inc(&map_tell[index].tries);
	atomic_set(&map_tell[index].map, map_wanted(conn));
	map_tell[index].range[0] = sys_cpu_to_le16(bt_gatt_attr_get_handle(&attrs[0]));
	map_tell[index].range[1] = sys_cpu_to_le16(
		bt_gatt_attr_get_handle(&attrs[pointer_hids.gp.svc.attr_count - 1]));
	map_tell[index].params = (struct bt_gatt_indicate_params){
		.uuid = BT_UUID_GATT_SC, .func = map_confirmed, .destroy = map_sent,
		.data = map_tell[index].range, .len = sizeof(map_tell[index].range),
	};
	err = bt_gatt_indicate(conn, &map_tell[index].params);
	if (err) {
		/* No send buffer free, or it has not asked for this yet. */
		LOG_INF("Could not tell a device of its report map yet (err %d)", err);
		atomic_clear(&map_tell[index].busy);
		*failed = true;
	}
}

static void map_send(struct k_work *work)
{
	bool failed = false;

	bt_conn_foreach(BT_CONN_TYPE_LE, map_send_one, &failed);
	atomic_clear(&reports_held);
	if (failed) {
		k_work_schedule(&map_work, K_MSEC(MAP_RETRY_MS));
	}
}

static void map_reconnect_one(struct bt_conn *conn, void *user_data)
{
	const uint8_t index = bt_conn_index(conn);
	bool *later = user_data;
	struct bt_conn_info info;

	if (control_owns(conn) || !atomic_get(&map_tell[index].switched) ||
	    bt_conn_get_info(conn, &info) != 0 || info.state != BT_CONN_STATE_CONNECTED) {
		return;
	}
	if (link_mcumgr_active()) {
		*later = true;
		return;
	}
	atomic_clear(&map_tell[index].switched);
	/* One that is not in the profile in use would not be called back. */
	if (atomic_get(&map_seen[index]) != map_wanted(conn) &&
	    profile_allows(bt_conn_get_dst(conn))) {
		LOG_INF("Reconnecting a device: its game controller was switched");
		(void)profile_reconnect(conn);
	}
}

/* Those switched that have not read the map since. */
static void map_reconnect(struct k_work *work)
{
	bool later = false;

	bt_conn_foreach(BT_CONN_TYPE_LE, map_reconnect_one, &later);
	if (later) {
		k_work_schedule(&map_reconnect_work, K_MSEC(MAP_BUSY_MS));
	}
}

void hid_secured(struct bt_conn *conn)
{
	k_work_schedule(&map_work, K_MSEC(MAP_CONNECTED_MS));
}

int hid_connected(struct bt_conn *conn)
{
	atomic_set(&map_seen[bt_conn_index(conn)], MAP_UNREAD);
	atomic_clear(&map_tell[bt_conn_index(conn)].tries);
	atomic_clear(&map_tell[bt_conn_index(conn)].switched);
	atomic_set(&used_at[bt_conn_index(conn)], (atomic_val_t)k_uptime_get_32());
	return hids_queue(conn, true);
}

static void tap_state_clear(struct bt_conn *conn);
static void pad_clear(struct bt_conn *conn);

void hid_disconnected(struct bt_conn *conn)
{
	/* Nothing held over for the next host in this place. */
	atomic_clear(&reports_down[bt_conn_index(conn)]);
	tap_state_clear(conn);
	pad_clear(conn);
	(void)hids_queue(conn, false);
}

static void on_subscription(uint8_t report_id, enum bt_hids_notify_evt evt)
{
	int index = -1;

	for (int i = 0; i < INPUT_COUNT; i++) {
		if (report_ids[i] == report_id) {
			index = i;
		}
	}
	if (index < 0) {
		return;
	}
	if (evt == BT_HIDS_CCCD_EVT_NOTIFY_ENABLED) {
		atomic_set_bit(&subscribed, index);
	} else {
		atomic_clear_bit(&subscribed, index);
	}
	LOG_DBG("Report %u notifications %s", report_id,
		evt == BT_HIDS_CCCD_EVT_NOTIFY_ENABLED ? "on" : "off");
}

static void on_keyboard_leds(struct bt_hids_rep *rep, struct bt_conn *conn, bool write)
{
	if (write && rep->size >= 1) {
		keyboard_leds = rep->data[0];
	}
}

/* Reads or writes the property report of one sensor. */
static void sensor_feature(int index, struct bt_hids_rep *rep, struct bt_conn *conn, bool write)
{
	const struct hid_profile *profile = conn != NULL ? profile_for(conn) : &defaults;
	uint8_t *data = rep->data;

	if (rep->size < SENSOR_FEATURE_LEN) {
		return;
	}

	if (write) {
		uint32_t interval_ms = sys_get_le32(&data[FEATURE_REPORT_INTERVAL]);

		host_request[index].reporting_state = data[FEATURE_REPORTING_STATE];
		host_request[index].power_state = data[FEATURE_POWER_STATE];

		/* One rate serves all three sensors; zero means "your default". */
		if (interval_ms != 0) {
			atomic_set(&host_rate_hz,
				   CLAMP(1000 / interval_ms, SENSOR_RATE_MIN, SENSOR_RATE_MAX));
		}
		return;
	}

	memset(data, 0, SENSOR_FEATURE_LEN);
	data[FEATURE_CONNECTION_TYPE] = CONNECTION_PC_EXTERNAL;
	data[FEATURE_REPORTING_STATE] = host_request[index].reporting_state;
	data[FEATURE_POWER_STATE] = host_request[index].power_state;
	data[FEATURE_SENSOR_STATE] = report_enabled(profile, index) ? SENSOR_STATE_READY
								   : SENSOR_STATE_NOT_AVAILABLE;
	sys_put_le32(1000 / sensor_rate(profile), &data[FEATURE_REPORT_INTERVAL]);
	sys_put_le16(0, &data[FEATURE_SENSITIVITY]);
}

static void on_accel_feature(struct bt_hids_rep *rep, struct bt_conn *conn, bool write)
{
	sensor_feature(INPUT_ACCEL, rep, conn, write);
}

static void on_gyro_feature(struct bt_hids_rep *rep, struct bt_conn *conn, bool write)
{
	sensor_feature(INPUT_GYRO, rep, conn, write);
}

static void on_orientation_feature(struct bt_hids_rep *rep, struct bt_conn *conn, bool write)
{
	sensor_feature(INPUT_ORIENTATION, rep, conn, write);
}

/* The 6D position, read only: a write is ignored. */
static void on_6d_feature(struct bt_hids_rep *rep, struct bt_conn *conn, bool write)
{
	if (write || rep->size < D6D_REPORT_LEN) {
		return;
	}
	rep->data[0] = (uint8_t)imu_6d_face();
	rep->data[1] = imu_6d_bits();
}

static int peers_init(void);

int hid_init(void)
{
	struct bt_hids_init_param pointer = { 0 };
	struct bt_hids_init_param sensors = { 0 };
	struct bt_hids_inp_rep *in;
	int err;

	pointer.rep_map.data = pointer_report_map;
	pointer.rep_map.size = sizeof(pointer_report_map);
	pointer.info.bcd_hid = 0x0111;
	pointer.info.flags = BT_HIDS_REMOTE_WAKE | BT_HIDS_NORMALLY_CONNECTABLE;

	in = pointer.inp_rep_group_init.reports;
	in[0].id = REPORT_ID_MOUSE;
	in[0].size = MOUSE_REPORT_LEN;
	in[0].rep_mask = mouse_relative_mask;
	in[0].handler_ext = on_subscription;
	in[1].id = REPORT_ID_KEYBOARD;
	in[1].size = KEYBOARD_REPORT_LEN;
	in[1].handler_ext = on_subscription;
	in[D6D_INPUT_INDEX].id = REPORT_ID_6D;
	in[D6D_INPUT_INDEX].size = D6D_REPORT_LEN;
	in[CONSUMER_INPUT_INDEX].id = REPORT_ID_CONSUMER;
	in[CONSUMER_INPUT_INDEX].size = CONSUMER_REPORT_LEN;
	in[CONSUMER_INPUT_INDEX].handler_ext = on_subscription;
	in[GAMEPAD_INPUT_INDEX].id = REPORT_ID_GAMEPAD;
	in[GAMEPAD_INPUT_INDEX].size = GAMEPAD_REPORT_LEN;
	in[GAMEPAD_INPUT_INDEX].handler_ext = on_subscription;
	pointer.inp_rep_group_init.cnt = 5;

	pointer.outp_rep_group_init.reports[0].id = REPORT_ID_KEYBOARD;
	pointer.outp_rep_group_init.reports[0].size = KEYBOARD_LED_LEN;
	pointer.outp_rep_group_init.reports[0].handler = on_keyboard_leds;
	pointer.outp_rep_group_init.cnt = 1;

	pointer.feat_rep_group_init.reports[0].id = REPORT_ID_6D;
	pointer.feat_rep_group_init.reports[0].size = D6D_REPORT_LEN;
	pointer.feat_rep_group_init.reports[0].handler = on_6d_feature;
	pointer.feat_rep_group_init.cnt = 1;

	err = peers_init();
	if (err) {
		return err;
	}

	err = bt_hids_init(&pointer_hids, &pointer);
	if (!err) {
		err = report_map_init();
	}
	if (err) {
		return err;
	}

	sensors.rep_map.data = sensor_report_map;
	sensors.rep_map.size = sizeof(sensor_report_map);
	sensors.info.bcd_hid = 0x0111;
	sensors.info.flags = BT_HIDS_NORMALLY_CONNECTABLE;

	in = sensors.inp_rep_group_init.reports;
	in[0].id = REPORT_ID_ACCEL;
	in[0].size = SENSOR3_REPORT_LEN;
	in[1].id = REPORT_ID_GYRO;
	in[1].size = SENSOR3_REPORT_LEN;
	in[2].id = REPORT_ID_ORIENTATION;
	in[2].size = ORIENTATION_REPORT_LEN;
	for (int i = 0; i < 3; i++) {
		in[i].handler_ext = on_subscription;
		sensors.feat_rep_group_init.reports[i].id = in[i].id;
		sensors.feat_rep_group_init.reports[i].size = SENSOR_FEATURE_LEN;
	}
	sensors.inp_rep_group_init.cnt = 3;

	sensors.feat_rep_group_init.reports[0].handler = on_accel_feature;
	sensors.feat_rep_group_init.reports[1].handler = on_gyro_feature;
	sensors.feat_rep_group_init.reports[2].handler = on_orientation_feature;
	sensors.feat_rep_group_init.cnt = 3;

	return bt_hids_init(&sensor_hids, &sensors);
}

/* -------------------------------------------------------- sensor fusion --- */

/* Orientation of the board relative to where it was when streaming started. */
static struct {
	float w, x, y, z;
} q = { 1.0f, 0.0f, 0.0f, 0.0f };

static void fusion_reset(void)
{
	q.w = 1.0f;
	q.x = q.y = q.z = 0.0f;
}

/*
 * Complementary filter: integrate the gyroscope, and steer the result so that
 * "down" in the estimate lines up with the measured gravity. Without a
 * magnetometer nothing corrects the heading (rotation about vertical), so it
 * drifts slowly even with the gyroscope's zero offset removed.
 *
 * Gyroscope in rad/s, accelerometer in any unit, dt in seconds.
 */
static void fusion_update(float gx, float gy, float gz, float ax, float ay, float az, float dt)
{
	float norm = sqrtf(ax * ax + ay * ay + az * az);

	if (norm > 0.0f) {
		/* Direction of gravity according to the current estimate. */
		float vx = 2.0f * (q.x * q.z - q.w * q.y);
		float vy = 2.0f * (q.w * q.x + q.y * q.z);
		float vz = q.w * q.w - q.x * q.x - q.y * q.y + q.z * q.z;

		ax /= norm;
		ay /= norm;
		az /= norm;

		/* The cross product is the rotation that would align the two. */
		gx += FUSION_GAIN * (ay * vz - az * vy);
		gy += FUSION_GAIN * (az * vx - ax * vz);
		gz += FUSION_GAIN * (ax * vy - ay * vx);
	}

	float half_dt = 0.5f * dt;
	float dw = (-q.x * gx - q.y * gy - q.z * gz) * half_dt;
	float dx = (q.w * gx + q.y * gz - q.z * gy) * half_dt;
	float dy = (q.w * gy - q.x * gz + q.z * gx) * half_dt;
	float dz = (q.w * gz + q.x * gy - q.y * gx) * half_dt;

	q.w += dw;
	q.x += dx;
	q.y += dy;
	q.z += dz;

	norm = sqrtf(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z);
	if (norm > 0.0f) {
		q.w /= norm;
		q.x /= norm;
		q.y /= norm;
		q.z /= norm;
	} else {
		fusion_reset();
	}
}

/*
 * Gyroscope zero offset, in deg/s. Without correcting it the orientation turns
 * steadily even when the board is still. It is measured whenever the board
 * has been at rest for a second: both sensors steady over the whole second.
 */
#define REST_GYRO_SPREAD_DPS 1.5f
#define REST_ACCEL_SPREAD_G  0.03f

/* Readings a second while streaming: the FIFO's rate, or SAMPLE_HZ when polled. Sensor thread's. */
static int sample_rate = SAMPLE_HZ;

static float gyro_bias[3];

static struct {
	float gyro_min[3], gyro_max[3], gyro_sum[3];
	float accel_min[3], accel_max[3];
	int count;
} rest;

static void bias_reset_window(void)
{
	for (int i = 0; i < 3; i++) {
		rest.gyro_min[i] = rest.accel_min[i] = INFINITY;
		rest.gyro_max[i] = rest.accel_max[i] = -INFINITY;
		rest.gyro_sum[i] = 0.0f;
	}
	rest.count = 0;
}

static void bias_update(const float accel_g[3], const float gyro_dps[3])
{
	bool at_rest = true;

	for (int i = 0; i < 3; i++) {
		rest.gyro_min[i] = MIN(rest.gyro_min[i], gyro_dps[i]);
		rest.gyro_max[i] = MAX(rest.gyro_max[i], gyro_dps[i]);
		rest.gyro_sum[i] += gyro_dps[i];
		rest.accel_min[i] = MIN(rest.accel_min[i], accel_g[i]);
		rest.accel_max[i] = MAX(rest.accel_max[i], accel_g[i]);
	}

	if (++rest.count < sample_rate) {
		return;
	}

	for (int i = 0; i < 3; i++) {
		if (rest.gyro_max[i] - rest.gyro_min[i] > REST_GYRO_SPREAD_DPS ||
		    rest.accel_max[i] - rest.accel_min[i] > REST_ACCEL_SPREAD_G) {
			at_rest = false;
		}
	}
	if (at_rest) {
		for (int i = 0; i < 3; i++) {
			gyro_bias[i] = rest.gyro_sum[i] / rest.count;
		}
	}
	bias_reset_window();
}

static int16_t to_int16(float value)
{
	return (int16_t)CLAMP(lroundf(value), -32767, 32767);
}

/* Sends one host the sensor reports that are on for it. */
static void send_sensor_reports(struct bt_conn *conn, const struct hid_profile *profile,
				const float accel_g[3], const float gyro_dps[3])
{
	uint8_t report[ORIENTATION_REPORT_LEN] = { SENSOR_STATE_READY, SENSOR_EVENT_DATA_UPDATED };
	const float quaternion[4] = { q.x, q.y, q.z, q.w };

	if (sensor_wanted(profile, INPUT_ACCEL)) {
		for (int i = 0; i < 3; i++) {
			sys_put_le16(to_int16(accel_g[i] * 1000.0f), &report[2 + 2 * i]);
		}
		(void)send_to(conn, INPUT_ACCEL, report, SENSOR3_REPORT_LEN);
	}

	if (sensor_wanted(profile, INPUT_GYRO)) {
		for (int i = 0; i < 3; i++) {
			sys_put_le16(to_int16(gyro_dps[i] * 10.0f), &report[2 + 2 * i]);
		}
		(void)send_to(conn, INPUT_GYRO, report, SENSOR3_REPORT_LEN);
	}

	if (sensor_wanted(profile, INPUT_ORIENTATION)) {
		for (int i = 0; i < 4; i++) {
			sys_put_le16(to_int16(quaternion[i] * 10000.0f), &report[2 + 2 * i]);
		}
		(void)send_to(conn, INPUT_ORIENTATION, report, ORIENTATION_REPORT_LEN);
	}
}

/* ------------------------------------------------- orientation stream --- */

/*
 * The fused orientation for MyCato's viewer, over the Control channel
 * (control.c), 50 times a second while it asks for it: the quaternion x, y,
 * z, w (board to room, each scaled by 10000, little endian), then the 6D
 * position as in HID report 6 (enum imu_face, then the chip's bits), then
 * the game controller as MyCato's Game controller tab shows it (pad_view(),
 * firmware 0.20.4).
 */
#define ORIENTATION_STREAM_HZ 50

static void pad_view(uint8_t out[PAD_VIEW_LEN]);
static atomic_t snoozing; /* Snooze, below (a tentative definition) */

static void d6d_value(uint8_t value[D6D_REPORT_LEN])
{
	value[0] = (uint8_t)imu_6d_face();
	value[1] = imu_6d_bits();
}

/*
 * A change of the 6D position goes out from a work item: hid_6d_changed() may
 * be called from anywhere, and sending may find no buffer free. Then it is
 * tried again shortly, with the position as it is by then, so that a change
 * is never lost. A host or page that had it already is sent it again, which
 * does no harm.
 */
#define D6D_RETRY_MS 20

static void d6d_send(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(d6d_send_work, d6d_send);

struct d6d_round {
	uint8_t value[D6D_REPORT_LEN];
	bool again; /* no buffer for one of them */
};

/* With send_lock held: to one host, if it is in the profile in use and has subscribed. */
static void d6d_send_one(struct bt_conn *conn, void *user_data)
{
	struct d6d_round *round = user_data;
	int err;

	if (!profile_allows(bt_conn_get_dst(conn))) {
		return;
	}
	err = bt_hids_inp_rep_send(&pointer_hids, conn, D6D_INPUT_INDEX, round->value,
				   sizeof(round->value), NULL);
	if (err == 0) {
		link_sent(LINK_6D);
	} else if (out_of_buffers(err)) {
		link_no_buffer(LINK_6D);
		round->again = true;
	}
}

static void d6d_send(struct k_work *work)
{
	/* send_lock not had in time counts as no buffer free. */
	struct d6d_round round = { .again = true };

	d6d_value(round.value);
	if (send_lock_take()) {
		round.again = false;
		bt_conn_foreach(BT_CONN_TYPE_LE, d6d_send_one, &round);
		k_mutex_unlock(&send_lock);
	}
	if (round.again) {
		k_work_reschedule(&d6d_send_work, K_MSEC(D6D_RETRY_MS));
	}
}

void hid_6d_changed(void)
{
	k_work_reschedule(&d6d_send_work, K_NO_WAIT);
	/* And to MyCato, in the Control channel's status. */
	control_status_changed();
}

static void send_orientation_stream(void)
{
	const float quaternion[4] = { q.x, q.y, q.z, q.w };
	uint8_t value[8];

	for (int i = 0; i < 4; i++) {
		sys_put_le16(to_int16(quaternion[i] * 10000.0f), &value[2 * i]);
	}
	/* To MyCato, with the 6D position. Dropped if the link is busy: the next one follows. */
	uint8_t d6d[D6D_REPORT_LEN];

	d6d_value(d6d);

	uint8_t pad[PAD_VIEW_LEN];

	pad_view(pad);
	control_orientation(value, d6d, pad);
}

/* What is kept for each connection while the sensors are running. */
static struct {
	/* Movement not sent yet: the fractions of a count left over from each sample. */
	float pointer_pending[2];
	/* Smoothing (smooth_rates()): the pointer's turn rates and speed so far, once primed. */
	float smooth_rate[2];
	float smooth_speed;
	bool smooth_primed;
	/* Counts up to the next sensor report, at this host's rate. */
	int since_report;
	/*
	 * Tapper (tap.c): buttons held down, which movement reports carry too;
	 * the pointer's movement turned to the wheel; when the pointer last moved.
	 * Single bytes and a 32-bit word, read and written whole.
	 */
	uint8_t held;
	bool wheel;
	float wheel_pending;
	uint32_t moved_ms;
	/*
	 * Movement or wheel kept because no send buffer was free, and since
	 * when (see keep_backlog()). The sensor thread's alone.
	 */
	bool backlog;
	uint32_t backlog_ms;
	/*
	 * Joystick (joy_update()): how far the head is tilted from where it
	 * rests, in degrees across and down, once primed; the re-centring
	 * ("hid pointer center") it last took. The sensor thread's alone.
	 */
	float joy[2];
	bool joy_primed;
	atomic_val_t joy_centred;
} link_state[CONFIG_BT_MAX_CONN];

/*
 * The game controller's report for each connection (pad_send()): the stick,
 * which the sensor thread sets (X in the low 16 bits, Y in the high), and the
 * buttons, which Tapper's thread sets. pad_lock is held while one is put
 * together and sent, and over pad_last, so that the two threads' reports go
 * out in the order they were made and neither undoes the other's change.
 */
static atomic_t pad_stick[CONFIG_BT_MAX_CONN];
static atomic_t pad_buttons[CONFIG_BT_MAX_CONN];
static K_MUTEX_DEFINE(pad_lock);
static struct {
	bool valid;
	uint32_t stick;
	uint16_t buttons;
} pad_last[CONFIG_BT_MAX_CONN]; /* pad_lock */
/* Connections whose pad_last is out of date (bit per connection index): pad_send() forgets it. */
static atomic_t pad_stale;
/*
 * Buttons pressed since MyCato's view last showed them (pad_view()), so that
 * a press shorter than a frame of the stream is still seen.
 */
static atomic_t pad_pressed[CONFIG_BT_MAX_CONN];
/*
 * The connection whose game controller MyCato's view shows (its index + 1, or
 * 0 for none), and when report_sample() last found it on for that host. The
 * sensor thread's alone, which sends the stream too.
 */
static uint8_t pad_shown;
static uint32_t pad_shown_ms;
#define PAD_SHOWN_MS 100 /* not found on for this long: none shown */
/* Raised by "hid pointer center" and the center action: joysticks rest where the head is now. */
static atomic_t joy_centre_generation;

/*
 * A connection ended: the next in its place starts with the stick in the
 * middle and no button down. On the system work queue, so without pad_lock,
 * which the sensor thread may hold while it waits for a send buffer.
 */
static void pad_clear(struct bt_conn *conn)
{
	uint8_t index = bt_conn_index(conn);

	atomic_set(&pad_buttons[index], 0);
	atomic_set(&pad_stick[index], 0);
	atomic_clear(&pad_pressed[index]);
	atomic_set_bit(&pad_stale, index);
}

/*
 * The game controller for MyCato's view, PAD_VIEW_LEN bytes: flags
 * (PAD_VIEW_ON: on for a connected host, which the rest is of;
 * PAD_VIEW_HEARD: a host listens to the game controller; PAD_VIEW_SNOOZING),
 * then the report as pad_send() makes it: the buttons, any pressed since
 * the last view too, and the stick X and Y (little endian). The sensor
 * thread's.
 */
static void pad_view(uint8_t out[PAD_VIEW_LEN])
{
	uint8_t flags = 0;
	uint16_t buttons = 0;
	uint32_t stick = 0;

	if (pad_shown != 0 && k_uptime_get_32() - pad_shown_ms < PAD_SHOWN_MS) {
		const uint8_t index = pad_shown - 1;

		flags |= PAD_VIEW_ON;
		buttons = (uint16_t)(atomic_get(&pad_buttons[index]) | atomic_clear(&pad_pressed[index]));
		stick = (uint32_t)atomic_get(&pad_stick[index]);
	}
	if (atomic_test_bit(&subscribed, INPUT_GAMEPAD)) {
		flags |= PAD_VIEW_HEARD;
	}
	if (atomic_get(&snoozing)) {
		flags |= PAD_VIEW_SNOOZING;
	}
	out[0] = flags;
	sys_put_le16(buttons, &out[1]);
	sys_put_le16((uint16_t)stick, &out[3]);
	sys_put_le16((uint16_t)(stick >> 16), &out[5]);
}

/* How long movement is kept for a link with no free send buffer. */
#define BACKLOG_MS 250

/*
 * After a movement or wheel report failed with err: whether to keep what it
 * carried, to go with the next one. When no send buffer is free, it is kept
 * for up to BACKLOG_MS, so the pointer arrives a little late rather than
 * short. Kept any longer, it would land all at once after the pointer had
 * seemed to stop, so it is let go. When the host takes no reports (not
 * subscribed, say), nothing is kept.
 */
static bool keep_backlog(struct bt_conn *conn, int err)
{
	uint8_t index = bt_conn_index(conn);
	uint32_t now = k_uptime_get_32();

	if (!out_of_buffers(err)) {
		link_state[index].backlog = false;
		return false;
	}
	if (!link_state[index].backlog) {
		link_state[index].backlog = true;
		link_state[index].backlog_ms = now;
		return true;
	}
	if (now - link_state[index].backlog_ms <= BACKLOG_MS) {
		return true;
	}
	link_state[index].backlog = false;
	return false;
}

/*
 * Sends the whole counts of pointer movement saved up for one host, in a
 * report that starts as report. What isn't sent stays saved.
 */
static void pointer_send(struct bt_conn *conn, uint8_t report[MOUSE_REPORT_LEN])
{
	float *pointer_pending = link_state[bt_conn_index(conn)].pointer_pending;
	int16_t move[2] = { to_int16(truncf(pointer_pending[0])),
			    to_int16(truncf(pointer_pending[1])) };
	int err;

	if (move[0] == 0 && move[1] == 0) {
		return;
	}
	sys_put_le16(move[0], &report[1]);
	sys_put_le16(move[1], &report[3]);
	err = send_to(conn, INPUT_MOUSE, report, MOUSE_REPORT_LEN);
	if (err == 0) {
		pointer_pending[0] -= move[0];
		pointer_pending[1] -= move[1];
		link_state[bt_conn_index(conn)].backlog = false;
	} else if (!keep_backlog(conn, err)) {
		pointer_pending[0] = pointer_pending[1] = 0.0f;
	}
}

/* Pointer counts to one notch of the wheel. */
#define WHEEL_COUNTS 12

static void tap_state_clear(struct bt_conn *conn)
{
	link_state[bt_conn_index(conn)].held = 0;
	link_state[bt_conn_index(conn)].wheel = false;
}

static float pointer_rate(const float turn_dps[3], int8_t axis)
{
	float rate = turn_dps[abs(axis) - 1];

	return axis < 0 ? -rate : rate;
}

/*
 * Which way is up, as a unit vector in the board's own axes. The gyroscope
 * keeps it right while the board turns, and the accelerometer, which reads
 * straight up when the board is not being shaken, pulls it back slowly so
 * that it cannot drift.
 */
#define UP_CORRECTION_PER_S 2.0f
/* Forward closer to vertical than this (sine of the angle) leaves no "sideways". */
#define FORWARD_MIN_TILT    0.3f

static float up[3];
static bool up_known;

static void up_update(const float turn_dps[3], const float accel_g[3], float dt)
{
	const float deg_to_rad = 0.017453293f;
	float w[3] = { turn_dps[0] * deg_to_rad, turn_dps[1] * deg_to_rad,
		       turn_dps[2] * deg_to_rad };
	float accel = sqrtf(accel_g[0] * accel_g[0] + accel_g[1] * accel_g[1] +
			    accel_g[2] * accel_g[2]);
	float norm;

	if (!up_known) {
		if (accel < 0.5f) {
			return;
		}
		for (int i = 0; i < 3; i++) {
			up[i] = accel_g[i] / accel;
		}
		up_known = true;
		return;
	}

	/* A direction fixed in the room turns the opposite way in the board's axes. */
	float turned[3] = {
		up[0] - (w[1] * up[2] - w[2] * up[1]) * dt,
		up[1] - (w[2] * up[0] - w[0] * up[2]) * dt,
		up[2] - (w[0] * up[1] - w[1] * up[0]) * dt,
	};

	for (int i = 0; i < 3; i++) {
		/* Trust the accelerometer only while it reads about 1 g. */
		if (accel > 0.8f && accel < 1.2f) {
			turned[i] += (accel_g[i] / accel - turned[i]) * UP_CORRECTION_PER_S * dt;
		}
	}
	norm = sqrtf(turned[0] * turned[0] + turned[1] * turned[1] + turned[2] * turned[2]);
	if (norm > 0.0f) {
		for (int i = 0; i < 3; i++) {
			up[i] = turned[i] / norm;
		}
	}
}

/*
 * Pointer turn rates (deg/s, right and down positive) from gravity. Returns
 * false while they cannot be told: forward is pointing nearly straight up or
 * down, or up is not known yet.
 */
static bool pointer_auto_rates(const struct pointer_config *pointer, const float turn_dps[3],
			       float rate[2])
{
	float forward[3] = { 0.0f, 0.0f, 0.0f };
	float right[3];
	float tilt;

	if (!up_known) {
		return false;
	}
	forward[abs(pointer->forward) - 1] = pointer->forward < 0 ? -1.0f : 1.0f;

	/* Forward x up points to the right, and is shorter the steeper forward is. */
	right[0] = forward[1] * up[2] - forward[2] * up[1];
	right[1] = forward[2] * up[0] - forward[0] * up[2];
	right[2] = forward[0] * up[1] - forward[1] * up[0];
	tilt = sqrtf(right[0] * right[0] + right[1] * right[1] + right[2] * right[2]);
	if (tilt < FORWARD_MIN_TILT) {
		return false;
	}

	/* Turning left (anticlockwise seen from above) moves the pointer left. */
	rate[0] = -(turn_dps[0] * up[0] + turn_dps[1] * up[1] + turn_dps[2] * up[2]);
	/* Turning about the right-pointing axis lifts forward: pointer up. */
	rate[1] = -(turn_dps[0] * right[0] + turn_dps[1] * right[1] +
		    turn_dps[2] * right[2]) / tilt;

	return true;
}

/*
 * Smoothing ("hid pointer smooth"): a low-pass filter on the pointer's turn rates
 * whose cut-off rises with the turning speed, after the 1€ filter (Casiez,
 * Roussel and Vogel, CHI 2012). Slow, careful turns, where a tremor or a jolt
 * shows most, are smoothed most; fast ones are followed closely, with little
 * lag. The level sets the cut-off when nearly still, SMOOTH_HZ / level: 10 Hz
 * at 1 to 1 Hz at 10 (2 Hz, a lag of about 80 ms, at the default 5); turning
 * adds SMOOTH_HZ_PER_DPS for each deg/s. 0 is none.
 */
#define SMOOTH_HZ         10.0f
#define SMOOTH_HZ_PER_DPS 0.1f
/* The speed that sets the cut-off, itself smoothed this much: a jolt does not open it at once. */
#define SMOOTH_SPEED_HZ   5.0f

/* The share of the way a first-order low-pass filter at hz goes in dt. */
static float low_pass(float hz, float dt)
{
	const float tau = 1.0f / (2.0f * 3.14159265f * hz);

	return dt / (dt + tau);
}

static void smooth_rates(struct bt_conn *conn, uint8_t level, float rate[2], float dt)
{
	uint8_t index = bt_conn_index(conn);
	float *smoothed = link_state[index].smooth_rate;
	float *speed = &link_state[index].smooth_speed;
	float raw = sqrtf(rate[0] * rate[0] + rate[1] * rate[1]);
	float cutoff;
	float share;

	if (level == 0 || dt <= 0.0f) {
		link_state[index].smooth_primed = false;
		return;
	}
	if (!link_state[index].smooth_primed) {
		/* Starting: from the turn as it is, not from still. */
		smoothed[0] = rate[0];
		smoothed[1] = rate[1];
		*speed = raw;
		link_state[index].smooth_primed = true;
		return;
	}
	*speed += (raw - *speed) * low_pass(SMOOTH_SPEED_HZ, dt);
	cutoff = SMOOTH_HZ / level + SMOOTH_HZ_PER_DPS * *speed;
	share = low_pass(cutoff, dt);
	for (int i = 0; i < 2; i++) {
		smoothed[i] += (rate[i] - smoothed[i]) * share;
		rate[i] = smoothed[i];
	}
}

/*
 * Turns one sample's turn rates (deg/s, zero offset removed) into pointer
 * movement for one host, with that host's settings. The movement is saved
 * up; pointer_flush() sends it, once for all the samples read together.
 */
static void pointer_update(struct bt_conn *conn, const struct pointer_config *pointer,
			   const float turn_dps[3], float dt)
{
	float *pointer_pending = link_state[bt_conn_index(conn)].pointer_pending;
	const float deadzone = pointer->deadzone / 10.0f;
	float rate[2];
	float speed;
	float gain;
	float velocity[2];
	float pace;

	if (pointer->manual) {
		rate[0] = pointer_rate(turn_dps, pointer->axis_x);
		rate[1] = pointer_rate(turn_dps, pointer->axis_y);
	} else if (!pointer_auto_rates(pointer, turn_dps, rate)) {
		/* No pointer directions for now: smoothing starts afresh after. */
		link_state[bt_conn_index(conn)].smooth_primed = false;
		return;
	}
	smooth_rates(conn, pointer->smooth, rate, dt);
	speed = sqrtf(rate[0] * rate[0] + rate[1] * rate[1]);

	/*
	 * The dead zone keeps a hand's tremor and sensor noise from moving the
	 * pointer. Subtracting it, rather than cutting off below it, lets
	 * movement start from zero instead of with a jump.
	 */
	if (speed <= deadzone) {
		return;
	}
	link_state[bt_conn_index(conn)].moved_ms = k_uptime_get_32();
	/* Same direction as the turn, at the turn rate that is left above the dead zone. */
	gain = (speed - deadzone) / speed;
	/*
	 * Acceleration: the pointer speed grows with the square of the turn rate
	 * instead of in step with it, so slow turns are fine and precise and fast
	 * ones cross the screen. At the reference rate it is what it would be
	 * without acceleration; at half that rate a half, at twice that rate double.
	 */
	if (pointer->accel != 0) {
		gain *= (speed - deadzone) / pointer->accel;
	}
	if (link_state[bt_conn_index(conn)].wheel) {
		/* Tapper's wheel: up and down turn it, a notch per WHEEL_COUNTS; across does nothing. */
		link_state[bt_conn_index(conn)].wheel_pending -=
			rate[1] * gain * dt * pointer->speed_y / WHEEL_COUNTS;
		return;
	}
	/* The pointer's velocity, counts/s, held between the floor and the ceiling as a whole. */
	velocity[0] = rate[0] * gain * pointer->speed;
	velocity[1] = rate[1] * gain * pointer->speed_y;
	pace = sqrtf(velocity[0] * velocity[0] + velocity[1] * velocity[1]);
	if (pace > 0.0f) {
		float limited = MAX(pace, (float)pointer->floor);

		if (pointer->ceiling != 0) {
			limited = MIN(limited, (float)pointer->ceiling);
		}
		velocity[0] *= limited / pace;
		velocity[1] *= limited / pace;
	}
	pointer_pending[0] += velocity[0] * dt;
	pointer_pending[1] += velocity[1] * dt;
}

/*
 * Sends one host the pointer movement, or Tapper's wheel notches, saved up
 * from the samples just read: one report for them all, so that readings
 * taken together do not arrive as a burst. Also what a full send buffer
 * kept back (keep_backlog()), now that one may be free.
 */
static void pointer_flush(struct bt_conn *conn)
{
	uint8_t index = bt_conn_index(conn);
	/* With the buttons Tapper holds, or a movement would let them go. */
	uint8_t report[MOUSE_REPORT_LEN] = { link_state[index].held };

	if (link_state[index].wheel) {
		float *wheel = &link_state[index].wheel_pending;
		int8_t notches = (int8_t)CLAMP(truncf(*wheel), -127, 127);
		int err;

		if (notches == 0) {
			return;
		}
		report[5] = (uint8_t)notches;
		err = send_to(conn, INPUT_MOUSE, report, sizeof(report));
		if (err == 0) {
			*wheel -= notches;
			link_state[index].backlog = false;
		} else if (!keep_backlog(conn, err)) {
			*wheel = 0.0f;
		}
		return;
	}
	pointer_send(conn, report);
}

/*
 * Joystick ("hid pointer mode joystick", firmware 0.20.2): tilting the head away
 * from where it rests moves the pointer, the further the faster, and it
 * keeps moving until the head comes back; the game controller's stick goes
 * by the same tilt. The tilt is the turning since the head last rested, in
 * the pointer's own directions (the same axes as turning, automatic or
 * manual), so it means the same whichever way the Cato is worn.
 *
 * Within the dead zone nothing moves, and the rest position follows the
 * head there, slowly (JOY_RECENTRE_S): a gyroscope drifts a little, and
 * whenever the head rests near the middle, what drift there was goes. It
 * starts afresh, where the head is then, each time the joystick starts, on
 * waking from snooze, and with "hid pointer center".
 */
#define JOY_RECENTRE_S 4.0f
#define JOY_TILT_MAX   90.0f

/* The stick, -32767 to 32767 each way, packed for pad_stick[]. */
static uint32_t pad_pack(float x, float y)
{
	int16_t ix = (int16_t)CLAMP(lroundf(x * 32767.0f), -32767, 32767);
	int16_t iy = (int16_t)CLAMP(lroundf(y * 32767.0f), -32767, 32767);

	return (uint16_t)ix | ((uint32_t)(uint16_t)iy << 16);
}

static void joy_update(struct bt_conn *conn, const struct hid_profile *profile,
		       const float turn_dps[3], float dt)
{
	const struct pointer_config *pointer = &profile->pointer;
	uint8_t index = bt_conn_index(conn);
	float *joy = link_state[index].joy;
	const float deadzone = pointer->joy_deadzone / 10.0f;
	const atomic_val_t centre = atomic_get(&joy_centre_generation);
	float rate[2];
	float tilt;
	float past;

	if (pointer->manual) {
		rate[0] = pointer_rate(turn_dps, pointer->axis_x);
		rate[1] = pointer_rate(turn_dps, pointer->axis_y);
	} else if (!pointer_auto_rates(pointer, turn_dps, rate)) {
		return;
	}
	if (!link_state[index].joy_primed || link_state[index].joy_centred != centre) {
		joy[0] = joy[1] = 0.0f;
		link_state[index].joy_primed = true;
		link_state[index].joy_centred = centre;
	}
	for (int i = 0; i < 2; i++) {
		joy[i] = CLAMP(joy[i] + rate[i] * dt, -JOY_TILT_MAX, JOY_TILT_MAX);
	}
	tilt = sqrtf(joy[0] * joy[0] + joy[1] * joy[1]);
	past = tilt - deadzone;
	if (past <= 0.0f) {
		/* Resting near the middle: the rest position comes to the head. */
		const float keep = 1.0f - MIN(dt / JOY_RECENTRE_S, 1.0f);

		joy[0] *= keep;
		joy[1] *= keep;
		atomic_set(&pad_stick[index], 0);
		return;
	}

	/* The stick: the dead zone is its middle, and range past it its edge. */
	const float reach = MIN(past / pointer->joy_range, 1.0f) / tilt;

	atomic_set(&pad_stick[index], pad_pack(joy[0] * reach, joy[1] * reach));

	if (!pointer_active(profile) || pointer->mode != POINTER_MODE_JOYSTICK) {
		return;
	}
	link_state[index].moved_ms = k_uptime_get_32();

	/* The pointer: joy_speed per degree past the dead zone, or with the square of it. */
	float pace = pointer->joy_speed * past;
	float velocity[2];

	if (pointer->joy_accel != 0) {
		pace *= past / pointer->joy_accel;
	}
	pace = MAX(pace, (float)pointer->floor);
	if (pointer->ceiling != 0) {
		pace = MIN(pace, (float)pointer->ceiling);
	}
	velocity[0] = joy[0] / tilt * pace;
	velocity[1] = joy[1] / tilt * pace;
	if (link_state[index].wheel) {
		/* Tapper's wheel: tilting up or down turns it, a notch per WHEEL_COUNTS. */
		link_state[index].wheel_pending -= velocity[1] * dt / WHEEL_COUNTS;
		return;
	}
	link_state[index].pointer_pending[0] += velocity[0] * dt;
	link_state[index].pointer_pending[1] += velocity[1] * dt;
}

/*
 * Sends one host the game controller's report, if it is on for that host and
 * the report differs from the last one sent, or always. Any thread but the
 * system work queue (pad_lock is waited for).
 */
static int pad_send(struct bt_conn *conn, bool always)
{
	uint8_t index = bt_conn_index(conn);
	uint8_t report[GAMEPAD_REPORT_LEN];
	uint32_t stick;
	uint16_t buttons;
	int err = 0;

	const struct hid_profile *profile = profile_for(conn);

	/* Off, or the pointer on for this host, which the game controller never is with. */
	if (!report_enabled(profile, INPUT_GAMEPAD) || pointer_active(profile)) {
		return -EPERM;
	}
	if (!atomic_test_bit(&subscribed, INPUT_GAMEPAD)) {
		return -EACCES; /* no host listens to it: not worth a try each time */
	}
	k_mutex_lock(&pad_lock, K_FOREVER);
	if (atomic_test_and_clear_bit(&pad_stale, index)) {
		pad_last[index].valid = false;
	}
	stick = (uint32_t)atomic_get(&pad_stick[index]);
	buttons = (uint16_t)atomic_get(&pad_buttons[index]);
	if (always || !pad_last[index].valid || pad_last[index].stick != stick ||
	    pad_last[index].buttons != buttons) {
		sys_put_le16(buttons, &report[0]);
		sys_put_le16((uint16_t)stick, &report[2]);
		sys_put_le16((uint16_t)(stick >> 16), &report[4]);
		err = send_to(conn, INPUT_GAMEPAD, report, sizeof(report));
		if (err == 0) {
			pad_last[index].valid = true;
			pad_last[index].stick = stick;
			pad_last[index].buttons = buttons;
		}
	}
	k_mutex_unlock(&pad_lock);
	return err;
}

/* Whether any connected host is to be sent sensor reports or pointer movement. */
static void check_wanted(struct bt_conn *conn, void *user_data)
{
	const struct hid_profile *profile = profile_for(conn);
	bool *wanted = user_data;

	if (pointer_active(profile) || report_enabled(profile, INPUT_GAMEPAD) ||
	    sensor_wanted(profile, INPUT_ACCEL) ||
	    sensor_wanted(profile, INPUT_GYRO) || sensor_wanted(profile, INPUT_ORIENTATION)) {
		*wanted = true;
	}
}

/*
 * Turning slower than this is still, without the pointer: above any zero
 * offset the gyroscope is left with before the board has rested once.
 */
#define STILL_FLOOR_DPS 4.0f

/* The forward axis the gestures go by (gesture.c): the selected device's pointer's. */
static int8_t gesture_forward(void)
{
	const struct hid_profile *profile = have_selected ? profile_of(&selected) : &defaults;

	return profile->pointer.forward;
}

/*
 * Recording ("hid pointer record", firmware 0.20.1), for MyCato's Tune:
 * the pointer's turn rates as the selected device's pointer works them out
 * (its axes, automatic or fixed, the zero offset removed, before smoothing),
 * each the mean of RECORD_DIV readings, in a ring of RECORD_LEN entries:
 * about a minute. Each entry is across and down (right and down positive), in
 * hundredths of a deg/s; RECORD_GAP for both while there are no directions
 * (forward pointing up or down, or up not known yet). Entries are numbered
 * from 0 when recording starts; MyCato asks how many there are when the
 * wearer keeps still, and reads them back by number while recording goes on.
 * The pointer itself, and what it is sent, are not touched. Recording stops
 * by itself once a ring's worth has gone by with nothing asking ("hid pointer
 * record" or a dump): MyCato gone, say, so the sensors do not run on.
 */
#define RECORD_DIV 2
#define RECORD_LEN 3328
#define RECORD_GAP INT16_MIN
/* At most this many entries for one "hid pointer record dump". */
#define RECORD_DUMP_MAX 480
/* Entries that may still be written while being read: not read back. */
#define RECORD_MARGIN 64

static int16_t record_ring[RECORD_LEN][2];
static atomic_t recording;
static atomic_t record_count; /* entries recorded since it started */
static atomic_t record_hz_x10; /* entries a second, times ten, once known */
static atomic_t record_asked; /* record_count when last asked about */
/* The entry being made: the sensor thread's alone. */
static struct {
	float sum[2];
	int readings;
	bool gap;
	atomic_val_t generation;
} record_part;
static atomic_t record_generation; /* one more each time recording starts */

static void record_sample(const float turn_dps[3])
{
	const struct hid_profile *profile = have_selected ? profile_of(&selected) : &defaults;
	atomic_val_t generation = atomic_get(&record_generation);
	float rate[2];
	bool known = true;

	if (record_part.generation != generation) {
		/* Started afresh. */
		memset(&record_part, 0, sizeof(record_part));
		record_part.generation = generation;
	}
	if (profile->pointer.manual) {
		rate[0] = pointer_rate(turn_dps, profile->pointer.axis_x);
		rate[1] = pointer_rate(turn_dps, profile->pointer.axis_y);
	} else {
		known = pointer_auto_rates(&profile->pointer, turn_dps, rate);
	}
	if (known) {
		record_part.sum[0] += rate[0];
		record_part.sum[1] += rate[1];
	} else {
		record_part.gap = true;
	}
	if (++record_part.readings < RECORD_DIV) {
		return;
	}

	atomic_val_t count = atomic_get(&record_count);
	int16_t *entry = record_ring[count % RECORD_LEN];

	for (int i = 0; i < 2; i++) {
		entry[i] = record_part.gap ? RECORD_GAP
					   : to_int16(record_part.sum[i] / record_part.readings * 100.0f);
	}
	atomic_set(&record_hz_x10, (atomic_val_t)lroundf(sample_rate * 10.0f / RECORD_DIV));
	if (atomic_inc(&record_count) + 1 - atomic_get(&record_asked) >= RECORD_LEN) {
		/* Nothing has asked for a ring's worth: no one is listening. */
		atomic_set(&recording, 0);
	}
	record_part.sum[0] = record_part.sum[1] = 0.0f;
	record_part.readings = 0;
	record_part.gap = false;
}

const char *hid_gesture_forward_name(void)
{
	static const char *const names[] = { "-z", "-y", "-x", "none", "+x", "+y", "+z" };
	int8_t forward = gesture_forward();

	return forward >= -3 && forward <= 3 ? names[forward + 3] : "none";
}

/* Tapper and the panel waiting for stillness: see hid_tap_motion_watch(). */
static atomic_t motion_watchers;

void hid_tap_motion_watch(bool on)
{
	if (on) {
		atomic_inc(&motion_watchers);
	} else {
		atomic_dec(&motion_watchers);
	}
}

/*
 * Key setup's shake check (control.c): a swing is a turn that goes faster
 * than SHAKE_START_DPS, ends when it slows below SHAKE_END_DPS or turns back,
 * and counts if it went at least SHAKE_MIN_DEG. SHAKE_SWINGS swings, each
 * the opposite way to the last and within SHAKE_GAP_MS of it, are a shake.
 * Pointing turns slowly and mostly one way at a time, so it does not shake.
 */
#define SHAKE_START_DPS 45.0f
#define SHAKE_END_DPS   20.0f
#define SHAKE_MIN_DEG   15.0f
#define SHAKE_SWINGS    4
#define SHAKE_GAP_MS    1500

static atomic_t shake_watching;
static atomic_t shake_generation; /* one more for each watch begun */

/*
 * Snooze ("sleep snooze"): the Cato stays on and connected, but sends no
 * pointer movement, sensor reports or Tapper presses until it is turned a
 * little: faster than the wake rate for SNOOZE_WAKE_SAMPLES samples in a
 * row, so that sensor noise does not end it.
 */
#define SNOOZE_WAKE_DEFAULT_DPS 10
#define SNOOZE_WAKE_SAMPLES     3

static atomic_t snoozing;
static atomic_t snooze_wake_dps = ATOMIC_INIT(SNOOZE_WAKE_DEFAULT_DPS);
static int snooze_over; /* sensor thread only: samples in a row above the rate */

void hid_snooze(bool on, uint32_t wake_dps)
{
	if (on) {
		atomic_set(&snooze_wake_dps, wake_dps ? wake_dps : SNOOZE_WAKE_DEFAULT_DPS);
	}
	atomic_set(&snoozing, on);
	blink_snooze_changed();
	control_changed(CHANGED_HID);
}

bool hid_snoozing(void)
{
	return atomic_get(&snoozing) != 0;
}

static float dot3_raw(const float v[3])
{
	return v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
}

/* Sensor thread: a sample's turn rates; ends the snooze once the Cato is turned. */
static void snooze_update(const float turn_dps[3])
{
	float wake = (float)atomic_get(&snooze_wake_dps);

	if (dot3_raw(turn_dps) <= wake * wake) {
		snooze_over = 0;
		return;
	}
	if (++snooze_over >= SNOOZE_WAKE_SAMPLES) {
		snooze_over = 0;
		atomic_set(&snoozing, 0);
		LOG_INF("Snooze over: the Cato was moved");
		blink_snooze_changed();
		control_changed(CHANGED_HID);
	}
}

/* Sensor thread only. */
static struct {
	atomic_val_t generation; /* the watch this state is for */
	bool in_swing;
	float angle[3];    /* the swing so far, deg about each axis */
	float last_dir[3]; /* the last swing's direction, unit length */
	int swings;
	uint32_t last_end_ms;
} shake;

void hid_shake_watch(bool on)
{
	if (on) {
		atomic_inc(&shake_generation);
	}
	atomic_set(&shake_watching, on);
}

static float dot3(const float a[3], const float b[3])
{
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

static void shake_swing_end(uint32_t now)
{
	float len = sqrtf(dot3(shake.angle, shake.angle));
	float dir[3];

	if (len < SHAKE_MIN_DEG) {
		return; /* too small to count, and not enough to break a shake */
	}
	for (int i = 0; i < 3; i++) {
		dir[i] = shake.angle[i] / len;
	}
	if (shake.swings > 0 &&
	    (now - shake.last_end_ms > SHAKE_GAP_MS || dot3(dir, shake.last_dir) > -0.5f)) {
		shake.swings = 0; /* too late, or not back the other way: start again */
	}
	shake.swings++;
	memcpy(shake.last_dir, dir, sizeof(dir));
	shake.last_end_ms = now;
	if (shake.swings >= SHAKE_SWINGS) {
		shake.swings = 0;
		atomic_set(&shake_watching, false);
		control_shaken();
	}
}

static void shake_update(const float turn_dps[3], float dt, uint32_t now)
{
	const float start2 = SHAKE_START_DPS * SHAKE_START_DPS;
	const float speed2 = dot3(turn_dps, turn_dps);

	if (shake.in_swing) {
		bool reversed = speed2 > start2 && dot3(turn_dps, shake.angle) < 0.0f;

		if (!reversed && speed2 > SHAKE_END_DPS * SHAKE_END_DPS) {
			for (int i = 0; i < 3; i++) {
				shake.angle[i] += turn_dps[i] * dt;
			}
			return;
		}
		shake.in_swing = false;
		shake_swing_end(now);
		if (!atomic_get(&shake_watching)) {
			return;
		}
	}
	if (speed2 > start2) {
		shake.in_swing = true;
		for (int i = 0; i < 3; i++) {
			shake.angle[i] = turn_dps[i] * dt;
		}
	}
}

struct sample {
	const float *accel_g;
	const float *gyro_dps;
	const float *turn_dps;
	float dt;
};

/* One sample's worth of reports for one host, by that host's settings. */
static void report_sample(struct bt_conn *conn, void *user_data)
{
	const struct hid_profile *profile = profile_for(conn);
	const struct sample *sample = user_data;
	int *since_report = &link_state[bt_conn_index(conn)].since_report;

	/* MyCato's view (pad_view()) shows this host's game controller while it is on. */
	if (report_enabled(profile, INPUT_GAMEPAD) && !pointer_active(profile)) {
		pad_shown = bt_conn_index(conn) + 1;
		pad_shown_ms = k_uptime_get_32();
	}

	/*
	 * Snoozing, or not in the profile in use (profile.c): nothing to this
	 * host, and no movement saved up for later.
	 */
	if (atomic_get(&snoozing) || !profile_allows(bt_conn_get_dst(conn))) {
		link_state[bt_conn_index(conn)].pointer_pending[0] = 0.0f;
		link_state[bt_conn_index(conn)].pointer_pending[1] = 0.0f;
		link_state[bt_conn_index(conn)].wheel_pending = 0.0f;
		/* The stick back in the middle; on waking, the head rests wherever it is then. */
		link_state[bt_conn_index(conn)].joy_primed = false;
		atomic_set(&pad_stick[bt_conn_index(conn)], 0);
		return;
	}
	const bool joystick = pointer_active(profile) &&
			      profile->pointer.mode == POINTER_MODE_JOYSTICK;

	if (pointer_active(profile) && !joystick) {
		pointer_update(conn, &profile->pointer, sample->turn_dps, sample->dt);
	} else {
		link_state[bt_conn_index(conn)].smooth_primed = false;
	}
	/* The game controller only while the pointer is off (set_enabled(), cmd_pointer_on()). */
	if (joystick || (report_enabled(profile, INPUT_GAMEPAD) && !pointer_active(profile))) {
		joy_update(conn, profile, sample->turn_dps, sample->dt);
	} else {
		link_state[bt_conn_index(conn)].joy_primed = false;
	}
	if (!pointer_active(profile) && atomic_get(&motion_watchers) != 0) {
		/*
		 * No pointer for this host, but Tapper or the panel waits for
		 * stillness: the board's own turning, any way, above the dead zone.
		 */
		const float *t = sample->turn_dps;
		const float floor_dps = MAX(profile->pointer.deadzone / 10.0f, STILL_FLOOR_DPS);

		if (t[0] * t[0] + t[1] * t[1] + t[2] * t[2] > floor_dps * floor_dps) {
			link_state[bt_conn_index(conn)].moved_ms = k_uptime_get_32();
		}
	}

	*since_report += sensor_rate(profile);
	if (*since_report >= sample_rate) {
		*since_report -= sample_rate;
		send_sensor_reports(conn, profile, sample->accel_g, sample->gyro_dps);
	}
}

/* After the samples read together: the pointer movement they made, sent to one host. */
static void flush_samples(struct bt_conn *conn, void *user_data)
{
	if (!atomic_get(&snoozing) && pointer_active(profile_for(conn))) {
		pointer_flush(conn);
	}
	/* The stick, if it moved: also while snoozing, to bring it back to the middle. */
	(void)pad_send(conn, false);
}

/* Readings taken together: from the FIFO, or one polled. The sensor thread's. */
static float batch_accel[IMU_FIFO_MAX][3];
static float batch_gyro[IMU_FIFO_MAX][3];

/* Polling (no FIFO): how often to try the FIFO again. */
#define FIFO_RETRY_MS 1000
/* The longest wait for INT1, in readings, before the FIFO is read anyway, and restarted if empty. */
#define FIFO_WAIT_READINGS 5

/*
 * Everything one reading is for: the zero offset, the orientation, which way
 * is up, snooze, shake and gestures, and each host's sensor reports and
 * pointer movement. at_ms: when it was taken.
 */
static void process_sample(const float accel_g[3], const float gyro_dps[3], float dt,
			   int64_t at_ms, int *since_stream)
{
	const float deg_to_rad = 0.017453293f;
	float turn_dps[3];

	bias_update(accel_g, gyro_dps);
	for (int i = 0; i < 3; i++) {
		turn_dps[i] = gyro_dps[i] - gyro_bias[i];
	}

	fusion_update(turn_dps[0] * deg_to_rad, turn_dps[1] * deg_to_rad,
		      turn_dps[2] * deg_to_rad, accel_g[0], accel_g[1], accel_g[2], dt);

	*since_stream += ORIENTATION_STREAM_HZ;
	if (*since_stream >= sample_rate) {
		*since_stream -= sample_rate;
		if (control_orientation_wanted()) {
			send_orientation_stream();
		}
	}

	up_update(turn_dps, accel_g, dt);

	if (atomic_get(&snoozing)) {
		snooze_update(turn_dps);
	}

	if (atomic_get(&shake_watching)) {
		atomic_val_t generation = atomic_get(&shake_generation);

		/* A new watch starts afresh. */
		if (shake.generation != generation) {
			memset(&shake, 0, sizeof(shake));
			shake.generation = generation;
		}
		shake_update(turn_dps, dt, (uint32_t)at_ms);
	}
	if (up_known && gesture_listening()) {
		gesture_sample(turn_dps, up, gesture_forward(), dt, (uint32_t)at_ms);
	}
	if (atomic_get(&recording)) {
		record_sample(turn_dps);
	}

	struct sample sample = {
		.accel_g = accel_g, .gyro_dps = gyro_dps, .turn_dps = turn_dps, .dt = dt,
	};

	bt_conn_foreach(BT_CONN_TYPE_LE, report_sample, &sample);
}

static void sensor_thread(void *p1, void *p2, void *p3)
{
	int64_t next = k_uptime_get();
	int64_t last_sample = 0;
	int64_t fifo_retry = 0;
	bool streaming = false;
	bool fifo = false;
	float period = 1.0f / SAMPLE_HZ;
	int since_stream = 0;

	while (1) {
		/* Snoozing needs the samples too, to see the Cato moved. */
		bool wanted = control_orientation_wanted() || atomic_get(&motion_watchers) != 0 ||
			      atomic_get(&shake_watching) || gesture_listening() ||
			      atomic_get(&snoozing) || atomic_get(&recording);
		int count = 0;
		int64_t now;

		if (atomic_get(&host_count) != 0 && !wanted) {
			bt_conn_foreach(BT_CONN_TYPE_LE, check_wanted, &wanted);
		}
		/* MyCato may want the stream with no HID host connected at all. */
		if (!wanted) {
			if (fifo) {
				imu_fifo_stop();
				fifo = false;
			}
			streaming = false;
			k_msleep(200);
			continue;
		}

		if (!streaming) {
			streaming = true;
			/*
			 * Movement starts afresh. What Tapper holds stays held, and
			 * stillness counts from now, so that a wait already under way
			 * does not end at once.
			 */
			ARRAY_FOR_EACH_PTR(link_state, state) {
				state->pointer_pending[0] = state->pointer_pending[1] = 0.0f;
				state->smooth_primed = false;
				state->since_report = 0;
				state->wheel_pending = 0.0f;
				state->backlog = false;
				state->moved_ms = k_uptime_get_32();
				state->joy_primed = false;
			}
			next = k_uptime_get();
			last_sample = next - 1000 / SAMPLE_HZ;
			fusion_reset();
			bias_reset_window();
			up_known = false;
			fifo = imu_fifo_start(&period) == 0;
			fifo_retry = next + FIFO_RETRY_MS;
		}

		if (fifo) {
			/* Woken by INT1 as each reading is ready; read anyway if it does not come. */
			int32_t wait_ms = (int32_t)(FIFO_WAIT_READINGS * period * 1000.0f) + 1;
			bool woken = imu_fifo_wait(K_MSEC(wait_ms)) == 0;

			count = imu_fifo_read(batch_accel, batch_gyro, IMU_FIFO_MAX, &period);
			if (count == 0 && !woken) {
				/* Nothing for a while: the chip may have been reset (from the shell, say). */
				if (imu_fifo_start(&period) != 0) {
					count = -ENODEV;
				}
			}
			if (count < 0) {
				LOG_WRN("IMU FIFO stopped (err %d): polling", count);
				imu_fifo_stop();
				fifo = false;
				count = 0;
				next = k_uptime_get();
				last_sample = next - 1000 / SAMPLE_HZ;
				fifo_retry = next + FIFO_RETRY_MS;
				continue;
			}
			sample_rate = (int)lroundf(1.0f / period);
			now = k_uptime_get();
			for (int i = 0; i < count; i++) {
				/* Each when the chip took it, the newest just now. */
				int64_t at = now - (int64_t)lroundf((count - 1 - i) * period * 1000.0f);

				process_sample(batch_accel[i], batch_gyro[i], period, at, &since_stream);
			}
		} else {
			sample_rate = SAMPLE_HZ;
			if (imu_sample(batch_accel[0], batch_gyro[0]) == 0) {
				now = k_uptime_get();
				/* Use the time that really passed: a slow link can delay the loop. */
				process_sample(batch_accel[0], batch_gyro[0],
					       (now - last_sample) / 1000.0f, now, &since_stream);
				last_sample = now;
				count = 1;
			}
		}

		if (count > 0) {
			bt_conn_foreach(BT_CONN_TYPE_LE, flush_samples, NULL);
		}

		if (!fifo) {
			if (k_uptime_get() >= fifo_retry) {
				/* The IMU may be up now, or its sensors on again. */
				fifo = imu_fifo_start(&period) == 0;
				fifo_retry = k_uptime_get() + FIFO_RETRY_MS;
				if (fifo) {
					continue;
				}
			}
			next += 1000 / SAMPLE_HZ;
			if (next < k_uptime_get()) {
				/* Fell behind (slow link): do not try to catch up. */
				next = k_uptime_get();
			}
			k_sleep(K_TIMEOUT_ABS_MS(next));
		}
	}
}

K_THREAD_DEFINE(hid_sensor_tid, 2048, sensor_thread, NULL, NULL, NULL,
		K_PRIO_PREEMPT(8), 0, 0);

/* ------------------------------------------------------------ settings --- */

static int hid_settings_set(const char *name, size_t len, settings_read_cb read_cb,
			    void *cb_arg)
{
	const char *slot;
	uint8_t value;
	ssize_t rc;

	if (settings_name_steq(name, "follow", &slot) && slot != NULL) {
		struct follow_link stored;
		int index = atoi(slot);

		if (index < 0 || index >= ARRAY_SIZE(links) || len != sizeof(stored)) {
			return 0;
		}
		rc = read_cb(cb_arg, &stored, len);
		if (rc < 0) {
			return rc;
		}
		links[index].following = stored.following == 1;
		bt_addr_le_copy(&links[index].follows, &stored.follows);
		links_stored[index] = stored;
		return 0;
	}

	if (settings_name_steq(name, "peer", &slot) && slot != NULL) {
		struct peer_profile stored = { .profile = defaults };
		int index = atoi(slot);

		if (index < 0 || index >= ARRAY_SIZE(peers) || len > sizeof(stored)) {
			return 0;
		}
		rc = read_cb(cb_arg, &stored, len);
		if (rc < 0) {
			return rc;
		}
		stored.profile.enabled &= ALL_REPORTS;
		if (len <= PROFILE_LEN_FORMAT_3) {
			/* No joystick then; the format byte fell where the mode is now. */
			stored.profile.pointer.mode = defaults.pointer.mode;
			stored.profile.pointer.joy_speed = defaults.pointer.joy_speed;
			stored.profile.pointer.joy_deadzone = defaults.pointer.joy_deadzone;
			stored.profile.pointer.joy_accel = defaults.pointer.joy_accel;
			stored.profile.pointer.joy_range = defaults.pointer.joy_range;
			stored.format = PROFILE_FORMAT;
		}
		if (len <= PROFILE_LEN_FORMAT_2) {
			/* No smoothing then; the format byte fell where smoothing is now. */
			stored.profile.pointer.smooth = POINTER_SMOOTH_DEFAULT;
			stored.format = PROFILE_FORMAT;
		}
		if (len <= PROFILE_LEN_0_11_1) {
			/* No floor or ceiling then; 0.11.1's format byte fell where the floor is now. */
			stored.profile.pointer.floor = 0;
			stored.profile.pointer.ceiling = 0;
			if (len <= PROFILE_LEN_0_11_0) {
				/* From before tenths: whole deg/s. */
				stored.profile.pointer.deadzone =
					MIN(stored.profile.pointer.deadzone * 10,
					    POINTER_DEADZONE_MAX);
			}
			stored.format = PROFILE_FORMAT;
		}
		if (stored.used == 1 && pointer_config_valid(&stored.profile.pointer) &&
		    stored.profile.rate >= SENSOR_RATE_MIN &&
		    stored.profile.rate <= SENSOR_RATE_MAX) {
			peers[index] = stored;
		}
		return 0;
	}

	if (settings_name_steq(name, "map", NULL)) {
		if (len != sizeof(map_told)) {
			return 0;
		}
		rc = read_cb(cb_arg, map_told, sizeof(map_told));
		return rc < 0 ? rc : 0;
	}

	/*
	 * The rest are the settings of firmware that had one set for every
	 * host (before 0.3.1): see hid_old_settings(). Its pointer settings are
	 * not read since 0.27.2.
	 */
	if (len != sizeof(value)) {
		return -EINVAL;
	}
	rc = read_cb(cb_arg, &value, sizeof(value));
	if (rc < 0) {
		return rc;
	}

	if (settings_name_steq(name, "enabled", NULL)) {
		old_shared.found = true;
		old_shared.enabled = value & ALL_REPORTS;
		return 0;
	}
	if (settings_name_steq(name, "rate", NULL)) {
		if (value >= SENSOR_RATE_MIN && value <= SENSOR_RATE_MAX) {
			old_shared.found = true;
			old_shared.rate = value;
		}
		return 0;
	}

	return -ENOENT;
}

SETTINGS_STATIC_HANDLER_DEFINE(hid, "hid", NULL, hid_settings_set, NULL, NULL);

/* ------------------------------------------------------------ keyboard --- */

#define MOD_CTRL  BIT(0)
#define MOD_SHIFT BIT(1)
#define MOD_ALT   BIT(2)
#define MOD_GUI   BIT(3)

static const struct {
	const char *name;
	uint8_t usage;
} named_keys[] = {
	{ "enter", 0x28 },    { "esc", 0x29 },      { "backspace", 0x2a }, { "tab", 0x2b },
	{ "space", 0x2c },    { "capslock", 0x39 }, { "insert", 0x49 },    { "home", 0x4a },
	{ "pageup", 0x4b },   { "delete", 0x4c },   { "end", 0x4d },       { "pagedown", 0x4e },
	{ "right", 0x4f },    { "left", 0x50 },     { "down", 0x51 },      { "up", 0x52 },
	{ "f1", 0x3a },       { "f2", 0x3b },       { "f3", 0x3c },        { "f4", 0x3d },
	{ "f5", 0x3e },       { "f6", 0x3f },       { "f7", 0x40 },        { "f8", 0x41 },
	{ "f9", 0x42 },       { "f10", 0x43 },      { "f11", 0x44 },       { "f12", 0x45 },
};

static const struct {
	const char *name;
	uint8_t modifier;
} named_modifiers[] = {
	{ "ctrl", MOD_CTRL }, { "shift", MOD_SHIFT }, { "alt", MOD_ALT },
	{ "gui", MOD_GUI },   { "cmd", MOD_GUI },     { "win", MOD_GUI },
};

/* Key usage and shift state that produce an ASCII character on a US layout. */
static bool ascii_to_key(char c, uint8_t *usage, uint8_t *modifiers)
{
	static const char unshifted[] = "1234567890\n\x1b\b\t -=[]\\#;'`,./";
	/* \x01 marks positions that have no shifted character. */
	static const char shifted[] = "!@#$%^&*()\x01\x01\x01\x01\x01_+{}|\x01:\"~<>?";
	const char *found;

	*modifiers = 0;

	if (c >= 'a' && c <= 'z') {
		*usage = 0x04 + (c - 'a');
		return true;
	}
	if (c >= 'A' && c <= 'Z') {
		*usage = 0x04 + (c - 'A');
		*modifiers = MOD_SHIFT;
		return true;
	}
	if ((unsigned char)c < ' ' && c != '\n' && c != '\t') {
		return false;
	}

	found = memchr(unshifted, c, sizeof(unshifted) - 1);
	if (found != NULL && c != '#') {
		*usage = 0x1e + (found - unshifted);
		return true;
	}

	found = memchr(shifted, c, sizeof(shifted) - 1);
	if (found != NULL) {
		*usage = 0x1e + (found - shifted);
		*modifiers = MOD_SHIFT;
		return true;
	}

	return false;
}

/*
 * Consumer control usages by name, for "hid consumer" and "tv": those a TV or
 * computer acts on. Any other is given as a number.
 */
static const struct {
	const char *name;
	uint16_t usage;
} named_consumer[] = {
	{ "power", 0x030 },     { "sleep", 0x032 },      { "menu", 0x040 },
	{ "select", 0x041 },    { "up", 0x042 },         { "down", 0x043 },
	{ "left", 0x044 },      { "right", 0x045 },      { "info", 0x060 },
	{ "red", 0x069 },       { "green", 0x06a },      { "blue", 0x06b },
	{ "yellow", 0x06c },    { "brightup", 0x06f },   { "brightdown", 0x070 },
	{ "tv", 0x089 },        { "guide", 0x08d },      { "chup", 0x09c },
	{ "chdown", 0x09d },    { "play", 0x0b0 },       { "pause", 0x0b1 },
	{ "record", 0x0b2 },    { "ff", 0x0b3 },         { "rewind", 0x0b4 },
	{ "next", 0x0b5 },      { "prev", 0x0b6 },       { "stop", 0x0b7 },
	{ "eject", 0x0b8 },     { "playpause", 0x0cd },  { "voice", 0x0cf },
	{ "mute", 0x0e2 },      { "volup", 0x0e9 },      { "voldown", 0x0ea },
	{ "settings", 0x183 },  { "search", 0x221 },     { "home", 0x223 },
	{ "back", 0x224 },      { "exit", 0x204 },       { "keyboard", 0x1ae },
};

bool hid_parse_consumer(const char *text, uint16_t *usage)
{
	char *end;
	unsigned long value;

	ARRAY_FOR_EACH(named_consumer, i) {
		if (strcmp(text, named_consumer[i].name) == 0) {
			*usage = named_consumer[i].usage;
			return true;
		}
	}
	value = strtoul(text, &end, 0);
	if (text[0] < '0' || text[0] > '9' || *end != '\0' || value < 1 || value > 0x3ff) {
		return false;
	}
	*usage = value;
	return true;
}

/*
 * "enter", "a", "ctrl+c", "shift+f5", "cmd+space", or a modifier alone. The
 * text is not changed. False if it names no key.
 */
bool hid_parse_key(const char *text, uint8_t *modifiers, uint8_t *usage)
{
	char copy[32];
	char *part = copy;

	if (strlen(text) >= sizeof(copy)) {
		return false;
	}
	strcpy(copy, text);
	*modifiers = 0;
	*usage = 0;

	while (part != NULL && *part != '\0') {
		char *plus = strlen(part) > 1 ? strchr(part + 1, '+') : NULL;
		uint8_t shift = 0;
		bool known = false;

		if (plus != NULL) {
			*plus = '\0';
		}

		ARRAY_FOR_EACH(named_modifiers, i) {
			if (strcmp(part, named_modifiers[i].name) == 0) {
				*modifiers |= named_modifiers[i].modifier;
				known = true;
			}
		}
		ARRAY_FOR_EACH(named_keys, i) {
			if (!known && *usage == 0 && strcmp(part, named_keys[i].name) == 0) {
				*usage = named_keys[i].usage;
				known = true;
			}
		}
		if (!known && *usage == 0 && strlen(part) == 1 &&
		    ascii_to_key(part[0], usage, &shift)) {
			*modifiers |= shift;
			known = true;
		}
		if (!known) {
			return false;
		}

		part = plus != NULL ? plus + 1 : NULL;
	}
	return *modifiers != 0 || *usage != 0;
}

/* Presses and releases one key. Returns false if no host took the report. */
static bool tap_key(uint8_t modifiers, uint8_t usage)
{
	uint8_t report[KEYBOARD_REPORT_LEN] = { modifiers, 0, usage };
	bool sent = send_report(INPUT_KEYBOARD, report, sizeof(report)) > 0;

	k_msleep(KEY_TAP_MS);
	memset(report, 0, sizeof(report));
	send_report(INPUT_KEYBOARD, report, sizeof(report));
	k_msleep(KEY_TAP_MS);

	return sent;
}

/* --------------------------------------------------------------- shell --- */

/*
 * The commands are about one peer, by its number in the "bonds" list:
 *
 *   hid peer <number>   chooses it; it stays chosen until another is
 *   hid peer            shows which it is
 *
 * With only one device paired there is nothing to choose.
 */
struct bond_lookup {
	int index;       /* counts the bonds, in the order "bonds" lists them */
	int wanted;      /* the number to find, or 0 to find an address */
	const bt_addr_le_t *addr;
	bt_addr_le_t found;
	int found_index; /* 0: not found */
};

static void lookup_bond(const struct bt_bond_info *info, void *user_data)
{
	struct bond_lookup *lookup = user_data;

	lookup->index++;
	if (lookup->wanted != 0 ? lookup->index == lookup->wanted
				: lookup->addr != NULL && bt_addr_le_eq(&info->addr, lookup->addr)) {
		bt_addr_le_copy(&lookup->found, &info->addr);
		lookup->found_index = lookup->index;
	}
}

/*
 * Makes sure a peer is selected and still paired. Returns its number in the
 * "bonds" list, or 0 after telling the user what is missing.
 */
static int selected_peer(const struct shell *sh)
{
	struct bond_lookup lookup = { .addr = have_selected ? &selected : NULL };

	bt_foreach_bond(BT_ID_DEFAULT, lookup_bond, &lookup);
	if (lookup.found_index != 0) {
		return lookup.found_index;
	}

	have_selected = false;
	if (lookup.index == 1) {
		/* The only one there is. */
		lookup = (struct bond_lookup){ .wanted = 1 };
		bt_foreach_bond(BT_ID_DEFAULT, lookup_bond, &lookup);
		bt_addr_le_copy(&selected, &lookup.found);
		have_selected = true;
		return 1;
	}

	if (lookup.index == 0) {
		shell_error(sh, "No device is paired yet");
	} else {
		shell_error(sh, "%d devices are paired. Choose one with: hid peer <number> "
				"(see \"bonds\")", lookup.index);
	}
	return 0;
}

/* The settings the command under way reads, and changes if it began with edit_begin(). */
static struct hid_profile *edit;
static struct peer_profile *edit_peer;

/* For a command that only reads the selected peer's settings. */
static bool view_begin(const struct shell *sh)
{
	if (selected_peer(sh) == 0) {
		return false;
	}
	edit_peer = peer_find(&selected);
	edit = edit_peer != NULL ? &edit_peer->profile : &defaults;
	return true;
}

static void find_unbonded(const struct bt_bond_info *info, void *user_data)
{
	ARRAY_FOR_EACH_PTR(peers, peer) {
		if (peer->used == 1 && bt_addr_le_eq(&peer->addr, &info->addr)) {
			peer->used = 2; /* marked: still bonded */
		}
	}
}

/*
 * A peer's own settings, made from the defaults if it had none. NULL if there
 * is no room. Call with peers_lock held.
 */
static struct peer_profile *peer_own(const bt_addr_le_t *addr)
{
	struct peer_profile *own = peer_find(addr);

	if (own != NULL) {
		return own;
	}
	ARRAY_FOR_EACH_PTR(peers, peer) {
		if (!peer->used) {
			own = peer;
			break;
		}
	}
	if (own == NULL) {
		/* Full of peers that are no longer paired: take one of theirs. */
		bt_foreach_bond(BT_ID_DEFAULT, find_unbonded, NULL);
		ARRAY_FOR_EACH_PTR(peers, peer) {
			if (peer->used == 1 && own == NULL) {
				own = peer;
			}
			peer->used = peer->used != 0;
		}
	}
	if (own != NULL) {
		bt_addr_le_copy(&own->addr, addr);
		own->profile = defaults;
		own->format = PROFILE_FORMAT;
		own->used = 1;
		LINK(own)->following = 0; /* stored with the peer, by peer_store() */
	}
	return own;
}

/*
 * For a command that changes the selected peer's settings: gives the peer
 * settings of its own, starting from the defaults, if it had none.
 */
static bool edit_begin(const struct shell *sh)
{
	if (!view_begin(sh)) {
		return false;
	}
	if (edit_peer != NULL) {
		return true;
	}

	k_mutex_lock(&peers_lock, K_FOREVER);
	edit_peer = peer_own(&selected);
	k_mutex_unlock(&peers_lock);
	if (edit_peer == NULL) {
		shell_error(sh, "No room for this device's settings");
		return false;
	}
	edit = &edit_peer->profile;
	return true;
}

static int peer_store(const struct peer_profile *peer)
{
	char key[sizeof("hid/peer/") + 3];
	int err;

	char link_key[sizeof("hid/follow/") + 3];
	const struct follow_link *link = LINK(peer);

	snprintf(key, sizeof(key), "hid/peer/%u", (unsigned int)(peer - peers) & 0xff);
	snprintf(link_key, sizeof(link_key), "hid/follow/%u", (unsigned int)(peer - peers) & 0xff);

	k_mutex_lock(&peers_lock, K_FOREVER);
	err = peer->used ? settings_save_one(key, peer, sizeof(*peer)) : settings_delete(key);
	if (!err) {
		struct follow_link *was = &links_stored[peer - peers];
		struct follow_link now = { 0 };

		if (peer->used && link->following) {
			now = *link;
		}
		if (memcmp(&now, was, sizeof(now)) != 0) {
			err = now.following ? settings_save_one(link_key, &now, sizeof(now))
					    : settings_delete(link_key);
			if (!err) {
				*was = now;
			}
		}
	}
	k_mutex_unlock(&peers_lock);
	control_changed(CHANGED_HID);
	return err;
}

/* The pointer settings that sync copies: all but on. */
static bool pointer_config_same(const struct pointer_config *a, const struct pointer_config *b)
{
	struct pointer_config x = *a;
	struct pointer_config y = *b;

	x.on = y.on = 0;
	return memcmp(&x, &y, sizeof(x)) == 0;
}

static void pointer_config_copy(struct pointer_config *to, const struct pointer_config *from)
{
	uint8_t on = to->on;

	*to = *from;
	to->on = on;
}

/*
 * With peers_lock held: every peer in changed's sync group takes its pointer
 * settings, from one link to the next in either direction: the device each
 * follows, and those that follow it. A device followed that has no settings of
 * its own is given them, so that a change on a follower reaches it. Those
 * already the same are passed over, so it ends.
 */
static void sync_group(struct peer_profile *changed)
{
	struct peer_profile *todo[ARRAY_SIZE(peers)];
	size_t n = 0;

	todo[n++] = changed;
	for (size_t at = 0; at < n; at++) {
		struct peer_profile *from = todo[at];
		struct peer_profile *up = LINK(from)->following ? peer_own(&LINK(from)->follows) : NULL;

		ARRAY_FOR_EACH_PTR(peers, peer) {
			bool follows_from = LINK(peer)->following &&
					    bt_addr_le_eq(&LINK(peer)->follows, &from->addr);

			if (peer == from || !peer->used || (peer != up && !follows_from) ||
			    pointer_config_same(&peer->profile.pointer, &from->profile.pointer)) {
				continue;
			}
			pointer_config_copy(&peer->profile.pointer, &from->profile.pointer);
			(void)peer_store(peer);
			if (n < ARRAY_SIZE(todo)) {
				todo[n++] = peer;
			}
		}
	}
}

/*
 * With peers_lock held: the device at addr leaves its sync group, and the
 * others stay synced with each other. Those that followed it follow what it
 * followed; or, if it followed nothing, the first of them, which the rest
 * then follow. Each keeps its settings as they are.
 */
static void group_leave(const bt_addr_le_t *addr)
{
	struct peer_profile *self = peer_find(addr);
	bool had_up = self != NULL && LINK(self)->following;
	struct peer_profile *hub = NULL;
	bt_addr_le_t up;

	if (had_up) {
		bt_addr_le_copy(&up, &LINK(self)->follows);
	}
	ARRAY_FOR_EACH_PTR(peers, peer) {
		if (peer == self || !peer->used || !LINK(peer)->following ||
		    !bt_addr_le_eq(&LINK(peer)->follows, addr)) {
			continue;
		}
		if (had_up) {
			bt_addr_le_copy(&LINK(peer)->follows, &up);
		} else if (hub == NULL) {
			hub = peer;
			LINK(peer)->following = 0;
		} else {
			bt_addr_le_copy(&LINK(peer)->follows, &hub->addr);
		}
		(void)peer_store(peer);
	}
	if (had_up) {
		LINK(self)->following = 0;
		(void)peer_store(self);
	}
}

/*
 * With peers_lock held: the addresses in addr's sync group, addr first, into
 * group; how many. Found by address, so a device with no settings of its own
 * that others follow is in it too.
 */
static size_t group_of(const bt_addr_le_t *addr, bt_addr_le_t *group, size_t max)
{
	size_t n = 0;

	bt_addr_le_copy(&group[n++], addr);
	for (size_t at = 0; at < n; at++) {
		const struct peer_profile *self = peer_find(&group[at]);

		ARRAY_FOR_EACH_PTR(peers, peer) {
			const bt_addr_le_t *next = NULL;

			if (!peer->used || !LINK(peer)->following) {
				continue;
			}
			if (peer == self) {
				next = &LINK(peer)->follows;
			} else if (bt_addr_le_eq(&LINK(peer)->follows, &group[at])) {
				next = &peer->addr;
			}
			if (next == NULL) {
				continue;
			}
			bool known = false;

			for (size_t i = 0; i < n; i++) {
				known |= bt_addr_le_eq(&group[i], next);
			}
			if (!known && n < max) {
				bt_addr_le_copy(&group[n++], next);
			}
		}
	}
	return n;
}

/* After a change: the device chosen is told of it, if its game controller went on or off. */
static void map_switched(const struct shell *sh)
{
	struct bt_conn *conn = bt_conn_lookup_addr_le(BT_ID_DEFAULT, &selected);

	if (conn == NULL) {
		return;
	}
	if (map_stale(conn)) {
		atomic_clear(&map_tell[bt_conn_index(conn)].tries);
		atomic_set(&map_tell[bt_conn_index(conn)].switched, 1);
		shell_print(sh, "The device is told, and may reconnect in a moment");
		k_work_reschedule(&map_work, K_MSEC(MAP_SWITCHED_MS));
	}
	bt_conn_unref(conn);
}

/*
 * Saves what a command that began with edit_begin() changed. The other devices
 * in its sync group take its pointer settings.
 */
static int edit_save(const struct shell *sh)
{
	int err;

	k_mutex_lock(&peers_lock, K_FOREVER);
	err = peer_store(edit_peer);
	sync_group(edit_peer);
	k_mutex_unlock(&peers_lock);
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	/* The game controller or the pointer may have gone on or off: its buttons' taps and gestures. */
	pad_modes_changed();
	map_switched(sh);
	return err;
}

/* A removed bond takes its settings with it. */
static void peer_bond_deleted(uint8_t id, const bt_addr_le_t *addr)
{
	struct peer_profile *peer;

	k_mutex_lock(&peers_lock, K_FOREVER);
	/* The rest of its sync group stay synced, with its settings as they last were. */
	group_leave(addr);
	peer = peer_find(addr);
	if (peer != NULL) {
		peer->used = 0;
		(void)peer_store(peer);
	}
	k_mutex_unlock(&peers_lock);
	map_told_set(addr, MAP_UNREAD);
	if (have_selected && bt_addr_le_eq(&selected, addr)) {
		have_selected = false;
	}
}

static void keep_old_shared(const struct bt_bond_info *info, void *user_data)
{
	int *err = user_data;
	struct peer_profile *peer;

	k_mutex_lock(&peers_lock, K_FOREVER);
	if (peer_find(&info->addr) == NULL) {
		int stored = -ENOMEM;

		peer = peer_own(&info->addr);
		if (peer != NULL) {
			peer->profile.enabled = old_shared.enabled;
			if (old_shared.rate != 0) {
				peer->profile.rate = old_shared.rate;
			}
			stored = peer_store(peer);
		}
		if (stored) {
			*err = stored;
		}
	}
	k_mutex_unlock(&peers_lock);
}

/*
 * The one set of settings of firmware before 0.3.1 counted for every device
 * without its own, also one paired later, which then got reports nobody had
 * switched on for it. The devices paired now keep what they had by it, as
 * their own, and the set goes: a device paired from now on starts with every
 * report off. If one could not be stored, the set stays for the next start.
 */
void hid_old_settings(void)
{
	int err = 0;

	if (!old_shared.found) {
		return;
	}
	bt_foreach_bond(BT_ID_DEFAULT, keep_old_shared, &err);
	if (!err) {
		err = settings_delete("hid/enabled");
	}
	if (!err) {
		err = settings_delete("hid/rate");
	}
	if (err) {
		LOG_WRN("Settings from before 0.3.1 not moved (err %d)", err);
	}
}

/* ----------------------------------------------------- for the TV remote --- */

int hid_tv_reports_on(const bt_addr_le_t *addr)
{
	struct peer_profile *peer;
	int err = -ENOMEM;

	k_mutex_lock(&peers_lock, K_FOREVER);
	peer = peer_own(addr);
	if (peer != NULL) {
		peer->profile.enabled |= BIT(INPUT_CONSUMER) | BIT(INPUT_KEYBOARD);
		err = peer_store(peer);
	}
	k_mutex_unlock(&peers_lock);
	return err;
}

/*
 * -EPERM if the report is off for this host, else as bt_hids_inp_rep_send():
 * -EACCES if the host has not subscribed to it.
 */
static int send_enabled(struct bt_conn *conn, int index, const uint8_t *data, uint8_t len)
{
	if (!report_enabled(profile_for(conn), index)) {
		return -EPERM;
	}
	return send_to(conn, index, data, len);
}

int hid_send_consumer(struct bt_conn *conn, uint16_t usage)
{
	uint8_t report[CONSUMER_REPORT_LEN];

	sys_put_le16(usage, report);
	return send_enabled(conn, INPUT_CONSUMER, report, sizeof(report));
}

int hid_send_key(struct bt_conn *conn, uint8_t modifiers, uint8_t usage)
{
	uint8_t report[KEYBOARD_REPORT_LEN] = { modifiers, 0, usage };

	return send_enabled(conn, INPUT_KEYBOARD, report, sizeof(report));
}

/* Tapper's actions (tap.c): whatever the HID tab has on for this host, as Tapper chose them. */

/*
 * While snoozing, Tapper's presses are dropped (as if sent), but letting go
 * still goes, so that nothing is left held down.
 */
int hid_tap_buttons(struct bt_conn *conn, uint8_t buttons)
{
	uint8_t report[MOUSE_REPORT_LEN] = { buttons };

	if (buttons != 0 && atomic_get(&snoozing)) {
		return 0;
	}
	link_state[bt_conn_index(conn)].held = buttons;
	return send_to(conn, INPUT_MOUSE, report, sizeof(report));
}

void hid_tap_wheel(struct bt_conn *conn, bool on)
{
	link_state[bt_conn_index(conn)].wheel_pending = 0.0f;
	link_state[bt_conn_index(conn)].wheel = on;
}

void hid_tap_moved_now(struct bt_conn *conn)
{
	link_state[bt_conn_index(conn)].moved_ms = k_uptime_get_32();
}

uint32_t hid_tap_still_ms(struct bt_conn *conn)
{
	return k_uptime_get_32() - link_state[bt_conn_index(conn)].moved_ms;
}

int hid_tap_keys(struct bt_conn *conn, uint8_t modifiers, const uint8_t keys[6])
{
	uint8_t report[KEYBOARD_REPORT_LEN] = { modifiers };
	static const uint8_t none[6];

	if ((modifiers != 0 || memcmp(keys, none, sizeof(none)) != 0) && atomic_get(&snoozing)) {
		return 0;
	}
	memcpy(&report[2], keys, 6);
	return send_to(conn, INPUT_KEYBOARD, report, sizeof(report));
}

int hid_tap_consumer(struct bt_conn *conn, uint16_t usage)
{
	uint8_t report[CONSUMER_REPORT_LEN];

	if (usage != 0 && atomic_get(&snoozing)) {
		return 0;
	}
	sys_put_le16(usage, report);
	return send_to(conn, INPUT_CONSUMER, report, sizeof(report));
}

int hid_tap_pad(struct bt_conn *conn, uint16_t buttons)
{
	if (buttons != 0 && atomic_get(&snoozing)) {
		return 0;
	}
	atomic_set(&pad_buttons[bt_conn_index(conn)], buttons);
	atomic_or(&pad_pressed[bt_conn_index(conn)], buttons);
	return pad_send(conn, true);
}

bool hid_pad_on(struct bt_conn *conn)
{
	const struct hid_profile *profile = profile_for(conn);

	return report_enabled(profile, INPUT_GAMEPAD) && !pointer_active(profile);
}

void hid_pointer_center(void)
{
	atomic_inc(&joy_centre_generation);
}

bool hid_consumer_listening(struct bt_conn *conn)
{
	const struct bt_hids_inp_rep *rep =
		&pointer_hids.inp_rep_group.reports[CONSUMER_INPUT_INDEX];

	return bt_gatt_is_subscribed(conn, &pointer_hids.gp.svc.attrs[rep->att_ind],
				     BT_GATT_CCC_NOTIFY);
}

/* ------------------------------------------------- the profile in use --- */

#define LET_GO_RETRY_MS 20

static void let_go_send(struct k_work *work);
static K_WORK_DELAYABLE_DEFINE(let_go_work, let_go_send);

/* A host that is no longer in the profile in use: what it holds down is let go. */
static void let_go(struct bt_conn *conn, void *user_data)
{
	static const uint8_t nothing[MAX(MOUSE_REPORT_LEN, KEYBOARD_REPORT_LEN)];
	static const struct {
		uint8_t index;
		uint8_t len;
	} reports[] = {
		{ INPUT_MOUSE, MOUSE_REPORT_LEN }, { INPUT_KEYBOARD, KEYBOARD_REPORT_LEN },
		{ INPUT_CONSUMER, CONSUMER_REPORT_LEN }, { INPUT_GAMEPAD, GAMEPAD_REPORT_LEN },
	};
	const uint8_t at = bt_conn_index(conn);
	bool *again = user_data;

	if (profile_allows(bt_conn_get_dst(conn))) {
		return;
	}
	ARRAY_FOR_EACH_PTR(reports, report) {
		if (!atomic_test_bit(&reports_down[at], report->index)) {
			continue;
		}
		if (out_of_buffers(send_to(conn, report->index, nothing, report->len))) {
			*again = true;
		} else {
			/* Let go, or a host that listens no more. */
			atomic_clear_bit(&reports_down[at], report->index);
		}
	}
	/* Back in the profile later, it is told where the stick is afresh. */
	atomic_set_bit(&pad_stale, at);
}

static void let_go_send(struct k_work *work)
{
	bool again = false;

	bt_conn_foreach(BT_CONN_TYPE_LE, let_go, &again);
	if (again) {
		k_work_reschedule(&let_go_work, K_MSEC(LET_GO_RETRY_MS));
	}
}

/*
 * The set has changed already (profile_allows()). A report under way has
 * send_lock: whatever it leaves held down is known before let_go() has the lock.
 */
void hid_profile_changed(void)
{
	k_work_reschedule(&let_go_work, K_NO_WAIT);
	hid_6d_changed(); /* one that is in it now is told which way up the Cato is */
}

static struct bt_conn_auth_info_cb peer_callbacks = {
	.bond_deleted = peer_bond_deleted,
};

static int peers_init(void)
{
	return bt_conn_auth_info_cb_register(&peer_callbacks);
}

static int no_host(const struct shell *sh)
{
	if (!profile_allows(&selected)) {
		shell_error(sh, "The device is not in the profile in use (see \"profile\")");
		return -EPERM;
	}
	shell_error(sh, "The device is not connected, or not listening as a HID host");
	return -ENOTCONN;
}

static bool check_enabled(const struct shell *sh, int index)
{
	if (!report_enabled(edit, index)) {
		shell_error(sh, "The %s report is off. Turn it on with: hid enable %s",
			    report_names[index], report_names[index]);
		return false;
	}
	return true;
}

static void list_reports(char *out, size_t size, uint32_t bits, int first_bit)
{
	out[0] = '\0';
	for (int i = 0; i < INPUT_COUNT; i++) {
		if (bits & BIT(first_bit + i)) {
			strncat(out, " ", size - strlen(out) - 1);
			strncat(out, report_names[i], size - strlen(out) - 1);
		}
	}
	if (out[0] == '\0') {
		strncat(out, " none", size - 1);
	}
}

static void print_link(struct bt_conn *conn, void *user_data)
{
	const struct shell *sh = user_data;
	struct bt_conn_info info;

	if (bt_conn_get_info(conn, &info) != 0 || info.state != BT_CONN_STATE_CONNECTED) {
		return;
	}

	shell_print(sh, "link: interval %u.%02u ms, latency %u, %s, MTU %u, packets up to %u bytes out, %u in",
		    info.le.interval_us / 1000, (info.le.interval_us % 1000) / 10,
		    info.le.latency,
		    info.le.phy->tx_phy == BT_GAP_LE_PHY_2M ? "2M" : "1M",
		    bt_gatt_get_mtu(conn),
		    info.le.data_len->tx_max_len, info.le.data_len->rx_max_len);
}

static void axis_name(int8_t axis, char name[3])
{
	name[0] = axis < 0 ? '-' : '+';
	name[1] = "xyz"[abs(axis) - 1];
	name[2] = '\0';
}

static void print_pointer(const struct shell *sh)
{
	const struct pointer_config *pointer = &edit->pointer;
	char x[3];
	char y[3];
	char forward[3];
	char axes[8] = "auto";

	axis_name(pointer->axis_x, x);
	axis_name(pointer->axis_y, y);
	axis_name(pointer->forward, forward);
	if (pointer->manual) {
		snprintf(axes, sizeof(axes), "%s %s", x, y);
	}
	shell_print(sh, "pointer %s, speed %u %u, accel %u deg/s, dead zone %u.%u deg/s, "
			"axes %s, forward %s, floor %u counts/s, ceiling %u counts/s, smoothing %u",
		    pointer->on ? "on" : "off", pointer->speed, pointer->speed_y, pointer->accel,
		    pointer->deadzone / 10, pointer->deadzone % 10, axes,
		    forward, pointer->floor, pointer->ceiling, pointer->smooth);
	/* Firmware 0.20.2: "pointer joystick on" when it goes by tilt (see joy_update()). */
	shell_print(sh, "pointer joystick %s, speed %u counts/s per deg, dead zone %u.%u deg, "
			"accel %u deg, range %u deg",
		    pointer->mode == POINTER_MODE_JOYSTICK ? "on" : "off", pointer->joy_speed,
		    pointer->joy_deadzone / 10, pointer->joy_deadzone % 10, pointer->joy_accel,
		    pointer->joy_range);

	/* "pointer sync 2": follows bond 2; "pointer sync off". */
	if (edit_peer != NULL && LINK(edit_peer)->following) {
		struct bond_lookup lookup = { .addr = &LINK(edit_peer)->follows };

		bt_foreach_bond(BT_ID_DEFAULT, lookup_bond, &lookup);
		if (lookup.found_index != 0) {
			shell_print(sh, "pointer sync %d", lookup.found_index);
		} else {
			shell_print(sh, "pointer sync off");
		}
	} else {
		shell_print(sh, "pointer sync off");
	}

	/* "pointer synced with 2 3": the rest of its sync group, as in "bonds"; or "none". */
	bt_addr_le_t group[CONFIG_BT_MAX_PAIRED + 1];
	size_t n;

	if (!have_selected) {
		shell_print(sh, "pointer synced with none");
		return;
	}
	k_mutex_lock(&peers_lock, K_FOREVER);
	n = group_of(&selected, group, ARRAY_SIZE(group));
	k_mutex_unlock(&peers_lock);
	shell_fprintf(sh, SHELL_NORMAL, "pointer synced with");
	size_t listed = 0;

	for (size_t i = 1; i < n; i++) {
		struct bond_lookup lookup = { .addr = &group[i] };

		bt_foreach_bond(BT_ID_DEFAULT, lookup_bond, &lookup);
		if (lookup.found_index != 0) {
			shell_fprintf(sh, SHELL_NORMAL, " %d", lookup.found_index);
			listed++;
		}
	}
	shell_fprintf(sh, SHELL_NORMAL, "%s\n", listed ? "" : " none");
}

/* Which peer the commands are about, and whether its settings are its own. */
static void print_peer(const struct shell *sh)
{
	char addr[BT_ADDR_LE_STR_LEN];
	const char *name = bonds_name(&selected);

	bt_addr_le_to_str(&selected, addr, sizeof(addr));
	shell_print(sh, "peer %d  %s%s%s%s, %s settings", selected_peer(sh), addr,
		    name ? "  \"" : "", name ? name : "", name ? "\"" : "",
		    edit_peer != NULL ? "own" : "default");
}

static int cmd_peer(const struct shell *sh, size_t argc, char **argv)
{
	if (argc == 2) {
		struct bond_lookup lookup = { 0 };
		int err = 0;

		lookup.wanted = shell_strtol(argv[1], 10, &err);
		if (err || lookup.wanted < 1) {
			shell_error(sh, "Give a bond number from the \"bonds\" list");
			return -EINVAL;
		}
		bt_foreach_bond(BT_ID_DEFAULT, lookup_bond, &lookup);
		if (lookup.found_index == 0) {
			shell_error(sh, "No bond %d", lookup.wanted);
			return -ENOENT;
		}
		bt_addr_le_copy(&selected, &lookup.found);
		have_selected = true;
	}

	if (!view_begin(sh)) {
		return -ENOENT;
	}
	print_peer(sh);
	return 0;
}

static int cmd_hid(const struct shell *sh, size_t argc, char **argv)
{
	char list[64];

	if (!view_begin(sh)) {
		return -ENOENT;
	}
	print_peer(sh);
	list_reports(list, sizeof(list), edit->enabled, 0);
	shell_print(sh, "enabled:%s", list);
	list_reports(list, sizeof(list), atomic_get(&subscribed), 0);
	shell_print(sh, "hosts %d, listening to:%s", (int)atomic_get(&host_count), list);
	shell_print(sh, "sensor rate %d Hz", edit->rate);
	shell_print(sh, "keyboard LEDs 0x%02x", keyboard_leds);
	print_pointer(sh);
	/* For every device: "sleep snooze", until the Cato is moved. */
	shell_print(sh, "snooze %s", atomic_get(&snoozing) ? "on" : "off");
	bt_conn_foreach(BT_CONN_TYPE_LE, print_link, (void *)sh);

	return 0;
}

static int set_enabled(const struct shell *sh, const char *name, bool on)
{
	uint32_t mask = strcmp(name, "all") == 0 ? ALL_REPORTS : 0;

	for (int i = 0; i < INPUT_COUNT; i++) {
		if (strcmp(name, report_names[i]) == 0) {
			mask = BIT(i);
		}
	}
	if (mask == 0) {
		shell_error(sh, "Report must be mouse, keyboard, accel, gyro, orientation, consumer, "
				"gamepad or all");
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}

	/*
	 * The pointer and the game controller are never both on for one device
	 * (firmware 0.20.3): "all" leaves the game controller out, and the game
	 * controller on turns the pointer off.
	 */
	if (on && (mask & BIT(INPUT_GAMEPAD))) {
		if (mask != BIT(INPUT_GAMEPAD)) {
			mask &= ~BIT(INPUT_GAMEPAD);
		} else if (edit->pointer.on) {
			edit->pointer.on = 0;
			shell_print(sh, "Pointer off: it and the game controller are not both on for one "
					"device");
		}
	}
	if (on) {
		edit->enabled |= mask;
	} else {
		edit->enabled &= ~mask;
	}
	return edit_save(sh);
}

static int cmd_enable(const struct shell *sh, size_t argc, char **argv)
{
	return set_enabled(sh, argv[1], true);
}

static int cmd_disable(const struct shell *sh, size_t argc, char **argv)
{
	return set_enabled(sh, argv[1], false);
}

static int cmd_mouse_move(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t report[MOUSE_REPORT_LEN] = { 0 };
	int err = 0;
	long dx = shell_strtol(argv[1], 10, &err);
	long dy = shell_strtol(argv[2], 10, &err);

	if (!view_begin(sh)) {
		return -ENOENT;
	}
	if (!check_enabled(sh, INPUT_MOUSE)) {
		return -EACCES;
	}
	if (err || labs(dx) > 32767 || labs(dy) > 32767) {
		shell_error(sh, "Give x and y as numbers from -32767 to 32767");
		return -EINVAL;
	}

	sys_put_le16((int16_t)dx, &report[1]);
	sys_put_le16((int16_t)dy, &report[3]);

	return send_report(INPUT_MOUSE, report, sizeof(report)) > 0 ? 0 : no_host(sh);
}

static int cmd_mouse_click(const struct shell *sh, size_t argc, char **argv)
{
	static const char *const buttons[] = { "left", "right", "middle" };
	uint8_t report[MOUSE_REPORT_LEN] = { BIT(0) };
	bool sent;

	if (!view_begin(sh)) {
		return -ENOENT;
	}
	if (!check_enabled(sh, INPUT_MOUSE)) {
		return -EACCES;
	}
	if (argc > 1) {
		report[0] = 0;
		ARRAY_FOR_EACH(buttons, i) {
			if (strcmp(argv[1], buttons[i]) == 0) {
				report[0] = BIT(i);
			}
		}
		if (report[0] == 0) {
			shell_error(sh, "Button must be left, right or middle");
			return -EINVAL;
		}
	}

	sent = send_report(INPUT_MOUSE, report, sizeof(report)) > 0;
	k_msleep(KEY_TAP_MS);
	report[0] = 0;
	send_report(INPUT_MOUSE, report, sizeof(report));

	return sent ? 0 : no_host(sh);
}

static int cmd_mouse_scroll(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t report[MOUSE_REPORT_LEN] = { 0 };
	int err = 0;
	long steps = shell_strtol(argv[1], 10, &err);

	if (!view_begin(sh)) {
		return -ENOENT;
	}
	if (!check_enabled(sh, INPUT_MOUSE)) {
		return -EACCES;
	}
	if (err || labs(steps) > 127) {
		shell_error(sh, "Give the number of steps, -127 to 127");
		return -EINVAL;
	}

	report[5] = (uint8_t)(int8_t)steps;

	return send_report(INPUT_MOUSE, report, sizeof(report)) > 0 ? 0 : no_host(sh);
}

static int cmd_key(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t modifiers;
	uint8_t usage;

	if (!view_begin(sh)) {
		return -ENOENT;
	}
	if (!check_enabled(sh, INPUT_KEYBOARD)) {
		return -EACCES;
	}
	if (!hid_parse_key(argv[1], &modifiers, &usage)) {
		shell_error(sh, "Unknown key \"%s\". Use a character, a name such as "
			    "enter, esc, tab, space, up, f1, or ctrl/shift/alt/gui "
			    "joined with +", argv[1]);
		return -EINVAL;
	}

	return tap_key(modifiers, usage) ? 0 : no_host(sh);
}

/* Presses and releases a consumer control: volume, play/pause and the like. */
static int cmd_consumer(const struct shell *sh, size_t argc, char **argv)
{
	uint8_t report[CONSUMER_REPORT_LEN];
	uint16_t usage;
	bool sent;

	if (!view_begin(sh)) {
		return -ENOENT;
	}
	if (!check_enabled(sh, INPUT_CONSUMER)) {
		return -EACCES;
	}
	if (!hid_parse_consumer(argv[1], &usage)) {
		shell_error(sh, "Give a name such as volup, voldown, mute, playpause, home, "
			    "back, or a usage number from 1 to 0x3ff");
		return -EINVAL;
	}

	sys_put_le16(usage, report);
	sent = send_report(INPUT_CONSUMER, report, sizeof(report)) > 0;
	k_msleep(KEY_TAP_MS);
	sys_put_le16(0, report);
	send_report(INPUT_CONSUMER, report, sizeof(report));

	return sent ? 0 : no_host(sh);
}

static int cmd_type(const struct shell *sh, size_t argc, char **argv)
{
	if (!view_begin(sh)) {
		return -ENOENT;
	}
	if (!check_enabled(sh, INPUT_KEYBOARD)) {
		return -EACCES;
	}

	for (size_t arg = 1; arg < argc; arg++) {
		const char *text = argv[arg];

		if (arg > 1 && !tap_key(0, 0x2c)) {
			return no_host(sh);
		}

		for (; *text != '\0'; text++) {
			uint8_t usage;
			uint8_t modifiers;

			if (!ascii_to_key(*text, &usage, &modifiers)) {
				shell_error(sh, "Cannot type character 0x%02x", (uint8_t)*text);
				return -EINVAL;
			}
			if (!tap_key(modifiers, usage)) {
				return no_host(sh);
			}
		}
	}

	return 0;
}

static int cmd_rate(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;
	unsigned long value = shell_strtoul(argv[1], 10, &err);
	uint8_t rate = value;

	if (err || value < SENSOR_RATE_MIN || value > SENSOR_RATE_MAX) {
		shell_error(sh, "Rate must be %d to %d (Hz)", SENSOR_RATE_MIN, SENSOR_RATE_MAX);
		return -EINVAL;
	}

	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->rate = rate;
	/* What a host asked for no longer stands in the way. */
	atomic_set(&host_rate_hz, 0);
	return edit_save(sh);
}


static int cmd_pointer(const struct shell *sh, size_t argc, char **argv)
{
	if (!view_begin(sh)) {
		return -ENOENT;
	}
	print_pointer(sh);
	return 0;
}

/* ---------------------------------------------------- hid pointer record --- */

/* "record on, 1234 entries at 52.0 Hz": how many so far, which MyCato marks the steps by. */
static int cmd_pointer_record(const struct shell *sh, size_t argc, char **argv)
{
	atomic_val_t hz = atomic_get(&record_hz_x10);

	atomic_set(&record_asked, atomic_get(&record_count));
	shell_print(sh, "record %s, %ld entries at %ld.%ld Hz", atomic_get(&recording) ? "on" : "off",
		    (long)atomic_get(&record_count), (long)(hz / 10), (long)(hz % 10));
	return 0;
}

static int cmd_pointer_record_on(const struct shell *sh, size_t argc, char **argv)
{
	atomic_set(&recording, 0);
	atomic_set(&record_count, 0);
	atomic_set(&record_asked, 0);
	atomic_set(&record_hz_x10, 0);
	atomic_inc(&record_generation);
	atomic_set(&recording, 1);
	return cmd_pointer_record(sh, argc, argv);
}

static int cmd_pointer_record_off(const struct shell *sh, size_t argc, char **argv)
{
	atomic_set(&recording, 0);
	return cmd_pointer_record(sh, argc, argv);
}

/* Standard base64 of len bytes into out (4 characters for every 3 bytes, and a '\0'). */
static void record_base64(const uint8_t *in, size_t len, char *out)
{
	static const char digits[] =
		"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	size_t o = 0;

	for (size_t i = 0; i < len; i += 3) {
		uint32_t v = (uint32_t)in[i] << 16;

		if (i + 1 < len) {
			v |= (uint32_t)in[i + 1] << 8;
		}
		if (i + 2 < len) {
			v |= in[i + 2];
		}
		out[o++] = digits[(v >> 18) & 0x3f];
		out[o++] = digits[(v >> 12) & 0x3f];
		out[o++] = i + 1 < len ? digits[(v >> 6) & 0x3f] : '=';
		out[o++] = i + 2 < len ? digits[v & 0x3f] : '=';
	}
	out[o] = '\0';
}

/*
 * hid pointer record dump <from> <count>: entries from number from, as lines of
 * "d <number> <base64>", 12 entries a line, each across then down, int16
 * little endian. Ends with "end <number>", the number after the last given.
 */
#define RECORD_PER_LINE 12

static int cmd_pointer_record_dump(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;
	unsigned long from = shell_strtoul(argv[1], 10, &err);
	unsigned long count = err ? 0 : shell_strtoul(argv[2], 10, &err);
	unsigned long total = (unsigned long)atomic_get(&record_count);
	unsigned long oldest = total > RECORD_LEN - RECORD_MARGIN ? total - (RECORD_LEN - RECORD_MARGIN) : 0;
	uint8_t bytes[RECORD_PER_LINE * 4];
	char text[RECORD_PER_LINE * 4 / 3 * 4 + 4];

	if (err || count > RECORD_DUMP_MAX) {
		shell_error(sh, "Give the first entry and how many, up to %d", RECORD_DUMP_MAX);
		return -EINVAL;
	}
	if (from < oldest || from > total) {
		shell_error(sh, "Entries %lu to %lu are kept", oldest, total);
		return -ERANGE;
	}
	count = MIN(count, total - from);
	atomic_set(&record_asked, (atomic_val_t)total);
	for (unsigned long n = 0; n < count; n += RECORD_PER_LINE) {
		unsigned long line = MIN(RECORD_PER_LINE, count - n);

		for (unsigned long k = 0; k < line; k++) {
			const int16_t *entry = record_ring[(from + n + k) % RECORD_LEN];

			sys_put_le16((uint16_t)entry[0], &bytes[4 * k]);
			sys_put_le16((uint16_t)entry[1], &bytes[4 * k + 2]);
		}
		record_base64(bytes, line * 4, text);
		shell_print(sh, "d %lu %s", from + n, text);
	}
	shell_print(sh, "end %lu", from + count);
	return 0;
}

static int cmd_pointer_on(const struct shell *sh, size_t argc, char **argv)
{
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	if (!check_enabled(sh, INPUT_MOUSE)) {
		return -EACCES;
	}
	edit->pointer.on = 1;
	/* The pointer and the game controller are never both on for one device (firmware 0.20.3). */
	if (edit->enabled & BIT(INPUT_GAMEPAD)) {
		edit->enabled &= ~BIT(INPUT_GAMEPAD);
		shell_print(sh, "Game controller off: it and the pointer are not both on for one device");
	}
	return edit_save(sh);
}

static int cmd_pointer_off(const struct shell *sh, size_t argc, char **argv)
{
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.on = 0;
	return edit_save(sh);
}

static int cmd_pointer_speed(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;
	unsigned long x = shell_strtoul(argv[1], 10, &err);
	unsigned long y = argc == 3 ? shell_strtoul(argv[2], 10, &err) : x;

	if (err || x < POINTER_SPEED_MIN || x > POINTER_SPEED_MAX ||
	    y < POINTER_SPEED_MIN || y > POINTER_SPEED_MAX) {
		shell_error(sh, "Speed must be %d to %d (pointer counts per degree turned), "
				"one value for both directions or one each for X and Y",
			    POINTER_SPEED_MIN, POINTER_SPEED_MAX);
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.speed = x;
	edit->pointer.speed_y = y;
	return edit_save(sh);
}

static int cmd_pointer_accel(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;
	unsigned long value = shell_strtoul(argv[1], 10, &err);

	if (err || value > POINTER_ACCEL_MAX) {
		shell_error(sh, "Give the turn rate, 1 to %d deg/s, at which the pointer moves "
				"at the set speed, or 0 for no acceleration", POINTER_ACCEL_MAX);
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.accel = value;
	return edit_save(sh);
}

/*
 * hid pointer floor <counts/s> | hid pointer ceiling <counts/s>: the pointer at
 * least (past the dead zone) and at most this fast; 0 for none. The floor stays
 * below the ceiling.
 */
static int pointer_limit(const struct shell *sh, const char *text, bool ceiling)
{
	int err = 0;
	unsigned long value = shell_strtoul(text, 10, &err);

	if (err || (ceiling ? value != 0 && (value < POINTER_CEILING_MIN ||
					     value > POINTER_CEILING_MAX)
			    : value > POINTER_FLOOR_MAX)) {
		/*
		 * Not one call that chooses between the two texts: only the last of
		 * them would end its line, and MyCato would miss the other.
		 */
		if (ceiling) {
			shell_error(sh, "The ceiling is %d to %d counts/s, or 0 for none",
				    POINTER_CEILING_MIN, POINTER_CEILING_MAX);
		} else {
			shell_error(sh, "The floor is 0 (none) to %d counts/s", POINTER_FLOOR_MAX);
		}
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	if (ceiling ? value != 0 && value <= edit->pointer.floor
		    : edit->pointer.ceiling != 0 && value >= edit->pointer.ceiling) {
		shell_error(sh, "The floor must be below the ceiling (floor %u, ceiling %u counts/s)",
			    ceiling ? edit->pointer.floor : (unsigned int)value,
			    ceiling ? (unsigned int)value : edit->pointer.ceiling);
		return -EINVAL;
	}
	if (ceiling) {
		edit->pointer.ceiling = value;
	} else {
		edit->pointer.floor = value;
	}
	return edit_save(sh);
}

static int cmd_pointer_floor(const struct shell *sh, size_t argc, char **argv)
{
	return pointer_limit(sh, argv[1], false);
}

static int cmd_pointer_ceiling(const struct shell *sh, size_t argc, char **argv)
{
	return pointer_limit(sh, argv[1], true);
}

/* "2", "2.5", ".5": tenths, or -1 if not such a number (one decimal at most). */
static int parse_tenths(const char *text)
{
	const char *at = text;
	int whole = 0;
	int tenth = 0;

	while (*at >= '0' && *at <= '9' && whole < 1000) {
		whole = whole * 10 + (*at++ - '0');
	}
	if (*at == '.' && at[1] >= '0' && at[1] <= '9') {
		tenth = at[1] - '0';
		at += 2;
	}
	return *at == '\0' && at != text ? whole * 10 + tenth : -1;
}

static int cmd_pointer_deadzone(const struct shell *sh, size_t argc, char **argv)
{
	int value = parse_tenths(argv[1]);

	if (value < 0 || value > POINTER_DEADZONE_MAX) {
		shell_error(sh, "Dead zone must be 0 to %d.0 deg/s, in tenths at most",
			    POINTER_DEADZONE_MAX / 10);
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.deadzone = value;
	return edit_save(sh);
}

/* hid pointer smooth <0-10>: see smooth_rates(). */
static int cmd_pointer_smooth(const struct shell *sh, size_t argc, char **argv)
{
	int err = 0;
	unsigned long value = shell_strtoul(argv[1], 10, &err);

	if (err || value > POINTER_SMOOTH_MAX) {
		shell_error(sh, "Smoothing is 0 (none) to %d", POINTER_SMOOTH_MAX);
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.smooth = value;
	return edit_save(sh);
}

/* hid pointer mode turn|joystick: see joy_update(). */
static int cmd_pointer_mode(const struct shell *sh, size_t argc, char **argv)
{
	bool joystick = strcmp(argv[1], "joystick") == 0;

	if (!joystick && strcmp(argv[1], "turn") != 0) {
		shell_error(sh, "Mode is turn or joystick");
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.mode = joystick ? POINTER_MODE_JOYSTICK : POINTER_MODE_TURN;
	return edit_save(sh);
}

/* hid pointer center: every joystick takes where the head is now as where it rests. */
static int cmd_pointer_center(const struct shell *sh, size_t argc, char **argv)
{
	hid_pointer_center();
	shell_print(sh, "Centred");
	return 0;
}

/* A whole number from min to max, or -1. */
static long whole_in(const char *text, long min, long max)
{
	int err = 0;
	unsigned long value = shell_strtoul(text, 10, &err);

	return err || value < (unsigned long)min || value > (unsigned long)max ? -1 : (long)value;
}

/* hid pointer joystick speed|deadzone|accel|range <value> */
static int cmd_pointer_joy_speed(const struct shell *sh, size_t argc, char **argv)
{
	long value = whole_in(argv[1], JOY_SPEED_MIN, JOY_SPEED_MAX);

	if (value < 0) {
		shell_error(sh, "Joystick speed is %d to %d counts/s per degree", JOY_SPEED_MIN,
			    JOY_SPEED_MAX);
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.joy_speed = value;
	return edit_save(sh);
}

static int cmd_pointer_joy_deadzone(const struct shell *sh, size_t argc, char **argv)
{
	int value = parse_tenths(argv[1]);

	if (value < 0 || value > JOY_DEADZONE_MAX) {
		shell_error(sh, "Joystick dead zone is 0 to %d.0 degrees, in tenths at most",
			    JOY_DEADZONE_MAX / 10);
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.joy_deadzone = value;
	return edit_save(sh);
}

static int cmd_pointer_joy_accel(const struct shell *sh, size_t argc, char **argv)
{
	long value = whole_in(argv[1], 0, JOY_ACCEL_MAX);

	if (value < 0) {
		shell_error(sh, "Joystick acceleration is 0 (none) to %d degrees", JOY_ACCEL_MAX);
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.joy_accel = value;
	return edit_save(sh);
}

static int cmd_pointer_joy_range(const struct shell *sh, size_t argc, char **argv)
{
	long value = whole_in(argv[1], JOY_RANGE_MIN, JOY_RANGE_MAX);

	if (value < 0) {
		shell_error(sh, "Joystick range is %d to %d degrees", JOY_RANGE_MIN, JOY_RANGE_MAX);
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.joy_range = value;
	return edit_save(sh);
}

/* "x", "+x", "-x" and so on: 0 if the text is not an axis. */
static int8_t parse_axis(const char *text)
{
	int8_t sign = 1;
	const char *letter;

	if (*text == '+' || *text == '-') {
		sign = *text == '-' ? -1 : 1;
		text++;
	}
	letter = *text != '\0' && text[1] == '\0' ? strchr("xyz", *text) : NULL;

	return letter != NULL ? sign * (int8_t)(letter - "xyz" + 1) : 0;
}

static int cmd_pointer_axes(const struct shell *sh, size_t argc, char **argv)
{
	int8_t x = parse_axis(argv[1]);
	int8_t y = argc == 3 ? parse_axis(argv[2]) : 0;

	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	if (argc == 2 && strcmp(argv[1], "auto") == 0) {
		edit->pointer.manual = 0;
		return edit_save(sh);
	}
	if (x == 0 || y == 0) {
		shell_error(sh, "Give auto, or the gyroscope axis for pointer X and for "
				"pointer Y, each one of: +x -x +y -y +z -z");
		return -EINVAL;
	}
	edit->pointer.axis_x = x;
	edit->pointer.axis_y = y;
	edit->pointer.manual = 1;
	return edit_save(sh);
}

static int cmd_pointer_forward(const struct shell *sh, size_t argc, char **argv)
{
	int8_t forward = parse_axis(argv[1]);

	if (forward == 0) {
		shell_error(sh, "Give the Cato's axis that points at the screen, one of: "
				"+x -x +y -y +z -z");
		return -EINVAL;
	}
	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	edit->pointer.forward = forward;
	return edit_save(sh);
}

/*
 * hid pointer sync <bond> | off: the selected peer leaves its sync group, if in
 * one; then, with a bond, takes that device's pointer settings, all but on
 * (each device's own), and joins its sync group: from then on a change on any
 * device in it changes them all.
 */
static int cmd_pointer_sync(const struct shell *sh, size_t argc, char **argv)
{
	struct bond_lookup lookup = { 0 };
	int err = 0;

	if (!edit_begin(sh)) {
		return -ENOENT;
	}
	if (strcmp(argv[1], "off") == 0) {
		k_mutex_lock(&peers_lock, K_FOREVER);
		group_leave(&selected);
		k_mutex_unlock(&peers_lock);
		return edit_save(sh);
	}

	lookup.wanted = shell_strtol(argv[1], 10, &err);
	if (!err && lookup.wanted >= 1) {
		bt_foreach_bond(BT_ID_DEFAULT, lookup_bond, &lookup);
	}
	if (lookup.found_index == 0) {
		shell_error(sh, "No bond %s (see \"bonds\")", argv[1]);
		return -ENOENT;
	}
	if (bt_addr_le_eq(&lookup.found, &selected)) {
		shell_error(sh, "That is this device");
		return -EINVAL;
	}

	k_mutex_lock(&peers_lock, K_FOREVER);
	/*
	 * Out of its old group first: then nothing follows this device, so
	 * following the other can make no circle.
	 */
	group_leave(&selected);
	pointer_config_copy(&edit_peer->profile.pointer, &profile_of(&lookup.found)->pointer);
	LINK(edit_peer)->following = 1;
	bt_addr_le_copy(&LINK(edit_peer)->follows, &lookup.found);
	err = edit_save(sh);
	k_mutex_unlock(&peers_lock);
	return err;
}

SHELL_STATIC_SUBCMD_SET_CREATE(pointer_record_cmds,
	SHELL_CMD(on, NULL, "Start recording afresh", cmd_pointer_record_on),
	SHELL_CMD(off, NULL, "Stop recording; what was recorded is kept", cmd_pointer_record_off),
	SHELL_CMD_ARG(dump, NULL, "<from> <count>  Entries recorded, in base64, up to 480",
		      cmd_pointer_record_dump, 3, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_STATIC_SUBCMD_SET_CREATE(pointer_joy_cmds,
	SHELL_CMD_ARG(speed, NULL, "<1-200>  Pointer counts/s per degree of tilt past the dead zone",
		      cmd_pointer_joy_speed, 2, 0),
	SHELL_CMD_ARG(deadzone, NULL, "<0-20.0>  Tilts smaller than this, in degrees (tenths), "
		      "move nothing", cmd_pointer_joy_deadzone, 2, 0),
	SHELL_CMD_ARG(accel, NULL, "<0-60>  Quadratic acceleration: the tilt past the dead zone, "
		      "in degrees, at which the speed applies. 0 turns it off",
		      cmd_pointer_joy_accel, 2, 0),
	SHELL_CMD_ARG(range, NULL, "<3-60>  The tilt past the dead zone, in degrees, that is the "
		      "game controller's full stick", cmd_pointer_joy_range, 2, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_STATIC_SUBCMD_SET_CREATE(pointer_cmds,
	SHELL_CMD(on, NULL, "Move the pointer by turning the Cato (the game controller goes off)",
		  cmd_pointer_on),
	SHELL_CMD_ARG(sync, NULL, "<bond> | off  Take that device's settings (all but on) and keep "
		      "them the same: a change on either changes both; off ends it",
		      cmd_pointer_sync, 2, 0),
	SHELL_CMD(off, NULL, "Stop moving the pointer", cmd_pointer_off),
	SHELL_CMD_ARG(speed, NULL, "<x> [y]  Pointer counts per degree turned, 1-200: one "
		      "value for both directions, or X then Y", cmd_pointer_speed, 2, 1),
	SHELL_CMD_ARG(accel, NULL, "<0-250>  Quadratic acceleration: the turn rate, in deg/s, "
		      "at which the pointer moves at the set speed. 0 turns it off",
		      cmd_pointer_accel, 2, 0),
	SHELL_CMD_ARG(floor, NULL, "<counts/s>  Past the dead zone, the pointer at least this fast, "
		      "0 (none) to 2000", cmd_pointer_floor, 2, 0),
	SHELL_CMD_ARG(ceiling, NULL, "<counts/s>  The pointer at most this fast, 100 to 30000, "
		      "or 0 for none", cmd_pointer_ceiling, 2, 0),
	SHELL_CMD_ARG(deadzone, NULL, "<0-20.0>  Ignore turning slower than this, in deg/s (tenths)",
		      cmd_pointer_deadzone, 2, 0),
	SHELL_CMD_ARG(smooth, NULL, "<0-10>  Smooth the pointer's movement: more smooths slow "
		      "turns more, with more lag; 0 for none", cmd_pointer_smooth, 2, 0),
	SHELL_CMD(record, &pointer_record_cmds, "Record the pointer's turn rates, for Tune",
		  cmd_pointer_record),
	SHELL_CMD_ARG(mode, NULL, "turn | joystick  Turn: the pointer moves as fast as the head "
		      "turns. Joystick: the further the head tilts from rest, the faster",
		      cmd_pointer_mode, 2, 0),
	SHELL_CMD(joystick, &pointer_joy_cmds, "The joystick's settings, for the pointer and the "
		  "game controller", NULL),
	SHELL_CMD(center, NULL, "The joystick takes where the head is now as where it rests",
		  cmd_pointer_center),
	SHELL_CMD_ARG(axes, NULL, "auto | <x> <y>  Work the axes out from gravity, or name the "
		      "gyroscope axis for pointer X and Y (+x -x +y -y +z -z)",
		      cmd_pointer_axes, 2, 1),
	SHELL_CMD_ARG(forward, NULL, "<axis>  The Cato's axis that points at the screen, for "
		      "automatic axes (+x -x +y -y +z -z)", cmd_pointer_forward, 2, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_STATIC_SUBCMD_SET_CREATE(mouse_cmds,
	SHELL_CMD_ARG(move, NULL, "<x> <y>  Move the pointer", cmd_mouse_move, 3, 0),
	SHELL_CMD_ARG(click, NULL, "[left|right|middle]  Click a button", cmd_mouse_click, 1, 1),
	SHELL_CMD_ARG(scroll, NULL, "<steps>  Turn the wheel", cmd_mouse_scroll, 2, 0),
	SHELL_SUBCMD_SET_END
);

SHELL_STATIC_SUBCMD_SET_CREATE(hid_cmds,
	SHELL_CMD_ARG(peer, NULL, "[number]  Show or choose the paired device the other "
		      "commands are about, by its number in \"bonds\"", cmd_peer, 1, 1),
	SHELL_CMD_ARG(enable, NULL, "<mouse|keyboard|accel|gyro|orientation|consumer|gamepad|all>  "
		      "Turn a report on (gamepad turns the pointer off; all leaves gamepad out)", cmd_enable,
		      2, 0),
	SHELL_CMD_ARG(disable, NULL, "<mouse|keyboard|accel|gyro|orientation|consumer|gamepad|"
		      "all>  Turn a report off", cmd_disable, 2, 0),
	SHELL_CMD(mouse, &mouse_cmds, "Send mouse movement, clicks and scrolling", NULL),
	/* No more words than that: one after it that is no command is refused, not passed over. */
	SHELL_CMD_ARG(pointer, &pointer_cmds, "Turning the Cato moves the pointer: show or change its "
		      "settings", cmd_pointer, 1, 0),
	SHELL_CMD_ARG(key, NULL, "<key>  Tap a key, e.g. enter, a, ctrl+c, shift+f5", cmd_key, 2, 0),
	SHELL_CMD_ARG(consumer, NULL, "<name|usage>  Tap a consumer control, e.g. volup, mute, "
		      "playpause, or a usage number such as 0xe9", cmd_consumer, 2, 0),
	SHELL_CMD_ARG(type, NULL, "<text>  Type text (US keyboard layout)", cmd_type, 2,
		      SHELL_OPT_ARG_CHECK_SKIP),
	SHELL_CMD_ARG(rate, NULL, "<Hz>  Rate of the accelerometer, gyroscope and orientation "
		      "reports", cmd_rate, 2, 0),
	SHELL_SUBCMD_SET_END
);

/* As for "hid pointer": "hid" with a word it does not know, such as an older name, is refused. */
SHELL_CMD_ARG_REGISTER(hid, &hid_cmds, "Bluetooth HID: mouse, keyboard and sensor reports", cmd_hid, 1,
		       0);
