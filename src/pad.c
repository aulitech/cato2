/*
 * SPDX-License-Identifier: MIT
 *
 * The game controller's buttons (firmware 0.21.1): for each paired device,
 * which tap or gesture presses each of its 16 buttons. While a device's game
 * controller is on (hid_pad_on(), and so its pointer off), its taps and
 * gestures press these buttons, in place of its Tapper and Gestures actions,
 * which it keeps for when the pointer is on. The press goes out as a game
 * controller report with the button down, then one with it up (tap.c), as
 * any other Tapper action.
 *
 * A device without a layout of its own has the standard one (standard[]),
 * numbered as the usual gamepad layout is: 1 to 4 the face buttons (bottom,
 * right, left, top), 5 and 6 the bumpers, 7 and 8 the triggers, 9 Back,
 * 10 Start, 11 and 12 the sticks pressed in, 13 to 16 the pad (up, down,
 * left, right). Each tap or gesture presses one button at most: giving it
 * to another takes it from the one that had it.
 *
 * A trigger is kept as a number: 0 none, 1 to 4 that many taps, then
 * PAD_GESTURES + the gesture's trigger (gesture.c, which only ever adds them
 * at the end, and leaves the place of one that goes). Settings:
 * "pad/peer/<slot>", gone with the bond.
 *
 * pad_lock is taken after tap.c's and gesture.c's locks, never before:
 * nothing here calls out while holding it.
 */

#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/kernel.h>
#include <zephyr/init.h>
#include <zephyr/settings/settings.h>
#include <zephyr/shell/shell.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "app.h"

#define TAPS_MAX     4
#define PAD_GESTURES (1 + TAPS_MAX) /* the first gesture's number */

struct pad_peer {
	bt_addr_le_t addr;
	uint8_t used;
	uint8_t trigger[PAD_BUTTONS]; /* each button's trigger, as numbered above */
} __packed;

static K_MUTEX_DEFINE(pad_lock);
static struct pad_peer peers[CONFIG_BT_MAX_PAIRED]; /* pad_lock */

/* A gesture's number here, from its name in gesture.c (checked at start: pad_init()). */
#define G(index) (PAD_GESTURES + (index))
enum {
	G_DOUBLE_NOD = 6,
	G_SHAKE = 7,
	G_HEAD_TILT_LEFT = 8,
	G_HEAD_TILT_RIGHT = 9,
	G_DOUBLE_FLICK_UP = 14,
	G_DOUBLE_FLICK_DOWN = 15,
	G_DOUBLE_FLICK_LEFT = 16,
	G_DOUBLE_FLICK_RIGHT = 17,
	G_ROLL_HOLD_LEFT = 22,
	G_ROLL_HOLD_RIGHT = 23,
};

static const uint8_t standard[PAD_BUTTONS] = {
	1, 2, 3, 4,                                     /* A, B, X, Y: 1 to 4 taps */
	G(G_HEAD_TILT_LEFT), G(G_HEAD_TILT_RIGHT),      /* the bumpers */
	G(G_ROLL_HOLD_LEFT), G(G_ROLL_HOLD_RIGHT),      /* the triggers */
	G(G_SHAKE), G(G_DOUBLE_NOD),                    /* Back, Start */
	0, 0,                                           /* the sticks pressed in */
	G(G_DOUBLE_FLICK_UP), G(G_DOUBLE_FLICK_DOWN),   /* the pad */
	G(G_DOUBLE_FLICK_LEFT), G(G_DOUBLE_FLICK_RIGHT),
};

static const char *const tap_names[TAPS_MAX] = { "taps-1", "taps-2", "taps-3", "taps-4" };

/* pad_lock held */
static struct pad_peer *peer_find(const bt_addr_le_t *addr)
{
	ARRAY_FOR_EACH_PTR(peers, peer) {
		if (peer->used && bt_addr_le_eq(&peer->addr, addr)) {
			return peer;
		}
	}
	return NULL;
}

/* pad_lock held: the device's layout, its own or the standard one. */
static const uint8_t *layout_of(const bt_addr_le_t *addr)
{
	const struct pad_peer *peer = peer_find(addr);

	return peer ? peer->trigger : standard;
}

