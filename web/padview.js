// SPDX-License-Identifier: MIT
//
// The Game controller tab's picture of the controller: its stick and its 16
// buttons as the Cato reports them to the device it is on for, live. The
// firmware (0.20.4 on) puts the game controller after the orientation in each
// frame of the orientation stream (README, "Orientation stream"): flags, the
// buttons, then the stick X and Y. The stream runs while the picture shows:
// the tab in view, and its settings there (#pad-settings, which controls.js
// shows for firmware with a game controller).
//
// Buttons are where the usual gamepad layout has them, numbered as the Tapper
// and Gestures tabs number them: 1–4 the face buttons (bottom, right, left,
// top), 5 and 6 the bumpers, 7 and 8 the triggers, 9 Back, 10 Start, 11 and 12
// the sticks pressed in, 13–16 the pad (up, down, left, right). The Cato has
// one stick, the left; the right one only presses (button 12).

const $ = (id) => document.getElementById(id);
const SVG = "http://www.w3.org/2000/svg";

const PAD_OFFSET = 10; // after the quaternion (8) and the 6D position (2)
const PAD_LEN = 7;
const ON = 1;
const HEARD = 2;
const SNOOZING = 4;
const STICK_TRAVEL = 17; // how far the stick's cap moves at full tilt, in the picture's units
const QUIET_MS = 1500; // no frame for this long: the readings have stopped
const HOLD_MS = 150; // a press is shown at least this long

// [button, shape] in a 400 × 250 picture.
const LEFT_STICK = { x: 118, y: 104 };
const RIGHT_STICK = { x: 246, y: 168 };
const FACE = { x: 286, y: 104 };
const DPAD = { x: 154, y: 168 };

function el(name, attrs = {}, parent = null) {
	const node = document.createElementNS(SVG, name);

	for (const [key, value] of Object.entries(attrs)) {
		node.setAttribute(key, value);
	}
	parent?.append(node);
	return node;
}

/** A labelled button: the shape, then its number on it. */
function button(parent, number, shape, label = { x: 0, y: 0 }) {
	const group = el("g", { class: "pv-button", "data-button": number }, parent);

	group.append(shape);
	const text = el("text", { x: label.x, y: label.y, class: "pv-number" }, group);

	text.textContent = String(number);
	return group;
}

