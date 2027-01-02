/*
 * SPDX-License-Identifier: MIT
 */

#ifndef APP_H_
#define APP_H_

#include <zephyr/kernel.h>
#include <zephyr/bluetooth/conn.h>
#include <stdbool.h>
#include <stdint.h>

#include <zephyr/bluetooth/uuid.h>

struct bt_conn;

/* The devices connected at once on the usual identity, at most (main.c). */
#define HOSTS_MAX 4
struct bt_hids_rep;

/*
 * hid.c: register the HID service (before Bluetooth is enabled) and tell it
 * about each connection.
 */
int hid_init(void);
/* Once the bonds are loaded, before anything can connect: see hid.c. */
void hid_old_settings(void);
int hid_connected(struct bt_conn *conn);
void hid_disconnected(struct bt_conn *conn);
/* Its link is encrypted now. */
void hid_secured(struct bt_conn *conn);

/*
 * control.c: MyCato's Control channel, on a second identity no device pairs
 * (docs/control-channel.md). main.c hands it the connections to that
 * identity, which control_owns() tells apart, and has it advertise again
 * when a connection is free.
 */
int control_init(void);

/*
 * reset.c: a factory reset asked for before this start, or one a power cut left
 * unfinished, is done: all settings and files are erased. Call it before
 * anything reads or writes either. True if it erased the settings.
 */
bool reset_finish(void);
/*
 * After "factory_reset confirm wait": whether no device is to be answered, as a
 * backup will bring their pairings back; for how long at most; and its end.
 * reset_wait_start(): once the settings can be used, before Bluetooth starts.
 */
void reset_wait_start(void);
bool reset_waits(void);
int reset_wait_left_s(void);
void reset_wait_end(void);
/* Erases all settings, and nothing else. Nothing may use them meanwhile, nor until a restart. */
int reset_erase_settings(void);

/*
 * Carries the settings and the flash over from earlier flash layouts, once,
 * before the settings are read (storage_layout.c).
 */
void storage_follow_layout(void);

/*
 * Whether the settings are in the store of this flash layout: until then
 * slot 1 may hold their only copy, and must not be erased or written.
 */
bool storage_layout_settled(void);
int control_set_prompt(const char *prompt);
void control_advertise(void);
/* Button 1 pressed: advertise every 20 ms for a while, if no MyCato is connected. */
void control_hurry(void);
bool control_owns(struct bt_conn *conn);

/* Lets go of the MyCato in session, if any: it reconnects by itself. */
void control_let_go(void);
void control_connected(struct bt_conn *conn);
void control_disconnected(struct bt_conn *conn);

/*
 * control.c: what goes to MyCato besides the shell and MCUmgr. The orientation
 * stream (hid.c) while control_orientation_wanted(); the status (the battery
 * level and the 6D position), sent whenever battery.c or hid.c says either
 * changed; and the microphone's frames (mic.c), which control_audio() takes
 * without waiting, saying whether there was room.
 */
bool control_orientation_wanted(void);
/* The game controller for MyCato's view after the orientation (hid.c pad_view()). */
#define PAD_VIEW_LEN      7
#define PAD_VIEW_ON       BIT(0)
#define PAD_VIEW_HEARD    BIT(1)
#define PAD_VIEW_SNOOZING BIT(2)
void control_orientation(const uint8_t quaternion[8], const uint8_t d6d[2], const uint8_t pad[PAD_VIEW_LEN]);
void control_status_changed(void);
/* battery.c: whether the Cato is charging, as last looked at (every second). */
bool battery_charging(void);
bool control_audio(const uint8_t *frame, size_t len);

/*
 * control.c: something MyCato shows changed on the board, from anywhere (the
 * USB console, another MyCato, a device pairing). The open session's MyCato is
 * told which topics changed, never what to: one small frame for all changes
 * made within CHANGED_SETTLE_MS, at most one a second, and none while a
 * transfer is under way; it reads again what it is showing. Any context.
 */
