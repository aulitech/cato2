// SPDX-License-Identifier: MIT
//
// Gestures tab: try out the gestures the Cato can recognise (src/gesture.c),
// and choose what they do. While the tab shows, the Cato watches for them
// ("gesture watch", renewed); each one it sees is logged there, and it says
// so (CHANGED.GESTURE), when the tab reads the log again ("gesture"). Each
// box's Does… sets what its gesture does for each paired device, the same
// actions as Tapper's ("gesture acts", "gesture act", "gesture on|off";
// firmware 0.19.1).

import { CHANGED } from "./links.js";
import { isMissing, parseBonds } from "./shell.js";

const $ = (id) => document.getElementById(id);

const WATCH_S = 30;
const RENEW_MS = 20000;
const FLASH_MS = 1500;

/**
 * The gestures, as the firmware names them, in the order of the tiles. ways:
 * the ways one can go, each its own trigger ("flick-left"), for Does….
 */
export const GESTURES = [
	{ id: "double-tap", name: "Double tap", how: "Two quick taps on the Cato.", tunes: ["doubletap"] },
	{ id: "free-fall", name: "Free fall", how: "Drop it a short way onto something soft.",
		tunes: ["fall", "falltime"] },
	{ id: "tilt", name: "Tilt", how: "Lean it about 35° and keep it there for a moment.", tunes: [] },
	{ id: "significant-motion", name: "Significant motion", how: "Pick it up and carry it about.", tunes: [] },
	{ id: "step", name: "Steps", how: "Walk while wearing or carrying it.", tunes: [] },
	{ id: "nod", name: "Nod", how: "Down and back up, like yes.", tunes: ["speed", "size", "pause"] },
	{ id: "shake", name: "Shake", how: "Side to side, past the middle, like no.", tunes: ["speed", "size", "pause"] },
	{ id: "head-tilt", ways: ["left", "right"], name: "Head tilt", how: "Ear towards a shoulder, then back.", tunes: ["tilt", "roll"] },
	{ id: "flick", ways: ["up", "down", "left", "right"], name: "Flick", how: "A quick turn and straight back: up, down, left or right.",
		tunes: ["flick", "speed", "size", "pause"] },
	{ id: "look-hold", ways: ["up", "down", "left", "right"], name: "Look and hold", how: "A turn, then stay still. Pointing and stopping looks the same.",
		tunes: ["hold", "speed", "size"] },
	{ id: "double-nod", name: "Double nod", how: "Nod twice.", tunes: ["speed", "size", "pause"] },
	{ id: "double-flick", ways: ["up", "down", "left", "right"], name: "Double flick", how: "Two flicks the same way, close together.",
		tunes: ["flick", "speed", "size", "pause"] },
	{ id: "circle", ways: ["clockwise", "anticlockwise"], name: "Circle", how: "Draw a circle with your nose (or the Cato's front).", tunes: ["circle"] },
	{ id: "roll-hold", ways: ["left", "right"], name: "Roll and hold", how: "Ear towards a shoulder, and stay there a second or more.",
		tunes: ["roll", "tilt"] },
];

/**
 * What can be tuned ("gesture set <name> <value>"), with the firmware's
 * limits. fall takes the chip's own levels only. Each gesture's box has the
 * ones that change it (GESTURES[].tunes); one that several share shows in
 * each of their boxes, and is the same value in all.
 */
export const TUNES = {
	speed: { label: "Turn speed to count", unit: "°/s", min: 20, max: 200, step: 5,
		hint: "Lower catches gentler movements; higher ignores more of your pointing." },
	size: { label: "Smallest turn", unit: "°", min: 3, max: 45, step: 1,
		hint: "A turn shorter than this is not counted." },
	flick: { label: "Flick speed", unit: "°/s", min: 60, max: 500, step: 10,
		hint: "How fast a flick's turn must be. Slower ones count as a nod or not at all." },
	pause: { label: "Pause that ends it", unit: "ms", min: 150, max: 1500, step: 50,
		hint: "Turns closer together than this make one gesture. Longer gives more time between them." },
	hold: { label: "Hold still for", unit: "ms", min: 200, max: 3000, step: 100,
		hint: "How long to stay still after the turn." },
	circle: { label: "Circle speed", unit: "°/s", min: 15, max: 200, step: 5,
		hint: "A circle drawn slower than this is not counted." },
	tilt: { label: "Tilt angle", unit: "°", min: 5, max: 60, step: 1,
		hint: "How far towards a shoulder counts as a tilt." },
	roll: { label: "Roll and hold after", unit: "ms", min: 300, max: 5000, step: 100,
		hint: "A tilt kept longer than this is Roll and hold; shorter, a Head tilt." },
	doubletap: { label: "Second tap within", unit: "ms", min: 80, max: 1100, step: 10,
		hint: "How soon after the first a second tap must come. How hard a tap must be is set on the Tapper tab." },
	fall: { label: "Free fall below", unit: "mg", levels: [156, 219, 250, 312, 344, 406, 469, 500],
		hint: "Lower needs a cleaner drop." },
	falltime: { label: "Free fall for", unit: "ms", min: 20, max: 150, step: 5,
		hint: "Longer needs a longer drop." },
};

