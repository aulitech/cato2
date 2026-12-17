// SPDX-License-Identifier: MIT
//
// The Calibrate tab: setting a Cato up for the person who wears it, one step at a
// time.
//
//  1. The names, at the top of the General tab since web app 0.23.1 (the Calibrate
//     tab numbers the rest from 1): the wearer's name and the helper's, kept
//     in the Cato's settings ("start", src/start.c), so any MyCato that
//     connects shows them.
//  2. Quiet: for every paired device, the pointer off and every HID report
//     but Orientation, so nothing moves, types or clicks while it is put on.
//  3. The fit: keep still, shake and nod, keep still again. The Cato's tilt
//     (which way is up, as it feels gravity) before and after should match:
//     if it does not, the Cato moved on the head.
//  4. The screen: looking at the middle of the screen, then down to its
//     bottom edge. The nod turns the head about its left-right axis, so the
//     way the face points is square to that and level: the Cato's side
//     nearest to it is the one that faces the screen ("hid air forward"), for
//     every paired device.
//  5. The pointer: looking from a circle on the left to one on the right,
//     and from an upper one to a lower one, at the usual pace. Speed is
//     pointer counts per degree turned: the circles' distance apart, in
//     counts, over how far the head turned, about the vertical across and
//     about a level axis up and down. And the acceleration ("hid air accel":
//     the turning rate at which the speed applies; slower moves less, faster
//     more) is the rate at which the turns made would have brought the
//     pointer exactly onto the circles. For every paired device.
//
// Steps 2 to 4 depend on nothing but the orientation stream: not on the
// pointer, its settings, or a computer being connected as a mouse. What 4
// and 5 find is then written to every paired device's pointer settings.
//
// Steps 2 to 4 go only by the Cato's orientation, streamed while they run
// (orientation.js), and the person looks only at circles near the middle of
// MyCato's window, never at the screen's edges, where a head mouse would
// open the Dock or a hot corner. Which steps are done is kept on the Cato.

import { CHANGED } from "./links.js";
import { rotationMatrix } from "./orientation.js";
import { ShellError } from "./shell.js";
import { autoSave, cleanPersonName } from "./namefield.js";

const $ = (id) => document.getElementById(id);
const DEG = 180 / Math.PI;

export const STEPS = ["names", "quiet", "fit", "screen", "pointer"];
const CHECKS = ["fit", "screen", "pointer"]; // the steps that watch the orientation
const FULLSCREEN_SETTLE_MS = 600; // at most, for the window to take its full-screen size
const NAME_BYTES = 63; // as in src/start.c
const NAME_CHARS = 40; // the fields' maxlength

const STILL_DEG = 5; // turning less than this from where it stopped is keeping still
const DRIFT = 0.02; // where it stopped follows it this much a sample (50 a second): slow sway is still
const STILL_MS = 3000; // keeping still this long, counted down
const TICK_MS = 100; // the countdowns are drawn this often
const PHASE_MS = 60000; // each thing asked for, at most
const QUIET_MS = 4000; // no orientation from the Cato for this long: something is wrong
const MOVED_DEG = 8; // a small shake or nod turns at least this far
const SHAKE_MS = 3000; // shaking and nodding go on for at least this long
const SLIP_DEG = 10; // the Cato's tilt changed more than this: it moved on the head
const NOD_DEG = 6; // looking down from the upper circle to the lower turns at least this far
const MEASURE_DEG = 3; // the head turns at least this far between circles, to measure by
const MOVING_DPS = 5; // turning slower than this (deg/s) is not moving between circles
const SPEED_MAX = 200; // pointer counts per degree, as the firmware takes them
const ACCEL_MIN = 10; // deg/s: lower would make the pointer race on any quick turn
const ACCEL_MAX = 250; // as the firmware takes it
const SQUARE = 0.8; // a side this square to the face (cosine) faces the screen squarely
const UPRIGHT = 0.8; // a side this close to vertical cannot face the screen

/** Thrown to leave a check the user stopped: not a failure. */
class Stopped extends Error {}

/**
 * The reply to "start": { user, helper, done: [steps] }.
 */
export function parseStart(lines) {
	const find = (pattern) => lines.map((line) => pattern.exec(line)).find(Boolean);
	const user = find(/^user "(.*)"$/);
	const helper = find(/^helper "(.*)"$/);
	const done = find(/^done:(.*)$/);

	if (!user || !helper || !done) {
		throw new Error("Unexpected reply to start");
	}
	return {
		user: user[1],
		helper: helper[1],
		done: done[1].trim() === "none" ? [] : done[1].trim().split(/\s+/),
	};
}