enum changed_topic {
	CHANGED_BONDS = BIT(0),   /* paired devices: added, removed, renamed */
	CHANGED_DEVICES = BIT(1), /* a device connected or disconnected */
	CHANGED_BROKEN = BIT(2),  /* the broken links (stale.c) */
	CHANGED_KEYS = BIT(3),    /* the MyCato keys */
	CHANGED_NAME = BIT(4),    /* the board's name */
	CHANGED_BLINK = BIT(5),
	CHANGED_IMU = BIT(6),
	CHANGED_HID = BIT(7),     /* HID and the pointer, per device */
	CHANGED_TV = BIT(8),
	CHANGED_MIC = BIT(9),
	CHANGED_TAP = BIT(10),
	CHANGED_GESTURE = BIT(11), /* a gesture seen while watching (gesture.c) */
	CHANGED_START = BIT(12),   /* the Start tab's names and steps (start.c) */
	CHANGED_PROFILES = BIT(13), /* the profiles, or the one in use (profile.c) */
};
void control_changed(uint32_t topics);

/*
 * profile.c: whether this paired device gets HID reports: it is in the profile
 * in use, or none is. Any context. hid_profile_changed() (hid.c), after a
 * change: what a device no longer in it holds down is let go.
 */
bool profile_allows(const bt_addr_le_t *addr);
void hid_profile_changed(void);
/*
 * profile.c: whom the usual identity is to answer now, by the profile in use and
 * who is connected. count 0: anyone; else only who[], or, with call, the one it
 * is to call by name for a moment (profile_called(), once that is over). Makes
 * a place for the profile's devices if they need one. On the system work queue.
 */
struct answers {
	bool full; /* nobody: HOSTS_MAX are connected */
	bool none; /* nobody: a backup is waited for (reset.c) */
	bool call;
	uint8_t count;
	bt_addr_le_t who[CONFIG_BT_MAX_PAIRED];
};
void profile_answers(struct answers *to);
void profile_called(const bt_addr_le_t *addr);
/* Whether a new device can't connect because of the profile in use, unless pairing is open. */
bool profile_shuts_out(void);
/* Whether a device that is not in it is connected, and could be let go. */
bool profile_can_make_room(void);
/*
 * profile.c, for "bonds call": lets a paired device connect now, in the place of
 * drop if all are taken. 0, or -EALREADY (it is connected), -EPERM (not in the
 * profile in use), -EBUSY (pairing is open), -ENOSPC (all are taken, and drop is
 * NULL or not connected) or -EAGAIN (an upgrade or a file is under way).
 */
int profile_call(const bt_addr_le_t *addr, const bt_addr_le_t *drop);
/* profile.c: disconnects a device, and calls it back by name at once. On the system work queue. */
int profile_reconnect(struct bt_conn *conn);
struct room {
	int hosts;          /* connected, of HOSTS_MAX */
	int count;          /* of who[]: those that are paired and ready */
	struct {
		bt_addr_le_t addr;
		uint32_t unused_ms; /* hid_unused_ms() */
	} who[HOSTS_MAX];   /* the one used least recently first */
	bool calling;       /* a device is being called: */
	bt_addr_le_t called;
	uint32_t left_ms;
};
void profile_room(struct room *room);
/* Pairing is being opened, for a TV (tv.c) or any device (bonds.c): until then for these too. */
void profile_pairing_opened(void);
bool pairing_open(void); /* bonds.c: for either */
/*
 * hid.c: how long ago a connection was last sent a report, or was made: who
 * goes first where a profile needs places.
 */
uint32_t hid_unused_ms(struct bt_conn *conn);

/*
 * start.c: a name as typed, into name, of at most max bytes and a NUL: the
 * shell takes printable ASCII only, so anything else (UTF-8 above all) comes
 * as %XX, a byte each, and "%" as %25. False if it is too long, an escape is
 * broken, or it has quotes, backslashes or control characters.
 */
bool name_decode(const char *in, char *name, size_t max);
/* (CHANGED_TAP: a tap gesture detected, or the Tapper settings changed.) */