/* pad_lock held */
static int peer_store(const struct pad_peer *peer)
{
	char key[sizeof("pad/peer/") + 3];

	snprintf(key, sizeof(key), "pad/peer/%u", (unsigned int)(peer - peers) & 0xff);
	return peer->used ? settings_save_one(key, peer, sizeof(*peer)) : settings_delete(key);
}

static const char *trigger_name(uint8_t trigger)
{
	if (trigger == 0) {
		return "none";
	}
	if (trigger <= TAPS_MAX) {
		return tap_names[trigger - 1];
	}
	return gesture_trigger_name(trigger - PAD_GESTURES) ?: "none";
}

/* A trigger's number from its name, or -1. */
static int trigger_parse(const char *name)
{
	int gesture;

	if (strcmp(name, "none") == 0) {
		return 0;
	}
	for (int i = 0; i < TAPS_MAX; i++) {
		if (strcmp(name, tap_names[i]) == 0) {
			return 1 + i;
		}
	}
	gesture = gesture_trigger_index(name);
	return gesture >= 0 && PAD_GESTURES + gesture <= UINT8_MAX ? PAD_GESTURES + gesture : -1;
}

/* ---------------------------------------------------------- for tap.c --- */

bool pad_action(struct bt_conn *conn, int taps, int trigger, struct tap_action *action)
{
	const uint8_t wanted = taps > 0 ? taps : PAD_GESTURES + trigger;
	const uint8_t *layout;

	if (!hid_pad_on(conn)) {
		return false;
	}
	int button = 0;

	k_mutex_lock(&pad_lock, K_FOREVER);
	layout = layout_of(bt_conn_get_dst(conn));
	for (int i = 0; i < PAD_BUTTONS; i++) {
		if (layout[i] == wanted) {
			button = 1 + i;
			break;
		}
	}
	k_mutex_unlock(&pad_lock);

	/* As "pad <button>" is a Tapper action, or none. */
	char number[4];
	char *words[] = { "pad", number };

	snprintf(number, sizeof(number), "%d", button);
	if (button == 0 || tap_action_parse(ARRAY_SIZE(words), words, action) != 0) {
		memset(action, 0, sizeof(*action));
	}
	return true;
}

bool pad_wants(struct bt_conn *conn, bool *taps, bool *chip, bool *stream)
{
	const uint8_t *layout;

	if (!hid_pad_on(conn)) {
		return false;
	}
	k_mutex_lock(&pad_lock, K_FOREVER);
	layout = layout_of(bt_conn_get_dst(conn));
	for (int i = 0; i < PAD_BUTTONS; i++) {
		const uint8_t t = layout[i];

		if (t == 0) {
			continue;
		}
		if (t <= TAPS_MAX) {
			if (taps) {
				*taps = true;
			}
		} else if (gesture_trigger_is_chip(t - PAD_GESTURES)) {
			if (chip) {
				*chip = true;
			}
		} else if (stream) {
			*stream = true;
		}
	}
	k_mutex_unlock(&pad_lock);
	return true;
}

void pad_modes_changed(void)
{
	tap_detection_update();
	gesture_acting_update();
}

/* ---------------------------------------------------------- settings --- */

static int pad_settings_set(const char *name, size_t len, settings_read_cb read_cb, void *cb_arg)
{
	struct pad_peer loaded;
	const char *slot;
	unsigned long i;
	ssize_t rc;

	if (!settings_name_steq(name, "peer", &slot) || !slot) {
		return -ENOENT;
	}
	i = strtoul(slot, NULL, 10);
	if (i >= ARRAY_SIZE(peers) || len != sizeof(loaded)) {
		return 0; /* not as saved */
	}
	rc = read_cb(cb_arg, &loaded, len);
	if (rc < 0) {
		return rc;
	}
	/* A gesture that has gone presses nothing. */
	ARRAY_FOR_EACH(loaded.trigger, b) {
		if (loaded.trigger[b] >= PAD_GESTURES &&
		    !gesture_trigger_name(loaded.trigger[b] - PAD_GESTURES)) {
			loaded.trigger[b] = 0;
		}
	}
	k_mutex_lock(&pad_lock, K_FOREVER);
	peers[i] = loaded;
	k_mutex_unlock(&pad_lock);
	return 0;
}