function drawController(svg) {
	svg.setAttribute("viewBox", "0 0 400 250");
	svg.innerHTML = `
<defs>
	<linearGradient id="pv-body" x1="0" y1="0" x2="0" y2="1">
		<stop offset="0" stop-color="#4b5563"/>
		<stop offset="0.55" stop-color="#2b313b"/>
		<stop offset="1" stop-color="#1b1f26"/>
	</linearGradient>
	<radialGradient id="pv-sheen" cx="0.35" cy="0.15" r="0.75">
		<stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/>
		<stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
	</radialGradient>
	<radialGradient id="pv-well" cx="0.5" cy="0.4" r="0.6">
		<stop offset="0" stop-color="#0b0d10"/>
		<stop offset="1" stop-color="#232830"/>
	</radialGradient>
	<radialGradient id="pv-cap" cx="0.4" cy="0.3" r="0.75">
		<stop offset="0" stop-color="#6b7280"/>
		<stop offset="0.7" stop-color="#30363f"/>
		<stop offset="1" stop-color="#16191e"/>
	</radialGradient>
	<radialGradient id="pv-key" cx="0.4" cy="0.3" r="0.8">
		<stop offset="0" stop-color="#5b626d"/>
		<stop offset="1" stop-color="#1f242b"/>
	</radialGradient>
	<linearGradient id="pv-shoulder" x1="0" y1="0" x2="0" y2="1">
		<stop offset="0" stop-color="#5b626d"/>
		<stop offset="1" stop-color="#262b33"/>
	</linearGradient>
	<filter id="pv-shadow" x="-10%" y="-10%" width="120%" height="130%">
		<feDropShadow dx="0" dy="5" stdDeviation="5" flood-color="#000" flood-opacity="0.35"/>
	</filter>
	<filter id="pv-glow" x="-50%" y="-50%" width="200%" height="200%">
		<feGaussianBlur stdDeviation="3" result="blur"/>
		<feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
	</filter>
</defs>`;
	const shoulders = el("g", {}, svg);
	const body = el("g", { filter: "url(#pv-shadow)" }, svg);
	const controls = el("g", {}, svg);

	// Triggers (7, 8) behind the bumpers (5, 6), on top of the body.
	button(shoulders, 7, el("path", { d: "M80 26 q4 -24 38 -25 q30 0 38 20 z", class: "pv-shoulder" }), { x: 118, y: 16 });
	button(shoulders, 8, el("path", { d: "M320 26 q-4 -24 -38 -25 q-30 0 -38 20 z", class: "pv-shoulder" }), { x: 282, y: 16 });
	button(shoulders, 5, el("rect", { x: 66, y: 21, width: 100, height: 18, rx: 9, class: "pv-shoulder" }), { x: 116, y: 34 });
	button(shoulders, 6, el("rect", { x: 234, y: 21, width: 100, height: 18, rx: 9, class: "pv-shoulder" }), { x: 284, y: 34 });

	// The body: two grips joined across the middle.
	const outline = "M110 46 C150 40 250 40 290 46 C345 52 372 92 386 150 C398 200 388 238 356 242 "
		+ "C330 245 312 222 296 200 C286 186 274 180 260 180 L140 180 C126 180 114 186 104 200 "
		+ "C88 222 70 245 44 242 C12 238 2 200 14 150 C28 92 55 52 110 46 Z";

	el("path", { d: outline, fill: "url(#pv-body)", stroke: "#0f1216", "stroke-width": 2 }, body);
	el("path", { d: outline, fill: "url(#pv-sheen)" }, body);

	// The left stick, the Cato's: a well, and a cap that moves (11 when pressed in).
	el("circle", { cx: LEFT_STICK.x, cy: LEFT_STICK.y, r: 34, fill: "url(#pv-well)", stroke: "#0b0d10", "stroke-width": 2 }, controls);
	el("circle", { cx: LEFT_STICK.x, cy: LEFT_STICK.y, r: STICK_TRAVEL, class: "pv-reach" }, controls);
	const cap = button(controls, 11, el("circle", { cx: 0, cy: 0, r: 22, fill: "url(#pv-cap)", class: "pv-cap" }), { x: 0, y: 5 });

	cap.setAttribute("id", "pv-stick");
	cap.setAttribute("transform", `translate(${LEFT_STICK.x} ${LEFT_STICK.y})`);
	cap.insertBefore(el("circle", { cx: 0, cy: 0, r: 15, class: "pv-cap-ring" }), cap.querySelector("text"));

	// The right stick: still, as the Cato has no second one; it presses (12).
	el("circle", { cx: RIGHT_STICK.x, cy: RIGHT_STICK.y, r: 30, fill: "url(#pv-well)", stroke: "#0b0d10", "stroke-width": 2 }, controls);
	button(controls, 12, el("circle", { cx: RIGHT_STICK.x, cy: RIGHT_STICK.y, r: 20, fill: "url(#pv-cap)", class: "pv-cap pv-still" }),
	       { x: RIGHT_STICK.x, y: RIGHT_STICK.y + 5 });

	// The pad (13 up, 14 down, 15 left, 16 right).
	el("rect", { x: DPAD.x - 34, y: DPAD.y - 11, width: 68, height: 22, rx: 4, fill: "#15181d" }, controls);
	el("rect", { x: DPAD.x - 11, y: DPAD.y - 34, width: 22, height: 68, rx: 4, fill: "#15181d" }, controls);
	const arm = (dx, dy, w, h) => el("rect", { x: DPAD.x + dx, y: DPAD.y + dy, width: w, height: h, rx: 3, fill: "url(#pv-key)", class: "pv-key" });

	button(controls, 13, arm(-10, -33, 20, 22), { x: DPAD.x, y: DPAD.y - 17 });
	button(controls, 14, arm(-10, 11, 20, 22), { x: DPAD.x, y: DPAD.y + 27 });
	button(controls, 15, arm(-33, -10, 22, 20), { x: DPAD.x - 22, y: DPAD.y + 5 });
	button(controls, 16, arm(11, -10, 22, 20), { x: DPAD.x + 22, y: DPAD.y + 5 });

	// Face buttons (1 bottom, 2 right, 3 left, 4 top), each its own colour.
	for (const [number, dx, dy, hue] of [[1, 0, 24, "#3f8f5a"], [2, 24, 0, "#a5463f"], [3, -24, 0, "#3f6fa5"], [4, 0, -24, "#a5893f"]]) {
		button(controls, number, el("circle", { cx: FACE.x + dx, cy: FACE.y + dy, r: 13, fill: hue, class: "pv-face" }),
		       { x: FACE.x + dx, y: FACE.y + dy + 5 });
	}

	// Back (9) and Start (10), between.
	button(controls, 9, el("rect", { x: 176, y: 94, width: 20, height: 12, rx: 6, fill: "url(#pv-key)", class: "pv-key" }), { x: 186, y: 120 });
	button(controls, 10, el("rect", { x: 204, y: 94, width: 20, height: 12, rx: 6, fill: "url(#pv-key)", class: "pv-key" }), { x: 214, y: 120 });

	return {
		cap,
		buttons: [...svg.querySelectorAll(".pv-button")].reduce((all, group) => {
			all[Number(group.dataset.button)] = group;
			return all;
		}, {}),
	};
}

/** A direction and how far, in words: "right 40%", or "" in the middle. */
function axisWords(value, negative, positive) {
	const percent = Math.round(Math.abs(value) * 20) * 5;

	return percent === 0 ? "" : `${value < 0 ? negative : positive} ${percent}%`;
}

/**
 * @param orientation  the Orientation panel's (orientation.js), whose stream
 *                     carries the game controller
 * @returns {{ setConnected(connected: boolean): void }}
 */