/* control.c: the Cato was shaken during a key setup (hid_shake_watch()). */
void control_shaken(void);

/* mic.c: MyCato wants the microphone's audio, or no longer does. */
#if defined(CONFIG_APP_MIC)
void mic_set_wanted(bool on);
#else
static inline void mic_set_wanted(bool on) {}
#endif

/* battery.c: the level published, in percent. */
uint8_t battery_level(void);
/* battery.c: measures it now: its voltage, and the level published. 0, or an error. */
int battery_now(int32_t *mv, uint8_t *percent);
/* battery.c: whether the Cato has USB power, and so runs from that. */
bool battery_on_usb(void);
/* For drain.c, in the battery-test build alone: the light white, the microphone on, and its log's file (files.c). */
void blink_drain(bool on);
void mic_keep_on(bool on);
int files_append(const char *name, const char *head, const char *data, size_t len, size_t most);
int files_read_at(const char *name, size_t at, void *buf, size_t size, size_t *len);

/*
 * battery.c: start measuring the battery, which the Battery Service then
 * reports. Call before Bluetooth is enabled.
 */
int battery_init(void);

/* blink.c: turn the LED off and stop blinking, ahead of power-off. */
void blink_stop(void);
/* blink.c: whether the usual identity is advertising (main.c): the pattern shows meanwhile. */
void blink_advertising(bool on);
/* blink.c: whether MyCato's Admin Link advertises fast (control.c): the pattern goes faster meanwhile. */
void blink_admin_fast(bool fast);
/* blink.c: whether any device's link is encrypted (main.c): the LED is dimmed meanwhile. */
void blink_connected(bool on);
/* blink.c: the snooze began or ended (hid.c): the LED is dimmed further meanwhile. */
void blink_snooze_changed(void);

/* blink.c: the most colours a blink pattern has (at least 3). */
#define PATTERN_MAX_LEN 6
/*
 * blink.c: a new pattern of random colours, shown and saved, for a Cato with
 * no settings (new, or reset to factory defaults: main.c). 0 or an error.
 */
int blink_pattern_random(void);

/*
 * blink.c: a file transfer is under way and has got to this many bytes. Until
 * blink_transfer_done(), or until a few seconds pass without another call,
 * the LED shows the transfer instead of the configured blink: blue, white,
 * cyan, white, a step for every 3 kB.
 */
void blink_transfer(uint32_t bytes);
void blink_transfer_done(void);

/*
 * blink.c: show these colours (the "blink pattern" notation, no "-"), each
 * on_ms lit then off_ms dark, with pause_ms dark after the last, over and
 * over, instead of anything else, until blink_code_done(). Nothing else that
 * happens to the light meanwhile starts them over. bright: at full brightness
 * even while a device is connected or the Cato snoozes, for the Control
 * channel's key setup (control.c), whose colours are read off the light; else
 * dimmed as all the rest is, for button 1's sleep warning (button.c).
 */
void blink_code(const char *colours, uint32_t on_ms, uint32_t off_ms, uint32_t pause_ms,
		bool bright);
void blink_code_done(void);

/*
 * imu.c: reset the IMU and apply the saved (or default) configuration. Call
 * after settings have been loaded.
 */
int imu_init(void);

/* One reading with the current ranges: acceleration in g, rotation in deg/s. */
int imu_sample(float accel_g[3], float gyro_dps[3]);

/*
 * imu.c: streaming from the chip's FIFO, for hid.c's sensor thread alone.
 * imu_fifo_start() starts it and gives the time between readings, in
 * seconds; it fails while the IMU sleeps, or with a sensor off.
 * imu_fifo_wait() waits for INT1 to say a reading is ready (-EAGAIN when the
 * timeout comes first). imu_fifo_read() gives the readings waiting, oldest
 * first, up to max (IMU_FIFO_MAX at most), with the current ranges, and the
 * time between them; 0 if none, or if the FIFO had to start afresh (more were
 * waiting than max, or a sensor's rate changed). Negative: an error, and
 * streaming from the FIFO is over if it is -ENODEV.
 */