SETTINGS_STATIC_HANDLER_DEFINE(pad, "pad", NULL, pad_settings_set, NULL, NULL);

/* A device's layout goes with its bond. */
static void bond_deleted(uint8_t id, const bt_addr_le_t *addr)
{
	struct pad_peer *peer;

	k_mutex_lock(&pad_lock, K_FOREVER);
	peer = peer_find(addr);
	if (peer) {
		memset(peer, 0, sizeof(*peer));
		(void)peer_store(peer);
	}
	k_mutex_unlock(&pad_lock);
}

static struct bt_conn_auth_info_cb auth_info = {
	.bond_deleted = bond_deleted,
};

static int pad_init(void)
{
	/* The standard layout names gestures by number: they must be the ones meant. */
	static const struct {
		int index;
		const char *name;
	} meant[] = {
		{ G_DOUBLE_NOD, "double-nod" }, { G_SHAKE, "shake" },
		{ G_HEAD_TILT_LEFT, "head-tilt-left" }, { G_HEAD_TILT_RIGHT, "head-tilt-right" },
		{ G_DOUBLE_FLICK_UP, "double-flick-up" }, { G_DOUBLE_FLICK_DOWN, "double-flick-down" },
		{ G_DOUBLE_FLICK_LEFT, "double-flick-left" },
		{ G_DOUBLE_FLICK_RIGHT, "double-flick-right" },
		{ G_ROLL_HOLD_LEFT, "roll-hold-left" }, { G_ROLL_HOLD_RIGHT, "roll-hold-right" },
	};

	ARRAY_FOR_EACH(meant, i) {
		__ASSERT(gesture_trigger_index(meant[i].name) == meant[i].index, "pad: %s moved",
			 meant[i].name);
	}
	return bt_conn_auth_info_cb_register(&auth_info);
}

SYS_INIT(pad_init, APPLICATION, CONFIG_APPLICATION_INIT_PRIORITY);

/* ------------------------------------------------------------- shell --- */

struct listing {
	const struct shell *sh;
	int index;
};

/* pad_lock held (the line is built in place). */
static void list_bond(const struct bt_bond_info *info, void *data)
{
	static char line[48 + PAD_BUTTONS * 28];
	struct listing *listing = data;
	const struct pad_peer *peer = peer_find(&info->addr);
	const uint8_t *layout = peer ? peer->trigger : standard;
	char addr[BT_ADDR_LE_STR_LEN];
	size_t len;

	listing->index++;
	bt_addr_le_to_str(&info->addr, addr, sizeof(addr));
	len = snprintf(line, sizeof(line), "%d  %s  %s", listing->index, addr,
		       peer ? "own" : "standard");
	for (int i = 0; i < PAD_BUTTONS && len < sizeof(line); i++) {
		len += snprintf(&line[len], sizeof(line) - len, "  %d=%s", 1 + i,
				trigger_name(layout[i]));
	}
	shell_print(listing->sh, "%s", line);
}

/*
 * "pad": each paired device's buttons, and whether they are its own or the
 * standard ones:
 *   1  80:A9:97:09:B1:31 (public)  standard  1=taps-1  2=taps-2 ...  16=double-flick-right
 * MyCato's Game controller tab reads it (controls.js, parsePad()).
 */
static int cmd_pad(const struct shell *sh, size_t argc, char **argv)
{
	struct listing listing = { .sh = sh };

	k_mutex_lock(&pad_lock, K_FOREVER);
	bt_foreach_bond(BT_ID_DEFAULT, list_bond, &listing);
	k_mutex_unlock(&pad_lock);
	return 0;
}

/* pad_lock held: the bond's layout, made from the standard one if need be. */
static struct pad_peer *peer_for_bond(const struct shell *sh, const char *number)
{
	struct pad_peer *peer;
	bt_addr_le_t addr;

	if (!bonds_address(atoi(number), &addr)) {
		shell_error(sh, "No bond %s (see \"bonds\")", number);
		return NULL;
	}
	peer = peer_find(&addr);
	if (peer) {
		return peer;
	}
	ARRAY_FOR_EACH_PTR(peers, free) {
		if (!free->used) {
			bt_addr_le_copy(&free->addr, &addr);
			free->used = 1;
			memcpy(free->trigger, standard, sizeof(free->trigger));
			return free;
		}
	}
	shell_error(sh, "No room for another device's buttons");
	return NULL;
}