/** A gesture's triggers, as "gesture act" takes them, with a label for each. */
export function triggersOf(gesture) {
	return gesture.ways
		? gesture.ways.map((way) => ({ id: `${gesture.id}-${way}`, label: way[0].toUpperCase() + way.slice(1) }))
		: [{ id: gesture.id, label: gesture.name }];
}

/**
 * "gesture acts" (firmware 0.19.1): each paired device and the actions it has,
 * others none, "-" before those switched off:
 * "1  80:A9:97:09:B1:31 (public)  nod=click:left  -flick-left=keys:00:50".
 */
export function parseActs(lines) {
	return lines.filter((line) => line.trim()).map((line) => {
		const m = /^(\d+)\s+(\S+ \(\w+\))((?:\s+\S+=\S+)*)\s*$/.exec(line);

		if (!m) {
			throw new Error("The Cato's gesture actions were not understood");
		}
		const actions = {};
		const off = new Set();

		for (const pair of m[3].trim().split(/\s+/).filter(Boolean)) {
			const [name, text] = pair.split("=");
			const trigger = name.replace(/^-/, "");
			const [kind, ...rest] = text.split(":");

			actions[trigger] = { kind, value: rest.join(":") };
			if (name.startsWith("-")) {
				off.add(trigger);
			}
		}
		return { index: Number(m[1]), address: m[2], actions, off };
	});
}

/** The gestures a tuned value changes, by name, for its "also" note. */
function sharedBy(id) {
	return GESTURES.filter((gesture) => gesture.tunes.includes(id)).map((gesture) => gesture.name);
}

/**
 * "gesture": the watch, the forward axis, the step count, the tuned values
 * ("tune speed 50 size 8 ..."), then the events oldest first:
 * "<number> <ms ago> <name>[ <detail>]".
 */