#define IMU_FIFO_MAX 32
int imu_fifo_start(float *period_s);
void imu_fifo_stop(void);
int imu_fifo_wait(k_timeout_t timeout);
int imu_fifo_read(float accel_g[][3], float gyro_dps[][3], int max, float *period_s);

/*
 * imu.c: which way up the board is, from the IMU's 6D orientation detection:
 * the axis direction within 30 degrees of straight up, or none while the
 * board is between positions. Kept up to date by the IMU's INT1 interrupt.
 * The numbers are those of the HID feature report (hid.c) and of the web
 * app's orientation stream.
 */
enum imu_face {
	IMU_FACE_UNKNOWN,
	IMU_FACE_X_UP,
	IMU_FACE_X_DOWN,
	IMU_FACE_Y_UP,
	IMU_FACE_Y_DOWN,
	IMU_FACE_Z_UP,
	IMU_FACE_Z_DOWN,
};

int imu_6d_face(void);

/*
 * hid.c: the 6D position has changed: tell the hosts (HID input report 6) and
 * the orientation service's subscribers (the web app) now. Any context.
 */
void hid_6d_changed(void);
/* The chip's position bits as read (D6D_SRC: ZH ZL YH YL XH XL). */
uint8_t imu_6d_bits(void);
/* "+z up" and the like; "none" for IMU_FACE_UNKNOWN. */
const char *imu_face_name(int face);

/* Put the accelerometer and gyroscope in power-down. */
int imu_power_down(void);

/*
 * Leave only the low-power accelerometer running, at 12.5 Hz, and raise INT1 when the
 * acceleration changes by more than threshold_mg. The threshold actually set
 * (rounded to what the chip supports) is written back.
 */
int imu_arm_wake(uint32_t *threshold_mg);
/*
 * Sets the IMU to raise INT1 on significant motion (its own detector: the
 * Cato carried that many steps), at 26 Hz and low power, for "sleep nap".
 */
int imu_arm_significant_motion(uint8_t steps);

/* bonds.c: register the pairing policy. Call before Bluetooth is enabled. */
int bonds_init(void);

#include <zephyr/bluetooth/addr.h>

/* bonds.c: the name given to a bonded device, or NULL if it has none. */
const char *bonds_name(const bt_addr_le_t *addr);
void bonds_link_name(struct bt_conn *conn, char *buf, size_t size);

#include <stddef.h>

/*
 * files.c: mount the file system on the QSPI flash, which MyCato and the
 * "files" shell command also reach. See there for how they are kept from
 * getting in each other's way.
 */
int files_init(void);

/*
 * The firmware's own access to a file, by its name alone. files_read() reads
 * up to size bytes from its start and gives the number read. files_write()
 * replaces the whole file, or leaves it as it was: never half of each. It
 * gives -EBUSY while the file is being downloaded over Bluetooth. A name
 * that starts with '.' is a file of the firmware's own, out of anyone else's
 * reach.
 */
int files_read(const char *name, void *buf, size_t size, size_t *len);
int files_write(const char *name, const void *data, size_t len);
int files_remove(const char *name);
/* The bytes left, and in all, for files. */
int files_space(size_t *left, size_t *total);

/*
 * link.c: keep the Bluetooth links from sleeping through connection events
 * while a firmware upgrade or a file transfer is under way. link_keep_awake()
 * does it from anywhere (the Bluetooth thread included) for LINK_AWAKE_MS,
 * for the HID control channel's traffic.
 */
void link_init(void);
void link_keep_awake(void);
/* link.c: an upgrade or file transfer is under way (MCUmgr in use, as above). */
bool link_transfer_active(void);
/* MCUmgr alone (an upgrade, a file), in the last 3 s: not the shell or live views. */
bool link_mcumgr_active(void);
/* standby.c: the running image is confirmed: the standby slot may be erased, when idle. */
void standby_erase_soon(void);
/* link.c: a piece of an MCUmgr packet came in (control.c), for "link stats". */
void link_stat_piece(bool first, bool last);

