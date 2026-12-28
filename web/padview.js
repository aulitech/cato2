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

/**
 * A labelled button drawn as one of the TV remote's rubber keys: its dark edge
 * showing under it, the key, then its number on it. Held, the key sinks onto
 * its edge and turns blue, as a held key does on the remote.
 */
function button(parent, number, shape, label = { x: 0, y: 0 }, { edge = true } = {}) {
	const group = el("g", { class: "pv-button", "data-button": number }, parent);

	if (edge) {
		const under = shape.cloneNode();

		under.removeAttribute("fill");
		under.setAttribute("class", "pv-edge");
		under.setAttribute("transform", "translate(0 3)");
		group.append(under);
	}
	shape.classList.add("pv-top");
	group.append(shape);
	const text = el("text", { x: label.x, y: label.y, class: "pv-number" }, group);

	text.textContent = String(number);
	return group;
}

/** Draws the controller into an <svg>, at rest (the user guide draws one too: guidepics.js). */
export function drawController(svg) {
	svg.setAttribute("viewBox", "0 0 400 250");
	svg.innerHTML = `
<defs>
	<!-- The TV remote's colours (index.html, #tv-pad): its body, its keys, a held key. -->
	<linearGradient id="pv-body" x1="0.2" y1="0" x2="0.8" y2="1">
		<stop offset="0" stop-color="#3d434d"/>
		<stop offset="0.45" stop-color="#23272e"/>
		<stop offset="1" stop-color="#16191e"/>
	</linearGradient>
	<radialGradient id="pv-sheen" cx="0.35" cy="0.1" r="0.7">
		<stop offset="0" stop-color="#ffffff" stop-opacity="0.12"/>
		<stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
	</radialGradient>
	<linearGradient id="pv-key" x1="0" y1="0" x2="0" y2="1">
		<stop offset="0" stop-color="#4a515c"/>
		<stop offset="0.55" stop-color="#343a43"/>
		<stop offset="1" stop-color="#2a2f37"/>
	</linearGradient>
	<linearGradient id="pv-held" x1="0" y1="0" x2="0" y2="1">
		<stop offset="0" stop-color="#1f6fb2"/>
		<stop offset="1" stop-color="#17578d"/>
	</linearGradient>
	<radialGradient id="pv-cap" cx="0.45" cy="0.3" r="0.75">
		<stop offset="0" stop-color="#5a626e"/>
		<stop offset="1" stop-color="#2e343c"/>
	</radialGradient>
	<radialGradient id="pv-ring" cx="0.5" cy="0.35" r="0.7">
		<stop offset="0" stop-color="#3a4049"/>
		<stop offset="1" stop-color="#22262d"/>
	</radialGradient>
	${[["green", "#4aa36a", "#2f7a4b"], ["red", "#d0453d", "#9e2a23"], ["purple", "#9466d1", "#64409a"], ["yellow", "#d1a640", "#9c7a22"]]
		.map(([name, top, bottom]) => `<linearGradient id="pv-${name}" x1="0" y1="0" x2="0" y2="1">
		<stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`).join("\n\t")}
	<filter id="pv-shadow" x="-10%" y="-10%" width="120%" height="135%">
		<feDropShadow dx="0" dy="7" stdDeviation="7" flood-color="#000" flood-opacity="0.35"/>
	</filter>
</defs>`;
	const shoulders = el("g", {}, svg);
	const body = el("g", { filter: "url(#pv-shadow)" }, svg);
	const controls = el("g", {}, svg);

	// Triggers (7, 8) behind the bumpers (5, 6), on top of the body.
	button(shoulders, 7, el("path", { d: "M80 26 q4 -24 38 -25 q30 0 38 20 z", fill: "url(#pv-key)", class: "pv-shoulder" }), { x: 118, y: 16 });
	button(shoulders, 8, el("path", { d: "M320 26 q-4 -24 -38 -25 q-30 0 -38 20 z", fill: "url(#pv-key)", class: "pv-shoulder" }), { x: 282, y: 16 });
	button(shoulders, 5, el("rect", { x: 66, y: 21, width: 100, height: 18, rx: 9, fill: "url(#pv-key)", class: "pv-shoulder" }), { x: 116, y: 34 });
	button(shoulders, 6, el("rect", { x: 234, y: 21, width: 100, height: 18, rx: 9, fill: "url(#pv-key)", class: "pv-shoulder" }), { x: 284, y: 34 });

	// The body: two grips joined across the middle.
	const outline = "M110 46 C150 40 250 40 290 46 C345 52 372 92 386 150 C398 200 388 238 356 242 "
		+ "C330 245 312 222 296 200 C286 186 274 180 260 180 L140 180 C126 180 114 186 104 200 "
		+ "C88 222 70 245 44 242 C12 238 2 200 14 150 C28 92 55 52 110 46 Z";

	el("path", { d: outline, fill: "url(#pv-body)", stroke: "#0d0f12", "stroke-width": 2 }, body);
	el("path", { d: outline, fill: "url(#pv-sheen)" }, body);
	// The name, as at the foot of the remote.
	el("text", { x: 200, y: 76, class: "pv-brandmark", "aria-hidden": "true" }, body).textContent = "CATO";

	// The left stick, the Cato's: a well, and a cap that moves (11 when pressed in).
	el("circle", { cx: LEFT_STICK.x, cy: LEFT_STICK.y, r: 34, class: "pv-well" }, controls);
	el("circle", { cx: LEFT_STICK.x, cy: LEFT_STICK.y, r: STICK_TRAVEL, class: "pv-reach" }, controls);
	const cap = button(controls, 11, el("circle", { cx: 0, cy: 0, r: 22, fill: "url(#pv-cap)", class: "pv-cap" }), { x: 0, y: 5 },
	                   { edge: false });

	cap.setAttribute("id", "pv-stick");
	cap.setAttribute("transform", `translate(${LEFT_STICK.x} ${LEFT_STICK.y})`);
	cap.insertBefore(el("circle", { cx: 0, cy: 0, r: 15, class: "pv-cap-ring" }), cap.querySelector("text"));

	// The right stick: still, as the Cato has no second one; it presses (12).
	el("circle", { cx: RIGHT_STICK.x, cy: RIGHT_STICK.y, r: 30, class: "pv-well" }, controls);
	button(controls, 12, el("circle", { cx: RIGHT_STICK.x, cy: RIGHT_STICK.y, r: 20, fill: "url(#pv-cap)", class: "pv-cap pv-still" }),
	       { x: RIGHT_STICK.x, y: RIGHT_STICK.y + 5 }, { edge: false });

	// The pad (13 up, 14 down, 15 left, 16 right): a cross of keys on a raised
	// ring, as the remote's directions sit on theirs.
	el("circle", { cx: DPAD.x, cy: DPAD.y + 3, r: 40, fill: "#0d0f12" }, controls);
	el("circle", { cx: DPAD.x, cy: DPAD.y, r: 40, fill: "url(#pv-ring)", class: "pv-ring" }, controls);
	const arm = (dx, dy, w, h) => el("rect", { x: DPAD.x + dx, y: DPAD.y + dy, width: w, height: h, rx: 5, fill: "url(#pv-key)", class: "pv-key" });

	button(controls, 13, arm(-10, -33, 20, 22), { x: DPAD.x, y: DPAD.y - 17 });
	button(controls, 14, arm(-10, 11, 20, 22), { x: DPAD.x, y: DPAD.y + 27 });
	button(controls, 15, arm(-33, -10, 22, 20), { x: DPAD.x - 22, y: DPAD.y + 5 });
	button(controls, 16, arm(11, -10, 22, 20), { x: DPAD.x + 22, y: DPAD.y + 5 });

	// Face buttons (1 bottom, 2 right, 3 left, 4 top), each its own colour,
	// shaded as the remote's red power key is. None blue: blue is held.
	for (const [number, dx, dy, hue] of [[1, 0, 24, "green"], [2, 24, 0, "red"], [3, -24, 0, "purple"], [4, 0, -24, "yellow"]]) {
		button(controls, number, el("circle", { cx: FACE.x + dx, cy: FACE.y + dy, r: 13, fill: `url(#pv-${hue})`, class: "pv-face" }),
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
