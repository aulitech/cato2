// SPDX-License-Identifier: MIT
//
// Control cards: a GUI for the board's shell commands (name, blink, imu,
// bonds, sleep). Each control runs the same command a user would
// type in the console and shows the board's own reply or error.

import { ask } from "./dialog.js";
import { inProfile, profileFull } from "./inprofile.js";
import { isMissing, parseBlink, parseBonds, parseBroken, parseControlKeys, parseHid, parseImu, parseImuRead, parsePairing, parsePanel, parseTap, ShellError, Cancelled } from "./shell.js";
import { waitFor } from "./waiting.js";
import { CHANGED } from "./links.js";
import { PAD_BUTTON_NAMES, PAD_TRIGGERS, padTriggerLabel, parsePad } from "./padbuttons.js";
import { autoSave, cleanCatoName } from "./namefield.js";
import { COLOURS, PATTERN_MAX, showPattern, swatch } from "./colours.js";
import { cleanAscii } from "./textclean.js";
import { isTuned, noteUsed, stepNeeded, wasUsed } from "./pointerfirst.js";
import { mostRecent, noteRecent } from "./recent.js";
import { parseStart } from "./start.js";
import { foldUnder } from "./foldunder.js";

// "true": what is under the gear is unfolded, of the Pointer tab, the Tapper tab and the Game controller tab
const SETTINGS_OPEN_KEY = "cato-pointer-settings";
const TAP_SETTINGS_OPEN_KEY = "cato-tapper-settings";
const PAD_SETTINGS_OPEN_KEY = "cato-gamepad-settings";

const $ = (id) => document.getElementById(id);


const ODR_OPTIONS = ["0", "12.5", "26", "52", "104", "208", "416", "833", "1660", "3330", "6660"];
const RANGE_OPTIONS = {
	accel: [["2", "±2 g"], ["4", "±4 g"], ["8", "±8 g"], ["16", "±16 g"]],
	gyro: [["125", "±125 dps"], ["250", "±250 dps"], ["500", "±500 dps"],
	       ["1000", "±1000 dps"], ["2000", "±2000 dps"]],
};
const MODE_OPTIONS = [["high", "High perf."], ["low", "Low power"]];

const HID_RATE_OPTIONS = [["10", "10 Hz"], ["25", "25 Hz"], ["50", "50 Hz"], ["100", "100 Hz"]];
const HID_REPORTS = [["mouse", "Mouse"], ["keyboard", "Keyboard"], ["accel", "Accelerometer"],
		     ["gyro", "Gyroscope"], ["orientation", "Orientation"], ["consumer", "Consumer control"],
		     ["gamepad", "Game controller"]];

const LIVE_INTERVAL_MS = 400;
// Said on the Pointer and Game controller tabs of a Cato without "hid pointer".
const TOO_OLD = "This Cato's firmware is too old for this tab. Upgrade it (General tab, Upgrade) to use it.";
// A pointer dead zone below this, in °/s, is under the gyroscope's own drift:
// the pointer creeps while the user keeps still (Cato_A67E at 0.3 °/s with a
// floor of 10 counts/s ran into a corner and stayed there).
const DEADZONE_DRIFT = 1;

/** Shows the Pointer tab's warning while the dead zone is below DEADZONE_DRIFT. */
function deadzoneWarning() {
	const value = Number($("pointer-deadzone").value);

	$("pointer-deadzone-warning").hidden = $("pointer-deadzone").value === "" || !(value < DEADZONE_DRIFT);
}

/**
 * @param shell   ShellRunner
 * @param onName  (string) => void, called when the board's name is known
 * @param onPattern  (string) => void, called when the board's blink pattern is known
 * @param controlKeyId  () => the first four bytes (hex) of this browser's
 *                Control key for the board connected, or null
 * @param cato    () => the link to the Cato shown: another one, another Cato or connection
 * @param confirmReset  asks before a factory reset: archive.js
 * @param onFactoryReset  (link) => right after it
 */
const BOND_NAME_MAX = 14; // as on the board

// Tapper (firmware 0.10.1): what each number of taps can do.
// What each number of taps can do (firmware 0.10.2): what the first list says, then how.
const TAP_KINDS = [
	["none", "Nothing"], ["left", "Left button"], ["right", "Right button"], ["middle", "Middle button"],
	["keys", "Keys"], ["consumer", "Media control"], ["sleep", "Sleep"],
	// Firmware 0.20.2: the game controller's buttons, and the joystick re-centred.
	["pad", "Game controller button"], ["center", "Center joystick"],
];
const JOYSTICK_KINDS = ["pad", "center"];
const TAP_MODES = {
	left: [["click", "Click"], ["double", "Double-click"], ["hold", "Hold until still"]],
	right: [["click", "Click"], ["double", "Double-click"], ["hold", "Hold until still"]],
	middle: [["click", "Click"], ["double", "Double-click"], ["wheel", "Wheel until still"]],
	sleep: [["motion", "Until moved"], ["reset", "Until the reset button"]],
	pad: Array.from({ length: 16 }, (_, i) => [String(i + 1), `Button ${i + 1}`]),
};
// Media controls: the name the firmware takes, its usage (as "tap" lists it), and a label.
const TAP_CONTROLS = [
	["playpause", 0x0cd, "Play/pause"], ["next", 0x0b5, "Next track"], ["prev", 0x0b6, "Previous track"],
	["stop", 0x0b7, "Stop"], ["volup", 0x0e9, "Volume up"], ["voldown", 0x0ea, "Volume down"],
	["mute", 0x0e2, "Mute"], ["home", 0x223, "Home"], ["back", 0x224, "Back"], ["menu", 0x040, "Menu"],
	["select", 0x041, "Select"], ["up", 0x042, "Up"], ["down", 0x043, "Down"], ["left", 0x044, "Left"],
	["right", 0x045, "Right"], ["chup", 0x09c, "Channel up"], ["chdown", 0x09d, "Channel down"],
	["power", 0x030, "Power"],
];

/*
 * Keys as a HID keyboard report has them: from the browser's KeyboardEvent.code
 * to the usage (HID Usage Tables, Keyboard/Keypad page), and the modifier
 * byte's bits. Labels for the keycaps.
 */
const KEY_USAGES = (() => {
	const map = {};
	"ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").forEach((c, i) => { map[`Key${c}`] = [0x04 + i, c]; });
	"1234567890".split("").forEach((c, i) => { map[`Digit${c}`] = [0x1e + i, c]; });
	for (let i = 1; i <= 12; i++) {
		map[`F${i}`] = [0x39 + i, `F${i}`];
	}
	for (let i = 13; i <= 24; i++) {
		map[`F${i}`] = [0x68 + i - 13, `F${i}`];
	}
	"1234567890".split("").forEach((c, i) => { map[`Numpad${c}`] = [0x59 + i, `Num ${c}`]; });
	Object.assign(map, {
		Enter: [0x28, "Enter"], Escape: [0x29, "Esc"], Backspace: [0x2a, "Backspace"], Tab: [0x2b, "Tab"],
		Space: [0x2c, "Space"], Minus: [0x2d, "-"], Equal: [0x2e, "="], BracketLeft: [0x2f, "["],
		BracketRight: [0x30, "]"], Backslash: [0x31, "\\"], IntlHash: [0x32, "#"], Semicolon: [0x33, ";"],
		Quote: [0x34, "'"], Backquote: [0x35, "`"], Comma: [0x36, ","], Period: [0x37, "."], Slash: [0x38, "/"],
		CapsLock: [0x39, "Caps Lock"], PrintScreen: [0x46, "Print Screen"], ScrollLock: [0x47, "Scroll Lock"],
		Pause: [0x48, "Pause"], Insert: [0x49, "Insert"], Home: [0x4a, "Home"], PageUp: [0x4b, "Page Up"],
		Delete: [0x4c, "Delete"], End: [0x4d, "End"], PageDown: [0x4e, "Page Down"], ArrowRight: [0x4f, "→"],
		ArrowLeft: [0x50, "←"], ArrowDown: [0x51, "↓"], ArrowUp: [0x52, "↑"], NumLock: [0x53, "Num Lock"],
		NumpadDivide: [0x54, "Num /"], NumpadMultiply: [0x55, "Num *"], NumpadSubtract: [0x56, "Num -"],
		NumpadAdd: [0x57, "Num +"], NumpadEnter: [0x58, "Num Enter"], NumpadDecimal: [0x63, "Num ."],
		IntlBackslash: [0x64, "\\"], ContextMenu: [0x65, "Menu"], NumpadEqual: [0x67, "Num ="],
		AudioVolumeMute: [0x7f, "Mute"], AudioVolumeUp: [0x80, "Volume Up"], AudioVolumeDown: [0x81, "Volume Down"],
	});
	return map;
})();
const KEY_LABELS = new Map(Object.values(KEY_USAGES).map(([usage, label]) => [usage, label]));
const MODIFIER_BITS = {
	ControlLeft: 0, ShiftLeft: 1, AltLeft: 2, MetaLeft: 3, ControlRight: 4, ShiftRight: 5, AltRight: 6, MetaRight: 7,
};
const IS_MAC = /mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
const MODIFIER_NAMES = IS_MAC ? ["Control", "Shift", "Option", "Command"] : ["Ctrl", "Shift", "Alt", "Win"];
const modifierLabel = (bit) => `${bit >= 4 ? "Right " : ""}${MODIFIER_NAMES[bit % 4]}`;
const hex2 = (n) => n.toString(16).padStart(2, "0");

/** A keyboard report ({ modifiers, keys }) as keycaps. */
function keycaps({ modifiers, keys }) {
	const caps = [];

	for (let bit = 0; bit < 8; bit++) {
		if (modifiers & (1 << bit)) {
			caps.push(modifierLabel(bit));
		}
	}
	for (const key of keys) {
		caps.push(KEY_LABELS.get(key) || `Key ${hex2(key)}`);
	}
	return caps.map((text) => Object.assign(document.createElement("kbd"), { className: "keycap", textContent: text }));
}

/**
 * A box that takes a key combination as it is pressed: the modifiers held
 * (left and right told apart) and up to six other keys, a keyboard report's
 * worth, taken once the keys are let go. On a Mac a key let go with Command
 * held says nothing, so letting go of the modifiers ends it too.
 */
function keyCapture(initial, label, onDone) {
	const box = document.createElement("div");
	let chord = null; // being pressed
	const held = new Set(); // modifier codes down

	box.className = "keycaps";
	box.tabIndex = 0;
	box.setAttribute("role", "button");
	box.setAttribute("aria-label", `${label}: press the keys`);
	const show = (report, placeholder) => {
		const caps = report && (report.modifiers || report.keys.length) ? keycaps(report) : [];

		box.replaceChildren(...(caps.length ? caps : [Object.assign(document.createElement("span"), {
			className: "note", textContent: placeholder,
		})]));
	};
	const finish = () => {
		if (chord && (chord.modifiers || chord.keys.length)) {
			const done = chord;

			chord = null;
			show(done, "");
			onDone(done);
		}
		chord = null;
	};

	show(initial, "Select, then press the keys");
	box.addEventListener("focus", () => {
		box.classList.add("capturing");
		show(initial, "Press the keys…");
	});
	box.addEventListener("blur", () => {
		box.classList.remove("capturing");
		held.clear();
		finish();
		show(initial, "Select, then press the keys");
	});
	box.addEventListener("keydown", (event) => {
		event.preventDefault();
		event.stopPropagation();
		chord ||= { modifiers: 0, keys: [] };
		if (event.code in MODIFIER_BITS) {
			held.add(event.code);
			chord.modifiers |= 1 << MODIFIER_BITS[event.code];
		} else if (KEY_USAGES[event.code]) {
			const usage = KEY_USAGES[event.code][0];

			// Modifiers an on-screen keyboard holds without saying so: the left
			// one, unless either side is down already.
			[event.ctrlKey, event.shiftKey, event.altKey, event.metaKey].forEach((on, bit) => {
				if (on && !(chord.modifiers & ((1 << bit) | (1 << (bit + 4))))) {
					chord.modifiers |= 1 << bit;
				}
			});
			if (!chord.keys.includes(usage) && chord.keys.length < 6) {
				chord.keys.push(usage);
			}
		}
		show(chord, "Press the keys…");
	});
	box.addEventListener("keyup", (event) => {
		event.preventDefault();
		held.delete(event.code);
		if (!held.size) {
			finish();
		}
	});
	return box;
}

// The direction of a tap, as the IMU gives it: the axis it came along, and its sign.
const tapDirection = (dir) => `${dir[0] === "-" ? "−" : "+"}${dir.slice(1).toUpperCase()}`;
// MyCato asks the Cato to listen for taps this long while the tab shows, renewed before it ends.
const TAP_WATCH_S = 60;
const TAP_WATCH_RENEW_MS = 45000;

