// SPDX-License-Identifier: MIT
//
// Gestures and Movement tabs: try out what the Cato can recognise
// (src/gesture.c), and choose what it does. The head's gestures are on the
// one, movements of the whole Cato on the other; to the Cato they are all
// gestures. While either tab shows, the Cato watches for them ("gesture
// watch", renewed); each one it sees is logged there, and it says so
// (CHANGED.GESTURE), when the log is read again ("gesture"). After the name in
// each box are two icons: what it does for the paired device chosen there, the
// same actions as Tapper's, laid out as the Pointer tab ("gesture acts",
// "gesture act", "gesture on|off"; firmware 0.19.1), and how easily it is set
// off, which is the same for every device ("gesture set"). What is chosen for a
// device is sent at Done; how easily is set at once, to try it, and Cancel puts
// it back.

import { CHANGED } from "./links.js";
import { inProfile } from "./inprofile.js";
import { Cancelled, isMissing, parseBonds } from "./shell.js";
import { waitFor } from "./waiting.js";

const $ = (id) => document.getElementById(id);

const WATCH_S = 30;
const RENEW_MS = 20000;
const FLASH_MS = 1500;
const SEEN_MAX = 16; // in each tab's Seen list; the Cato logs as many of both tabs' together

const icon = (width, inside) => `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="${width}" ` +
	`stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inside}</svg>`;

/** The icons in a box, by what they open, and those at the top of a tab; the guide shows them too (guidepics.js). */
export const GESTURE_ICONS = {
	// A pointer that clicks: what it does. Not a bolt, which is the battery's as it charges.
	does: icon(1.5, '<path d="M7 7l8.8 3.3-3.9 1.6-1.6 3.9zM7 1.9v2.2M1.9 7h2.2M3.4 3.4 5 5M10.6 3.4 9 5M3.4 10.6 5 9"/>'),
	// A gear: how easily it is set off.
	tune: icon(1.4, '<path d="M7.8 3.7 8 1.7h2l.2 2 1.7.7 1.6-1.3 1.4 1.4-1.3 1.6.7 1.7 2 .2v2l-2 .2-.7 1.7 1.3 1.6-1.4 1.4-1.6-1.3-1.7.7' +
		'-.2 2H8l-.2-2-1.7-.7-1.6 1.3-1.4-1.4 1.3-1.6-.7-1.7-2-.2V8l2-.2.7-1.7-1.3-1.6 1.4-1.4 1.6 1.3z"/><circle cx="9" cy="9" r="2.4"/>'),
	// At the top of each tab: whether it looks for gestures, and its counts and list from the beginning.
	pause: icon(2.2, '<path d="M6 3.8v10.4M12 3.8v10.4"/>'),
	start: icon(1.6, '<path d="M5.2 3.2 14.4 9l-9.2 5.8z"/>'),
	reset: icon(1.6, '<path d="M3.6 6.2A6.2 6.2 0 1 1 2.8 9.6M3.4 2.6v3.8h3.8"/>'),
};

/**
 * What the Cato recognises, as the firmware names it, in the order of the
 * boxes. tab: the one its box is on, by its data-card. ways: the ways one can go, each its own
 * trigger ("flick-left"), for its action.
 */
export const GESTURES = [
	{ id: "nod", tab: "gestures", name: "Nod", how: "Down and back up, like yes.", tunes: ["speed", "size", "pause"] },
	{ id: "shake", tab: "gestures", name: "Shake", how: "Side to side, past the middle, like no.", tunes: ["speed", "size", "pause"] },
	{ id: "head-tilt", tab: "gestures", ways: ["left", "right"], name: "Head tilt", how: "Ear towards a shoulder, then back.", tunes: ["tilt", "roll"] },
	{ id: "flick", tab: "gestures", ways: ["up", "down", "left", "right"], name: "Flick",
		how: "A quick turn and straight back: up, down, left or right.", tunes: ["flick", "speed", "size", "pause"] },
	{ id: "look-hold", tab: "gestures", ways: ["up", "down", "left", "right"], name: "Look and hold",
		how: "A turn, then stay still. Pointing and stopping looks the same.", tunes: ["hold", "speed", "size"] },
	{ id: "double-nod", tab: "gestures", name: "Double nod", how: "Nod twice.", tunes: ["speed", "size", "pause"] },
	{ id: "double-flick", tab: "gestures", ways: ["up", "down", "left", "right"], name: "Double flick",
		how: "Two flicks the same way, close together.", tunes: ["flick", "speed", "size", "pause"] },
	{ id: "circle", tab: "gestures", ways: ["clockwise", "anticlockwise"], name: "Circle",
		how: "Draw a circle with your nose (or the Cato's front).", tunes: ["circle"] },
	{ id: "roll-hold", tab: "gestures", ways: ["left", "right"], name: "Roll and hold",
		how: "Ear towards a shoulder, and stay there a second or more.", tunes: ["roll", "tilt"] },
	{ id: "free-fall", tab: "movement", name: "Free fall", how: "Drop it a short way onto something soft.", tunes: ["fall", "falltime"] },
	{ id: "tilt", tab: "movement", name: "Tilt", how: "Lean it about 35° and keep it there for a moment.", tunes: [] },
	{ id: "significant-motion", tab: "movement", name: "Significant motion", how: "Pick it up and carry it about.", tunes: ["steps"] },
	{ id: "step", tab: "movement", name: "Steps", how: "Walk while wearing or carrying it.", tunes: ["steps"] },
];

// Seen by firmware before 0.28.1 only, and shown nowhere: two taps are the Tapper tab's.
const GONE = "double-tap";