/* pad button <bond> <1-16> <trigger> */
static int cmd_pad_button(const struct shell *sh, size_t argc, char **argv)
{
	const int button = atoi(argv[2]);
	const int trigger = trigger_parse(argv[3]);
	struct pad_peer *peer;
	int err = 0;

	if (button < 1 || button > PAD_BUTTONS) {
		shell_error(sh, "A button is 1 to %d", PAD_BUTTONS);
		return -EINVAL;
	}
	if (trigger < 0) {
		shell_error(sh, "Not a tap or gesture: %s (see \"pad triggers\")", argv[3]);
		return -EINVAL;
	}
	k_mutex_lock(&pad_lock, K_FOREVER);
	peer = peer_for_bond(sh, argv[1]);
	if (peer) {
		/* One button for each tap or gesture: another that had it has none now. */
		for (int i = 0; trigger != 0 && i < PAD_BUTTONS; i++) {
			if (i != button - 1 && peer->trigger[i] == trigger) {
				peer->trigger[i] = 0;
				shell_print(sh, "Button %d: none (%s presses button %d now)", 1 + i,
					    argv[3], button);
			}
		}
		peer->trigger[button - 1] = (uint8_t)trigger;
		/* The standard layout again: kept as no layout of its own. */
		if (memcmp(peer->trigger, standard, sizeof(standard)) == 0) {
			peer->used = 0;
		}
		err = peer_store(peer);
		if (!peer->used) {
			memset(peer, 0, sizeof(*peer));
		}
		if (err) {
			shell_error(sh, "Applied, but not saved (err %d)", err);
		}
	} else {
		err = -ENOENT;
	}
	k_mutex_unlock(&pad_lock);
	control_changed(CHANGED_HID);
	pad_modes_changed();
	return err;
}

/* pad standard <bond> */
static int cmd_pad_standard(const struct shell *sh, size_t argc, char **argv)
{
	struct pad_peer *peer;
	bt_addr_le_t addr;
	int err = 0;

	if (!bonds_address(atoi(argv[1]), &addr)) {
		shell_error(sh, "No bond %s (see \"bonds\")", argv[1]);
		return -ENOENT;
	}
	k_mutex_lock(&pad_lock, K_FOREVER);
	peer = peer_find(&addr);
	if (peer) {
		peer->used = 0;
		err = peer_store(peer);
		memset(peer, 0, sizeof(*peer));
	}
	k_mutex_unlock(&pad_lock);
	if (err) {
		shell_error(sh, "Applied, but not saved (err %d)", err);
	}
	control_changed(CHANGED_HID);
	pad_modes_changed();
	return err;
}

static int cmd_pad_triggers(const struct shell *sh, size_t argc, char **argv)
{
	shell_fprintf(sh, SHELL_NORMAL, "none");
	for (int i = 0; i < TAPS_MAX; i++) {
		shell_fprintf(sh, SHELL_NORMAL, " %s", tap_names[i]);
	}
	for (int i = 0; i < GESTURE_TRIGGERS; i++) {
		if (gesture_trigger_name(i)) {
			shell_fprintf(sh, SHELL_NORMAL, " %s", gesture_trigger_name(i));
		}
	}
	shell_fprintf(sh, SHELL_NORMAL, "\n");
	return 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(pad_cmds,
	SHELL_CMD_ARG(button, NULL, "<bond> <1-16> <tap or gesture|none>  What presses a game "
		      "controller button for a paired device, while its game controller is on: "
		      "taps-1 to taps-4, or a gesture (see \"pad triggers\")", cmd_pad_button, 4, 0),
	SHELL_CMD_ARG(standard, NULL, "<bond>  The standard buttons again for a paired device",
		      cmd_pad_standard, 2, 0),
	SHELL_CMD(triggers, NULL, "The taps and gestures \"pad button\" takes", cmd_pad_triggers),
	SHELL_SUBCMD_SET_END);

SHELL_CMD_REGISTER(pad, &pad_cmds,
		   "Game controller buttons: what presses each, for each paired device", cmd_pad);