/**
 * A name as the Cato's command line takes it: printable ASCII only, so every
 * other byte of its UTF-8, and "%", as %XX (src/start.c turns them back).
 */
export function nameArgument(name) {
	return [...new TextEncoder().encode(name)].map((byte) =>
		byte < 0x80 && byte !== 0x25 ? String.fromCharCode(byte)
			: `%${byte.toString(16).toUpperCase().padStart(2, "0")}`).join("");
}

/** Why the Cato would refuse a name, or "" if it takes it. */
export function nameProblem(name) {
	if (new TextEncoder().encode(name).length > NAME_BYTES) {
		return "That name is too long for the Cato.";
	}
	if (/["\\\u0000-\u001f\u007f]/.test(name)) {
		return "Names cannot have quotes (\") or backslashes (\\).";
	}
	return "";
}

/** The angle between two orientations, in degrees. */
export function turnBetween(a, b) {
	const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);

	return 2 * Math.acos(Math.min(1, dot)) * DEG;
}

/** Orientation a, moved the fraction f of the way to b (for small turns). */
export function blend(a, b, f) {
	const sign = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
	const mixed = a.map((v, i) => v * (1 - f) + sign * b[i] * f);
	const norm = Math.hypot(...mixed);

	return mixed.map((v) => v / norm);
}

/** Up, as the Cato feels gravity, in its own axes. */
export function upOf(q) {
	return rotationMatrix(q)[2];
}

/** The angle between two directions, in degrees. */
export function angleBetween(a, b) {
	const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

	return Math.acos(Math.max(-1, Math.min(1, dot / (Math.hypot(...a) * Math.hypot(...b))))) * DEG;
}

/**
 * The Cato's side that faces the screen, from its orientation looking at the
 * middle of the screen (at) and then down at its bottom edge (down).
 * Returns { axis: "+x" etc., square: cosine of its angle from the face's
 * direction } or { problem: "small" | "turned" | "upright" }.
 */
export function screenSide(at, down) {
	const r0 = rotationMatrix(at);
	const r1 = rotationMatrix(down);
	// The turn from one to the other, in the room: r1 r0ᵀ.
	const d = [0, 1, 2].map((i) => [0, 1, 2].map((j) =>
		r1[i][0] * r0[j][0] + r1[i][1] * r0[j][1] + r1[i][2] * r0[j][2]));
	const turn = Math.acos(Math.max(-1, Math.min(1, (d[0][0] + d[1][1] + d[2][2] - 1) / 2))) * DEG;
	const axis = [d[2][1] - d[1][2], d[0][2] - d[2][0], d[1][0] - d[0][1]];
	const length = Math.hypot(...axis);

	if (turn < NOD_DEG || length < 1e-6) {
		return { problem: "small" };
	}
	// A nod turns about a level axis: one that is mostly vertical was a turn
	// of the head to the side.
	if (Math.abs(axis[2] / length) > 0.5) {
		return { problem: "turned" };
	}

	// Level and square to the nod's axis: the face's direction, or its back.
	let face = [axis[1], -axis[0], 0];
	const flat = Math.hypot(face[0], face[1]);

	face = face.map((v) => v / flat);
	// Looking down, the face's direction tips down (the height of d·face falls).
	if (d[2][0] * face[0] + d[2][1] * face[1] > 0) {
		face = face.map((v) => -v);
	}

	// In the Cato's own axes, as it was looking at the screen.
	const own = [0, 1, 2].map((i) => r0[0][i] * face[0] + r0[1][i] * face[1] + r0[2][i] * face[2]);
	const i = [0, 1, 2].reduce((best, k) => (Math.abs(own[k]) > Math.abs(own[best]) ? k : best), 0);

	if (Math.abs(r0[2][i]) > UPRIGHT) {
		return { problem: "upright" };
	}
	return { axis: `${own[i] < 0 ? "-" : "+"}${"xyz"[i]}`, square: Math.abs(own[i]) };
}

/**
 * The turn from orientation a to b, in degrees, in two parts: about the
 * vertical (across: looking left or right) and about a level axis (down:
 * looking up or down). From the orientations alone, however the Cato is worn.
 */