/*
 * link.c, for "link buffers": a HID report was sent (taken by the stack), or
 * a send found no buffer free. Mouse reports finding none are logged too, as
 * pointer movement held back.
 */
enum link_sender { LINK_MOUSE, LINK_KEYBOARD, LINK_CONSUMER, LINK_SENSOR, LINK_6D, LINK_GAMEPAD,
		   LINK_SENDERS };
void link_sent(enum link_sender who);
void link_no_buffer(enum link_sender who);
/* The Admin Link's frames in flight at most (control.c's tx_credits). */
#define CONTROL_TX_SLOTS 4
/*
 * An Admin Link frame went (or, dropped, was given up on) after waiting
 * waited_ms: for one of its CONTROL_TX_SLOTS (slot_wait), or for the stack
 * to have a buffer (no_buffer); in_flight counts it.
 */
void link_cc_frame(uint32_t waited_ms, bool slot_wait, bool no_buffer, bool dropped,
		   unsigned int in_flight);

/*
 * mic.c: switch the microphone and its power off for good, ahead of
 * power-off. It streams only while a connected device asks (see there).
 * Nothing to do in a build without it.
 */
#if defined(CONFIG_APP_MIC)
void mic_off(void);
#else
static inline void mic_off(void) {}
#endif

/*
 * hid.c, for tv.c: turn the consumer and keyboard reports on for a peer (and
 * save that); send it a consumer control usage (0: none) or a keyboard report
 * (0, 0: no key). The sends give -EPERM if that report is off for the peer,
 * -EACCES if it has not subscribed to it.
 */
int hid_tv_reports_on(const bt_addr_le_t *addr);
int hid_send_consumer(struct bt_conn *conn, uint16_t usage);
/*
 * hid.c: Tapper's actions (tap.c) on one host, whatever the HID tab has
 * switched on for it. hid_tap_buttons(): mouse buttons down (bit 0 left, 1
 * right, 2 middle; 0 lets go), held through the pointer's movement until
 * let go. hid_tap_wheel(): the pointer's up and down turn the wheel
 * instead. hid_tap_still_ms(): how long the board has not moved (since
 * hid_tap_moved_now() at the latest): the pointer's movement while it is
 * enabled, and otherwise the board's own turning, for which
 * hid_tap_motion_watch() keeps the sensors going while it is wanted (a
 * count: true adds one, false takes one away). hid_tap_keys(): a keyboard report,
 * modifiers and up to six keys (all 0 lets go). hid_tap_consumer(): a
 * consumer control usage (0 lets go). hid_tap_pad(): the game controller's
 * buttons down (bit 0 is button 1; 0 lets go), with the stick where it is;
 * -EPERM if the game controller is off for that host. Not on the system work
 * queue. hid_pointer_center(): every joystick takes where the head is now as
 * where it rests ("hid pointer center"). Any thread.
 */
int hid_tap_buttons(struct bt_conn *conn, uint8_t buttons);
void hid_tap_wheel(struct bt_conn *conn, bool on);
void hid_tap_moved_now(struct bt_conn *conn);
uint32_t hid_tap_still_ms(struct bt_conn *conn);
void hid_tap_motion_watch(bool on);
int hid_tap_keys(struct bt_conn *conn, uint8_t modifiers, const uint8_t keys[6]);
int hid_tap_consumer(struct bt_conn *conn, uint16_t usage);
int hid_tap_pad(struct bt_conn *conn, uint16_t buttons);
void hid_pointer_center(void);

/*
 * hid.c: while hid_shake_watch(true), the Cato being shaken (turned quickly
 * one way and back, twice: a head shake or nod when it is worn) calls
 * control_shaken() once, from the sensor thread, and the watch ends.
 */