export function initPadView({ orientation }) {
	const figure = $("pad-view");
	const svg = $("pad-view-svg");
	const note = $("pad-view-note");
	const readout = $("pad-view-readout");
	const { cap, buttons } = drawController(svg);
	const settings = $("pad-settings");
	let connected = false;
	let stop = null; // ends the listening, while it goes on
	let lastFrame = 0;
	let quietTimer = null;
	let shownNote = null;
	let shownReadout = null;
	const heldUntil = new Array(17).fill(0);

	const showing = () => connected && !document.hidden && Boolean(settings.offsetParent);

	function say(text) {
		if (text !== shownNote) {
			shownNote = text;
			note.textContent = text;
		}
	}

	function setReadout(text) {
		if (text !== shownReadout) {
			shownReadout = text;
			readout.textContent = text;
		}
	}

	function show({ on, heard, snoozing, buttons: pressed, x, y }) {
		const now = performance.now();

		figure.classList.toggle("off", !on);
		cap.setAttribute("transform", `translate(${LEFT_STICK.x + x * STICK_TRAVEL} ${LEFT_STICK.y + y * STICK_TRAVEL})`);
		const down = [];

		for (let number = 1; number <= 16; number++) {
			if (pressed & (1 << (number - 1))) {
				heldUntil[number] = now + HOLD_MS;
			}
			const lit = on && heldUntil[number] > now;

			buttons[number].classList.toggle("down", lit);
			if (lit) {
				down.push(number);
			}
		}
		if (!on) {
			say("The game controller is off for every device. Enable it above to see it move.");
			setReadout("");
			return;
		}
		say(snoozing
			? "The Cato is snoozing: the stick rests in the middle until you move your head."
			: heard
				? "Live: what the Cato sends."
				: "No device is listening to the game controller yet, so this is what the Cato would send.");
		const where = [axisWords(x, "left", "right"), axisWords(y, "up", "down")].filter(Boolean).join(", ");

		setReadout(`Stick: ${where || "middle"}. Buttons down: ${down.length ? down.join(", ") : "none"}.`);
	}

	function onFrame(q, value) {
		lastFrame = performance.now();
		if (!value || value.byteLength < PAD_OFFSET + PAD_LEN) {
			figure.classList.add("off");
			say("Upgrade the Cato's firmware to 0.20.4 or later (General tab) to see the controller move.");
			setReadout("");
			return;
		}
		const flags = value.getUint8(PAD_OFFSET);

		show({
			on: Boolean(flags & ON),
			heard: Boolean(flags & HEARD),
			snoozing: Boolean(flags & SNOOZING),
			buttons: value.getUint16(PAD_OFFSET + 1, true),
			x: value.getInt16(PAD_OFFSET + 3, true) / 32767,
			y: value.getInt16(PAD_OFFSET + 5, true) / 32767,
		});
	}

	function checkQuiet() {
		if (stop && performance.now() - lastFrame > QUIET_MS) {
			figure.classList.add("off");
			say("Waiting for readings from the Cato…");
			setReadout("");
		}
	}

	function resting() {
		figure.classList.add("off");
		cap.setAttribute("transform", `translate(${LEFT_STICK.x} ${LEFT_STICK.y})`);
		for (const group of Object.values(buttons)) {
			group.classList.remove("down");
		}
		heldUntil.fill(0);
		setReadout("");
	}

	function update() {
		const wanted = showing() && orientation.streams;

		if (wanted && !stop) {
			lastFrame = performance.now();
			say("Waiting for readings from the Cato…");
			stop = orientation.listen(onFrame);
			quietTimer = setInterval(checkQuiet, 500);
		} else if (!wanted && stop) {
			stop();
			stop = null;
			clearInterval(quietTimer);
			quietTimer = null;
			resting();
		}
		if (!connected) {
			say("Connect to see the game controller.");
		} else if (!wanted && !orientation.streams) {
			say("This Cato's firmware sends no readings to MyCato. Upgrade it (General tab) to see the controller move.");
		}
	}

	// Choosing what presses a button (controls.js): a button clicked here finds
	// its row there; the row being set is outlined here; each says what presses it.
	for (const [number, group] of Object.entries(buttons)) {
		const title = el("title", {}, group);

		title.textContent = `Button ${number}`;
		group.addEventListener("click", () => window.dispatchEvent(new CustomEvent("pad-picked", { detail: Number(number) })));
	}
	window.addEventListener("pad-chosen", ({ detail }) => {
		for (const [number, group] of Object.entries(buttons)) {
			group.classList.toggle("chosen", Number(number) === detail);
		}
	});
	window.addEventListener("pad-layout", ({ detail }) => {
		detail.forEach((text, i) => {
			buttons[i + 1].querySelector("title").textContent = text;
		});
	});

	window.addEventListener("tab-shown", update);
	document.addEventListener("visibilitychange", update);
	// Shown or hidden by controls.js once it knows what the firmware has.
	new MutationObserver(update).observe(settings, { attributes: true, attributeFilter: ["hidden"] });
	resting();
	update();

	return {
		setConnected(value) {
			connected = value;
			update();
		},
	};
}