/**
 * What can be tuned ("gesture set <name> <value>"), with the firmware's
 * limits, and its default (def). fall takes the chip's own levels only. Each
 * gesture's box has the ones that change it (GESTURES[].tunes); one that
 * several share shows in each of their boxes, and is the same value in all. A
 * box whose values the Cato's firmware does not have has no gear, and its slider is off.
 */
export const TUNES = {
	speed: { label: "Turn speed to count", unit: "°/s", min: 20, max: 200, step: 5, def: 50,
		hint: "Lower catches gentler movements; higher ignores more of your pointing." },
	size: { label: "Smallest turn", unit: "°", min: 3, max: 45, step: 1, def: 8,
		hint: "A turn shorter than this is not counted." },
	flick: { label: "Flick speed", unit: "°/s", min: 60, max: 500, step: 10, def: 150,
		hint: "How fast a flick's turn must be. Slower ones count as a nod or not at all." },
	pause: { label: "Pause that ends it", unit: "ms", min: 150, max: 1500, step: 50, def: 400,
		hint: "Turns closer together than this make one gesture. Longer gives more time between them." },
	hold: { label: "Hold still for", unit: "ms", min: 200, max: 3000, step: 100, def: 700,
		hint: "How long to stay still after the turn." },
	circle: { label: "Circle speed", unit: "°/s", min: 15, max: 200, step: 5, def: 40,
		hint: "A circle drawn slower than this is not counted." },
	tilt: { label: "Tilt angle", unit: "°", min: 5, max: 60, step: 1, def: 15,
		hint: "How far towards a shoulder counts as a tilt." },
	roll: { label: "Roll and hold after", unit: "ms", min: 300, max: 5000, step: 100, def: 1000,
		hint: "A tilt kept longer than this is Roll and hold; shorter, a Head tilt." },
	fall: { label: "Free fall below", unit: "mg", levels: [156, 219, 250, 312, 344, 406, 469, 500], def: 312,
		hint: "Lower needs a cleaner drop." },
	falltime: { label: "Free fall for", unit: "ms", min: 20, max: 150, step: 5, def: 120,
		hint: "Longer needs a longer drop." },
	// Firmware 0.28.1. A slider in the box itself, as a nap's Steps to wake is in the Sleep menu. says: a value in words.
	steps: { label: "Steps in a row", unit: "", min: 1, max: 9, step: 1, def: 6, says: (n) => `${n} step${n === 1 ? "" : "s"}`,
		hint: "How many it takes. Fewer is quicker, but at 1 or 2 a nod or a bump may be enough." },
};

/** A gesture's triggers, as "gesture act" takes them, with a label for each. */
export function triggersOf(gesture) {
	return gesture.ways
		? gesture.ways.map((way) => ({ id: `${gesture.id}-${way}`, label: way[0].toUpperCase() + way.slice(1) }))
		: [{ id: gesture.id, label: gesture.name }];
}

/**
 * "gesture acts" (firmware 0.19.1): each paired device and the actions it has,
 * "-" before those switched off:
 * "1  80:A9:97:09:B1:31 (public)  nod=click:left  -flick-left=keys:00:50".
 * One left out is off, with no action, as each starts (firmware 0.30.1).
 */
export function parseActs(lines) {
	return lines.filter((line) => line.trim()).map((line) => {
		const m = /^(\d+)\s+(\S+ \(\w+\))((?:\s+\S+=\S+)*)\s*$/.exec(line);

		if (!m) {
			throw new Error("The Cato's gesture actions were not understood");
		}
		const actions = {};
		const on = new Set();

		for (const pair of m[3].trim().split(/\s+/).filter(Boolean)) {
			const [name, text] = pair.split("=");
			const trigger = name.replace(/^-/, "");
			const [kind, ...rest] = text.split(":");

			actions[trigger] = { kind, value: rest.join(":") };
			if (!name.startsWith("-")) {
				on.add(trigger);
			}
		}
		return { index: Number(m[1]), address: m[2], actions, on };
	});
}

/** The tab of a gesture or one of its triggers, as the firmware names them: Gestures for one not known here. */
export function tabOf(name) {
	return GESTURES.find((gesture) => name === gesture.id || triggersOf(gesture).some(({ id }) => id === name))?.tab ?? "gestures";
}

/** The tab a tuned value is told of on the Cato settings tab: Movement, if anything there has it. */
export function tuneTab(id) {
	return GESTURES.some((gesture) => gesture.tab === "movement" && gesture.tunes.includes(id)) ? "movement" : "gestures";
}

/** What else a gesture's tuned value changes, by name, for its "also" note. */
function sharedBy(id, gesture) {
	return GESTURES.filter((other) => other !== gesture && other.tunes.includes(id)).map((other) => other.name);
}

/**
 * "gesture": the watch, the forward axis, the tuned values
 * ("tune speed 50 size 8 ..."), then the events oldest first:
 * "<number> <ms ago> <name>[ <detail>]".
 */
export function parseGesture(lines) {
	const head = /^gesture watch (off|(\d+) s), forward ([^,\s]+)/.exec(lines[0] || "");

	if (!head) {
		throw new Error("The Cato's gesture answer was not understood");
	}
	const events = [];
	let tune = null;

	for (const line of lines.slice(1)) {
		if (line.startsWith("tune ")) {
			tune = parseTune(line);
			continue;
		}
		const m = /^(\d+) (\d+) (\S+)(?: (.*))?$/.exec(line);

		if (m) {
			events.push({ seq: Number(m[1]), agoMs: Number(m[2]), name: m[3], detail: m[4] || "" });
		}
	}
	return {
		watching: head[1] !== "off",
		left: head[2] ? Number(head[2]) : 0,
		forward: head[3],
		tune,
		events,
	};
}