export function turnParts(a, b) {
	const r0 = rotationMatrix(a);
	const r1 = rotationMatrix(b);
	// The turn in the room: r1 r0ᵀ, as an axis times an angle.
	const d = [0, 1, 2].map((i) => [0, 1, 2].map((j) =>
		r1[i][0] * r0[j][0] + r1[i][1] * r0[j][1] + r1[i][2] * r0[j][2]));
	const angle = Math.acos(Math.max(-1, Math.min(1, (d[0][0] + d[1][1] + d[2][2] - 1) / 2)));
	const axis = [d[2][1] - d[1][2], d[0][2] - d[2][0], d[1][0] - d[0][1]];
	const length = Math.hypot(...axis);

	if (length < 1e-9) {
		return { across: 0, down: 0 };
	}

	const turn = axis.map((v) => (v / length) * angle * DEG);

	return { across: Math.abs(turn[2]), down: Math.hypot(turn[0], turn[1]) };
}

/**
 * The turning rate (deg/s) at which a turn's samples ([{ t, q }], t in ms)
 * would move the pointer, with acceleration at that rate, as far as without
 * acceleration: the rate weighted by itself, Σ rate² dt / Σ rate dt. The
 * firmware's gain is speed × rate / accel, so with this as accel the turn
 * lands where looking says. Null if the samples hold no turn.
 */
export function usualRate(samples) {
	let turned = 0;
	let weighted = 0;

	for (let i = 1; i < samples.length; i++) {
		const dt = (samples[i].t - samples[i - 1].t) / 1000;

		if (dt <= 0 || dt > 0.2) {
			continue;
		}

		const rate = turnBetween(samples[i - 1].q, samples[i].q) / dt;

		if (rate >= MOVING_DPS) {
			turned += rate * dt;
			weighted += rate * rate * dt;
		}
	}
	return turned > 0 ? weighted / turned : null;
}

/**
 * Pointer counts for a distance on the page in CSS pixels. A Mac moves its
 * pointer in points, which CSS pixels are; elsewhere a count is a device
 * pixel.
 */
export function countsFor(cssPixels, platform = navigator.userAgentData?.platform || navigator.platform || "",
			  pixelRatio = window.devicePixelRatio || 1) {
	return /mac/i.test(platform) ? cssPixels : cssPixels * pixelRatio;
}

/**
 * @param shell        ShellRunner
 * @param orientation  initOrientation()'s: listen(), streams
 * @param controls     initControls()'s: quietReports(), setForwardAll(), setPointerAll()
 */