export function parseGesture(lines) {
	const head = /^gesture watch (off|(\d+) s), forward ([^,\s]+)(?:, steps (-?\d+))?/.exec(lines[0] || "");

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
		steps: head[4] === undefined ? null : Number(head[4]),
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
 * @param actionControls  Tapper's action row (controls.js)
 * @param describeAction  an action in a few words (controls.js)
 * @returns { setAvailable(connected, busy), changed(mask) }
 */
export function initGestures({ shell, actionControls, describeAction }) {
	const ui = {
		card: document.querySelector('[data-card="gestures"]'),
		state: $("gesture-state"),
		none: $("gesture-none"),
		body: $("gesture-body"),
		tiles: $("gesture-tiles"),
		log: $("gesture-log"),
		clear: $("gesture-clear"),
		message: $("gesture-message"),
		defaults: $("gesture-defaults"),
		tuneMessage: $("gesture-tune-message"),
	};
	const inputs = new Map(); // tune id -> [input or select, in each box that has it]
	let lastTune = {}; // as the Cato last said
	const tiles = new Map(); // id -> { el, count, last }
	let available = false;
	let supported = true;
	let renewTimer = null;
	let loading = null;
	let again = false;
	let seen = null; // the newest event number already counted; null: none read yet
	let counts = new Map();

	for (const gesture of GESTURES) {
		const el = document.createElement("div");
		const title = document.createElement("div");
		const count = document.createElement("span");
		const last = document.createElement("p");
		const buttons = document.createElement("div");

		el.className = "gesture-tile";
		el.dataset.gesture = gesture.id;
		el.title = gesture.how;
		title.className = "gesture-name";
		title.textContent = gesture.name;
		count.className = "gesture-count";
		count.textContent = ""; // none seen: no count
		title.append(count);
		last.className = "gesture-last";
		buttons.className = "gesture-buttons";
		const does = Object.assign(document.createElement("p"), { className: "gesture-does" });
		const doesOpen = Object.assign(document.createElement("button"), {
			className: "small", textContent: "Does…",
			title: `Choose what ${gesture.name} does`, disabled: true,
		});

		doesOpen.addEventListener("click", () => openActs(gesture));
		buttons.append(doesOpen);
		if (gesture.tunes.length) {
			const open = Object.assign(document.createElement("button"), {
				className: "small", textContent: "Tune…",
				title: `Make ${gesture.name} easier or harder to set off`,
			});

			open.addEventListener("click", () => openTune(gesture));
			buttons.append(open);
		}
		el.append(title, last, does, buttons);
		ui.tiles.append(el);
		tiles.set(gesture.id, { el, count, last, does, doesOpen });
	}

	// The Does… dialog: what one gesture does, for each paired device.
	const actsDialog = {
		el: $("gesture-act-dialog"),
		title: $("gesture-act-title"),
		how: $("gesture-act-how"),
		devices: $("gesture-act-devices"),
		note: $("gesture-act-note"),
		done: $("gesture-act-done"),
	};
	let acts = null; // as the Cato last said, each device with its name; null: not read
	let actsSupported = true;
	let actsLoading = null;
	let actsAgain = false;
	let showingActs = null; // the gesture in the dialog

	function actsSay(text, isError = false) {
		actsDialog.note.textContent = text;
		actsDialog.note.classList.toggle("error", isError);
	}

	/** Each box's line: what its gesture does, where switched on. */
	function showDoes() {
		for (const gesture of GESTURES) {
			const tile = tiles.get(gesture.id);
			const parts = [];

			tile.doesOpen.hidden = !actsSupported;
			for (const device of (actsSupported && acts) || []) {
				for (const trigger of triggersOf(gesture)) {
					const action = device.actions[trigger.id];

					if (action && action.kind !== "none" && !device.off.has(trigger.id)) {
						parts.push(`${gesture.ways ? `${trigger.label}: ` : ""}${describeAction(action)}` +
							(acts.length > 1 ? ` (${device.name})` : ""));
					}
				}
			}
			tile.does.textContent = parts.length ? parts.join("; ") : "";
			tile.does.hidden = !parts.length;
		}
	}

	/** The dialog's devices, built afresh; the same control keeps the focus. */
	function renderActs(gesture) {
		const focused = actsDialog.devices.contains(document.activeElement) ? document.activeElement.id : null;

		actsDialog.title.textContent = `${gesture.name}: what it does`;
		actsDialog.how.textContent = gesture.ways
			? `${gesture.how} Directions follow the pointer's forward direction (Orientation panel).`
			: gesture.how;
		if (!acts) {
			actsDialog.devices.replaceChildren();
			return;
		}
		if (!acts.length) {
			actsDialog.devices.replaceChildren(Object.assign(document.createElement("p"), {
				className: "note", textContent: "No paired devices yet: pair one (Connections tab) to give gestures something to do.",
			}));
			return;
		}
		actsDialog.devices.replaceChildren(...acts.map((device) => {
			const box = document.createElement("div");
			const head = document.createElement("div");
			// On while none of the gesture's ways is off; it switches them all.
			const isOn = triggersOf(gesture).every((trigger) => !device.off.has(trigger.id));
			const on = Object.assign(document.createElement("input"), {
				type: "checkbox", role: "switch", className: "switch", checked: isOn, id: `gesture-on-${device.index}`,
				title: isOn ? `${gesture.name} acts for this device: press to switch it off, keeping its action`
					: `${gesture.name} does nothing for this device: press to switch it on`,
			});
			const title = Object.assign(document.createElement("label"), {
				htmlFor: on.id, className: "gesture-act-device", textContent: device.name,
			});
			const single = !gesture.ways;

			box.className = "tap-device gesture-act-box";
			head.className = "gesture-act-head";
			on.addEventListener("change", () => sendAct(`gesture ${on.checked ? "on" : "off"} ${device.index} ${gesture.id}`));
			head.append(on, title);
			box.append(head, ...triggersOf(gesture).map((trigger) => {
				const row = actionControls({
					id: `gesture-act-${device.index}-${trigger.id}`,
					name: single ? `${gesture.name} for ${device.name}` : trigger.label,
					action: device.actions[trigger.id] || { kind: "none", value: "" },
					send: (args) => sendAct(`gesture act ${device.index} ${trigger.id} ${args}`),
				});

				// One action: the title says whose; its label is for screen readers only.
				row.classList.toggle("single", single);
				return row;
			}));
			return box;
		}));
		for (const control of actsDialog.devices.querySelectorAll("input, select, button")) {
			control.disabled = !available;
		}
		if (focused) {
			$(focused)?.focus();
		}
	}

	/** The actions, read again; one asked for while a read is under way follows it. */
	function loadActs() {
		if (actsLoading) {
			actsAgain = true;
			return actsLoading;
		}
		actsLoading = (async () => {
			try {
				const list = parseActs(await shell.run("gesture acts", { quiet: true }));
				const names = new Map(parseBonds(await shell.run("bonds", { quiet: true })).bonds
					.map((bond) => [bond.address, bond.name]));

				acts = list.map((device) => ({ ...device, name: names.get(device.address) || device.address }));
				actsSupported = true;
			} catch (err) {
				if (!isMissing(err)) {
					throw err;
				}
				// Firmware before 0.19.1: gestures do nothing.
				actsSupported = false;
				acts = null;
			}
			showDoes();
			if (showingActs) {
				renderActs(showingActs);
			}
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

	async function sendAct(command) {
		actsSay("");
		try {
			await shell.run(command, { quiet: true });
			actsSay("Saved.");
		} catch (err) {
			actsSay(err.message, true);
		} finally {
			await loadActs().catch(() => {});
		}
	}

	function openActs(gesture) {
		showingActs = gesture;
		actsSay("");
		renderActs(gesture);
		actsDialog.el.showModal();
		actsDialog.done.focus();
		loadActs().catch((err) => actsSay(err.message, true));
	}

	actsDialog.done.addEventListener("click", () => actsDialog.el.close());
	// A click on the backdrop, outside the box, closes it too.
	actsDialog.el.addEventListener("click", (event) => {
		if (event.target === actsDialog.el) {
			const box = actsDialog.el.getBoundingClientRect();

			if (event.clientX < box.left || event.clientX > box.right ||
			    event.clientY < box.top || event.clientY > box.bottom) {
				actsDialog.el.close();
			}
		}
	});
	actsDialog.el.addEventListener("close", () => {
		showingActs = null;
		actsDialog.devices.replaceChildren();
	});

	// The Tune dialog: one gesture's values, large, with what is seen of it meanwhile.
	const dialog = {
		el: $("gesture-tune-dialog"),
		title: $("gesture-tune-title"),
		how: $("gesture-tune-how"),
		seen: $("gesture-tune-seen"),
		fields: $("gesture-tune-fields"),
		note: $("gesture-tune-note"),
		done: $("gesture-tune-done"),
	};
	let tuning = null; // the gesture in the dialog

	function say(text, isError = false) {
		dialog.note.textContent = text;
		dialog.note.classList.toggle("error", isError);
	}

	/** The fields for a gesture's values. */
	function tuneFields(gesture) {
		const fields = [];

		for (const id of gesture.tunes) {
			const tune = TUNES[id];
			const field = document.createElement("div");
			const label = document.createElement("label");
			const line = document.createElement("div");
			const unit = Object.assign(document.createElement("span"), { className: "note", textContent: tune.unit });
			const others = sharedBy(id).filter((name) => name !== gesture.name);
			const hint = Object.assign(document.createElement("p"), {
				className: "note gesture-hint",
				textContent: tune.hint + (others.length ? ` Also changes ${others.join(", ")}.` : ""),
			});
			let input;

			if (tune.levels) {
				input = document.createElement("select");
				for (const level of tune.levels) {
					input.add(new Option(String(level), String(level)));
				}
			} else {
				input = Object.assign(document.createElement("input"), {
					type: "number", min: tune.min, max: tune.max, step: tune.step,
				});
			}
			input.id = `gesture-tune-${gesture.id}-${id}`;
			input.dataset.tune = id;
			input.disabled = !available;
			label.htmlFor = input.id;
			label.textContent = tune.label;
			line.className = "gesture-tune-line";
			line.append(input, unit);
			field.className = "gesture-tune-field";
			field.append(label, line, hint);
			fields.push(field);
			if (!inputs.has(id)) {
				inputs.set(id, []);
			}
			inputs.get(id).push(input);
			if (lastTune[id] !== undefined) {
				input.value = String(lastTune[id]);
			}

			input.addEventListener("change", async () => {
				const value = Math.round(Number(input.value));
				say("");
				if (!tune.levels && !(value >= tune.min && value <= tune.max)) {
					say(`Give a number from ${tune.min} to ${tune.max}.`, true);
					if (lastTune[id] !== undefined) {
						input.value = String(lastTune[id]);
					}
					return;
				}
				try {
					const lines = await shell.run(`gesture set ${id} ${value}`, { quiet: true });

					showTune(parseTune(lines.find((text) => text.startsWith("tune ")) || ""));
					say(others.length ? `Saved, for ${[gesture.name, ...others].join(", ")}.` : "Saved.");
				} catch (err) {
					say(err.message, true);
					load();
				}
			});
		}
		return fields;
	}

	function showSeen(flashIt = false) {
		if (!tuning) {
			return;
		}
		const tile = tiles.get(tuning.id);
		const times = counts.get(tuning.id) || 0;
		const last = tile?.last.textContent;

		dialog.seen.textContent = times
			? `Seen ${times} time${times === 1 ? "" : "s"}${last ? `. Last: ${last}` : ""}.`
			: `Not seen yet. Try a ${tuning.name.toLowerCase()} while this is open.`;
		if (flashIt) {
			dialog.seen.classList.remove("seen");
			void dialog.seen.offsetWidth;
			dialog.seen.classList.add("seen");
			clearTimeout(dialog.timer);
			dialog.timer = setTimeout(() => dialog.seen.classList.remove("seen"), FLASH_MS);
		}
	}

	function openTune(gesture) {
		tuning = gesture;
		inputs.clear();
		dialog.title.textContent = `Tune: ${gesture.name}`;
		dialog.how.textContent = gesture.how;
		dialog.fields.replaceChildren(...tuneFields(gesture));
		say("");
		showSeen();
		dialog.el.showModal();
		dialog.done.focus();
	}

	dialog.done.addEventListener("click", () => dialog.el.close());
	// A click on the backdrop, outside the box, closes it too.
	dialog.el.addEventListener("click", (event) => {
		if (event.target === dialog.el) {
			const box = dialog.el.getBoundingClientRect();

			if (event.clientX < box.left || event.clientX > box.right ||
			    event.clientY < box.top || event.clientY > box.bottom) {
				dialog.el.close();
			}
		}
	});
	dialog.el.addEventListener("close", () => {
		tuning = null;
		inputs.clear();
		dialog.fields.replaceChildren();
	});

	function showTune(tune) {
		if (!tune) {
			return;
		}
		lastTune = { ...lastTune, ...tune };
		for (const [id, list] of inputs) {
			for (const input of list) {
				// Not while it is being typed in.
				if (tune[id] !== undefined && document.activeElement !== input) {
					input.value = String(tune[id]);
				}
			}
		}
	}

	function tuneMessage(text = "", isError = false) {
		ui.tuneMessage.textContent = text;
		ui.tuneMessage.classList.toggle("error", isError);
	}

	ui.defaults.addEventListener("click", async () => {
		tuneMessage();
		try {
			const lines = await shell.run("gesture defaults", { quiet: true });

			for (const input of [...inputs.values()].flat()) {
				input.blur();
			}
			showTune(parseTune(lines.find((line) => line.startsWith("tune ")) || ""));
			tuneMessage("Back to the defaults.");
		} catch (err) {
			tuneMessage(err.message, true);
		}
	});

	function message(text = "", isError = false) {
		ui.message.textContent = text;
		ui.message.classList.toggle("error", isError);
	}

	const visible = () => !document.hidden && Boolean(ui.card?.offsetParent);

	function flash(tile) {
		tile.el.classList.remove("seen");
		// Restart the animation.
		void tile.el.offsetWidth;
		tile.el.classList.add("seen");
		clearTimeout(tile.timer);
		tile.timer = setTimeout(() => tile.el.classList.remove("seen"), FLASH_MS);
	}

	function show(status) {
		showTune(status.tune);
		ui.state.textContent = status.watching
			? `Watching, forward ${status.forward}${status.steps === null ? "" : `, ${status.steps} steps`}`
			: "Not watching";
		const newest = status.events.reduce((n, e) => Math.max(n, e.seq), 0);

		if (seen !== null) {
			for (const event of status.events) {
				if (event.seq <= seen) {
					continue;
				}
				const tile = tiles.get(event.name);

				counts.set(event.name, (counts.get(event.name) || 0) + 1);
				if (tile) {
					tile.count.textContent = String(counts.get(event.name));
					tile.last.textContent = event.detail;
					flash(tile);
				}
				if (tuning?.id === event.name) {
					showSeen(true);
				}
			}
		}
		seen = Math.max(seen ?? 0, newest);
		const steps = tiles.get("step");

		if (steps && status.steps !== null) {
			steps.last.textContent = `${status.steps} since watching began`;
		}

		ui.log.replaceChildren(...status.events.slice().reverse().map((event) => {
			const item = document.createElement("li");
			const known = GESTURES.find((g) => g.id === event.name);
			const ago = event.agoMs < 60000 ? `${(event.agoMs / 1000).toFixed(1)} s ago`
				: `${Math.round(event.agoMs / 60000)} min ago`;

			item.textContent = `${known ? known.name : event.name}${event.detail ? `: ${event.detail}` : ""} (${ago})`;
			return item;
		}));
		if (!status.events.length) {
			ui.log.replaceChildren(Object.assign(document.createElement("li"), {
				className: "note", textContent: "Nothing seen yet.",
			}));
		}
	}

	async function load() {
		if (loading) {
			again = true;
			return loading;
		}
		loading = (async () => {
			try {
				const status = parseGesture(await shell.run("gesture", { quiet: true }));

				supported = true;
				ui.none.hidden = true;
				ui.body.hidden = false;
				show(status);
			} catch (err) {
				if (isMissing(err)) {
					supported = false;
					ui.none.hidden = false;
					ui.body.hidden = true;
					ui.none.textContent = "This Cato's firmware has no gestures. Upgrade it (General tab, Upgrade) to use this tab.";
					ui.state.textContent = "";
				} else if (available) {
					message(err.message, true);
				}
			}
		})().finally(() => {
			loading = null;
			if (again) {
				again = false;
				if (available && visible()) {
					load();
				}
			}
		});
		return loading;
	}

	// While the tab shows, the Cato watches; it stops by itself if the renewals stop.
	function watching() {
		const showing = available && visible();

		if (showing && !renewTimer) {
			const renew = () => {
				if (!supported) {
					return;
				}
				shell.run(`gesture watch ${WATCH_S}`, { quiet: true }).then(() => load()).catch(() => {});
			};

			message();
			// What was logged before this look is not counted again.
			seen = null;
			load().then(renew);
			loadActs().catch((err) => message(err.message, true));
			renewTimer = setInterval(renew, RENEW_MS);
		} else if (!showing && renewTimer) {
			clearInterval(renewTimer);
			renewTimer = null;
			if (available && supported) {
				shell.run("gesture watch 0", { quiet: true }).catch(() => {});
			}
		}
	}

	window.addEventListener("tab-shown", watching);
	document.addEventListener("visibilitychange", watching);

	ui.clear.addEventListener("click", async () => {
		counts = new Map();
		for (const tile of tiles.values()) {
			tile.count.textContent = "";
			tile.last.textContent = "";
			tile.el.classList.remove("seen");
		}
		try {
			await shell.run("gesture clear", { quiet: true });
			seen = null;
			await load();
		} catch (err) {
			message(err.message, true);
		}
	});

	return {
		/** The Cato says these topics changed (a mask of links.CHANGED). */
		changed(mask) {
			if ((mask & CHANGED.GESTURE) && available && visible()) {
				load();
			}
		},
		/** Whether the link may be used: connected, and not busy with an upgrade. */
		setAvailable(connected, busy) {
			const was = available;

			available = connected && !busy;
			ui.clear.disabled = !available;
			ui.defaults.disabled = !available;
			for (const tile of tiles.values()) {
				tile.doesOpen.disabled = !available;
			}
			for (const control of actsDialog.devices.querySelectorAll("input, select, button")) {
				control.disabled = !available;
			}
			for (const list of inputs.values()) {
				for (const input of list) {
					input.disabled = !available;
				}
			}
			if (!connected) {
				supported = true;
				seen = null;
				ui.state.textContent = "";
				acts = null;
				actsSupported = true;
				showDoes();
				if (actsDialog.el.open) {
					actsDialog.el.close();
				}
			}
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