void hid_shake_watch(bool on);
/*
 * hid.c: snooze on or off. While on, the Cato sends no pointer movement,
 * sensor reports or Tapper presses; turning it faster than wake_dps (deg/s,
 * 0 for the default) ends it. MyCato's commands still go.
 */
void hid_snooze(bool on, uint32_t wake_dps);
bool hid_snoozing(void);
int hid_send_key(struct bt_conn *conn, uint8_t modifiers, uint8_t usage);
/* Whether the peer has subscribed to the consumer report. */
bool hid_consumer_listening(struct bt_conn *conn);
/* "volup", "home", or a number 1-0x3ff. */
bool hid_parse_consumer(const char *text, uint16_t *usage);
/* "enter", "a", "ctrl+c", "f5"... as "hid key" takes them. */
bool hid_parse_key(const char *text, uint8_t *modifiers, uint8_t *usage);

/*
 * tv.c: whether pairing is open for a TV ("tv pair"): the advertising says
 * keyboard.
 */
#if defined(CONFIG_APP_TV)
bool tv_pairing_open(void);
#else
static inline bool tv_pairing_open(void) { return false; }
#endif

/*
 * repeat.c: auto-repeat, faster and faster, of whatever its user presses. A
 * curve: presses a second, in tenths, at first and after ramp_ms. One for each
 * kind of key is kept (repeat_curve()).
 *
 * repeat_begin(): the first press is due at once, the second after delay_ms (0:
 * as the curve has it), and there are most of them (0: until it is ended).
 * repeat_wait(): the ms until something is due, 0 once it is, with *down whether
 * to press or to let go; or REPEAT_OVER. repeat_done(): it was done. No locks:
 * one caller at a time. now: k_uptime_get().
 */
enum repeat_kind { REPEAT_ARROWS, REPEAT_VOLUME, REPEAT_CHANNEL, REPEAT_KINDS };

struct repeat_curve {
	uint16_t from;
	uint16_t to;
	uint16_t ramp_ms;
} __packed;

struct repeat {
	struct repeat_curve curve;
	uint32_t delay_ms;
	uint32_t most;
	uint32_t count; /* presses so far */
	bool down;
	int64_t due;    /* the next press or letting go */
	int64_t next;   /* the next press */
	int64_t ramp_from;
};

#define REPEAT_OVER (-1)

void repeat_begin(struct repeat *r, const struct repeat_curve *curve, uint32_t delay_ms,
		  uint32_t most, int64_t now);
int32_t repeat_wait(const struct repeat *r, int64_t now, bool *down);
void repeat_done(struct repeat *r, int64_t now);
/* "arrows", "volume", "channel". */
bool repeat_kind(const char *name, enum repeat_kind *kind);
struct repeat_curve repeat_curve(enum repeat_kind kind);

/* main.c: advertise again with what is to be advertised now. Any context. */
void app_advertising_update(void);
/*
 * main.c: the devices connected on the usual identity, HOSTS_MAX at most. Not
 * MyCato's, nor the connection objects that advertising holds, which
 * bt_conn_foreach() has too.
 */
int hosts_connected(void);
/* bonds.c: whether this paired device is one of them. */
bool hosts_has(const bt_addr_le_t *addr);

/* bonds.c: whether a device is paired. */
bool bonds_paired(const bt_addr_le_t *addr);

/*
 * peerinfo.c: what a paired device says of itself. Read a few seconds after it
 * has paired (peerinfo_paired()), or after its link was encrypted if that was never
 * done; kept until its bond is removed (peerinfo_forget()); shown by "bonds info".
 */
struct shell;
void peerinfo_paired(struct bt_conn *conn);
void peerinfo_secured(struct bt_conn *conn);
void peerinfo_forget(const bt_addr_le_t *addr);
void peerinfo_print(const struct shell *sh, const bt_addr_le_t *addr);

/*
 * stale.c: a device failed to encrypt (its pairing is gone here): logged with
 * its address and name, and dropped.
 */