export function initControls({ shell, onName, onForward, onFactoryReset, confirmReset, onLive, onSnooze = () => {},
	onPattern = () => {}, controlKeyId = () => null, cato = () => null, makeRoom = () => {} }) {
	const cards = document.querySelectorAll("#controls .card:not([data-card='roles'], [data-card='mic'], [data-card='tv'], [data-card='help'], [data-card='start'])");
	let connected = false;
	let liveTimer = null;

	// ------------------------------------------------------------ helpers ---

	// The bonds that are TVs (tv.js), if any. The board says which bonds are
	// connected, not which one this page uses, so a connected bond is taken
	// to be this device unless it is a TV, which has its own connection.
	let tvs = [];
	const isTv = (bond) => tvs.includes(bond.address);
	const isMe = (bond) => bond.connected && !isTv(bond);

	/** A paired device, by its name; without one, by its address in Developer mode and its number otherwise. */
	/** The mark for a device connected now (as a rule, the one MyCato runs on): a laptop, in the brand's muted colour. */
	function thisDeviceIcon() {
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");

		svg.setAttribute("viewBox", "0 0 24 24");
		svg.setAttribute("class", "this-device");
		svg.setAttribute("role", "img");
		svg.setAttribute("aria-label", "connected");
		svg.setAttribute("fill", "none");
		svg.setAttribute("stroke", "currentColor");
		svg.setAttribute("stroke-width", "2");
		svg.setAttribute("stroke-linecap", "round");
		svg.setAttribute("stroke-linejoin", "round");
		svg.innerHTML = '<title>Connected</title><rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>';
		return svg;
	}

	/**
	 * A list of paired devices, the one MyCato runs on marked by its icon
	 * (the list draws options' content, appearance: base-select), first
	 * maybe an option such as "None".
	 */
	function fillDevices(select, bonds, first = null) {
		const options = bonds.map((bond) => {
			const option = new Option(`${bond.name || bond.address}${isTv(bond) ? " (TV)" : ""}`, bond.index);

			if (!isTv(bond) && isMe(bond)) {
				option.append(thisDeviceIcon());
			}
			return option;
		});

		select.replaceChildren(...[select.querySelector(":scope > button")].filter(Boolean),
			...(first ? [first] : []), ...options);
	}

	const describeBond = (bond) => bond.name ||
		(document.body.classList.contains("developer") ? bond.address : `paired device ${bond.index}`);

	function noteOf(card) {
		// The card's own line, not one of a part with its own (General's names, Upgrade).
		// On the General tab each part has one, just under it: "name", "blink",
		// "device" (the buttons) and "crash".
		return document.querySelector(`[data-message="${card}"]`) ??
			document.querySelector(`[data-card="${card}"] .message:not([id], [data-message])`) ??
			document.querySelector(`[data-card="${card}"] .message`);
	}

	function message(card, text = "", isError = false) {
		const el = noteOf(card);

		el.textContent = text;
		el.classList.toggle("error", isError);
	}

	// Controls inside .developer-only stay disabled without Developer mode
	// (Settings): what they show can be read, not changed. Those inside
	// [data-own-state] are left to the module that owns them: on the General
	// tab, the names (start.js) and Upgrade (app.js), and the profiles (profiles.js).
	const developerMode = () => document.body.classList.contains("developer");

	function setEnabled(enabled) {
		for (const card of cards) {
			for (const el of card.querySelectorAll("button, input, select")) {
				if (el.closest("[data-own-state]")) {
					continue;
				}
				el.disabled = !enabled || (!developerMode() && Boolean(el.closest(".developer-only")));
			}
		}
	}

	window.addEventListener("developer-mode", () => setEnabled(connected));

	/**
	 * Runs one card action, reporting the Cato's error message if it fails.
	 * Says nothing once another Cato is shown: it is not about that one.
	 */
	async function act(card, action, done = "", { waits = true } = {}) {
		const at = cato()?.device?.id;
		const same = () => cato()?.device?.id === at;

		message(card);
		try {
			// The parts of the General tab have messages of their own.
			await (waits ? waitFor(action, { card: ["name", "blink", "crash"].includes(card) ? "device" : card }) : action());
			if (same()) {
				message(card, typeof done === "function" ? done() : done);
			}
			return true;
		} catch (err) {
			if (connected && same() && !(err instanceof Cancelled)) {
				message(card, err.message, true);
			}
			return false;
		}
	}

	function fill(select, options) {
		for (const option of options) {
			const [value, label] = Array.isArray(option) ? option : [option, option];

			select.add(new Option(label, value));
		}
	}

	/** Sends a command after which the Cato is gone: to the one shown when it was pressed (link), and no other. */
	const fire = (command, link = cato()) => shell.fire(command, { when: () => cato() === link });

	/** Quotes free text as one shell argument. */
	function quote(text) {
		if (/["\\]/.test(text)) {
			throw new Error('Quotes (") and backslashes (\\) are not supported');
		}
		return `"${text}"`;
	}

	// -------------------------------------------------------------- board ---

	const NAME_MAX = 26; // CONFIG_BT_DEVICE_NAME_MAX
	let catoName = ""; // as the Cato last said

	async function loadName() {
		const [name] = await shell.run("name");

		catoName = name || "";
		// Not over what is being typed: it is saved when left.
		if (document.activeElement !== $("name-input")) {
			$("name-input").value = catoName;
		}
		nameField.update();
		onName(catoName);
	}

	// Saved when left (namefield.js), as the Cato takes it.
	const nameField = autoSave({
		input: $("name-input"),
		cato: () => cato()?.device?.id,
		reset: $("name-reset"),
		tab: "device",
		saved: () => catoName,
		clean: (text) => cleanCatoName(text, NAME_MAX),
		save: async (name, same) => {
			const say = (text, isError = false) => {
				$("name-message").textContent = text;
				$("name-message").classList.toggle("error", isError);
			};

			say();
			// Its devices reconnect then, to learn the name (firmware 0.23.2).
			if (!(await ask(`${name ? `Rename the Cato to ${name}?` : "Give the Cato its first name again?"}\n\n` +
				"Your devices and MyCato disconnect from it for about 10 seconds, so the pointer " +
				"stops. They reconnect by themselves, and learn the new name.",
				{ action: "Rename" }))) {
				throw new Error("Cancelled"); // the old name shows again; nothing to say
			}
			try {
				// Blank: the Cato takes its first name again (Cato_ and 4 digits).
				await shell.run(`name ${quote(name)}`, { when: same }).catch((err) => {
					throw !name && /must not be empty/.test(err.message)
						? new Error("Upgrade the Cato's firmware first: this one can't have a blank name.") : err;
				});
				await loadName();
			} catch (err) {
				say(connected && same() ? err.message : "", true);
				throw err;
			}
		},
	});

	/** The crash log as shown: its time (firmware 0.24.1, in UTC) as this computer's. */
	function crashShown(text) {
		const local = text.replace(/^time: (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC$/m, (line, day, time) => {
			const when = new Date(`${day}T${time}Z`);

			return Number.isNaN(when.getTime()) ? line
				: `time: ${when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })}`;
		});

		return local[0].toUpperCase() + local.slice(1);
	}

	const lasted = (s) => s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min`
		: s < 86400 ? `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`
		: `${Math.floor(s / 86400)} d ${Math.floor(s % 86400 / 3600)} h`;

	/** When and why the Cato last started, from "uptime" (firmware 0.28.1); "" if it doesn't say. */
	function startShown(lines) {
		const get = (pattern) => lines.map((line) => pattern.exec(line)?.slice(1)).find(Boolean) ?? [];
		const [up] = get(/^up (\d+) s$/);
		const [day, time] = get(/^time: (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC$/);
		const [why] = get(/^started by: (.+)$/);
		const [version, ran] = get(/^before: (\S+) ran (\d+) s\b/);

		if (!up || !why) {
			return "";
		}
		const when = new Date(`${day}T${time}Z`);

		return [
			Number.isNaN(when.getTime()) ? `Last start: ${lasted(Number(up))} ago.`
				: `Last start: ${when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })}, ` +
					`${lasted(Number(up))} ago.`,
			`Reason: ${why.replace(/^a crash \(.*\)$/, "the crash below")}.`,
			ran ? `Before that, it had run for ${lasted(Number(ran))}, on firmware ${version}.` : "",
		].filter(Boolean).join(" ");
	}

	async function loadStart() {
		// Firmware before 0.28.1 does not know the command.
		const said = startShown(await shell.run("uptime", { quiet: true }).catch((err) => {
			if (!isMissing(err)) {
				throw err;
			}
			return [];
		}));

		$("last-start").textContent = said;
		$("last-start").hidden = !said;
	}

	// The crash log (firmware 0.12.1, "crash"): shown in Developer mode.
	async function loadCrash() {
		await loadStart();
		try {
			const text = (await shell.run("crash", { quiet: true })).join("\n").trim();

			$("crash-log").textContent = text ? crashShown(text) : "No crash logged.";
			$("crash-issue").hidden = true;
			if (text) {
				// Filed as a GitHub issue by report.js, for a signed-in user.
				const [name] = await shell.run("name", { quiet: true });
				const version = await shell.run("version", { quiet: true });

				window.dispatchEvent(new CustomEvent("crash-log", { detail: {
					text,
					name: name?.trim() || "",
					firmware: version.find((line) => line.startsWith("firmware "))?.slice(9).trim() || "",
					build: version.find((line) => line.startsWith("build "))?.slice(6).trim() || "",
				} }));
			}
		} catch (err) {
			if (!isMissing(err)) {
				throw err;
			}
			$("crash-log").textContent = "This Cato's firmware keeps no crash log.";
		}
	}

	$("crash-clear").addEventListener("click", () => act("crash", async () => {
		await shell.run("crash clear");
		await loadCrash();
	}, "Crash log cleared."));
	// Read when Developer mode comes on, as it shows then, and each time the
	// General tab is shown (no Refresh button since web app 0.23.1).
	window.addEventListener("developer-mode", () => {
		if (connected && developerMode()) {
			act("crash", loadCrash);
		}
	});
	window.addEventListener("tab-shown", ({ detail }) => {
		if (detail === "device" && connected && developerMode()) {
			act("crash", loadCrash);
		}
	});

	$("reboot").addEventListener("click", async () => {
		const link = cato();

		if (await ask("Restart the Cato?\n\nYou are disconnected for a moment; settings are kept.",
			      { action: "Restart", danger: true })) {
			act("device", () => fire("reboot", link));
		}
	});

	/**
	 * A reset after which a backup is to be restored: the Cato answers no device until
	 * then, or one could drop its pairing for good. False: its firmware (before
	 * 0.33.4) can't, and has done nothing.
	 */
	async function resetToWait(link) {
		try {
			await shell.run("factory_reset confirm wait", { quiet: true, when: () => cato() === link, until: /^Restarting/m });
			return true;
		} catch (err) {
			if (isMissing(err)) {
				return false;
			}
			// It was sent, and the Cato was gone before its answer came.
			if (err.message !== "Disconnected") {
				throw err;
			}
			return true;
		}
	}

	let resetAsked = false; // pressed again before the question shows, it is asked once

	$("factory-reset").addEventListener("click", async () => {
		if (resetAsked) {
			return;
		}
		resetAsked = true;
		const link = cato();
		// Asked with what is to become of its online backups (archive.js), which is done first.
		const sure = await confirmReset("Reset the Cato to factory defaults?\n\nThis erases everything on it: all settings, " +
			"paired devices, TV buttons and files. It restarts with a new blink pattern, and MyCato forgets it too.",
		"Afterwards, remove (forget) it in the Bluetooth settings of this and every other paired " +
			"device, to pair it again.").finally(() => {
			resetAsked = false;
		});

		if (sure) {
			act("device", async () => {
				if (sure !== "wait" || !(await resetToWait(link))) {
					await fire("factory_reset confirm", link);
				}
				await onFactoryReset(link);
			});
		}
	});

	// The box round the name looks like the text field: a press on the rest of
	// it, the pattern included, goes to the end of the name.
	$("name-box").addEventListener("mousedown", (event) => {
		const input = $("name-input");

		if (event.target !== input && !input.disabled) {
			event.preventDefault();
			input.focus();
			input.setSelectionRange(input.value.length, input.value.length);
		}
	});

	// ------------------------------------- blink pattern (General tab) ---

	// Each press is saved at once, so the light shows it: one save at a time,
	// then the newest pattern if there have been presses meanwhile. A pattern
	// is only ever sent to the Cato it was made for (cato()). One with no
	// colours is not sent: the Cato keeps the last one until a colour is added.
	let patternSaved = ""; // as the Cato last said
	let patternDraft = null; // as shown here, not saved yet; null: nothing to save
	let patternSaving = false;

	const drawPattern = () => showPattern($("blink-preview"), patternDraft ?? patternSaved);

	function dropPatternDraft() {
		patternDraft = null;
		drawPattern();
	}

	async function loadBlink() {
		patternSaved = parseBlink(await shell.run("blink")).pattern;
		drawPattern();
		onPattern(patternSaved);
	}

	async function savePattern() {
		if (patternSaving) {
			return; // the save under way goes on to this one
		}
		const at = cato();
		const same = () => cato() === at;

		patternSaving = true;
		try {
			while (patternDraft && same()) {
				const pattern = patternDraft;

				await shell.run(`blink pattern ${quote(pattern)}`, { when: same });
				if (!same()) {
					break;
				}
				patternSaved = pattern;
				onPattern(pattern);
				if (patternDraft === pattern) {
					patternDraft = null; // saved: the light shows it, nothing is said
				}
			}
		} catch (err) {
			if (same()) {
				dropPatternDraft(); // what the Cato has shows again
				if (connected) {
					message("blink", err.message, true);
					await loadBlink().catch(() => {});
				}
			}
		} finally {
			patternSaving = false;
			if (patternDraft && !same()) {
				savePattern(); // another Cato's, made meanwhile
			}
		}
	}

	function editPattern(pattern) {
		patternDraft = pattern;
		drawPattern();
		message("blink", pattern ? "" : "Add at least one colour.");
		if (pattern) {
			savePattern();
		}
	}

	for (const colour of COLOURS) {
		const button = document.createElement("button");

		button.type = "button";
		button.append(swatch(colour.key));
		button.title = `Add ${colour.name.toLowerCase()}`;
		button.setAttribute("aria-label", button.title);
		button.addEventListener("click", () => {
			const pattern = patternDraft ?? patternSaved;

			if (pattern.length >= PATTERN_MAX) {
				message("blink", `${PATTERN_MAX} colours at most: delete one first.`);
				return;
			}
			editPattern(pattern + colour.key);
		});
		$("blink-delete").before(button);
	}

	$("blink-delete").addEventListener("click", () => {
		const pattern = patternDraft ?? patternSaved;

		if (pattern) {
			editPattern(pattern.slice(0, -1));
		}
	});
	// Left with no colours: what the Cato has shows again.
	window.addEventListener("tab-shown", () => {
		if (patternDraft === "") {
			message("blink");
			dropPatternDraft();
		}
	});

	// ---------------------------------------------------------------- imu ---

	for (const sensor of ["accel", "gyro"]) {
		fill($(`${sensor}-odr`), ODR_OPTIONS.map((odr) => [odr, odr === "0" ? "Off" : odr]));
		fill($(`${sensor}-range`), RANGE_OPTIONS[sensor]);
		fill($(`${sensor}-mode`), MODE_OPTIONS);

		for (const setting of ["odr", "range", "mode"]) {
			const select = $(`${sensor}-${setting}`);

			select.addEventListener("change", () => act("imu", async () => {
				try {
					await shell.run(`imu ${sensor} ${setting} ${select.value}`);
				} finally {
					await loadImu().catch(() => {});
				}
			}, "Applied. Save to keep it after a reset."));
		}
	}

	async function loadImu() {
		const imu = parseImu(await shell.run("imu"));

		for (const sensor of ["accel", "gyro"]) {
			$(`${sensor}-odr`).value = imu[sensor].odr;
			$(`${sensor}-range`).value = imu[sensor].range;
			$(`${sensor}-mode`).value = imu[sensor].mode;
		}
		$("imu-saved").textContent = imu.saved ? "Saved configuration" : "Default configuration";
	}

	async function readImu(quiet) {
		const reading = parseImuRead(await shell.run("imu read", { quiet }));

		["x", "y", "z"].forEach((axis, i) => {
			$(`accel-${axis}`).textContent = reading.accel[i].toFixed(2);
			$(`gyro-${axis}`).textContent = reading.gyro[i].toFixed(2);
		});
		$("imu-temp").textContent = reading.temp === null ? "–" : reading.temp.toFixed(1);
	}

	// Readings are live while the card is open: read again and again, kept out
	// of the console so that it stays readable.
	const imuCard = document.querySelector('[data-card="imu"]');
	let liveRunning = false;
	let livePaused = false; // by the button on the card
	let liveReported = false;

	function stopLive() {
		clearTimeout(liveTimer);
		liveTimer = null;
	}

	const liveWanted = () => connected && !livePaused && imuCard.classList.contains("open");

	async function liveTick() {
		liveTimer = null;
		if (liveRunning || !liveWanted()) {
			return;
		}
		liveRunning = true;
		try {
			await readImu(true);
		} catch {
			// A reading lost, to a busy link or a board on its way out: the
			// next one is tried all the same, while the card stays open.
		}
		liveRunning = false;
		if (liveWanted() && liveTimer === null) {
			liveTimer = setTimeout(liveTick, LIVE_INTERVAL_MS);
		}
	}

	function syncLive() {
		const live = liveWanted();
		const toggle = $("imu-live-toggle");

		toggle.textContent = livePaused ? "Play" : "Pause";
		toggle.title = livePaused ? "Read the sensor continuously" : "Stop reading the sensor";
		toggle.setAttribute("aria-pressed", String(!livePaused));
		$("imu-live-note").textContent = livePaused ? "Readings paused" : "";

		// The readings share the console's line to the board, and each one
		// would wipe what is being typed there: the console is told to hold off.
		if (live !== liveReported) {
			liveReported = live;
			onLive(live);
		}

		if (!liveWanted()) {
			stopLive();
		} else if (liveTimer === null && !liveRunning) {
			liveTick();
		}
	}

	$("imu-live-toggle").addEventListener("click", () => {
		livePaused = !livePaused;
		syncLive();
	});

	new MutationObserver(syncLive).observe(imuCard, { attributes: true, attributeFilter: ["class"] });

	$("imu-save").addEventListener("click", () => act("imu", async () => {
		await shell.run("imu save");
		await loadImu();
	}));

	$("imu-reset").addEventListener("click", async () => {
		if (await ask("Return the IMU to its default configuration?\n\nThe saved " +
			      "configuration is forgotten.", { action: "Reset", danger: true })) {
			act("imu", async () => {
				await shell.run("imu reset");
				await loadImu();
			}, "Reset to defaults.");
		}
	});

	/** A register's address or value, as typed: "0x10" or "16". */
	function regNumber(id) {
		const text = cleanAscii($(id).value);

		if (!/^(0x[0-9a-f]{1,2}|\d{1,3})$/i.test(text) || Number(text) > 0xff) {
			throw new Error("Give a number from 0x00 to 0xff, such as 0x10.");
		}
		return text;
	}

	$("reg-read").addEventListener("click", () => act("imu", async () => {
		const lines = await shell.run(
			`imu reg read ${regNumber("reg-read-addr")} ${$("reg-read-count").value || 1}`,
			{ timeout: 8000 });

		$("imu-reg-output").textContent = lines.join("\n");
	}));

	$("reg-write").addEventListener("click", () => act("imu", async () => {
		const addr = regNumber("reg-write-addr");
		const value = regNumber("reg-write-value");

		await shell.run(`imu reg write ${addr} ${value}`);
		$("imu-reg-output").textContent = (await shell.run(`imu reg read ${addr}`)).join("\n");
		await loadImu();
	}, "Written."));

	// -------------------------------------------------------------- bonds ---

	/** What is asked before a paired device is removed, here and on the Profiles tab. */
	const forgetQuestion = (bond) => `Remove ${describeBond(bond)}?\n\nThe Cato forgets it, in every profile.` +
		(bond.connected ? " It is connected now, and is disconnected. If MyCato is open on it, MyCato is disconnected too." : "") +
		"\n\nTo pair it again, first forget the Cato in its Bluetooth settings.";

	/**
	 * Has the Cato of this link forget a paired device. The Cato goes by its number in the
	 * list, which changes as devices come and go: it is looked up by the address just before.
	 */
	async function forgetDevice(address, link) {
		const when = () => cato() === link;
		const bond = parseBonds(await shell.run("bonds", { quiet: true, when })).bonds.find((one) => one.address === address);

		if (bond && isMe(bond)) {
			await fire(`bonds remove ${bond.index}`, link); // the link may go with it: no reply is waited for
		} else if (bond) {
			await shell.run(`bonds remove ${bond.index}`, { when });
		}
	}

	async function removeBond(bond) {
		const link = cato();

		if (!(await ask(forgetQuestion(bond), { action: "Remove", danger: true, still: () => cato() === link }))) {
			return;
		}
		act("bonds", async () => {
			await forgetDevice(bond.address, link);
			if (!isMe(bond)) {
				await loadBonds();
			}
		});
	}

	async function loadBonds() {
		const state = parseBonds(await shell.run("bonds"));

		// Bonds are numbered as listed: a changed list means changed numbers.
		if (state.bonds.map((bond) => bond.address).join() !==
		    knownBonds.map((bond) => bond.address).join()) {
			hidPeer = null;
		}
		knownBonds = state.bonds;
		const list = $("bonds-list");

		list.replaceChildren();
		for (const bond of state.bonds) {
			const row = list.insertRow();
			const remove = document.createElement("button");

			const name = document.createElement("input");
			const address = document.createElement("div");

			row.insertCell().textContent = bond.index;

			// A name for the device, kept on the board; its Bluetooth address
			// underneath, with Developer mode on (the class, see index.html).
			name.type = "text";
			name.maxLength = BOND_NAME_MAX;
			name.value = bond.name;
			name.placeholder = "Name this device";
			name.dataset.clean = "ascii";
			name.setAttribute("aria-label", `Name of paired device ${bond.index}`);
			name.addEventListener("change", () => act("bonds", async () => {
				const text = cleanCatoName(name.value, BOND_NAME_MAX);

				try {
					// In quotes: the shell would take an apostrophe for one.
					await shell.run(`bonds name ${bond.index}${text ? ` ${quote(text)}` : ""}`);
				} finally {
					await loadBonds().catch(() => {});
				}
			}));
			address.className = "note mono developer-hidden";
			address.textContent = bond.address;
			row.insertCell().append(name, address);
			const which = row.insertCell();

			if (isTv(bond)) {
				which.textContent = bond.connected ? "TV, connected" : "TV";
			} else if (isMe(bond)) {
				which.append(thisDeviceIcon());
			}
			remove.textContent = "Remove";
			remove.className = "small";
			remove.addEventListener("click", () => removeBond(bond));
			row.insertCell().append(remove);
		}
		if (!state.bonds.length) {
			list.insertRow().insertCell().textContent = "No paired devices.";
		}

		$("bonds-summary").textContent = `${state.used} of ${state.max} used`;
	}

	// ------------------------------------------------------ broken links ---

	// "12 s ago", "3 min ago", "2 h ago".
	function ago(seconds) {
		return seconds < 90 ? `${seconds} s ago`
			: seconds < 90 * 60 ? `${Math.round(seconds / 60)} min ago`
			: `${Math.round(seconds / 3600)} h ago`;
	}

	// Devices that keep trying to connect with a pairing the board no longer
	// has: shown only when there are any, and only by firmware that lists them.
	async function loadBroken() {
		let broken;

		try {
			broken = parseBroken(await shell.run("bonds broken", { quiet: true }));
		} catch (err) {
			if (isMissing(err)) {
				$("broken").hidden = true; // firmware before 0.9.3
				return;
			}
			throw err;
		}
		const list = $("broken-list");

		list.replaceChildren();
		for (const device of broken) {
			const row = list.insertRow();
			const name = document.createElement("div");
			const address = document.createElement("div");

			name.textContent = device.name || "A device that did not say its name";
			address.className = "note mono";
			address.textContent = device.address;
			row.insertCell().append(name, address);
			row.insertCell().textContent = `${device.tries} ${device.tries === 1 ? "try" : "tries"}, ` +
				`last ${ago(device.agoSeconds)}`;
		}
		$("broken-summary").textContent = broken.length ? String(broken.length) : "";
		$("broken").hidden = !broken.length;
	}

	$("broken-clear").addEventListener("click", () => act("bonds", async () => {
		await shell.run("bonds broken clear", { quiet: true });
		await loadBroken();
	}));

	// ------------------------------------- a new device, with a profile in use ---

	// While the Cato keeps its last place for the profile's own devices, no other
	// can connect, so none can pair: then a button opens it to any for two minutes
	// (firmware 0.30.3). At other times any may, and there is no button.
	// After a reset that a restore is to follow, none may until then (0.33.4): that is
	// said on the General and Archive tabs too, with a button to end it.
	let pairing = null; // { link, open, waits, until }
	let pairingTimer = null;
	const waitRows = [...document.querySelectorAll("[data-wait-row]")];

	function drawPairing() {
		const mine = pairing?.link === cato() ? pairing : null;

		clearTimeout(pairingTimer);
		for (const row of waitRows) {
			row.hidden = !mine?.waits;
		}
		$("bonds-pair-row").hidden = !mine || mine.waits;
		$("bonds-may").textContent = mine ? "Up to four devices are connected at once."
			: "New devices may always pair; up to four are connected at once.";
		if (!mine) {
			return;
		}
		if (mine.waits) {
			const left = Math.max(1, Math.ceil((mine.until - performance.now()) / 60_000));

			for (const row of waitRows) {
				row.querySelector("p").textContent = "Waiting for you to restore a backup. Until then your computers, phones and TVs can't connect, " +
					`so that they stay paired. They can in ${left} minute${left === 1 ? "" : "s"} at the latest.`;
			}
			// The Cato says so when it is over; the minutes are counted here.
			pairingTimer = setTimeout(() => (performance.now() > mine.until ? act("bonds", loadPairing) : drawPairing()), 20_000);
			return;
		}
		$("bonds-pair").textContent = mine.open ? "Stop" : "Pair a new device";
		$("bonds-pair-note").textContent = !mine.open
			? "New devices can't connect now: the last place is for the profile in use."
			: "Choose the Cato in the new device's Bluetooth settings." +
				(profileFull() ? " The profile in use is full: the device will not be in it." : "");
		if (mine.open) {
			// The Cato says so when it is over; this is for a link that was away then.
			pairingTimer = setTimeout(() => act("bonds", loadPairing), Math.max(mine.until - performance.now(), 0) + 1500);
		}
	}

	async function loadPairing() {
		const link = cato();
		let now = null;

		try {
			now = parsePairing(await shell.run("bonds pair", { quiet: true, when: () => cato() === link }));
		} catch (err) {
			if (!isMissing(err)) {
				throw err;
			}
		}
		if (cato() === link) {
			pairing = link && now && now.state !== "on"
				? { link, open: now.state === "open", waits: now.state === "waits", until: performance.now() + now.left * 1000 } : null;
			drawPairing();
		}
	}

	for (const row of waitRows) {
		row.querySelector("[data-wait-end]").addEventListener("click", async () => {
			const { link, waits } = pairing ?? {};
			const still = () => Boolean(waits && link === cato() && pairing?.waits);

			if (still() && await ask("Let your devices connect now?\n\nUntil its backup is restored, this Cato doesn't know them. " +
				"One that tries may drop its pairing, and then has to be paired again.",
			{ action: "Let them connect", danger: true, still }) && still()) {
				act("bonds", async () => {
					try {
						await shell.run("bonds pair start", { quiet: true, when: () => cato() === link });
					} finally {
						await loadPairing().catch(() => {});
					}
				});
			}
		});
	}

	$("bonds-pair").addEventListener("click", () => {
		const { link, open } = pairing ?? {};

		if (link && link === cato()) {
			act("bonds", async () => {
				try {
					await shell.run(`bonds pair ${open ? "stop" : "start"}`, { quiet: true, when: () => cato() === link });
				} finally {
					await loadPairing().catch(() => {});
				}
			});
		}
	});

	// ------------------------------------------------------- MyCato keys ---

	async function removeKey(key) {
		const mine = key.id === controlKeyId();
		const warning = mine
			? "\n\nThat is this browser's key. MyCato stays connected for now; the next time it " +
			  "connects, it sets up a new key, by shaking the Cato."
			: "\n\nThat browser sets up a new key the next time it connects, by shaking the Cato.";

		if (!(await ask(`Remove the key of ${key.label || "a MyCato"}?${warning}`,
				{ action: "Remove", danger: true }))) {
			return;
		}
		act("bonds", async () => {
			await shell.run(`control keys remove ${key.index}`);
			await loadKeys();
		});
	}

	async function loadKeys() {
		let state;

		try {
			state = parseControlKeys(await shell.run("control keys", { quiet: true }));
		} catch (err) {
			if (isMissing(err)) {
				// Firmware without the Control channel.
				$("cc-keys").hidden = true;
				return;
			}
			throw err;
		}
		const list = $("cc-keys-list");

		const full = state.used >= state.max;

		$("cc-keys").hidden = false;
		list.replaceChildren();
		for (const key of state.keys) {
			const row = list.insertRow();
			const remove = document.createElement("button");

			row.insertCell().textContent = key.index;
			row.insertCell().textContent = key.label || "MyCato";
			const notes = [];

			if (key.id === controlKeyId()) {
				notes.push("this browser");
			}
			if (full && key.index === state.oldest) {
				notes.push("used least recently: replaced by the next browser set up");
			}
			row.insertCell().textContent = notes.join("; ");
			remove.textContent = "Remove";
			remove.className = "small";
			remove.addEventListener("click", () => removeKey(key));
			row.insertCell().append(remove);
		}
		if (!state.keys.length) {
			list.insertRow().insertCell().textContent = "No MyCato keys.";
		}
		$("cc-keys-summary").textContent = `${state.used} of ${state.max} used`;
	}

	$("bonds-remove-all").addEventListener("click", async () => {
		const link = cato();

		if (await ask("Remove all paired devices, including this one?\n\nYou are " +
			      "disconnected, and each device must forget the Cato in its Bluetooth " +
			      "settings before pairing again.", { action: "Remove all", danger: true })) {
			act("bonds", () => fire("bonds remove all", link));
		}
	});

	// ---------------------------------------------------------------- hid ---

	fill($("hid-rate"), HID_RATE_OPTIONS);

	// "hid peer" chooses the device the next hid commands are about, for
	// everyone using the Cato at once. So that a command or a reading here is
	// never about a device chosen in between (by Tune going through
	// every device, say), everything here that chooses one, or acts on the one
	// chosen, takes its turn. Inside a turn, loadHidNow(), not loadHid().
	//
	// In a helper session (helper.js) the turn is also the other page's: a
	// helper's page has the user's page hold its turns for the length of each
	// of its own (peerGuard), and both pages show whatever device the Cato has
	// chosen (followPeer), rather than each choosing its own back.
	let peerTurn = Promise.resolve();
	let peerGuard = null; // (task) => Promise, in a helper's page
	let followPeer = false;
	const withPeer = (task) => {
		const guard = peerGuard;
		const run = peerTurn.then(() => (guard ? guard(task) : task()));

		peerTurn = run.catch(() => {});
		return run;
	};

	// The device chosen here or on the Pointer tab is the same one: the
	// settings and buttons of both are for it.
	const peerChoice = (id, card) => $(id).addEventListener("change", async () => {
		const chosen = knownBonds.find(({ index }) => index === Number($(id).value));

		if (await act(card, () => withPeer(async () => {
			hidPeer = Number($(id).value);
			choosingPeer = true; // read just below
			noteDevice(knownBonds.find(({ index }) => index === hidPeer));
			choosingPeer = false;
			try {
				await shell.run(`hid peer ${hidPeer}`);
			} finally {
				await loadHidNow().catch(() => {});
			}
		}))) {
			makeRoom(chosen?.address, { note: noteOf(card), card });
		}
	});

	peerChoice("hid-peer", "hid");
	peerChoice("pointer-peer", "pointer");
	peerChoice("pad-peer", "gamepad");

	// Sync: the chosen device takes another's pointer settings and keeps them
	// the same, both ways ("hid pointer sync").
	let pointerSynced = []; // the other devices in its sync group, as last read

	const syncName = (index) => {
		const bond = knownBonds.find((b) => b.index === index);

		return bond ? describeBond(bond) : `paired device ${index}`;
	};
	const syncNames = (indexes) => {
		const names = indexes.map(syncName);

		return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
	};

	$("pointer-sync").addEventListener("change", () => {
		const from = Number($("pointer-sync").value) || null;

		act("pointer", () => withPeer(async () => {
			try {
				if (from) {
					await shell.run(`hid pointer sync ${from}`);
				} else if (pointerSynced.length) {
					await shell.run("hid pointer sync off");
				}
			} finally {
				await loadHidNow().catch(() => {});
			}
		}), from ? `Synced with ${syncName(from)}: a change on either changes both.` : "No longer synced.");
	});

	const hidSwitches = {};
	let knownBonds = []; // as last listed, for the choice of device
	let hidPeer = null; // the number of the device the settings shown are for
	let choosingPeer = false; // it is being chosen
	// Those the tabs' lists offer: the ones in the profile in use.
	const usable = () => knownBonds.filter(({ address }) => inProfile(address));
	// Which of them a list starts on: the one used last (recent.js), whichever tab it was
	// chosen on; before any was, the Pointer tab's, this computer, or the first.
	const recentOf = () => (cato()?.remote ? "helper" : cato()?.device?.id);
	const lastUsed = (bonds) => mostRecent(recentOf(), bonds);
	const firstOf = (bonds) => lastUsed(bonds) ?? bonds.find(({ index }) => index === hidPeer) ?? bonds.find(isMe) ?? bonds[0];
	const firstUsable = () => firstOf(usable());
	const noteDevice = (bond) => noteRecent(recentOf(), bond?.address);
	let pointerSupported = false; // firmware before 0.27.2 has no "hid pointer"
	let joystickSupported = false; // the joystick and game controller, likewise

	for (const [report, label] of HID_REPORTS) {
		const wrapper = document.createElement("label");
		const box = document.createElement("input");

		box.type = "checkbox";
		box.disabled = true;
		box.addEventListener("change", () => act("hid", () => withPeer(async () => {
			try {
				await shell.run(`hid ${box.checked ? "enable" : "disable"} ${report}`);
				// The pointer is enabled on the Pointer tab, not here. Without the
				// Mouse report it stops, and is disabled, so that switching the
				// report on again does not set it going.
				if (report === "mouse" && !box.checked && pointerSupported) {
					await shell.run("hid pointer off");
				}
			} finally {
				await loadHidNow().catch(() => {});
			}
		})));
		wrapper.append(box, ` ${label}`);
		$("hid-reports").append(wrapper);
		hidSwitches[report] = box;
	}

	const POINTER_AXES = ["+x", "-x", "+y", "-y", "+z", "-z"]
		.map((axis) => [axis, `gyro ${axis[1].toUpperCase()}${axis[0] === "-" ? ", reversed" : ""}`]);

	fill($("pointer-axis-x"), POINTER_AXES);
	fill($("pointer-axis-y"), POINTER_AXES);
	// Until fixed axes have been chosen once, they start from the firmware's
	// defaults: never the same one for both directions.
	$("pointer-axis-x").value = "-z";
	$("pointer-axis-y").value = "-x";
	// The Pointer tab: its settings are part of what "hid" reports.
	const pointerSetting = (id, command, card = "pointer") => $(id).addEventListener("change", () => act(card, () => withPeer(async () => {
		try {
			await shell.run(command());
		} finally {
			await loadHidNow().catch(() => {});
		}
	})));

	foldUnder($("pointer-gear"), $("pointer-settings"), SETTINGS_OPEN_KEY);
	foldUnder($("tap-gear"), $("tap-settings"), TAP_SETTINGS_OPEN_KEY);
	foldUnder($("pad-gear"), $("pad-folded"), PAD_SETTINGS_OPEN_KEY);

	/** The Pointer tab's gear is there if there is anything under it. */
	function showGear() {
		$("pointer-gear").hidden = $("pointer-params").hidden && $("panel-params").hidden;
	}

	// The pointer's movement goes in mouse reports: enabling it switches those on too.
	let pointerOn = false; // as last read
	let powering = false; // being switched: a second press meanwhile would switch it back
	const noneToTake = new Set(); // devices for which no other had been tuned, to take over from, by Cato and address

	const deviceKey = (hid) => `${cato()?.device?.id} ${hid.peer?.address}`;

	/** Whether the pointer is still to be used for the first time with the device chosen, as far as can be told. */
	const isFirstUse = (hid) => Boolean(hid.peer && hid.pointer) && !hid.pointer.on && !isTuned(hid.pointer) &&
		(cato()?.remote || !wasUsed(cato()?.device?.id, hid.peer.address));

	/** The steps of Tune that the Cato says are done; null if it does not say: nobody is kept from the pointer then. */
	function stepsDone() {
		return shell.run("start", { quiet: true }).then((lines) => parseStart(lines).done).catch(() => null);
	}

	/** Whether the Cato is to be tuned before the pointer is switched on for the device chosen. */
	async function tuneFirst(hid) {
		if (!isFirstUse(hid)) {
			return false;
		}
		const done = await stepsDone();

		return Boolean(done) && (!done.includes(stepNeeded(hid.pointer)) ||
			noneToTake.has(deviceKey(hid)) || knownBonds.length === 1);
	}

	/**
	 * A device paired after the Cato was tuned has settings made for nobody:
	 * it gets those of another that has them. In a turn of withPeer().
	 *
	 * @returns  that device; null: there is none
	 */
	async function takeTuning(hid) {
		const bonds = parseBonds(await shell.run("bonds", { quiet: true })).bonds.filter(({ index }) => index !== hid.peer.index);
		let from = null;

		try {
			for (const bond of bonds) {
				await shell.run(`hid peer ${bond.index}`, { quiet: true });
				const other = parseHid(await shell.run("hid", { quiet: true }));

				if (other.pointer && isTuned(other.pointer)) {
					from = { bond, pointer: other.pointer };
					break;
				}
				// Tuned for the joystick alone: only the side facing the screen is its own.
				if (other.pointer && other.peer?.own && hid.pointer.joystick?.on) {
					from ??= { bond, pointer: other.pointer };
				}
			}
		} finally {
			await shell.run(`hid peer ${hid.peer.index}`, { quiet: true });
		}
		if (from) {
			await setPointer(from.pointer);
			await shell.run(`hid pointer forward ${from.pointer.forward}`, { quiet: true });
		}
		return from?.bond ?? null;
	}

	/** Sets the chosen device's pointer: see setPointerAll(). */
	async function setPointer({ speedX, speedY, accel = null, deadzone = null, smooth = null, floor = null, ceiling = null }) {
		const run = (command) => shell.run(command, { quiet: true });

		await run(`hid pointer speed ${speedX} ${speedY}`);
		if (accel !== null) {
			await run(`hid pointer accel ${accel}`);
		}
		if (deadzone !== null) {
			await run(`hid pointer deadzone ${deadzone.toFixed(1)}`);
		}
		if (smooth !== null) {
			await run(`hid pointer smooth ${smooth}`);
		}
		if (floor !== null && ceiling !== null) {
			await run("hid pointer ceiling 0");
			await run(`hid pointer floor ${floor}`);
			await run(`hid pointer ceiling ${ceiling}`);
		}
	}

	$("pointer-power").addEventListener("click", async () => {
		if (powering) {
			return;
		}
		powering = true;
		const link = cato();
		const said = [];

		await act("pointer", () => withPeer(async () => {
			// The firmware turns the game controller off as the pointer goes on.
			try {
				if (pointerOn) {
					await shell.run("hid pointer off");
					return;
				}
				// As the board has it now, which another MyCato may have changed.
				const hid = await readHid();

				if (await tuneFirst(hid)) {
					return; // Tune shows in this button's place now
				}
				if (isFirstUse(hid) && await stepsDone()) {
					const from = await takeTuning(hid);

					if (!from) {
						noneToTake.add(deviceKey(hid));
						return;
					}
					said.push(`Pointer on, set as for ${describeBond(from)}. To set it for this device's own screen, ` +
						"tune it again: the button is at the end of this tab.");
				}
				if (!hid.enabled.includes("mouse")) {
					await shell.run("hid enable mouse");
				}
				await shell.run("hid pointer on");
				if (hid.enabled.includes("gamepad")) {
					said.push(`${said.length ? "" : "Pointer on. "}The game controller is now off for this device: ` +
						"only one of them can be on.");
				}
			} finally {
				await loadHidNow().catch(() => {});
			}
		})).then((ok) => ok && said.length && cato() === link && message("pointer", said.join(" ")));
		powering = false;
	});

	const pointerSpeed = () => `hid pointer speed ${$("pointer-speed-x").value} ${$("pointer-speed-y").value}`;

	pointerSetting("pointer-speed-x", pointerSpeed);
	pointerSetting("pointer-speed-y", pointerSpeed);
	pointerSetting("pointer-accel", () => `hid pointer accel ${$("pointer-accel").value}`);
	pointerSetting("pointer-smooth", () => `hid pointer smooth ${Math.min(10, Math.max(0, Math.round(Number($("pointer-smooth").value) || 0)))}`);
	pointerSetting("pointer-floor", () => `hid pointer floor ${Math.round(Number($("pointer-floor").value) || 0)}`);
	pointerSetting("pointer-ceiling", () => `hid pointer ceiling ${Math.round(Number($("pointer-ceiling").value) || 0)}`);
	// In tenths.
	pointerSetting("pointer-deadzone", () => `hid pointer deadzone ${Math.round(Number($("pointer-deadzone").value) * 10) / 10}`);
	// Below DEADZONE_DRIFT, the gyroscope's drift gets past the dead zone by itself.
	$("pointer-deadzone").addEventListener("input", deadzoneWarning);
	const manualAxes = () => `hid pointer axes ${$("pointer-axis-x").value} ${$("pointer-axis-y").value}`;

	pointerSetting("pointer-mode", () => ($("pointer-mode").value === "auto" ? "hid pointer axes auto" : manualAxes()));

	pointerSetting("pointer-axis-x", manualAxes);
	pointerSetting("pointer-axis-y", manualAxes);

	// The joystick: the pointer by tilt, and the game controller's stick.
	const clampWhole = (id, min, max) => Math.min(max, Math.max(min, Math.round(Number($(id).value) || min)));

	pointerSetting("pointer-movement", () => `hid pointer mode ${$("pointer-movement").value === "joystick" ? "joystick" : "turn"}`);
	pointerSetting("joy-deadzone", () => `hid pointer joystick deadzone ${Math.min(20, Math.max(0, Math.round(Number($("joy-deadzone").value) * 10) / 10))}`);
	pointerSetting("joy-speed", () => `hid pointer joystick speed ${clampWhole("joy-speed", 1, 200)}`);
	pointerSetting("joy-accel", () => `hid pointer joystick accel ${clampWhole("joy-accel", 0, 60)}`);
	$("joy-center").addEventListener("click", () => act("pointer", () => shell.run("hid pointer center"),
		"Centred: where your head is now is the middle."));

	// The Game controller tab: its stick goes by the joystick's tilt and dead zone.
	pointerSetting("pad-range", () => `hid pointer joystick range ${clampWhole("pad-range", 3, 60)}`, "gamepad");
	pointerSetting("pad-deadzone", () => `hid pointer joystick deadzone ${Math.min(20, Math.max(0, Math.round(Number($("pad-deadzone").value) * 10) / 10))}`, "gamepad");
	$("pad-center").addEventListener("click", () => act("gamepad", () => shell.run("hid pointer center"),
		"Centred: where your head is now is the middle."));

	let padOn = false; // as last read

	// The game controller's buttons (firmware 0.21.1, "pad"): what presses each,
	// for the device chosen above. A row for each, made once; the picture
	// (padview.js) finds a row when its button is clicked.
	const padSelects = PAD_BUTTON_NAMES.map((name, i) => {
		const row = document.createElement("div");
		const label = document.createElement("label");
		const number = document.createElement("span");
		const select = document.createElement("select");

		row.className = "row";
		number.className = "pad-num";
		number.textContent = String(i + 1);
		label.htmlFor = select.id = `pad-button-${i + 1}`;
		label.append(number, ` ${name}`);
		select.disabled = true;
		select.add(new Option("Nothing", "none"));
		for (const [group, list] of PAD_TRIGGERS) {
			const optgroup = document.createElement("optgroup");

			optgroup.label = group;
			for (const [id, text] of list) {
				optgroup.append(new Option(text, id));
			}
			select.add(optgroup);
		}
		row.append(label, select);
		$("pad-buttons").append(row);
		select.addEventListener("focus", () => padChosen(i + 1, false));
		select.addEventListener("change", () => setPadButton(i + 1, select.value));
		return select;
	});
	let padBond = null; // the device the rows are for, by bond number, as last read
	let padLayouts = false; // the firmware has them ("pad", 0.21.1)

	/** Marks a button's row, and the button in the picture; scrolls the row into view if asked. */
	function padChosen(number, scroll) {
		padSelects.forEach((select, i) => select.parentElement.classList.toggle("chosen", i + 1 === number));
		window.dispatchEvent(new CustomEvent("pad-chosen", { detail: number }));
		if (scroll) {
			const select = padSelects[number - 1];

			select.parentElement.scrollIntoView({ block: "center", behavior: "smooth" });
			select.focus({ preventScroll: true });
		}
	}

	window.addEventListener("pad-picked", ({ detail }) => {
		if ($("pad-folded").hidden && !$("pad-gear").hidden) {
			$("pad-gear").click(); // its row is under the gear
		}
		padChosen(detail, true);
	});

	async function setPadButton(number, trigger) {
		if (padBond === null) {
			return;
		}
		let freed = [];

		const ok = await act("gamepad", async () => {
			try {
				const lines = await shell.run(`pad button ${padBond} ${number} ${trigger}`);

				freed = lines.map((line) => /^Button (\d+): none/.exec(line)?.[1]).filter(Boolean);
			} finally {
				await loadPad().catch(() => {});
			}
		}, "");
		if (ok) {
			const what = padTriggerLabel(trigger);

			message("gamepad", trigger === "none"
				? `Button ${number}: nothing presses it now.`
				: `Button ${number}: ${what} presses it now.${freed.length
					? ` Button${freed.length > 1 ? "s" : ""} ${freed.join(", ")} no longer: ${what} presses one button.` : ""}`);
		}
	}

	$("pad-standard").addEventListener("click", () => {
		if (padBond !== null) {
			act("gamepad", async () => {
				try {
					await shell.run(`pad standard ${padBond}`);
				} finally {
					await loadPad().catch(() => {});
				}
			}, "Standard buttons again.");
		}
	});

	/** The chosen device's buttons as the Cato has them; the rows hidden for firmware without them. */
	async function loadPad() {
		let devices;

		try {
			devices = parsePad(await shell.run("pad", { quiet: true }));
		} catch (err) {
			if (!isMissing(err)) {
				throw err;
			}
			devices = null; // before firmware 0.21.1
		}
		const bond = hidPeer || firstUsable()?.index || null;
		const device = devices?.find((d) => d.index === bond) ?? null;

		padLayouts = Boolean(devices);
		$("pad-buttons-group").hidden = $("pad-gear").hidden = !device;
		padBond = device ? device.index : null;
		if (!device) {
			return;
		}
		device.buttons.forEach((trigger, i) => {
			padSelects[i].value = trigger;
			if (padSelects[i].value !== trigger) {
				// A trigger this page does not know (newer firmware): shown by its name.
				padSelects[i].add(new Option(trigger, trigger));
				padSelects[i].value = trigger;
			}
		});
		$("pad-standard-note").textContent = device.standard ? "These are the standard buttons." : "";
		window.dispatchEvent(new CustomEvent("pad-layout", {
			detail: device.buttons.map((trigger, i) => `Button ${i + 1}, ${PAD_BUTTON_NAMES[i]}: ${padTriggerLabel(trigger)}`),
		}));
	}
	// The firmware turns the pointer off as the game controller goes on (0.20.3),
	// and a connected device is told, on which it may reconnect (0.31.2).
	$("pad-power").addEventListener("click", () => {
		const off = !padOn && pointerOn;
		let again = false;

		return act("gamepad", () => withPeer(async () => {
			try {
				again = /may reconnect in a moment/.test(await shell.run(`hid ${padOn ? "disable" : "enable"} gamepad`));
			} finally {
				await loadHidNow().catch(() => {});
			}
		}), () => [
			off ? "Game controller on. The pointer is now off for this device: only one of them can be on." : "",
			again ? "The device may disconnect for a moment and come back, to learn of the change." : "",
		].filter(Boolean).join(" "));
	});

	// Mouse, keyboard and sensor settings are kept for each paired device. The
	// board is told which one the commands are about ("hid peer"); to begin
	// with that is this device, the one the app is connected from.
	async function readHid() {
		try {
			return parseHid(await shell.run("hid"));
		} catch (err) {
			// With several devices paired the board wants one chosen first.
			if (!(err instanceof ShellError) || !/hid peer/.test(err.message)) {
				throw err;
			}
			await shell.run(`hid peer ${(firstUsable() || knownBonds.find(isMe) ||
						     knownBonds[0] || { index: 1 }).index}`);
			return parseHid(await shell.run("hid"));
		}
	}

	/**
	 * Runs task() for each paired device in turn, chosen with "hid peer" (once,
	 * for none paired), then chooses again the device the tabs were showing.
	 * Returns [{ bond, value }], bond null for none paired.
	 */
	function eachPeer(task) {
		return withPeer(() => eachPeerNow(task));
	}

	async function eachPeerNow(task) {
		const bonds = parseBonds(await shell.run("bonds", { quiet: true })).bonds;
		const results = [];

		try {
			if (!bonds.length) {
				results.push({ bond: null, value: await task() });
			}
			for (const bond of bonds) {
				await shell.run(`hid peer ${bond.index}`, { quiet: true });
				results.push({ bond, value: await task() });
			}
		} finally {
			const back = bonds.find((bond) => bond.index === hidPeer) || bonds.find(isMe);

			if (back) {
				await shell.run(`hid peer ${back.index}`, { quiet: true }).catch(() => {});
			}
			await loadHidNow().catch(() => {});
		}
		return results;
	}

	/**
	 * Whether the Cato snoozes, for the Sleep button: undefined on firmware
	 * without Snooze. "sleep" alone says (firmware 0.18.2), whatever is
	 * paired; before, only "hid", which fails until a paired device is chosen
	 * (none paired, or several and none chosen). Snooze is there all the same
	 * then: only firmware that does not know "hid" at all, or answers it
	 * without a snooze line, has none.
	 */
	async function loadSnooze() {
		const sleep = await shell.run("sleep", { quiet: true }).catch(() => []);
		const said = sleep.map((line) => /^snooze (on|off)$/.exec(line)).find(Boolean);

		if (said) {
			// From firmware 0.28.1 it says how many steps end a nap, and that it takes a number.
			onSnooze(said[1] === "on", sleep.some((line) => /^nap until carried \d+ steps \(/.test(line)));
			return;
		}
		try {
			onSnooze(parseHid(await shell.run("hid", { quiet: true })).snooze);
		} catch (err) {
			if (!(err instanceof ShellError) || isMissing(err)) {
				throw err;
			}
			onSnooze(false); // there, but not known: not snoozing, as it starts
		}
	}

	/** The HID and Pointer tabs as the Cato has them now, in a turn of its own. */
	function loadHid() {
		return withPeer(loadHidNow);
	}

	async function loadHidNow() {
		let hid = await readHid();

		if (hid.peer) {
			const may = (index) => usable().some((bond) => bond.index === index);
			// Someone else may have chosen another device since (in a helper
			// session, the other page: then followed). One that is not in the
			// profile in use gives way to one that is.
			const wanted = followPeer && may(hid.peer.index) ? hid.peer.index : lastUsed(usable())?.index ?? (may(hidPeer) ? hidPeer
				: usable().find(isMe)?.index ?? (may(hid.peer.index) ? hid.peer.index : usable()[0]?.index));

			if (wanted && wanted !== hid.peer.index) {
				await shell.run(`hid peer ${wanted}`);
				hid = parseHid(await shell.run("hid"));
			}
			hidPeer = hid.peer.index;
		}

		if (tapDevice()?.index !== tapShown) {
			drawTapper(); // it goes with this one
		}
		for (const [id, row] of [["hid-peer", "hid-peer-row"], ["pointer-peer", "pointer-peer-row"], ["pad-peer", "pad-peer-row"]]) {
			const select = $(id);

			$(row).hidden = !hid.peer;
			fillDevices(select, hid.peer ? usable() : []);
			if (hid.peer) {
				select.value = String(hid.peer.index);
			}
		}

		{
			const select = $("pointer-sync");
			const follows = hid.pointer?.sync ?? null;
			// One it is synced with stays, in the profile or not: else it could not be let go.
			const others = hid.peer ? knownBonds.filter((bond) => bond.index !== hid.peer.index && (inProfile(bond.address) ||
				bond.index === follows || hid.pointer?.syncedWith?.includes(bond.index))) : [];
			const warning = $("pointer-sync-warning");

			// Whom this device follows, should the rest of its group not have come through.
			pointerSynced = hid.pointer?.syncedWith ?? (follows ? [follows] : []);
			$("pointer-sync-row").hidden = !hid.pointer || hid.pointer.sync === undefined || !others.length;
			fillDevices(select, others, new Option("None", ""));
			select.value = String(follows ?? pointerSynced[0] ?? "");
			warning.hidden = $("pointer-sync-row").hidden || !pointerSynced.length;
			warning.textContent = pointerSynced.length
				? `Synced: changes here also change ${syncNames(pointerSynced)}'s pointer settings.`
				: "";
		}

		const rate = String(hid.rate);
		const first = await tuneFirst(hid);

		if (hid.pointer?.on && hid.peer && !cato()?.remote) {
			noteUsed(cato()?.device?.id, hid.peer.address);
		}
		$("pointer-side").classList.toggle("first", first);
		$("pointer-tune-first").hidden = $("pointer-first").hidden = !first;
		$("pointer-power").hidden = !hid.pointer || first;
		$("pointer-first-joystick").hidden = !hid.pointer?.joystick?.on;
		$("pointer-again").hidden = !hid.pointer || first;
		pointerSupported = Boolean(hid.pointer);
		joystickSupported = Boolean(hid.pointer?.joystick);
		// Shown, and set, on the orientation viewer.
		onForward(hid.pointer ? hid.pointer.forward : null);
		$("hid-pointer").hidden = $("pointer-params").hidden = !hid.pointer;
		showGear();
		// The Game controller tab goes by the pointer's joystick.
		$("pad-settings").hidden = !hid.pointer?.joystick;
		$("pad-none").hidden = Boolean(hid.pointer?.joystick);
		$("pad-none").textContent = TOO_OLD;
		if (hid.pointer?.joystick) {
			// Not awaited with the rest: the buttons fill in when the Cato answers.
			loadPad().catch(() => {});
		} else {
			$("pad-buttons-group").hidden = $("pad-gear").hidden = true;
		}
		$("pointer-none").hidden = Boolean(hid.pointer);
		$("pointer-none").textContent = TOO_OLD;
		pointerOn = Boolean(hid.pointer?.on) && hid.enabled.includes("mouse");
		$("pointer-power").setAttribute("aria-pressed", String(pointerOn));
		$("pointer-power-label").textContent = pointerOn ? "Disable pointer" : "Enable pointer";
		if (hid.pointer) {
			$("pointer-speed-x").value = hid.pointer.speedX;
			$("pointer-speed-y").value = hid.pointer.speedY;
			$("pointer-accel").value = hid.pointer.accel;
			$("pointer-deadzone").value = hid.pointer.deadzone;
			deadzoneWarning();
			$("pointer-smooth-row").hidden = hid.pointer.smooth === undefined;
			if (hid.pointer.smooth !== undefined) {
				$("pointer-smooth").value = hid.pointer.smooth;
			}
			$("pointer-limits").hidden = hid.pointer.floor === undefined;
			if (hid.pointer.floor !== undefined) {
				$("pointer-floor").value = hid.pointer.floor;
				$("pointer-ceiling").value = hid.pointer.ceiling;
				$("pointer-floor").dataset.board = hid.pointer.floor;
			}
			// The joystick and game controller.
			const joy = hid.pointer.joystick;
			const joystick = Boolean(joy?.on);

			padOn = hid.enabled.includes("gamepad");
			$("pointer-movement-row").hidden = !joy;
			$("pointer-movement").value = joystick ? "joystick" : "turn";
			for (const el of document.querySelectorAll("#pointer-side .pointer-turn:not(#pointer-deadzone-warning)")) {
				el.hidden = joystick || (el.id === "pointer-smooth-row" && hid.pointer.smooth === undefined);
			}
			if (joystick) {
				$("pointer-deadzone-warning").hidden = true;
			} else {
				deadzoneWarning();
			}
			for (const el of document.querySelectorAll("#pointer-side .pointer-joy")) {
				el.hidden = !joy || !joystick;
			}
			for (const el of document.querySelectorAll("#pad-settings .pad-on")) {
				el.hidden = !padOn;
			}
			$("pad-power").setAttribute("aria-pressed", String(padOn));
			$("pad-power-label").textContent = padOn ? "Disable game controller" : "Enable game controller";
			if (joy) {
				$("joy-deadzone").value = joy.deadzone;
				$("pad-deadzone").value = joy.deadzone;
				$("joy-speed").value = joy.speed;
				$("joy-accel").value = joy.accel;
				$("pad-range").value = joy.range;
			}
			$("pointer-mode").value = hid.pointer.auto ? "auto" : "manual";
			$("pointer-manual").hidden = hid.pointer.auto;
			if (!hid.pointer.auto) {
				$("pointer-axis-x").value = hid.pointer.axisX;
				$("pointer-axis-y").value = hid.pointer.axisY;
			}
		}

		for (const [report, box] of Object.entries(hidSwitches)) {
			box.checked = hid.enabled.includes(report);
		}
		// The game controller goes by the pointer's joystick.
		hidSwitches.gamepad.parentElement.hidden = !hid.pointer?.joystick;
		if (![...$("hid-rate").options].some((option) => option.value === rate)) {
			$("hid-rate").add(new Option(`${rate} Hz`, rate));
		}
		$("hid-rate").value = rate;
		$("hid-hosts").textContent = hid.listening.length
			? `${hid.hosts} connected, in use`
			: "No computer is using it yet";
	}

	// When this computer is one of the board's HID hosts, what the board types
	// and clicks comes straight back to this page: a typed space or Enter
	// presses whichever button has focus, and a mouse click lands on the button
	// under the pointer. Left alone, that button would run its command again,
	// and again. So focus is taken off the button first, and clicks are ignored
	// while a command runs and for a moment after it.
	const HID_ECHO_MS = 500;
	let hidBusy = false;
	let hidQuietUntil = 0;

	const hidAction = (id, command) => $(id).addEventListener("click", async () => {
		if (hidBusy || performance.now() < hidQuietUntil) {
			return;
		}
		hidBusy = true;
		document.activeElement?.blur();
		try {
			await act("hid", () => {
				const text = typeof command === "function" ? command() : command;

				return withPeer(() => shell.run(text, { timeout: 10000 }));
			});
		} finally {
			hidBusy = false;
			hidQuietUntil = performance.now() + HID_ECHO_MS;
		}
	});

	hidAction("hid-move", () => `hid mouse move ${$("hid-dx").value || 0} ${$("hid-dy").value || 0}`);
	hidAction("hid-click-left", "hid mouse click left");
	hidAction("hid-click-right", "hid mouse click right");
	hidAction("hid-scroll-up", "hid mouse scroll 3");
	hidAction("hid-scroll-down", "hid mouse scroll -3");
	hidAction("hid-key-send", () => {
		const key = cleanAscii($("hid-key").value);

		if (!key || /\s/.test(key)) {
			throw new Error("Enter one key, such as enter or ctrl+c");
		}
		quote(key);
		return `hid key ${key}`;
	});
	hidAction("hid-type", () => {
		const text = cleanAscii($("hid-text").value);

		if (!text) {
			throw new Error("Enter some text");
		}
		// Typing takes about 30 ms a character.
		return `hid type ${quote(text)}`;
	});

	$("hid-rate").addEventListener("change", () => act("hid", () => withPeer(async () => {
		try {
			await shell.run(`hid rate ${$("hid-rate").value}`);
		} finally {
			await loadHidNow().catch(() => {});
		}
	})));

	// ------------------------------------------------- pointer: buttons ---
	//
	// Tapper's mouse actions, one button each ("tap panel", firmware 0.11.1),
	// for the device chosen on the HID tab. The board waits out the guard,
	// then acts at the pointer's first idle, wherever the pointer then is:
	// perhaps on these buttons, when this computer is the one it acts for. So
	// once the guard is over, clicks here are ignored until the board says the
	// action is done, and for a moment after.

	const PANEL_POLL_MS = 1000; // while an action is pending, besides the board's word
	const PANEL_ECHO_MS = 600;
	const panelKeys = [...document.querySelectorAll("#mouse-panel .mouse-key")];
	let leftHanded = false; // as last read: the primary button is the right one

	// Buttons by role, not side: which side is primary depends on the hand.
	const buttonRole = (side) => (side === "middle" ? "Middle"
		: (side === "left") !== leftHanded ? "Primary" : "Secondary");
	/** "click:left" to "Primary click", by the hand. */
	function panelName(action) {
		const [kind, side = "middle"] = action.split(":");
		const role = buttonRole(side);

		return kind === "wheel" ? "Wheel" : kind === "hold" ? `Hold ${role.toLowerCase()} down`
			: kind === "double" ? `${role} double-click` : `${role} click`;
	}

	/**
	 * A key's icon: a mouse seen from above, the button it works filled in
	 * (left, right, or the wheel for the middle), and under it the action:
	 * one dot a click, two a double-click, an arrow down a hold, arrows up and
	 * down the wheel.
	 */
	function mouseIcon(action) {
		const [kind, side = "middle"] = action.split(":");
		const button = {
			left: '<path d="M12 2.5A6 6 0 0 0 6 8.5V10h6z" fill="currentColor" stroke="none"/>',
			right: '<path d="M12 2.5A6 6 0 0 1 18 8.5V10h-6z" fill="currentColor" stroke="none"/>',
			middle: '<rect x="10.6" y="4" width="2.8" height="4.6" rx="1.4" fill="currentColor" stroke="none"/>',
		}[side];
		const mark = {
			click: '<circle cx="12" cy="15.6" r="1.7" fill="currentColor" stroke="none"/>',
			double: '<circle cx="9.6" cy="15.6" r="1.6" fill="currentColor" stroke="none"/>' +
				'<circle cx="14.4" cy="15.6" r="1.6" fill="currentColor" stroke="none"/>',
			hold: '<path d="M12 12.4v6M9.6 16.2l2.4 2.4 2.4-2.4"/>',
			wheel: '<path d="M9.8 14.4l2.2-2.2 2.2 2.2M9.8 17l2.2 2.2 2.2-2.2"/>',
		}[kind];

		return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" ' +
			'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
			'<rect x="6" y="2.5" width="12" height="19" rx="6"/><path d="M6 10h12M12 2.5V10"/>' +
			button + mark + "</svg>";
	}

	for (const key of panelKeys) {
		key.innerHTML = mouseIcon(key.dataset.action.replace(" ", ":"));
	}

	// The keys' and groups' names, by the hand.
	function panelNames() {
		for (const key of panelKeys) {
			const name = panelName(key.dataset.action.replace(" ", ":"));

			key.setAttribute("aria-label", name);
			key.dataset.tip = name;
		}
		for (const group of document.querySelectorAll("#mouse-panel [data-side]")) {
			const side = group.dataset.side;

			group.setAttribute("aria-label", side === "middle" ? "Middle button"
				: `${buttonRole(side)} button, on the ${side}`);
		}
	}

	panelNames();
	// Modifier keys for the next action: each toggles on and off, and the ones
	// on are held through the action and turned off when it is done (a locked
	// button's: when it is unlocked). Each keycap's left half is the left-hand key (bits 0-3), its right half
	// the right-hand one (bits 4-7).
	const panelMods = [...document.querySelectorAll("#mouse-panel .mod-half")];
	const modName = (bit) => `${bit >= 4 ? "Right" : "Left"} ${MODIFIER_NAMES[bit % 4]}`;

	// On a Mac, as its keyboards mark them: four fit in a row.
	const MAC_SYMBOLS = ["⌃", "⇧", "⌥", "⌘"];

	for (const cap of document.querySelectorAll("#mouse-panel .keycap.mod")) {
		const key = Number(cap.dataset.key);

		cap.querySelector(".mod-label").textContent = IS_MAC ? MAC_SYMBOLS[key] : MODIFIER_NAMES[key];
	}
	for (const half of panelMods) {
		half.setAttribute("aria-label", modName(Number(half.dataset.bit)));
		half.dataset.tip = modName(Number(half.dataset.bit));
	}
	const chosenMods = () => panelMods.reduce((bits, half) =>
		bits | (half.getAttribute("aria-pressed") === "true" ? 1 << Number(half.dataset.bit) : 0), 0);
	const modsText = (bits) => [0, 4, 1, 5, 2, 6, 3, 7].filter((bit) => bits & (1 << bit))
		.map((bit) => `${modName(bit)} + `).join("");
	// "click left", as the command takes it, to "click:left", as "tap panel" lists it.
	const panelAction = (key) => key.dataset.action.replace(" ", ":");
	let panel = null; // as last read
	// With Focus, a press waits here instead of a guard: { action, command, modifiers }.
	let panelAwait = null;
	// A locked button (see lockNext()): { action, command, modifiers }.
	const LOCK_ZONE = 0.2;
	let panelLock = null;
	let pointerInside = true; // in this window, as its mouse events say
	let panelSent = null; // { action, guardEnds }: pressed here, not done yet
	let panelQuietUntil = 0;
	let panelPoll = null;

	function panelShow() {
		// Pressed here with Focus, not sent yet: waiting for the pointer to leave this window.
		const pending = panelAwait ? { ...panelAwait, phase: "waiting" } : panel?.pending || null;
		const name = pending ? modsText(pending.modifiers) + panelName(pending.action) : "";
		const guarding = panelSent && performance.now() < panelSent.guardEnds;

		for (const key of panelKeys) {
			const mine = Boolean(pending) && panelAction(key) === pending.action;
			const locked = panelLock?.action === panelAction(key);

			key.classList.toggle("pending", mine && pending.phase === "waiting");
			key.classList.toggle("acting", mine && pending.phase === "acting");
			key.classList.toggle("locked", locked);
			key.setAttribute("aria-pressed", String(locked));
		}
		const lockName = panelLock ? modsText(panelLock.modifiers) + panelName(panelLock.action) : "";

		$("mouse-status").textContent = panelLock && !pending
			? `Locked: ${lockName}, each time the pointer rests outside this window. Press it again to unlock.`
			: panelAwait
			? `${name}: move out of this window to where it should act, and keep still.`
			: !pending
			? "Press a button, then point where it should act and keep still."
			: pending.phase === "acting"
				? (pending.action.startsWith("hold") ? `${name}: move to drag, keep still to let go.`
					: pending.action === "wheel" ? "Wheel: move up or down to scroll, keep still to stop."
						: `${name}…`)
				: guarding ? `${name}: move to where it should act.` : `${name}: keep still to act.`;
	}

	function panelPolling() {
		const wanted = connected && Boolean(panel?.pending);

		if (wanted && !panelPoll) {
			panelPoll = setInterval(() => {
				if (connected) {
					loadPanel().catch(() => {});
				} else {
					clearInterval(panelPoll);
					panelPoll = null;
				}
			}, PANEL_POLL_MS);
		} else if (!wanted && panelPoll) {
			clearInterval(panelPoll);
			panelPoll = null;
		}
	}

	async function loadPanel() {
		let read;

		try {
			read = parsePanel(await shell.run("tap panel", { quiet: true }));
		} catch (err) {
			if (isMissing(err)) {
				// Firmware from before the buttons.
				$("mouse-panel").hidden = $("panel-params").hidden = true;
				showGear();
				panel = null;
				panelPolling();
				return;
			}
			throw err;
		}
		panel = read;
		$("mouse-panel").hidden = $("panel-params").hidden = false;
		showGear();
		let done = false;

		if (panelSent && (!read.pending || read.pending.action !== panelSent.action)) {
			// Done, or replaced from elsewhere: its click may still be on its way here.
			panelQuietUntil = performance.now() + PANEL_ECHO_MS;
			panelSent = null;
			done = !read.pending;
		}
		for (const [id, value] of [["panel-guard", read.guardMs], ["panel-idle", read.idleMs]]) {
			if (document.activeElement !== $(id)) {
				$(id).value = value;
			}
		}
		$("panel-focus").checked = read.focus;
		if (!read.focus) {
			panelAwait = null;
		}
		$("panel-hand").value = read.leftHanded ? "left" : "right";
		if (leftHanded !== read.leftHanded) {
			leftHanded = read.leftHanded;
			panelNames();
		}
		panelShow();
		panelPolling();
		if (done && !panelLock) {
			modsOff();
		}
		if (done) {
			// A locked button's next turn: after the pointer next moves and rests.
			lockNext(true);
		}
	}

	// The device the buttons act for: as for the HID tab's buttons.
	const panelBond = () => hidPeer || firstUsable()?.index;

	// Clicks here are the action's own (see above): once the guard is over, until done.
	const panelIgnoring = () => {
		const now = performance.now();

		return !panel || now < panelQuietUntil || panel.pending?.phase === "acting" ||
			Boolean(panelSent && now >= panelSent.guardEnds);
	};

	const modsOff = () => panelMods.forEach((half) => half.setAttribute("aria-pressed", "false"));

	for (const cap of panelMods) {
		cap.addEventListener("click", () => {
			if (panelIgnoring()) {
				return;
			}
			cap.setAttribute("aria-pressed", String(cap.getAttribute("aria-pressed") !== "true"));
			// Changed while an action waits: for that action.
			const modifiers = chosenMods();

			if (panelLock) {
				panelLock.modifiers = modifiers;
				panelShow();
			} else if (panelAwait) {
				panelAwait.modifiers = modifiers;
				panelShow();
			} else if (panelSent && panel?.pending?.phase === "waiting") {
				const key = panelKeys.find((k) => panelAction(k) === panelSent.action);

				if (key) {
					// Sent again, so its guard starts again: the pointer is still here.
					panelSend(key.dataset.action, panelSent.action, modifiers);
				}
			}
		});
	}

	/*
	 * Tells the board: an action, or none to cancel. noguard: straight to the
	 * idle, the pointer having left this window. moved: the idle after the
	 * pointer next moves (a locked button's next turn).
	 */
	function panelSend(command, action, modifiers, noguard = false, moved = false) {
		return act("pointer", async () => {
			const bond = panelBond();

			if (!bond) {
				throw new Error("Pair a device first: choose the Cato in its Bluetooth settings.");
			}
			await shell.run(`tap panel do ${bond} ${command}` +
					(modifiers ? ` mods ${hex2(modifiers)}` : "") + (noguard ? " noguard" : "") +
					(moved ? " moved" : ""));
			const guardMs = noguard ? 0 : panel.guardMs;

			panelSent = action ? { action, guardEnds: performance.now() + guardMs } : null;
			panel.pending = action ? { action, modifiers, phase: "waiting" } : null;
			panelShow();
			panelPolling();
			if (panelSent && guardMs) {
				// From "move" to "keep still" when the guard ends.
				setTimeout(panelShow, guardMs + 50);
			}
		}, "", { waits: false }); // the button lights while it waits, and pressing it again calls it off
	}

	/*
	 * Locked: a button chosen in its bottom LOCK_ZONE (invisible) stays lit,
	 * muted, and its action is done again each time it is done, for as long as
	 * the pointer is out of this window: it goes once the pointer leaves, and
	 * then each next time the pointer moves and rests. Back in this window,
	 * the turn waiting is called off, so that it cannot land here. Pressing
	 * any mouse button unlocks it (the locked one: only that).
	 */
	function lockNext(moved) {
		if (!panelLock || !connected || !panel || panel.pending || pointerInside) {
			return;
		}
		panelSend(panelLock.command, panelLock.action, panelLock.modifiers, true, moved);
	}

	for (const key of panelKeys) {
		key.addEventListener("click", (event) => {
			const action = panelAction(key);
			const box = key.getBoundingClientRect();
			// A click from the keyboard has no place: not the lock zone.
			const lockZone = event.clientY > 0 && event.clientY >= box.bottom - box.height * LOCK_ZONE;

			if (panelIgnoring()) {
				return;
			}
			if (panelLock) {
				const was = panelLock;

				panelLock = null;
				if (panel.pending && panelSent) {
					panelSend("none", null, 0);
				}
				if (was.action === action) {
					modsOff();
					panelShow();
					return;
				}
			}
			// The lit one again cancels it.
			if (panelAwait?.action === action) {
				panelAwait = null;
				panelShow();
				return;
			}
			if (!panelAwait && panel.pending?.action === action) {
				panelSend("none", null, 0);
				return;
			}
			// The ones on now: they stay lit until the action is done.
			const modifiers = chosenMods();

			if (lockZone) {
				panelAwait = null;
				panelLock = { action, command: key.dataset.action, modifiers };
				panelShow();
				return;
			}
			if (panel.focus) {
				// Sent once the pointer leaves this window, for the window it goes to.
				panelAwait = { action, command: key.dataset.action, modifiers };
				panelShow();
				return;
			}
			panelSend(key.dataset.action, action, modifiers);
		});
	}

	// The pointer leaving this window: a press waiting for it, or a lock, goes to the board.
	document.addEventListener("mouseout", (event) => {
		if (event.relatedTarget) {
			return;
		}
		pointerInside = false;
		if (panelAwait) {
			const { command, action, modifiers } = panelAwait;

			panelAwait = null;
			if (connected && panel) {
				panelSend(command, action, modifiers, true);
			} else {
				panelShow();
			}
			return;
		}
		lockNext(false);
	});

	// Back in this window: a locked button's turn waiting is called off.
	document.addEventListener("mouseover", (event) => {
		if (event.relatedTarget || pointerInside) {
			return;
		}
		pointerInside = true;
		if (panelLock && panelSent && panel?.pending?.phase === "waiting") {
			panelSend("none", null, 0);
		}
	});

	/*
	 * Dwell: the pointer resting on a control of this tab for the idle time
	 * works it, as a click would: a button or tick box is pressed, a number box
	 * takes the typing, a list opens (a menu of its own: a page cannot open a
	 * browser's list without a click), and an item of that menu is chosen.
	 * Resting means moving less than DWELL_SLOP_PX; a control worked so is not
	 * worked again until the pointer has left it. On or off for this browser
	 * (Dwell, beside Hand).
	 */
	const DWELL_SLOP_PX = 6;
	const DWELL_KEY = "cato-pointer-dwell";
	let dwell = null; // { el, x, y, timer }
	let dwellOn = true;

	try {
		dwellOn = localStorage.getItem(DWELL_KEY) !== "off";
	} catch {
		// Storage refused: on.
	}
	$("panel-dwell").checked = dwellOn;
	$("panel-dwell").addEventListener("change", () => {
		dwellOn = $("panel-dwell").checked;
		dwellStop();
		try {
			localStorage.setItem(DWELL_KEY, dwellOn ? "on" : "off");
		} catch {
			// Until reload only.
		}
	});

	function dwellStop() {
		if (dwell) {
			clearTimeout(dwell.timer);
			dwell.el.classList.remove("dwelling");
			dwell = null;
		}
	}

	const dwellActions = new Map(); // control: (x, y) => works it

	/*
	 * Where the pointer last moved to. When the page changes under a pointer
	 * at rest, the browser says it entered whatever is now under it: that is
	 * no dwell, only one the pointer moved into is.
	 */
	const pointerAt = { x: NaN, y: NaN };

	document.addEventListener("pointermove", (event) => {
		pointerAt.x = event.clientX;
		pointerAt.y = event.clientY;
	}, { capture: true });
	const atRest = (event) => event.clientX === pointerAt.x && event.clientY === pointerAt.y;

	function dwellStart(el, x, y) {
		dwellStop();
		if (!dwellOn || el.disabled || el.dataset.dwelt || el.closest("[inert]")) {
			return;
		}
		const ms = panel?.idleMs || 500;

		el.style.setProperty("--dwell-ms", `${ms}ms`);
		el.classList.add("dwelling");
		dwell = {
			el, x, y,
			timer: setTimeout(() => {
				dwellStop();
				el.dataset.dwelt = "1";
				dwellActions.get(el)(x, y);
			}, ms),
		};
	}

	function dwellable(el, work) {
		dwellActions.set(el, work);
		// Worked, by a click or a dwell: not by a dwell again until the pointer leaves.
		el.addEventListener("click", () => {
			if (dwell?.el === el) {
				dwellStop();
			}
			el.dataset.dwelt = "1";
		}, { capture: true });
		el.addEventListener("pointerenter", (event) => {
			if (!atRest(event)) {
				dwellStart(el, event.clientX, event.clientY);
			}
		});
		el.addEventListener("pointermove", (event) => {
			if (dwell?.el !== el) {
				dwellStart(el, event.clientX, event.clientY);
			} else if (Math.hypot(event.clientX - dwell.x, event.clientY - dwell.y) > DWELL_SLOP_PX) {
				// Moving on it: the rest starts again from here.
				dwellStart(el, event.clientX, event.clientY);
			}
		});
		el.addEventListener("pointerleave", () => {
			if (dwell?.el === el) {
				dwellStop();
			}
			delete el.dataset.dwelt;
		});
	}

	// A list's own menu, for dwell: its options as buttons, under it (or above, to fit).
	let dwellMenu = null; // { menu, select, away }

	function closeDwellMenu() {
		if (dwellMenu) {
			clearTimeout(dwellMenu.away);
			dwellMenu.menu.remove();
			dwellMenu = null;
		}
	}

	function openDwellMenu(select) {
		closeDwellMenu();
		if (select.disabled) {
			return;
		}
		const menu = document.createElement("div");
		const at = select.getBoundingClientRect();

		menu.className = "dwell-menu";
		menu.setAttribute("role", "listbox");
		menu.setAttribute("aria-label", select.labels[0]?.textContent || "Choose");
		for (const option of [...select.options]) {
			const item = document.createElement("button");

			item.type = "button";
			item.className = "dwell-option";
			item.disabled = option.disabled;
			item.setAttribute("role", "option");
			item.setAttribute("aria-selected", String(option.selected));
			item.append(...[...option.childNodes].map((node) => node.cloneNode(true)));
			item.addEventListener("click", () => {
				closeDwellMenu();
				if (select.value !== option.value) {
					select.value = option.value;
					select.dispatchEvent(new Event("change", { bubbles: true }));
				}
			});
			dwellable(item, () => item.click());
			menu.append(item);
		}
		menu.style.left = `${at.left}px`;
		menu.style.top = `${at.bottom + 4}px`;
		menu.style.minWidth = `${at.width}px`;
		document.body.append(menu);
		const size = menu.getBoundingClientRect();

		if (size.bottom > window.innerHeight - 8) {
			menu.style.top = `${Math.max(8, at.top - size.height - 4)}px`;
		}
		if (size.right > window.innerWidth - 8) {
			menu.style.left = `${Math.max(8, window.innerWidth - 8 - size.width)}px`;
		}
		dwellMenu = { menu, select, away: null };
	}

	// The menu closes once the pointer has been away from it and its list for
	// the idle time (at least DWELL_MENU_AWAY_MS), or on a press elsewhere,
	// Escape, scrolling, or another tab.
	const DWELL_MENU_AWAY_MS = 800;

	document.addEventListener("pointermove", (event) => {
		if (!dwellMenu) {
			return;
		}
		const near = dwellMenu.menu.contains(event.target) || dwellMenu.select.contains(event.target);

		if (near) {
			clearTimeout(dwellMenu.away);
			dwellMenu.away = null;
		} else if (!dwellMenu.away) {
			dwellMenu.away = setTimeout(closeDwellMenu, Math.max(panel?.idleMs || 500, DWELL_MENU_AWAY_MS));
		}
	});
	document.addEventListener("pointerdown", (event) => {
		if (dwellMenu && !dwellMenu.menu.contains(event.target)) {
			closeDwellMenu();
		}
	});
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			closeDwellMenu();
		}
	});
	document.addEventListener("scroll", closeDwellMenu, { capture: true, passive: true });
	window.addEventListener("tab-shown", closeDwellMenu);

	// What dwell does on each control of the tab.
	const pointerCard = [...cards].find((el) => el.dataset.card === "pointer");
	const dwellWork = (el) => {
		if (el.tagName === "SELECT") {
			return () => openDwellMenu(el);
		}
		if (el.tagName === "INPUT" && el.type === "number") {
			return () => {
				el.focus();
				el.select();
			};
		}
		if (el.tagName === "LABEL" && el.control?.tagName === "SELECT") {
			return () => openDwellMenu(el.control);
		}
		return () => el.click();
	};

	// A mouse button is worked where the pointer rests: its lock zone, or not.
	for (const key of panelKeys) {
		dwellable(key, (x, y) => key.dispatchEvent(new MouseEvent("click", {
			bubbles: true, cancelable: true, clientX: x, clientY: y,
		})));
	}
	for (const half of panelMods) {
		dwellable(half, () => half.click());
	}
	for (const el of pointerCard.querySelectorAll(
		"button, input[type=checkbox], input[type=number], select, summary, label[for]")) {
		if (!dwellActions.has(el) && !el.parentElement.closest("select")) {
			dwellable(el, dwellWork(el));
		}
	}

	const panelSetting = (id, command, min, max) => $(id).addEventListener("change", () => act("pointer", async () => {
		const value = Math.round(Number($(id).value));

		if (!(value >= min && value <= max)) {
			throw new Error(`Give a number from ${min} to ${max}.`);
		}
		try {
			await shell.run(`${command} ${value}`);
		} finally {
			await loadPanel().catch(() => {});
		}
	}));

	$("panel-focus").addEventListener("change", () => act("pointer", async () => {
		try {
			await shell.run(`tap panel focus ${$("panel-focus").checked ? "on" : "off"}`);
		} finally {
			await loadPanel().catch(() => {});
		}
	}));

	$("panel-hand").addEventListener("change", () => act("pointer", async () => {
		try {
			await shell.run(`tap panel hand ${$("panel-hand").value}`);
		} finally {
			await loadPanel().catch(() => {});
		}
	}));

	panelSetting("panel-guard", "tap panel guard", 0, 9999);
	panelSetting("panel-idle", "tap panel idle", 100, 5000);

	// ---------------------------------------------------------- lifecycle ---

	/** Reads everything again: when a Cato connects (app.js). */
	async function refresh() {
		dropPatternDraft(); // made for the Cato shown before
		message("device"); // nor what was said of that one
		message("crash");
		await act("name", loadName);
		if (developerMode()) {
			await act("crash", loadCrash);
		}
		await act("blink", loadBlink);
		await act("imu", loadImu);
		await act("bonds", loadBonds);
		await act("bonds", loadBroken);
		await act("bonds", loadPairing);
		await act("bonds", loadKeys);
		await act("hid", loadHid);
		await act("tapper", loadTapper);
		await act("pointer", loadPanel);
		tapWatching();
	}

	// ----------------------------------------------------------- tapper ---

	let tapSupported = true;
	let tapState = null; // as last read: { devices: parseTap()'s, bonds: parseBonds()'s }
	let tapShown; // the number of the device shown
	let tapDrawn = ""; // what the lists were made from
	let tapPowering = false; // being switched: a second press meanwhile would switch it back

	/** The device shown: see firstOf(). */
	function tapDevice() {
		const { devices: all = [], bonds = [] } = tapState ?? {};
		const devices = all.filter(({ address }) => inProfile(address));
		const at = (index) => devices.find((device) => device.index === index);

		return lastUsed(devices) ?? at(hidPeer) ?? at(bonds.find(isMe)?.index) ?? devices[0];
	}

	/** What "tap" lists for an action, as this tab shows it: the kind, how, and its keys or control. */
	function tapChoice(action) {
		const [how = "", ...rest] = action.value.split(":");

		switch (action.kind) {
		case "click":
		case "double":
		case "hold":
			return { kind: action.value || "left", mode: action.kind };
		case "wheel":
			return { kind: "middle", mode: "wheel" };
		case "keys":
		case "key": {
			const keys = (rest.join(":") || "").split(",").filter(Boolean).map((k) => parseInt(k, 16));

			return { kind: "keys", report: { modifiers: parseInt(how, 16) || 0, keys } };
		}
		case "consumer": {
			const usage = parseInt(action.value, 16);

			return { kind: "consumer", control: TAP_CONTROLS.find(([, u]) => u === usage)?.[0] || action.value };
		}
		case "sleep":
			return { kind: "sleep", mode: action.value };
		case "pad":
			return { kind: "pad", mode: action.value };
		case "center":
			return { kind: "center" };
		default:
			return { kind: "none" };
		}
	}

	/** The number the device has now: they shift when another is forgotten or paired, and a press must not reach another one. */
	async function tapNumber({ address }) {
		const now = parseTap(await shell.run("tap", { quiet: true })).devices.find((device) => device.address === address);

		if (!now) {
			throw new Error("That device is no longer paired.");
		}
		return now.index;
	}

	function tapActionControls(bond, taps, action) {
		return actionControls({
			id: `tap-kind-${bond.index}-${taps}`,
			name: `${taps} tap${taps > 1 ? "s" : ""}`,
			action,
			send: (args) => act("tapper", async () => {
				try {
					await shell.run(`tap set ${await tapNumber(bond)} ${taps} ${args}`);
				} finally {
					tapDrawn = ""; // made again, also if it was refused
					await loadTapper().catch(() => {});
				}
			}),
		});
	}

	/**
	 * A row to choose an action, as taps and gestures have them: a label, the
	 * kind, then how. id: the kind list's; name: the label; action: as "tap"
	 * lists it, { kind, value }; send(args): carries out the command's action
	 * words ("click left", "none"...), once chosen.
	 */
	function actionControls({ id, name, action, send, bare = false }) {
		const row = document.createElement("div");
		const label = Object.assign(document.createElement("label"), { textContent: name, htmlFor: id });
		const kind = document.createElement("select");
		const detail = document.createElement("span");
		const chosen = tapChoice(action);
		const select = (list, value, aria) => {
			const el = document.createElement("select");

			el.append(...list.map(([v, , text]) => new Option(text ?? list.find(([x]) => x === v)[1], v)));
			el.value = list.some(([v]) => v === value) ? value : list[0][0];
			el.setAttribute("aria-label", `${name}: ${aria}`);
			return el;
		};
		// The command for a kind and its detail control's value.
		const command = (k, value) => {
			if (k === "left" || k === "right" || k === "middle") {
				return value === "wheel" ? "wheel" : `${value} ${k}`;
			}
			if (k === "center") {
				return "center";
			}
			return k === "sleep" || k === "pad" || k === "consumer" ? `${k} ${value}` : null;
		};
		const showDetail = (k, current) => {
			let el = null;

			if (TAP_MODES[k]) {
				el = select(TAP_MODES[k], current, k === "sleep" ? "sleep until" : k === "pad" ? "button" : "how");
			} else if (k === "consumer") {
				el = select(TAP_CONTROLS.map(([v, , text]) => [v, text]), current, "control");
			} else if (k === "keys") {
				el = keyCapture(current, name, (report) => {
					send(`keys ${hex2(report.modifiers)} ${report.keys.map(hex2).join(" ")}`.trim());
				});
			}
			detail.replaceChildren(...(el ? [el] : []));
			if (el && el.tagName === "SELECT") {
				el.addEventListener("change", () => send(command(kind.value, el.value)));
			}
			return el;
		};

		row.className = "row tap-action";
		row.classList.toggle("bare", bare);
		kind.id = id;
		// The game controller's kinds only where the firmware has them (or one is set already).
		// Game controller buttons are set on its own tab from firmware 0.21.1 (padLayouts):
		// a device's Tapper and gestures press none.
		kind.append(...TAP_KINDS.filter(([v]) => v === chosen.kind ||
			((joystickSupported || !JOYSTICK_KINDS.includes(v)) && !(v === "pad" && padLayouts)))
			.map(([v, text]) => new Option(text, v)));
		kind.value = chosen.kind;
		showDetail(chosen.kind, chosen.kind === "keys" ? chosen.report : chosen.kind === "consumer"
			? chosen.control : chosen.mode);
		kind.addEventListener("change", () => {
			const el = showDetail(kind.value, kind.value === "keys" ? null : "");

			if (kind.value === "none" || kind.value === "center") {
				send(kind.value);
			} else if (kind.value === "keys") {
				// Taken once pressed.
				el.focus();
			} else {
				// A list: its first choice applies at once.
				send(command(kind.value, el.value));
			}
		});
		if (bare) {
			kind.setAttribute("aria-label", name); // its name is over the window already
		} else {
			row.append(label);
		}
		row.append(kind, detail);
		return row;
	}

	/** An action in a few words: "Left button: Click", "Keys: Ctrl C", "Nothing". */
	function describeAction(action) {
		const chosen = tapChoice(action);
		const kindName = TAP_KINDS.find(([v]) => v === chosen.kind)?.[1] || chosen.kind;

		if (chosen.kind === "none") {
			return kindName;
		}
		if (TAP_MODES[chosen.kind]) {
			return `${kindName}: ${TAP_MODES[chosen.kind].find(([v]) => v === chosen.mode)?.[1] || chosen.mode}`;
		}
		if (chosen.kind === "consumer") {
			return `${kindName}: ${TAP_CONTROLS.find(([v]) => v === chosen.control)?.[2] || chosen.control}`;
		}
		if (chosen.kind === "keys") {
			const mods = [0, 1, 2, 3, 4, 5, 6, 7].filter((bit) => chosen.report.modifiers & (1 << bit)).map(modifierLabel);
			const keys = chosen.report.keys.map((usage) => KEY_LABELS.get(usage) || `0x${hex2(usage)}`);

			return `${kindName}: ${[...mods, ...keys].join(" ")}`;
		}
		return kindName;
	}

	async function loadTapper() {
		let tap;

		try {
			tap = parseTap(await shell.run("tap", { quiet: true }));
		} catch (err) {
			if (isMissing(err)) {
				tapSupported = false;
				tapState = null;
				tapDrawn = "";
				$("tap-layout").hidden = true;
				$("tap-none").hidden = false;
				$("tap-none").textContent = "This Cato's firmware has no Tapper. Upgrade it (General tab, Upgrade) to use this tab.";
				$("tap-last").textContent = "";
				return;
			}
			throw err;
		}
		tapSupported = true;
		$("tap-last").textContent = tap.last
			? `Last: ${tap.last.count} tap${tap.last.count > 1 ? "s" : ""}, ` +
			  `${tap.last.directions.map(tapDirection).join(" ")}, ${tap.last.agoSeconds} s ago`
			: "No taps yet";
		if (document.activeElement !== $("tap-gap")) {
			$("tap-gap").value = tap.gapMs;
		}
		if (document.activeElement !== $("tap-threshold")) {
			$("tap-threshold").value = tap.threshold;
		}

		// By the names they have on the Connections tab.
		tapState = { devices: tap.devices, bonds: parseBonds(await shell.run("bonds", { quiet: true })).bonds };
		drawTapper();
	}

	/** The device chosen, and what its taps do, as last read. */
	function drawTapper() {
		const list = $("tap-actions");
		const device = tapDevice();
		const known = tapState?.bonds.filter((bond) => inProfile(bond.address) && tapState.devices.some(({ address }) => address === bond.address)) ?? [];

		if (!tapState) {
			return;
		}
		tapShown = device?.index;
		$("tap-layout").hidden = !device;
		$("tap-none").hidden = Boolean(device);
		$("tap-none").textContent = "No paired devices yet. To give taps something to do, choose the Cato in a device's Bluetooth settings.";
		if (!device) {
			tapDrawn = "";
			list.replaceChildren();
			return;
		}
		$("tap-power").hidden = false;
		$("tap-power").setAttribute("aria-pressed", String(device.on));
		$("tap-power-label").textContent = device.on ? "Disable taps" : "Enable taps";
		// Read again at each tap: a list that is open, or keys being pressed, are left alone if nothing changed.
		const from = JSON.stringify([device, known, joystickSupported, padLayouts, known.map((bond) => isTv(bond))]);

		if (from === tapDrawn) {
			return;
		}
		const focused = list.contains(document.activeElement) ? document.activeElement.id : null;

		tapDrawn = from;
		$("tap-peer-row").hidden = !known.length;
		fillDevices($("tap-peer"), known);
		$("tap-peer").value = String(device.index);
		list.replaceChildren(...device.actions.map((action, i) => tapActionControls(device, i + 1, action)));
		// Built afresh: the same control keeps the focus.
		if (focused) {
			$(focused)?.focus();
		}
		setEnabled(connected);
	}

	window.addEventListener("tvs-changed", drawTapper);
	const devicesChanged = () => {
		const reader = readers.find(({ load }) => load === loadHid);

		drawTapper();
		drawPairing();
		reader.stale = true;
		reread(reader);
	};

	window.addEventListener("profile-devices", devicesChanged);
	window.addEventListener("recent-device", ({ detail }) => {
		if (detail === "device" && !choosingPeer) {
			devicesChanged();
		}
	});
	$("tap-peer").addEventListener("change", () => {
		const chosen = tapState?.devices.find(({ index }) => index === Number($("tap-peer").value));

		noteDevice(chosen);
		message("tapper");
		drawTapper();
		makeRoom(chosen?.address, { note: noteOf("tapper"), card: "tapper" });
	});

	$("tap-power").addEventListener("click", async () => {
		const device = tapDevice();

		if (tapPowering || !device) {
			return;
		}
		tapPowering = true;
		await act("tapper", async () => {
			try {
				await shell.run(`tap ${device.on ? "off" : "on"} ${await tapNumber(device)}`);
			} finally {
				await loadTapper().catch(() => {});
			}
		});
		tapPowering = false;
	});

	const tapSetting = (id, command, min, max) => $(id).addEventListener("change", () => act("tapper", async () => {
		const value = Math.round(Number($(id).value));

		if (!(value >= min && value <= max)) {
			throw new Error(`Give a number from ${min} to ${max}.`);
		}
		try {
			await shell.run(`${command} ${value}`);
		} finally {
			await loadTapper().catch(() => {});
		}
	}));

	tapSetting("tap-gap", "tap gap", 100, 1500);
	tapSetting("tap-threshold", "tap threshold", 1, 31);

	// While the tab shows, the Cato listens for taps, so that they can be tried.
	let tapWatch = null;

	function tapWatching() {
		const card = [...cards].find((el) => el.dataset.card === "tapper");
		const showing = connected && tapSupported && !document.hidden && Boolean(card?.offsetParent);

		if (showing && !tapWatch) {
			const renew = () => shell.run(`tap watch ${TAP_WATCH_S}`, { quiet: true }).catch(() => {});

			renew();
			tapWatch = setInterval(renew, TAP_WATCH_RENEW_MS);
		} else if (!showing && tapWatch) {
			clearInterval(tapWatch);
			tapWatch = null;
			if (connected) {
				shell.run("tap watch 0", { quiet: true }).catch(() => {});
			}
		}
	}

	window.addEventListener("tab-shown", tapWatching);
	document.addEventListener("visibilitychange", tapWatching);

	// --------------------------------------------- what the board says changed ---
	//
	// The board says which topics changed (links.CHANGED, firmware 0.9.4), on
	// its own and in one small frame at most a second. Each is read again
	// where it shows: now, if its tab is in view, or else when the tab is next
	// shown (or the window comes back). One read at a time each, and one more
	// if the board says so again meanwhile. Quietly: a card's message, such as
	// why a change made here failed, stays.

	const readers = [
		// The name also shows at the top: read wherever the tab is.
		{ topics: CHANGED.NAME, cards: ["device"], load: loadName, always: true },
		// The pattern also shows at the top, beside the name: read wherever the tab is.
		{ topics: CHANGED.BLINK, cards: ["device"], load: loadBlink, always: true },
		{ topics: CHANGED.IMU, cards: ["imu"], load: loadImu },
		{ topics: CHANGED.BONDS | CHANGED.DEVICES, cards: ["bonds"], load: loadBonds },
		{ topics: CHANGED.BROKEN, cards: ["bonds"], load: loadBroken },
		{ topics: CHANGED.BONDS | CHANGED.DEVICES | CHANGED.PROFILES, cards: ["bonds", "device", "archive"], load: loadPairing },
		{ topics: CHANGED.KEYS, cards: ["bonds"], load: loadKeys },
		{ topics: CHANGED.HID | CHANGED.BONDS | CHANGED.DEVICES | CHANGED.START, cards: ["hid", "pointer", "gamepad"], load: loadHid },
		{ topics: CHANGED.TAP | CHANGED.BONDS, cards: ["tapper"], load: loadTapper },
		{ topics: CHANGED.TAP, cards: ["pointer"], load: loadPanel },
		// Snooze shows at the top (the Sleep button): read wherever the tab is.
		{ topics: CHANGED.HID, cards: [], load: loadSnooze, always: true },
	].map((reader) => ({ ...reader, stale: false, running: null, again: false }));
	const snoozeReader = readers.at(-1);

	const inView = (reader) => !document.hidden && (reader.always ||
		reader.cards.some((card) => Boolean([...cards].find((el) => el.dataset.card === card)?.offsetParent)));

	function reread(reader) {
		if (!reader.stale || !connected || !inView(reader)) {
			return;
		}
		if (reader.running) {
			reader.again = true;
			return;
		}
		reader.stale = false;
		reader.running = reader.load().catch(() => {
			// Said by the next read, or the next action on the tab.
		}).finally(() => {
			reader.running = null;
			if (reader.again) {
				reader.again = false;
				reader.stale = true;
				reread(reader);
			}
		});
	}

	const rereadAll = () => readers.forEach(reread);

	window.addEventListener("tab-shown", rereadAll);
	document.addEventListener("visibilitychange", rereadAll);

	return {
		refresh,
		/** Runs task() for each paired device in turn, chosen with "hid peer": see eachPeer() above. */
		eachPeer,
		/** Tapper's action row, for the Gestures tab: see actionControls() above. */
		actionControls,
		/** What an action does, in words ("Left button: Click"), as "tap" lists it. */
		describeAction,
		/** Fills a Device list with these bonds: see fillDevices() above. */
		fillDevices,
		/** Of these bonds, the one a list of devices starts on: the one used last. See firstOf() above. */
		firstDevice: firstOf,
		/** One was chosen in a list: the other lists go to it too. */
		noteDevice,
		isTv,
		forgetQuestion,
		forgetDevice,
		/** The board says these topics changed (a mask of links.CHANGED). */
		changed(mask) {
			for (const reader of readers) {
				if (mask & reader.topics) {
					reader.stale = true;
					reread(reader);
				}
			}
		},
		/**
		 * For every paired device: the pointer off, and every report.
		 * Returns [{ name, off: [report labels switched off] }].
		 */
		async quietReports() {
			const label = (report) => (HID_REPORTS.find(([id]) => id === report) || [report, report])[1];
			const results = await eachPeer(async () => {
				const hid = parseHid(await shell.run("hid", { quiet: true }));
				const off = [];

				if (hid.pointer?.on) {
					await shell.run("hid pointer off", { quiet: true });
					off.push("Pointer");
				}
				for (const report of hid.enabled) {
					await shell.run(`hid disable ${report}`, { quiet: true });
					off.push(label(report));
				}
				return off;
			});

			return results.map(({ bond, value }) => ({
				name: bond ? describeBond(bond) : "every device",
				off: value,
			}));
		},
		/**
		 * Sets, for every paired device, the pointer settings given: speedX
		 * and speedY (counts per degree), and any of accel (deg/s), deadzone
		 * (deg/s), smooth (0 to 10), floor and ceiling (counts/s; with both,
		 * the ceiling goes off first, so that the floor stays below it).
		 */
		async setPointerAll(settings) {
			await eachPeer(() => setPointer(settings));
		},
		/** Sets, for every paired device, the board axis that points at the screen. */
		async setForwardAll(axis) {
			await eachPeer(() => shell.run(`hid pointer forward ${axis}`, { quiet: true }));
		},
		/** Runs task in this page's turn at "hid peer" (helper.js holds it for a helper). */
		peerTurn: withPeer,
		/** In a helper's page: how each turn is held on the user's page too. */
		setPeerGuard(guard) {
			peerGuard = guard;
		},
		/** In a helper session: show the device the Cato has chosen, not choose one back. */
		setFollowPeer(on) {
			followPeer = on;
		},
		/** Sets the board axis that points at the screen, for the pointer. */
		setForward(axis) {
			return withPeer(async () => {
				try {
					await shell.run(`hid pointer forward ${axis}`);
				} finally {
					await loadHidNow().catch(() => {});
				}
			});
		},
		/** The bonds that are TVs, by address: see isMe(). */
		setTvs(addresses) {
			if (addresses.join() !== tvs.join()) {
				tvs = addresses;
				window.dispatchEvent(new Event("tvs-changed")); // the lists of devices mark them
				if (connected) {
					act("bonds", loadBonds);
				}
			}
		},
		setConnected(value) {
			connected = value;
			setEnabled(value);
			if (!value) {
				dropPatternDraft();
				tapDrawn = "";
			}
			// Snooze, for the Sleep button, read once connected.
			snoozeReader.stale = value;
			syncLive();
			// Changes held back while busy (an upgrade), now read.
			rereadAll();
			tapWatching();
		},
	};
}