export function initStart({ shell, orientation, controls }) {
	const ui = {
		live: $("start-live"),
		none: $("start-none"),
		remote: $("start-remote"),
		user: $("start-user"),
		helper: $("start-helper"),
		quiet: $("start-quiet"),
		fit: $("start-fit"),
		screen: $("start-screen"),
		pointer: $("start-pointer"),
		stop: $("start-cancel"),
	};
	const buttons = [ui.quiet, ui.fit, ui.screen, ui.pointer];
	let available = false; // connected, and not busy with an upgrade
	let remote = null; // in a helper's page (helper.js): the Cato's user's name
	let remoteRun = null; // there: (step, or null to stop) => asks the user's page
	let remoteRunning = null; // there: the step the user's page is running
	let supported = true; // the firmware has "start"
	let running = null; // the step under way: "quiet", "fit", "screen" or "pointer"
	const names = { user: "", helper: "" }; // as the Cato last said
	let stopRun = null; // stops the check under way

	// The names are on the General tab, the steps on this one.
	const visible = () => ["start", "device"].some((tab) => $(`panel-${tab}`)?.classList.contains("open")) &&
		!document.hidden;

	function say(step, text = "", isError = false) {
		const message = $(`start-${step}-message`);

		message.textContent = text;
		message.classList.toggle("error", isError);
	}

	function instruct(step, text = "") {
		$(`start-${step}-step`).textContent = text;
		target.say.textContent = text;
	}

	// The circles to look at, near the middle of the window: a head mouse
	// follows the head, and the screen's edges (the Dock, hot corners) are
	// where it must not go. look(at, also) lights the circle at "middle" or
	// "below", shows the one at also dimmed, and puts what to do beside the
	// lit one; look(null) hides them.
	const target = { el: $("start-target"), say: null, count: null };

	function look(at, also = null) {
		target.el.hidden = !at;
		for (const dot of target.el.querySelectorAll(".start-dot")) {
			const lit = dot.dataset.at === at;

			dot.hidden = !lit && dot.dataset.at !== also;
			dot.classList.toggle("on", lit);
			if (lit) {
				target.say = dot.querySelector(".start-dot-say");
				target.count = dot.querySelector(".start-dot-count");
			}
		}
		if (!at) {
			target.say = null;
			target.count = null;
		}
		target.say ??= { textContent: "" };
		target.count ??= { textContent: "" };
	}

	look(null);

	function showDone(done) {
		for (const step of STEPS) {
			const mark = $(`start-${step}-done`);

			// None for the names, on the General tab.
			if (mark) {
				mark.textContent = done.includes(step) ? "✓ Done" : "";
			}
		}
	}

	function update() {
		for (const button of buttons) {
			// Steps 2 to 4 watch the wearer turn towards their own screen: not from a helper's.
			button.disabled = !available || Boolean(running) || Boolean(remoteRunning) ||
				(remote !== null && !remoteRun && CHECKS.some((step) => ui[step] === button));
		}
		ui.remote.hidden = remote === null;
		ui.remote.textContent = remote === null ? ""
			: remoteRun
				? `Steps 2 to 4 run on ${remote}'s screen, and measure how the Cato turns towards it: ` +
				  `${remote} follows the circles there. Their countdowns show here too.`
				: `Steps 2 to 4 run on ${remote}'s screen. Ask for control to start them from here.`;
		ui.user.disabled = !available || !supported;
		ui.helper.disabled = ui.user.disabled;
		const under = running ?? remoteRunning;

		ui.stop.hidden = !CHECKS.includes(under);
		// Beside the check's own button, where the eye already is.
		if (!ui.stop.hidden) {
			ui[under].after(ui.stop);
		}
		ui.none.hidden = supported;
		ui.none.textContent = "This Cato's firmware cannot keep the names or the steps done. " +
			"Upgrade it on the General tab; the other steps work meanwhile.";
	}

	async function load() {
		let start;

		try {
			start = parseStart(await shell.run("start", { quiet: true }));
		} catch (err) {
			if (err instanceof ShellError) {
				supported = false;
				showDone([]);
				update();
				return;
			}
			throw err;
		}
		supported = true;
		names.user = start.user;
		names.helper = start.helper;
		// Not over what is being typed: it is saved when left.
		for (const field of ["user", "helper"]) {
			if (document.activeElement !== ui[field]) {
				ui[field].value = names[field];
			}
		}
		showDone(start.done);
		update();
	}

	const reload = () => {
		if (available && visible()) {
			load().catch(() => {});
		}
	};

	/** Marks a step done on the Cato, if its firmware keeps them. */
	async function markDone(step) {
		if (supported) {
			await shell.run(`start done ${step}`, { quiet: true });
			await load();
		}
	}

	/** Brings a step's heading to the top of the view, with what to do and its countdown under it. */
	function toTop(step) {
		const head = $(`start-${step}-done`).closest("h3");
		const body = head.closest(".card-body");
		let scroller = body.parentElement;

		while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
			scroller = scroller.parentElement;
		}
		// The last steps have too little under them to come to the top: room
		// is made under the tab, as much as that takes.
		body.style.paddingBottom = "";
		const view = scroller ? scroller.clientHeight : window.innerHeight;
		const below = body.getBoundingClientRect().bottom - head.getBoundingClientRect().top;

		if (below < view) {
			body.style.paddingBottom = `${view - below + 16}px`;
		}
		// At once: a smooth scroll is cut short by the countdown redrawing, and a
		// jump is easier to follow with a head mouse.
		head.scrollIntoView({ block: "start", behavior: "instant" });
	}

	/** Runs one step: the others wait, and what goes wrong is said under it. */
	async function run(step, task) {
		if (running || !available) {
			return;
		}
		running = step;
		update();
		say(step);
		if (!fullHere()) { // in full screen the step is all there is
			toTop(step);
		}
		try {
			await task();
		} catch (err) {
			if (!(err instanceof Stopped)) {
				say(step, available ? err.message : "The Cato disconnected. Connect it and try again.", true);
			}
			if (CHECKS.includes(step)) {
				instruct(step);
			}
		} finally {
			running = null;
			update();
		}
	}

	// ----------------------------------------------------------- 1. names ---

	// On the General tab, each saved when left (namefield.js). The step is
	// done once the wearer's name is in.
	for (const field of ["user", "helper"]) {
		autoSave({
			input: ui[field],
			reset: $(`start-${field}-reset`),
			tab: "device",
			saved: () => names[field],
			clean: (text) => cleanPersonName(text, NAME_CHARS, NAME_BYTES),
			save: async (name) => {
				say("names");
				try {
					if (field === "user" && !name) {
						throw new Error("Enter the name of the person who wears the Cato.");
					}
					const problem = nameProblem(name);

					if (problem) {
						throw new Error(problem);
					}
					await shell.run(name ? `start ${field} "${nameArgument(name)}"` : `start ${field}`, { quiet: true });
					if (field === "user") {
						await shell.run("start done names", { quiet: true });
					}
					await load();
					say("names", field === "user" ? `Saved: ${name}.` : name ? `Saved: helped by ${name}.` : "Saved: no helper.");
				} catch (err) {
					say("names", available ? err.message : "The Cato disconnected. Connect it and try again.", true);
					throw err;
				}
			},
		});
	}

	// ----------------------------------------------------------- 2. quiet ---

	ui.quiet.addEventListener("click", () => run("quiet", async () => {
		const results = await controls.quietReports();
		const lines = results.map(({ name, off }) =>
			off.length ? `${name}: ${off.join(", ")} turned off.` : `${name}: already quiet.`);

		await markDone("quiet");
		say("quiet", `${lines.join(" ")} Only the orientation is sent now.`);
	}));

	// ------------------------------------------------ orientation, watched ---

	/**
	 * Watches the Cato's orientation while a check runs, for a step ("fit" or
	 * "screen"). until(test, count) waits for test() to return something,
	 * checked at each new orientation, and gives it back; it gives up after
	 * PHASE_MS, or when the Cato goes quiet or the check is stopped. Meanwhile
	 * the step's countdown shows count()'s seconds left, while it gives a
	 * number, or else how long until it gives up.
	 */
	function watch(step) {
		const waits = []; // the newest last: its countdown is the one shown
		const counter = $(`start-${step}-count`);
		let latestQ = null;
		let anchor = null; // where the Cato last stopped turning
		let anchorAt = 0; // and when
		let lastAt = performance.now();
		let ended = null; // why the watch ended, once it has
		let recording = null; // [{ t, q }] while record() asks

		const stopListening = orientation.listen((q) => {
			const t = performance.now();

			lastAt = t;
			latestQ = q;
			recording?.push({ t, q });
			// Turning further than STILL_DEG from where it stopped starts the
			// stillness afresh. Within it, where it stopped follows slowly, so
			// that a head's slow sway, or the heading's drift, does not.
			if (!anchor || turnBetween(q, anchor) > STILL_DEG) {
				anchor = q;
				anchorAt = t;
			} else {
				anchor = blend(anchor, q, DRIFT);
			}
			ui.live.textContent = stillFor() >= 500 ? "Keeping still" : "Moving";
			for (const wait of [...waits]) {
				wait.check();
			}
		});
		const ticker = setInterval(() => {
			if (performance.now() - lastAt > QUIET_MS) {
				end(new Error("The Cato is not sending its orientation. Check it is connected and try again."));
				return;
			}
			draw();
		}, TICK_MS);

		const latest = () => latestQ;

		/** How long the Cato has kept still, counted from since at the earliest (ms). */
		function stillFor(since = 0) {
			return anchor ? performance.now() - Math.max(anchorAt, since) : 0;
		}

		/** The latest orientation, if the Cato has kept still for STILL_MS, since then at the earliest. */
		function still(since = 0) {
			return stillFor(since) >= STILL_MS ? latestQ : null;
		}

		/** Seconds left of keeping still, since then at the earliest: for count. */
		function holdLeft(since = 0) {
			return (STILL_MS - stillFor(since)) / 1000;
		}

		function draw() {
			const wait = waits.at(-1);

			if (!wait) {
				counter.replaceChildren();
				return;
			}

			const left = wait.count?.();
			const big = document.createElement("span");
			const small = document.createElement("span");

			big.className = "start-count-big";
			small.className = "start-count-small";
			target.count.textContent = "";
			if (left !== null && left !== undefined) {
				big.textContent = String(Math.max(1, Math.ceil(left)));
				target.count.textContent = big.textContent;
			} else {
				small.textContent = `Times out in ${Math.ceil((wait.until - performance.now()) / 1000)} s`;
			}
			counter.replaceChildren(big, small);
		}

		function end(reason) {
			if (ended) {
				return;
			}
			ended = reason;
			stopListening();
			clearInterval(ticker);
			ui.live.textContent = "";
			counter.replaceChildren();
			look(null);
			for (const wait of [...waits]) {
				wait.fail(reason);
			}
		}

		function until(test, count = null) {
			return new Promise((resolve, reject) => {
				if (ended) {
					reject(ended);
					return;
				}

				const wait = {
					count,
					until: performance.now() + PHASE_MS,
					check() {
						const value = test();

						if (value) {
							done();
							resolve(value);
						}
					},
					fail(reason) {
						done();
						reject(reason);
					},
				};
				const timer = setTimeout(() => wait.fail(new Error(
					"That took too long. Press the button to try again.")), PHASE_MS);
				const done = () => {
					clearTimeout(timer);
					waits.splice(waits.indexOf(wait), 1);
					draw();
				};

				waits.push(wait);
				draw();
			});
		}

		/** Keeps every orientation from now until the returned function, which gives them. */
		function record() {
			recording = [];
			return () => {
				const kept = recording;

				recording = null;
				return kept;
			};
		}

		return { latest, still, holdLeft, until, end, record };
	}

	// The checks (steps 2 to 4) run in full screen: this tab alone, and of it
	// only the step under way or next, so the circles are as far apart as
	// they can be and nothing else is in view. A step done moves it on to the
	// next, in full screen still; after the last, or with Leave full screen or
	// Esc, it ends. Browsers allow it only from a press: a step a helper
	// starts, or one on an iPhone, runs in the window as it is.
	const panel = $("panel-start");
	const targetHome = target.el.parentElement;
	let fullStep = null; // the step shown in full screen, or null when not in it

	const fullHere = () => (document.fullscreenElement ?? document.webkitFullscreenElement) === panel;

	/** Shows only that step, in full screen; null shows them all again. */
	function showFull(step) {
		fullStep = step;
		for (const block of panel.querySelectorAll(".start-block")) {
			block.classList.toggle("off-full", step !== null && block.dataset.step !== step);
		}
		// The circles go where full screen shows them: inside this tab.
		(step ? panel : targetHome).append(target.el);
		panel.scrollTop = 0;
	}

	/** Asks for full screen for this tab: true once in, or already. False if it cannot be. */
	function enterFullscreen() {
		const request = panel.requestFullscreen ?? panel.webkitRequestFullscreen;

		if (fullHere()) {
			return Promise.resolve(true);
		}
		if (!request || document.fullscreenElement || document.webkitFullscreenElement) {
			return Promise.resolve(false);
		}
		try {
			return Promise.resolve(request.call(panel, { navigationUI: "hide" })).then(() => true, () => false);
		} catch {
			return Promise.resolve(false);
		}
	}

	function leaveFullscreen() {
		if (!fullHere()) {
			return;
		}
		if (document.exitFullscreen) {
			document.exitFullscreen().catch(() => {});
		} else {
			document.webkitExitFullscreen?.();
		}
	}

	// However it ends (Leave full screen, Esc, the last step done): every step shows again.
	for (const event of ["fullscreenchange", "webkitfullscreenchange"]) {
		document.addEventListener(event, () => {
			if (!fullHere() && fullStep !== null) {
				showFull(null);
				if (running) {
					toTop(running);
				}
			}
		});
	}
	$("start-full-exit").addEventListener("click", leaveFullscreen);

	/** Until the window has its full-screen size: its resize, or a moment at most. */
	function settled() {
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				window.removeEventListener("resize", done);
				requestAnimationFrame(() => resolve());
			};
			const timer = setTimeout(done, FULLSCREEN_SETTLE_MS);

			window.addEventListener("resize", done, { once: true });
		});
	}

	/** Runs a check with the orientation watched, and Stop to end it. */
	function check(step, task) {
		// In a helper's page: the user's page runs it, on the user's screen.
		if (remote !== null) {
			remoteRun?.(step);
			return Promise.resolve();
		}
		if (running || !available) {
			return Promise.resolve();
		}
		// Now, while the press that started it counts as one.
		const was = fullHere();
		const full = orientation.streams ? enterFullscreen() : Promise.resolve(false);

		return run(step, async () => {
			if (!orientation.streams) {
				throw new Error("This Cato's firmware does not send its orientation. Upgrade it on the General tab.");
			}
			if (await full) {
				showFull(step);
				if (!was) {
					await settled();
				}
			}

			const watcher = watch(step);
			let done = false;

			stopRun = () => watcher.end(new Stopped());
			try {
				await task(watcher);
				done = true;
			} finally {
				stopRun = null;
				watcher.end(new Stopped());
				// Done: on to the next step in full screen, or out of it after
				// the last. Not done: this step again, to try once more.
				if (done && fullHere()) {
					const next = CHECKS[CHECKS.indexOf(step) + 1];

					if (next) {
						showFull(next);
					} else {
						leaveFullscreen();
					}
				}
			}
		});
	}

	// Steps 2 to 4, by name: their buttons, or a helper (begin()).
	const steps = {};

	ui.stop.addEventListener("click", () => {
		if (remote !== null) {
			remoteRun?.(null);
			return;
		}
		if (stopRun) {
			const step = running;

			stopRun();
			say(step, "Stopped.");
		}
	});

	// ------------------------------------------------------------- 3. fit ---

	steps.fit = () => check("fit", async ({ latest, still, holdLeft, until }) => {
		look("middle");
		instruct("fit", "Look at the green circle and keep still…");
		const before = await until(() => still(), () => holdLeft());

		instruct("fit", "Now, keeping near the circle, shake your head a little, then nod a little, a few times.");
		await until(() => turnBetween(latest(), before) > MOVED_DEG);

		const movedAt = performance.now();
		const goneOn = () => performance.now() - movedAt > SHAKE_MS;

		instruct("fit", "Keep going…");
		await until(goneOn, () => (SHAKE_MS - (performance.now() - movedAt)) / 1000);

		const lookBack = performance.now();

		instruct("fit", "Now look back at the green circle and keep still…");
		// Kept still since being asked, not from before.
		const after = await until(() => still(lookBack), () => holdLeft(lookBack));

		const moved = angleBetween(upOf(before), upOf(after));

		if (moved > SLIP_DEG) {
			instruct("fit");
			throw new Error(`The Cato's tilt changed by ${Math.round(moved)}°: it may have moved, or ` +
					"your head is held differently. Fasten it more firmly, sit as before, and check again.");
		}
		look(null);
		instruct("fit", "The Cato stays in place.");
		await markDone("fit");
		say("fit", `Its tilt changed by ${Math.round(moved)}° at most. Next: face the screen.`);
	});

	// ---------------------------------------------------------- 4. screen ---

	const PROBLEMS = {
		small: "That was too small a movement. Look right down at the lower circle, and try again.",
		turned: "That was more of a turn to the side than a look down. Keep facing the screen, and look straight down.",
		upright: "None of the Cato's sides faces the screen while it is worn like this: turn it so that one of " +
			"its sides faces forward, then check the fit and try again.",
	};

	steps.screen = () => check("screen", async ({ latest, still, holdLeft, until }) => {
		look("middle", "below");
		instruct("screen", "Look at the green circle and keep still…");
		const at = await until(() => still(), () => holdLeft());

		const lookDown = performance.now();
		const lookedDown = () => turnBetween(latest(), at) > NOD_DEG;

		look("below", "middle");
		instruct("screen", "Now look down at this circle, and hold there…");
		// Times out until looking down far enough, then counts down holding there.
		const down = await until(() => lookedDown() && still(lookDown),
					 () => (lookedDown() ? holdLeft(lookDown) : null));
		const side = screenSide(at, down);

		if (side.problem) {
			instruct("screen");
			throw new Error(PROBLEMS[side.problem]);
		}
		look(null);
		instruct("screen", "Done. You can look anywhere again.");
		await controls.setForwardAll(side.axis);
		await markDone("screen");
		say("screen", `The Cato's ${side.axis.toUpperCase()} side faces your screen, for every paired device.` +
		    (side.square < SQUARE ? " The Cato sits at a slant, so this is the side nearest to facing it." : "") +
		    " The Orientation panel (the cube in the top row) shows it. Next: pointer speed.");
	});

	// --------------------------------------------------------- 5. pointer ---

	/** The centre of a circle on the page, in CSS pixels. */
	function circleAt(at) {
		const ring = target.el.querySelector(`.start-dot[data-at="${at}"] .start-dot-ring`).getBoundingClientRect();

		return { x: ring.left + ring.width / 2, y: ring.top + ring.height / 2 };
	}

	steps.pointer = () => check("pointer", async ({ still, holdLeft, until, record }) => {
		/** Looks at a circle and keeps still there; the turn to it is recorded. */
		async function lookAt(at, also, text) {
			const asked = performance.now();
			const stop = record();

			look(at, also);
			instruct("pointer", text);
			const q = await until(() => still(asked), () => holdLeft(asked));

			// Where it was while looked at: the window may have changed size since the last.
			return { q, samples: stop(), spot: circleAt(at) };
		}

		const left = await lookAt("left", "right", "Look at this circle and keep still…");
		const right = await lookAt("right", "left", "Now look at this circle, at your usual pace, and keep still…");
		const upper = await lookAt("middle", "below", "Now look at this circle and keep still…");
		const lower = await lookAt("below", "middle", "Now look down at this circle, at your usual pace, and keep still…");

		const { across } = turnParts(left.q, right.q);
		const { down } = turnParts(upper.q, lower.q);

		look(null);
		if (across < MEASURE_DEG || down < MEASURE_DEG) {
			instruct("pointer");
			throw new Error(`Your head turned too little to measure (${Math.round(across)}° across, ` +
					`${Math.round(down)}° down). Look right at each circle, and try again.`);
		}

		const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)));
		const speedX = clamp(countsFor(Math.abs(right.spot.x - left.spot.x)) / across, 1, SPEED_MAX);
		const speedY = clamp(countsFor(Math.abs(lower.spot.y - upper.spot.y)) / down, 1, SPEED_MAX);
		const rates = [usualRate(right.samples), usualRate(lower.samples)].filter(Boolean);
		const accel = rates.length
			? clamp(rates.reduce((sum, rate) => sum + rate, 0) / rates.length, ACCEL_MIN, ACCEL_MAX)
			: null;

		instruct("pointer", "Done. You can look anywhere again.");
		await controls.setPointerAll(speedX, speedY, accel);
		await markDone("pointer");
		say("pointer", `Speed ${speedX} across and ${speedY} up and down (pointer counts per degree)` +
		    (accel ? `, and acceleration at ${accel}°/s` : "") + ", for every paired device. " +
		    "Switch the pointer on, and fine-tune it, on the Pointer tab." +
		    (speedX === SPEED_MAX || speedY === SPEED_MAX ? " A speed is at its highest: the turns were very small." : ""));
	});

	for (const step of CHECKS) {
		ui[step].addEventListener("click", () => steps[step]());
	}

	window.addEventListener("tab-shown", reload);
	document.addEventListener("visibilitychange", reload);
	update();

	return {
		/** The Cato says these topics changed (a mask of links.CHANGED). */
		changed(mask) {
			if (mask & CHANGED.START) {
				reload();
			}
		},
		/**
		 * In a helper's page: the Cato's user's name, and run(step | null),
		 * which asks their page to run a step or stop it (null while the helper
		 * may not); null, null otherwise.
		 */
		setRemote(name, run = null) {
			remote = name ?? null;
			remoteRun = remote === null ? null : run;
			if (remote === null) {
				remoteRunning = null;
			}
			if (remote !== null && CHECKS.includes(running)) {
				stopRun?.();
			}
			update();
		},
		/** In a helper's page: the step the user's page is running, or null. */
		setRemoteRunning(step) {
			remoteRunning = CHECKS.includes(step) ? step : null;
			update();
		},
		/** The step under way, or null. */
		get running() {
			return running;
		},
		/** For a helper: starts step 3, 4 or 5 here; false if it cannot now. */
		begin(step) {
			if (!CHECKS.includes(step) || !available || running || remote !== null) {
				return false;
			}
			steps[step]();
			return true;
		},
		/** For a helper: stops the step under way. */
		stop() {
			if (stopRun) {
				const step = running;

				stopRun();
				say(step, "Stopped.");
			}
		},
		/** Whether the link may be used: connected, and not busy with an upgrade. */
		setAvailable(connected, busy) {
			const was = available;

			available = connected && !busy;
			if (!connected) {
				stopRun?.();
				leaveFullscreen();
				supported = true;
				names.user = "";
				names.helper = "";
				ui.user.value = "";
				ui.helper.value = "";
				showDone([]);
				for (const step of STEPS) {
					say(step);
				}
				for (const step of CHECKS) {
					instruct(step);
				}
			}
			update();
			if (available && !was) {
				reload();
			}
		},
	};
}