void stale_failed(struct bt_conn *conn, enum bt_security_err err);
/*
 * stale.c: a device's name, once its link is encrypted, or when its bond is
 * named or removed: the last 16 are kept, to name the device should its link
 * break. NULL or empty: nothing is kept.
 * stale_init() reads them, once the files are mounted and before Bluetooth
 * starts.
 */
void stale_init(void);
void stale_remember(const bt_addr_le_t *addr, const char *name);
/* stale.c: a device encrypted after all, so it is no longer listed as broken. */
void stale_secured(struct bt_conn *conn);
/* stale.c: "bonds broken" (bonds.c): the devices that failed, and forgetting them. */
struct shell;
void stale_print(const struct shell *sh);
void stale_clear(void);

/*
 * sleep.c: deep sleep until the reset button (no return), or until motion
 * above *threshold_mg, rounded to what the IMU takes (returns only on failure),
 * or until button 1 (button.c) is pressed (returns only on failure).
 */
void sleep_until_reset(void);
int sleep_until_motion(uint32_t *threshold_mg);
int sleep_until_button(void);

/* bonds.c: the address of bond <number>, as "bonds" numbers them. */
bool bonds_address(int number, bt_addr_le_t *addr);

/*
 * imu.c: single-tap detection on or off, with its threshold (1-31, in 1/32 of
 * the accelerometer's range). Each tap is passed to tap_detected() (tap.c),
 * from the system work queue, with its axis ('x', 'y', 'z') and sign.
 */
int imu_tap_set(bool on, uint8_t threshold);
void tap_detected(char axis, bool negative);

/*
 * tap.c: an action, for taps and gestures alike. kind: none (0), click,
 * double-click, hold, wheel, keys, consumer control, sleep. codes: the buttons
 * (bit 0 left, 1 right, 2 middle) for a click, double-click or hold, with
 * modifiers, if any, the keyboard modifier keys (bit 0 left Ctrl to bit 7
 * right GUI) held from just before it until it is done; the keys for keys
 * (with modifiers); the usage, little endian, for a consumer control; 0 (until
 * moved) or 1 (until reset) for sleep.
 */
#define TAP_KEYS_MAX 6
struct tap_action {
	uint8_t kind;
	uint8_t modifiers;
	uint8_t codes[TAP_KEYS_MAX];
} __packed;

/*
 * tap.c: an action from a command's words, argv[0] the first ("click left",
 * "keys 02 04", "none"...: see there): 0, or -EINVAL. tap_action_print(): as
 * "tap" lists it ("click:left", "none"...).
 */
int tap_action_parse(size_t argc, char **argv, struct tap_action *action);
void tap_action_print(char *out, size_t size, const struct tap_action *action);
/*
 * tap.c: a gesture was seen: each connected device with gestures on carries
 * out its own action for this trigger (gesture_action()), on Tapper's thread,
 * as taps are. Ignored while a hold or the wheel is under way. Any thread.
 */
void tap_gesture(uint8_t trigger);
/* tap.c: look again at whether taps are to be detected (pad.c). Any thread. */
void tap_detection_update(void);

/*
 * pad.c: each paired device's game controller buttons (firmware 0.21.1):
 * which tap or gesture presses each, used while its game controller is on
 * (hid_pad_on()) in place of its Tapper and Gestures actions.
 * pad_action(): for tap.c (taps 1 to 4, or 0 and a gesture trigger); true if
 * the buttons govern this device, with *action its button, or none.
 * pad_wants(): true if they govern it, and sets those of *taps, *chip and
 * *stream (any may be NULL) its buttons need detected; leaves the rest.
 * pad_modes_changed(): a device's game controller or pointer went on or off,
 * or its buttons changed: detection is looked at again. Any thread.
 */
#define PAD_BUTTONS 16
bool pad_action(struct bt_conn *conn, int taps, int trigger, struct tap_action *action);
bool pad_wants(struct bt_conn *conn, bool *taps, bool *chip, bool *stream);
void pad_modes_changed(void);
/* hid.c: whether this device's game controller is on (and so its pointer off). */
bool hid_pad_on(struct bt_conn *conn);