/** "tune speed 50 size 8 ...": { speed: 50, size: 8, ... }. */
export function parseTune(line) {
	const words = line.trim().split(/\s+/).slice(1);
	const tune = {};

	for (let i = 0; i + 1 < words.length; i += 2) {
		tune[words[i]] = Number(words[i + 1]);
	}
	return tune;
}

/**
 * @param shell           the ShellRunner
 * @param cato            () => the link of the Cato shown, or null
 * @param controls        controls.js's: Tapper's action row, an action in a few words, and lists of devices
 * @returns { setAvailable(connected, busy), changed(mask) }
 */
export function initGestures({ shell, cato, controls, makeRoom = () => {} }) {
	const { actionControls, describeAction } = controls;
	/** One tab: its parts on the page, and what was seen of its own. */
	const makeTab = (name, id) => ({
		name,
		card: document.querySelector(`[data-card="${name}"]`),
		none: $(`${id}-none`),
		body: $(`${id}-body`),
		tiles: $(`${id}-tiles`),
		log: $(`${id}-log`),
		pause: $(`${id}-pause`),
		reset: $(`${id}-reset`),
		message: $(`${id}-message`),
		defaults: $(`${id}-defaults`),
		tuneMessage: $(`${id}-tune-message`),
		gestures: GESTURES.filter((gesture) => gesture.tab === name),
		seen: [], // the last SEEN_MAX, oldest first, each with when (at)
		read: 0, // the newest event's number looked at for it
		paused: false,
		fresh: false, // started again, and nothing read since
	});
	const tabs = [makeTab("gestures", "gesture"), makeTab("movement", "movement")];
	const inputs = new Map(); // tune id -> [input or select, in each box that has it]
	const sliders = []; // those in the boxes: { id, input, value, note, sending }
	let lastTune = {}; // as the Cato last said
	const tiles = new Map(); // id -> { el, tab, count, last... }
	let available = false;
	let supported = true;
	let renewTimer = null;
	let loading = null;
	let again = false;
	let seen = null; // the newest event number already counted; null: none read yet
	const counts = new Map();
	let counted = null; // the Cato they were counted of
	let showing = null; // the tab the Cato watches for

	/** A command for the Cato shown now (link): not sent if another is by its turn. */
	const run = (command, link = cato()) => shell.run(command, { quiet: true, when: () => cato() === link });

	/** The one of the two tabs in view, or null. */
	const inView = () => (document.hidden ? null : tabs.find((tab) => tab.card?.offsetParent) ?? null);

	/** An icon after a gesture's name. label: what it is for, shown on mouseover. */
	function tool(kind, label, onClick) {
		const made = document.createElement("button");

		made.type = "button";
		made.className = "icon-button";
		made.innerHTML = GESTURE_ICONS[kind];
		made.title = ""; // not the box's as well
		made.dataset.tool = kind;
		made.dataset.tip = label;
		made.setAttribute("aria-label", label);
		made.addEventListener("click", onClick);
		return made;
	}

	/** A slider in a gesture's box, always in sight: its name and value, the slider under them, and what went wrong. */
	function makeSlider(id, gesture) {
		const tune = TUNES[id];
		const row = Object.assign(document.createElement("label"), { className: "gesture-slider" });
		const name = Object.assign(document.createElement("span"), { className: "note", textContent: tune.label });
		const value = Object.assign(document.createElement("span"), { className: "note" });
		const input = Object.assign(document.createElement("input"), {
			type: "range", min: tune.min, max: tune.max, step: tune.step, value: tune.def, disabled: true,
		});
		const note = Object.assign(document.createElement("p"), { className: "message error", hidden: true });
		const slider = { id, input, value, note, sending: 0 };
		const others = sharedBy(id, gesture);

		note.setAttribute("role", "status");
		row.title = tune.hint + (others.length ? ` Also changes ${others.join(", ")}.` : "");
		row.append(name, value, input);
		input.addEventListener("input", () => sayValue(slider));
		input.addEventListener("change", async () => {
			const link = cato();

			note.hidden = true;
			slider.sending++;
			try {
				await setTune(id, Number(input.value), link);
			} catch (err) {
				if (cato() === link) {
					note.textContent = err.message;
					note.hidden = false;
				}
			} finally {
				slider.sending--;
				showSliders(); // as the Cato has it, refused or not
			}
		});
		sliders.push(slider);
		return [row, note];
	}

	function sayValue({ id, input, value }) {
		const known = Object.keys(lastTune).length > 0;

		value.textContent = lastTune[id] !== undefined ? TUNES[id].says(Number(input.value))
			: known ? "Needs firmware 0.28.1" : "";
		input.setAttribute("aria-valuetext", value.textContent);
	}

	/** The sliders in the boxes, as the Cato last said; not one that is being moved, or whose value is on its way. */
	function showSliders() {
		for (const slider of sliders) {
			const { id, input, sending } = slider;

			input.disabled = !available || lastTune[id] === undefined;
			if (lastTune[id] !== undefined && !sending && !input.matches(":active")) {
				input.value = String(lastTune[id]);
			}
			sayValue(slider);
		}
	}

	for (const tab of tabs) {
		for (const gesture of tab.gestures) {
			const el = document.createElement("div");
			const title = document.createElement("div");
			const name = document.createElement("span");
			const count = document.createElement("span");
			const last = document.createElement("p");
			const does = Object.assign(document.createElement("ul"), { className: "gesture-does" });
			const doesOpen = tool("does", `Choose what ${gesture.name} does`, () => openPage(gesture));
			const inBox = gesture.tunes.filter((id) => TUNES[id].says);
			const tuneOpen = gesture.tunes.length > inBox.length
				? tool("tune", `Make ${gesture.name} easier or harder to set off`, () => openPage(gesture, true)) : null;

			el.className = "gesture-tile";
			el.dataset.gesture = gesture.id;
			el.title = gesture.how;
			title.className = "gesture-name";
			name.className = "gesture-label";
			name.textContent = gesture.name;
			count.className = "gesture-count"; // none seen: empty
			last.className = "gesture-last";
			doesOpen.disabled = true;
			title.append(name, doesOpen, ...(tuneOpen ? [tuneOpen] : []), count);
			el.append(title, does, last, ...inBox.flatMap((id) => makeSlider(id, gesture)));
			tab.tiles.append(el);
			tiles.set(gesture.id, { el, tab, count, last, does, doesOpen, tuneOpen });
		}
	}
	for (const place of document.querySelectorAll("[data-gesture-icon]")) {
		place.innerHTML = GESTURE_ICONS[place.dataset.gestureIcon]; // in the tabs' own text
	}

	// The window of one gesture: for its first icon the device, whether it is
	// on there, and what it does there; for its gear how easily it is set off.
	const page = {
		el: $("gesture-dialog"),
		title: $("gesture-title"),
		how: $("gesture-how"),
		seen: $("gesture-seen"),
		does: $("gesture-does"),
		side: $("gesture-side"),
		peer: $("gesture-act-peer"),
		power: $("gesture-power"),
		powerLabel: $("gesture-power-label"),
		settings: $("gesture-settings"),
		fields: $("gesture-fields"),
		tuneNote: $("gesture-tune-note"),
		actions: $("gesture-actions"),
		actNote: $("gesture-act-note"),
		hint: $("gesture-act-hint"),
		done: $("gesture-done"),
		cancel: $("gesture-cancel"),
	};
	let shown = null; // the gesture in it
	let acts = null; // as the Cato last said, each device with its name; null: not read
	let actsSupported = true;
	let actsLoading = null;
	let actsAgain = false;
	let peersDrawn = ""; // what the list of devices was made from
	let actsDrawn = ""; // and the window's actions
	let sending = false; // Done or Cancel is on its way: nothing else is taken meanwhile
	let cancelled = false; // a number still being typed is let go, not set
	// Chosen in the window and not sent until Done: device address -> { acts: trigger -> { args, action }, on }.
	const drafts = new Map();
	// The settings changed in the window, as they were before: Cancel puts them back.
	const before = new Map();

	function sayIn(note, text = "", isError = false) {
		note.textContent = text;
		note.classList.toggle("error", isError);
	}

	const say = (text, isError) => sayIn(page.tuneNote, text, isError);
	const actsSay = (text, isError) => sayIn(page.actNote, text, isError);

	/** Those in the profile in use: gestures do nothing on the others. */
	const usable = () => (acts ?? []).filter(({ address }) => inProfile(address));

	/** The device shown in the window. */
	const chosen = () => controls.firstDevice(usable());

	const draftOf = ({ address }) => {
		if (!drafts.has(address)) {
			drafts.set(address, { acts: new Map(), on: undefined });
		}
		return drafts.get(address);
	};

	/** What an action's words ("click left") read back as (parseActs()). */
	const asAction = (args) => {
		const [kind, ...rest] = args.split(" ");

		return { kind, value: kind === "keys" ? `${rest[0]}:${rest.slice(1).join(",")}` : rest.join(" ") };
	};

	/** Whether a gesture is on for a device: one of its ways is. */
	const actsFor = (gesture, device) => triggersOf(gesture).some(({ id }) => device.on.has(id));

	/** Each box's lines, one for each action that is on; and the window. */
	function showActs() {
		for (const gesture of GESTURES) {
			const tile = tiles.get(gesture.id);
			const parts = [];

			tile.doesOpen.hidden = !actsSupported;
			for (const device of usable()) {
				for (const trigger of triggersOf(gesture)) {
					const action = device.actions[trigger.id];

					if (action && action.kind !== "none" && device.on.has(trigger.id)) {
						parts.push(`${gesture.ways ? `${trigger.label}: ` : ""}${describeAction(action)}` +
							(usable().length > 1 ? ` (${device.name})` : ""));
					}
				}
			}
			tile.does.replaceChildren(...parts.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
			tile.does.hidden = !parts.length;
		}
		if (shown && !page.does.hidden) {
			showPage(shown, chosen());
		}
	}

	/** What the window's actions are made from: with what is chosen in it. */
	const drawnFrom = (gesture, device) => JSON.stringify([gesture.id, acts && (device ? [device.address, device.index,
		triggersOf(gesture).map(({ id }) => drafts.get(device.address)?.acts.get(id)?.args ?? device.actions[id] ?? null)] : 0), available]);

	/** The window's device, its button, and its actions, made again only if they changed. The same control keeps the focus. */
	function showPage(gesture, device) {
		const draft = device && drafts.get(device.address);
		const on = Boolean(device) && (draft?.on ?? actsFor(gesture, device));
		// A list that is open is left alone if nothing changed.
		const peers = JSON.stringify(usable().map((one) => [one.index, one.address, one.name, one.connected, controls.isTv(one)]));

		if (peers !== peersDrawn) {
			peersDrawn = peers;
			controls.fillDevices(page.peer, usable());
		}
		page.peer.value = String(device?.index ?? "");
		page.peer.disabled = !available;
		page.side.hidden = !device;
		page.power.disabled = !available;
		page.power.setAttribute("aria-pressed", String(on));
		page.powerLabel.textContent = `${on ? "Disable" : "Enable"} ${gesture.name}`;
		page.hint.textContent = on
			? "It does nothing while a hold or the wheel is under way, so dragging or scrolling with your head does not set it off."
			: `It is off for this device: press Enable ${gesture.name} to use what you choose here.`;

		const from = drawnFrom(gesture, device);

		if (from === actsDrawn) {
			return;
		}
		const focused = page.actions.contains(document.activeElement) ? document.activeElement.id : null;

		actsDrawn = from;
		page.hint.hidden = !device;
		if (!device) {
			page.actions.replaceChildren(...(acts ? [Object.assign(document.createElement("p"), {
				className: "note", textContent: "No paired devices yet. Choose the Cato in a device's Bluetooth settings, and then here what it does there.",
			})] : []));
			return;
		}
		page.actions.replaceChildren(...triggersOf(gesture).map((trigger) => actionControls({
			id: `gesture-act-${trigger.id}`,
			name: trigger.label,
			bare: !gesture.ways,
			action: draft?.acts.get(trigger.id)?.action ?? device.actions[trigger.id] ?? { kind: "none", value: "" },
			send: (args) => {
				if (sending || shown !== gesture) {
					return;
				}
				draftOf(device).acts.set(trigger.id, { args, action: asAction(args) });
				actsSay("");
				actsDrawn = drawnFrom(gesture, device); // its controls show it already
			},
		})));
		for (const control of page.actions.querySelectorAll("input, select, button")) {
			control.disabled = !available;
		}
		if (focused) {
			$(focused)?.focus();
		}
	}

	/** Whether this Cato has something to set for the gesture; yes until it has said what. */
	const canTune = (gesture) => {
		const ids = gesture.tunes.filter((id) => !TUNES[id].says);

		return ids.length > 0 && (!Object.keys(lastTune).length || ids.some((id) => lastTune[id] !== undefined));
	};

	/** The actions, read again; one asked for while a read is under way follows it. */
	function loadActs() {
		if (actsLoading) {
			actsAgain = true;
			return actsLoading;
		}
		actsLoading = (async () => {
			const link = cato();
			let list = null;

			try {
				const found = parseActs(await run("gesture acts", link));
				const bonds = new Map(parseBonds(await run("bonds", link)).bonds.map((bond) => [bond.address, bond]));

				list = found.map((device) => ({
					...device,
					name: bonds.get(device.address)?.name || device.address,
					connected: Boolean(bonds.get(device.address)?.connected),
				}));
			} catch (err) {
				// Firmware before 0.19.1: gestures do nothing.
				if (cato() === link && !isMissing(err)) {
					throw err;
				}
			}
			if (cato() !== link) {
				return; // another Cato is shown by now, and its own are read
			}
			acts = list;
			actsSupported = Boolean(list);
			showActs();
		})().finally(() => {
			actsLoading = null;
			if (actsAgain) {
				actsAgain = false;
				if (available) {
					loadActs().catch(() => {});
				}
			}
		});
		return actsLoading;
	}

	/**
	 * Sends command(number) for a device: by the number it has now, looked up by
	 * its address. They shift when another is forgotten or paired, and it must
	 * not reach another one. A command of null: nothing to send.
	 */
	async function sendAct(address, command, link) {
		const now = parseActs(await run("gesture acts", link)).find((device) => device.address === address);

		if (!now) {
			drafts.delete(address); // there is nothing left to set
			throw new Error("That device is no longer paired.");
		}
		const line = command(now);

		if (line) {
			await run(line, link);
		}
	}

	/** Sends what was chosen in the window. Each is forgotten once sent, so that Done again sends the rest. */
	async function sendDrafts(gesture) {
		const link = cato();
		let sent = 0;

		try {
			for (const [address, draft] of drafts) {
				const turn = async () => {
					if (draft.on !== undefined) {
						await sendAct(address, (now) => actsFor(gesture, now) === draft.on ? null
							: `gesture ${draft.on ? "on" : "off"} ${now.index} ${gesture.id}`, link);
						sent++;
						draft.on = undefined;
					}
				};

				// Off before its actions change, on after: none of them acts half set.
				if (draft.on === false) {
					await turn();
				}
				for (const [trigger, { args }] of draft.acts) {
					await sendAct(address, ({ index }) => `gesture act ${index} ${trigger} ${args}`, link);
					sent++;
					draft.acts.delete(trigger);
				}
				await turn();
				drafts.delete(address);
			}
		} catch (err) {
			throw new Error(sent && drafts.size ? `${err.message} Part of it is set: press Done to send the rest.` : err.message);
		}
	}

	/** Puts back the settings changed in the window. All of them: one may still be on its way. */
	async function putBack() {
		const link = cato();

		for (const [id, value] of [...before]) {
			await setTune(id, value, link);
			before.delete(id);
		}
	}

	/** Done or Cancel: work(), then the window closes; if it fails, it says why and stays. */
	async function leave(work, tellIn) {
		const link = cato();
		const gesture = shown;

		if (sending || !gesture) {
			return;
		}
		sending = true;
		page.done.disabled = page.cancel.disabled = page.does.inert = page.settings.inert = true;
		tellIn("");
		try {
			await waitFor(() => work(gesture));
			if (shown === gesture) {
				page.el.close();
			}
		} catch (err) {
			if (shown === gesture && cato() === link) {
				tellIn(err instanceof Cancelled && drafts.size ? "Cancelled. Press Done to send the rest." : err.message, true);
			}
		} finally {
			sending = cancelled = false;
			page.done.disabled = page.cancel.disabled = page.does.inert = page.settings.inert = false;
			if (page.el.open) {
				page.done.focus();
			}
		}
	}

	const done = () => {
		if (!page.settings.hidden) {
			before.clear(); // they are set as they are changed
			page.el.close();
		} else if (!drafts.size) {
			page.el.close();
		} else {
			leave(async (gesture) => {
				try {
					await sendDrafts(gesture);
				} finally {
					actsDrawn = ""; // made again, also if it was refused
					await loadActs().catch(() => {});
				}
			}, actsSay);
		}
	};
	const cancel = () => {
		if (sending) {
			return;
		}
		cancelled = true;
		drafts.clear();
		if (before.size) {
			leave(putBack, say);
		} else {
			page.el.close();
		}
	};

	/** Opens a gesture's window: what it does or, tune, how easily it is set off, which is no device's own. */
	function openPage(gesture, tune = false) {
		shown = gesture;
		actsDrawn = "";
		inputs.clear();
		drafts.clear();
		before.clear();
		cancelled = false;
		page.title.textContent = tune ? `${gesture.name}: how easily it is set off` : gesture.name;
		page.does.hidden = tune;
		page.settings.hidden = !tune;
		page.how.textContent = gesture.ways && !tune
			? `${gesture.how} Directions follow the pointer's forward direction (Orientation panel).`
			: gesture.how;
		page.fields.replaceChildren(...(tune ? tuneFields(gesture) : []));
		page.actions.replaceChildren();
		say("");
		actsSay("");
		showSeen();
		showActs();
		page.el.showModal();
		page.done.focus();
		if (!tune) {
			loadActs().catch((err) => actsSay(err.message, true));
		}
	}

	page.peer.addEventListener("change", () => {
		const device = acts?.find(({ index }) => index === Number(page.peer.value));

		controls.noteDevice(device);
		actsSay("");
		showActs();
		makeRoom(device?.address, { note: page.actNote });
	});
	page.power.addEventListener("click", () => {
		const device = chosen();

		if (sending || !device || !shown) {
			return;
		}
		const draft = draftOf(device);

		draft.on = !(draft.on ?? actsFor(shown, device));
		actsSay("");
		showPage(shown, device);
	});
	page.done.addEventListener("click", done);
	page.cancel.addEventListener("click", cancel);
	// Escape, and the browser's Back. A click outside the window does nothing.
	page.el.addEventListener("cancel", (event) => {
		event.preventDefault();
		cancel();
	});
	page.el.addEventListener("close", () => {
		if (page.el.open) {
			return; // said late: another gesture's window is open by now
		}
		shown = null;
		actsDrawn = "";
		inputs.clear();
		drafts.clear();
		if (before.size && available && !sending) {
			putBack().catch(() => {}); // closed by the browser itself: Escape twice
		}
		page.fields.replaceChildren();
		page.actions.replaceChildren();
	});

	/** Sets one value, and shows them all as the Cato then says them. */
	async function setTune(id, value, link = cato()) {
		const lines = await run(`gesture set ${id} ${value}`, link);

		if (cato() === link) {
			showTune(parseTune(lines.find((text) => text.startsWith("tune ")) || ""));
		}
	}

	/** The fields for a gesture's values; one with a slider in the box is there only. */
	function tuneFields(gesture) {
		const fields = [];

		for (const id of gesture.tunes.filter((id) => !TUNES[id].says)) {
			const tune = TUNES[id];
			const row = Object.assign(document.createElement("div"), { className: "row" });
			const label = Object.assign(document.createElement("label"), { className: "tip", textContent: tune.label });
			const unit = Object.assign(document.createElement("span"), { className: "note", textContent: tune.unit });
			const others = sharedBy(id, gesture);
			let input;

			if (tune.levels) {
				input = document.createElement("select");
				for (const level of tune.levels) {
					input.add(new Option(String(level), String(level)));
				}
			} else {
				input = Object.assign(document.createElement("input"), {
					type: "number", className: "digits4", min: tune.min, max: tune.max, step: tune.step,
				});
			}
			input.id = `gesture-tune-${gesture.id}-${id}`;
			input.dataset.tune = id;
			input.disabled = !available;
			label.htmlFor = input.id;
			label.dataset.tip = tune.hint + (others.length ? ` Also changes ${others.join(", ")}` : "");
			row.append(label, input, unit);
			fields.push(row);
			if (!inputs.has(id)) {
				inputs.set(id, []);
			}
			inputs.get(id).push(input);
			if (lastTune[id] !== undefined) {
				input.value = String(lastTune[id]);
			}

			input.addEventListener("change", async () => {
				if (cancelled) {
					return;
				}
				const value = Math.round(Number(input.value));
				say("");
				if (!tune.levels && !(value >= tune.min && value <= tune.max)) {
					say(`Give a number from ${tune.min} to ${tune.max}.`, true);
					if (lastTune[id] !== undefined) {
						input.value = String(lastTune[id]);
					}
					return;
				}
				if (!before.has(id) && lastTune[id] !== undefined) {
					before.set(id, lastTune[id]);
				}
				try {
					await waitFor(() => setTune(id, value));
					say(others.length ? `Also set for ${others.join(", ")}.` : "");
				} catch (err) {
					if (!(err instanceof Cancelled)) {
						say(err.message, true);
					}
					// Unless it has been moved on since: that is sent in its turn.
					if (lastTune[id] !== undefined && Number(input.value) === value) {
						input.value = String(lastTune[id]);
					}
					load();
				}
			});
		}
		return fields;
	}

	function showSeen(flashIt = false) {
		if (!shown) {
			return;
		}
		const tile = tiles.get(shown.id);
		const times = counts.get(shown.id) || 0;
		const last = tile?.last.textContent;

		page.seen.textContent = tile?.tab.paused ? "Paused. To try it, press Start at the top of the tab."
			: times ? `Seen ${times} time${times === 1 ? "" : "s"}${last ? `. Last: ${last}` : ""}.`
				: "Not seen yet. Try it while this is open.";
		if (flashIt) {
			page.seen.classList.remove("seen");
			void page.seen.offsetWidth;
			page.seen.classList.add("seen");
			clearTimeout(page.timer);
			page.timer = setTimeout(() => page.seen.classList.remove("seen"), FLASH_MS);
		}
	}

	/** The gears, where there is something to set. */
	function offerTune() {
		for (const gesture of GESTURES) {
			const { tuneOpen } = tiles.get(gesture.id);

			if (tuneOpen) {
				tuneOpen.hidden = !canTune(gesture);
			}
		}
	}

	/** The values as the Cato says them, all of them. */
	function showTune(tune) {
		if (!tune || !Object.keys(tune).length) {
			return;
		}
		lastTune = tune;
		offerTune();
		showSliders();
		for (const [id, list] of inputs) {
			for (const input of list) {
				// Not while it is being typed in.
				if (tune[id] !== undefined && document.activeElement !== input) {
					input.value = String(tune[id]);
				}
			}
		}
	}

	function tuneMessage(tab, text = "", isError = false) {
		tab.tuneMessage.textContent = text;
		tab.tuneMessage.classList.toggle("error", isError);
	}

	/**
	 * Defaults: one tab's values, not the other's ("gesture defaults" would be
	 * both's). As the Cato has them now, whoever set them: those that are not at
	 * their defaults are set to them, one after the other.
	 */
	async function defaultsOf(tab) {
		const link = cato();
		const ids = [...new Set(tab.gestures.flatMap((gesture) => gesture.tunes))];

		tuneMessage(tab);
		try {
			await waitFor(async () => {
				const { tune } = parseGesture(await run("gesture", link));
				const changed = ids.filter((id) => tune && tune[id] !== undefined && tune[id] !== TUNES[id].def);

				for (const id of changed) {
					await setTune(id, TUNES[id].def, link);
				}
			});
			if (cato() === link) {
				tuneMessage(tab, "Back to the defaults.");
			}
		} catch (err) {
			if (cato() === link && !(err instanceof Cancelled)) {
				tuneMessage(tab, err.message, true);
			}
		}
	}

	function message(text = "", isError = false, tab = inView() ?? tabs[0]) {
		tab.message.textContent = text;
		tab.message.classList.toggle("error", isError);
	}

	function flash(tile) {
		tile.el.classList.remove("seen");
		// Restart the animation.
		void tile.el.offsetWidth;
		tile.el.classList.add("seen");
		clearTimeout(tile.timer);
		tile.timer = setTimeout(() => tile.el.classList.remove("seen"), FLASH_MS);
	}

	/** Each tab's Seen list: what it has of its own, newest first. */
	function showLog(tab) {
		if (!tab.seen.length) {
			tab.log.replaceChildren(Object.assign(document.createElement("li"), {
				className: "note", textContent: "Nothing seen yet.",
			}));
			return;
		}
		tab.log.replaceChildren(...[...tab.seen].reverse().map((event) => {
			const known = GESTURES.find((g) => g.id === event.name);
			const agoMs = performance.now() - event.at;
			const ago = agoMs < 60000 ? `${(agoMs / 1000).toFixed(1)} s ago` : `${Math.round(agoMs / 60000)} min ago`;

			return Object.assign(document.createElement("li"), {
				textContent: `${known ? known.name : event.name}${event.detail ? `: ${event.detail}` : ""} (${ago})`,
			});
		}));
	}

	/**
	 * What the Cato has logged since the last read joins each tab's own. Its log
	 * holds the last few of both: nodding would push a movement out of it.
	 * What came while a tab was paused is passed over.
	 */
	function keepSeen(events) {
		const now = performance.now();

		for (const tab of tabs) {
			for (const event of tab.paused || tab.fresh ? [] : events) {
				if (event.seq > tab.read && event.name !== GONE && tabOf(event.name) === tab.name) {
					tab.seen.push({ name: event.name, detail: event.detail, at: now - event.agoMs });
				}
			}
			tab.read = events.reduce((n, event) => Math.max(n, event.seq), tab.read);
			tab.fresh = false;
			tab.seen = tab.seen.slice(-SEEN_MAX);
			showLog(tab);
		}
	}

	function show(status) {
		const tab = inView();

		showTune(status.tune);
		if (seen !== null) {
			for (const event of status.events) {
				const tile = tiles.get(event.name);

				// Counted while its tab shows, and is not paused.
				if (event.seq <= seen || !tile || tile.tab !== tab || tab.paused) {
					continue;
				}
				counts.set(event.name, (counts.get(event.name) || 0) + 1);
				tile.count.textContent = String(counts.get(event.name));
				tile.last.textContent = event.detail;
				flash(tile);
				if (shown?.id === event.name) {
					showSeen(true);
				}
			}
		}
		seen = status.events.reduce((n, event) => Math.max(n, event.seq), seen ?? 0);
		keepSeen(status.events);
	}

	async function load() {
		if (loading) {
			again = true;
			return loading;
		}
		loading = (async () => {
			const link = cato();
			const support = (is) => {
				supported = is;
				for (const tab of tabs) {
					tab.none.hidden = is;
					tab.body.hidden = !is;
				}
			};

			try {
				const status = parseGesture(await run("gesture", link));

				if (cato() === link) {
					support(true);
					show(status);
				}
			} catch (err) {
				if (cato() !== link) {
					return; // another Cato is shown by now, and is read itself
				}
				if (isMissing(err)) {
					support(false);
					for (const tab of tabs) {
						tab.none.textContent = "This Cato's firmware has no gestures. Upgrade it (General tab, Upgrade) to use this tab.";
					}
				} else if (available) {
					message(err.message, true);
				}
			}
		})().finally(() => {
			loading = null;
			if (again) {
				again = false;
				if (available && inView()) {
					load();
				}
			}
		});
		return loading;
	}

	// While either tab shows, the Cato watches, unless that tab is paused; it
	// stops by itself if the renewals stop.
	function watching() {
		const tab = available ? inView() : null;
		const on = Boolean(tab) && !tab.paused;
		let first = null;

		if (tab && (tab !== showing || (on && !renewTimer))) {
			// Come into view, or started again. What was logged before is not
			// counted: it was the other tab's to count, or no one's.
			message();
			seen = null;
			first = load();
			if (!showing) {
				loadActs().catch((err) => message(err.message, true));
			}
		}
		if (on && !renewTimer) {
			const link = cato();
			// Not after a pause, or on a tab left meanwhile: it would set the Cato watching again.
			const current = () => renewTimer === timer && cato() === link;
			const renew = () => {
				if (supported && current()) {
					shell.run(`gesture watch ${WATCH_S}`, { quiet: true, when: current }).then(() => load()).catch(() => {});
				}
			};
			const timer = setInterval(renew, RENEW_MS);

			renewTimer = timer;
			first.then(renew);
		} else if (!on && renewTimer) {
			clearInterval(renewTimer);
			renewTimer = null;
			if (available && supported) {
				run("gesture watch 0").catch(() => {});
			}
		}
		showing = tab;
	}

	/** A tab's first icon: what a press of it does now. */
	function showPause(tab) {
		const [kind, label] = tab.paused ? ["start", "Start"] : ["pause", "Pause"];

		tab.pause.innerHTML = GESTURE_ICONS[kind];
		tab.pause.dataset.tip = label;
		tab.pause.setAttribute("aria-label", label);
		tab.pause.classList.toggle("paused", tab.paused);
	}

	window.addEventListener("tvs-changed", showActs);
	window.addEventListener("profile-devices", showActs);
	window.addEventListener("tab-shown", watching);
	document.addEventListener("visibilitychange", watching);

	/** Forgets what was seen of a tab's own, on the page. */
	function forget(tab) {
		for (const { id } of tab.gestures) {
			const tile = tiles.get(id);

			counts.delete(id);
			tile.count.textContent = "";
			tile.last.textContent = "";
			tile.el.classList.remove("seen");
		}
		tab.seen = [];
		showLog(tab);
	}

	for (const tab of tabs) {
		tab.defaults.addEventListener("click", () => defaultsOf(tab));
		tab.reset.innerHTML = GESTURE_ICONS.reset;
		showPause(tab);
		tab.pause.addEventListener("click", () => {
			tab.paused = !tab.paused;
			tab.fresh = !tab.paused;
			showPause(tab);
			watching();
		});
		tab.reset.addEventListener("click", async () => {
			const link = cato();

			forget(tab);
			try {
				// The Cato's log too, which is both tabs': the other keeps its own on the page.
				await waitFor(() => run("gesture clear", link));
				await load();
			} catch (err) {
				if (!(err instanceof Cancelled)) {
					message(err.message, true, tab);
				}
			}
		});
	}

	return {
		/** The Cato says these topics changed (a mask of links.CHANGED). */
		changed(mask) {
			if ((mask & CHANGED.GESTURE) && available && inView()) {
				load();
			}
			// Paired, forgotten, renamed: the boxes, and the choice of device.
			if ((mask & CHANGED.BONDS) && available && inView()) {
				loadActs().catch(() => {});
			}
		},
		/** Whether the link may be used: connected, and not busy with an upgrade. */
		setAvailable(connected, busy) {
			const was = available;

			available = connected && !busy;
			for (const tab of tabs) {
				tab.pause.disabled = !available;
				tab.reset.disabled = !available;
				tab.defaults.disabled = !available;
			}
			for (const tile of tiles.values()) {
				tile.doesOpen.disabled = !available;
			}
			for (const list of inputs.values()) {
				for (const input of list) {
					input.disabled = !available;
				}
			}
			if (!connected) {
				supported = true;
				seen = null;
				acts = null;
				actsSupported = true;
				lastTune = {};
				sliders.forEach(({ note }) => { note.hidden = true; });
				for (const tab of tabs) {
					// Read again from the Cato's log, whose numbers begin anew if it restarted.
					tab.seen = [];
					tab.read = 0;
					showLog(tab);
					tuneMessage(tab);
				}
				offerTune();
				if (page.el.open) {
					page.el.close();
				}
			} else if ((cato()?.device?.id ?? "") !== counted) {
				// Another Cato: what the one before did goes. A helper's page has no id for its own.
				counted = cato()?.device?.id ?? "";
				tabs.forEach(forget);
			}
			showSliders();
			showActs();
			if (available !== was) {
				if (!available && renewTimer) {
					clearInterval(renewTimer);
					renewTimer = null;
				}
				watching();
			}
		},
	};
}