/*
 * imu.c: the chip's own gestures, for MyCato's Movement and Gestures tabs
 * while they watch, and while one acts for a device: free fall, tilt,
 * significant motion and the step counter, each passed to
 * gesture_chip_event(). The accelerometer runs at 416 Hz meanwhile, and the
 * configuration cannot be saved ("imu save").
 * imu_step_count(): the steps counted since they were switched on.
 */
int imu_gestures_set(bool on);
int imu_step_count(uint16_t *steps);
/*
 * Their tuning: free fall below fall mg for fall_time ms; so many steps in a row
 * for a significant motion, and before steps count. The sensors pause for a
 * quarter of a second when the steps change.
 */
int imu_gestures_tune(uint32_t fall, uint32_t fall_time, uint32_t steps);

/*
 * gesture.c: gestures recognised while watched ("gesture watch"), logged and
 * told to MyCato (CHANGED_GESTURE). gesture_sample(): from the sensor thread
 * (hid.c), each sample's turn rates without their zero offset, which way is
 * up (unit, in the Cato's axes) and the pointer's forward axis (1 to 3 for
 * x to z, negative for minus). gesture_chip_event(): from imu.c.
 */
bool gesture_watching(void);
/*
 * gesture.c: whether the motion stream's gestures are wanted: watched, or
 * set to act for a connected device. The sensor thread runs for them.
 */
bool gesture_listening(void);
/*
 * gesture.c: this device's action for a gesture trigger, if it has gestures
 * on: true, and *action (maybe none). For tap.c, which holds its own lock.
 */
bool gesture_action(const bt_addr_le_t *addr, uint8_t trigger, struct tap_action *action);
/*
 * gesture.c: the triggers by number, 0 to GESTURE_TRIGGERS - 1, as "gesture
 * act" names them (NULL if there is none, or no longer one, by that number); a
 * name's number, or -1; whether the chip detects it (or the motion stream).
 * gesture_acting_update(): look again at what detection is wanted (pad.c). Any
 * thread.
 */
#define GESTURE_TRIGGERS 26
const char *gesture_trigger_name(int trigger);
int gesture_trigger_index(const char *name);
bool gesture_trigger_is_chip(int trigger);
void gesture_acting_update(void);
void gesture_sample(const float turn_dps[3], const float up[3], int8_t forward, float dt,
		    uint32_t now);
void gesture_chip_event(const char *name, const char *detail);

/* hid.c: the forward axis the gestures go by (the selected device's pointer), named. */
const char *hid_gesture_forward_name(void);

/*
 * crash.c: log the crash that caused the previous restart, if any, and keep
 * it as the crash log ("crash"). The watchdog starts by itself (SYS_INIT).
 */
void crash_report(void);
/*
 * crash.c: notes that the Cato is about to power down (sleep.c), for the start
 * after it: should the chip not do so, the watchdog restarts it. With the
 * interrupts off already, so that the note stays.
 */
void crash_sleeping(void);

/*
 * clock.c: the time now, in seconds since 1970 (UTC), or 0 if MyCato has not
 * said since the Cato started. Safe anywhere, a fault's handler included.
 */
uint32_t clock_now(void);

/* A time as "2026-12-26 09:31:07". */
#define CLOCK_TEXT_SIZE 32
void clock_text(uint32_t when, char *text, size_t size);

/* backup.c: what the online archive keeps of this Cato. After the settings are loaded. */
int backup_init(void);
/*
 * Puts a backup back, if "backup restore" or "backup undo" asked for it, and
 * restarts. Once the settings are loaded and the files are there, and before
 * Bluetooth is: the stack would delete pairings put back while a device tries.
 */
void backup_apply(void);

/* control.c: HKDF-SHA-256. 0, or an error. */
int control_hkdf(const uint8_t *salt, size_t salt_len, const uint8_t *ikm, size_t ikm_len,
		 const char *info, uint8_t *out, size_t out_len);

#endif /* APP_H_ */
