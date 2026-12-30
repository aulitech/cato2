// SPDX-License-Identifier: MIT
//
// The Sleep button in the top row (it took the place of the Sleep tab). Its
// three choices open when the pointer rests on it, or when it is pressed (a
// touch screen has no hover):
//
//   Snooze  the Cato stays on and connected, but sends its devices no pointer
//           movement, sensor reports or Tapper presses until it is moved a
//           little ("sleep snooze", firmware 0.15.2). While snoozing, the
//           button is lit and Snooze reads Wake.
//   Nap     it powers down until the motion chip's significant motion: carried
//           several steps ("sleep nap", firmware 0.15.2).
//   Sleep   it powers down as far as it goes, until its reset button is
//           pressed ("sleep off").
//
// Nap and Sleep disconnect, so each asks first. Whether the Cato has Snooze
// and Nap is known from "hid", which says "snooze on|off" from 0.15.2.
//
// Under Snooze, a slider sets the wake effort: how fast the Cato must turn to
// end a snooze ("sleep snooze <deg/s>"), kept in this browser. Moving it
// while snoozing changes the snooze under way (web app 0.19.1). Under Nap,
// another sets how many steps end a nap ("sleep nap <steps>": the motion
// chip's own threshold, SM_THS; web app 0.36.8), kept here too. "sleep" says
// from firmware 0.28.1 how many the Cato takes.

import { ask } from "./dialog.js";
import { Cancelled } from "./shell.js";
import { waitFor } from "./waiting.js";

const $ = (id) => document.getElementById(id);

const NEEDS = "Needs firmware 0.15.2";

// The slider's steps, in deg/s (the firmware takes 2 to 100); 10 is its default.
const EFFORT_DPS = [2, 4, 7, 10, 15, 22, 32, 45, 65, 100];
const EFFORT_DEFAULT = 3;
const EFFORT_KEY = "cato-snooze-effort";

// The steps that end a nap, as many as the firmware takes; 6 is its default.
const NAP_STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const NAP_DEFAULT = 5;
const NAP_KEY = "cato-nap-steps";
const NAP_NEEDS = "Needs firmware 0.28.1";
const NAP_TIP = "How many steps the Cato must be carried to end a nap";

/** Where a slider was left in this browser: the place of the value kept under key. */
function kept(key, values, otherwise) {
	try {
		const index = values.indexOf(Number(localStorage.getItem(key)));

		return index >= 0 ? index : otherwise;
	} catch {
		return otherwise; // storage closed to this page
	}
}

function keep(key, value) {
	try {
		localStorage.setItem(key, String(value));
	} catch {
		// storage closed to this page: it lasts until the page closes
	}
}

const EDGE = 8; // px between the choices and the page's edge, at least

const counted = (steps) => `${steps} ${steps === 1 ? "step" : "steps"}`;

/**
 * @param shell  ShellRunner: the sleep commands go through it
 * @param cato   () => the link to the Cato shown, the one that is put to sleep
 */
export function initSleepMenu({ shell, cato = () => null }) {
	const ui = {
		menu: $("sleep-menu"),
		toggle: $("sleep-toggle"),
		options: $("sleep-options"),
		snooze: $("sleep-snooze"),
		snoozeTitle: $("sleep-snooze-title"),
		snoozeNote: $("sleep-snooze-note"),
		effort: $("sleep-effort"),
		effortValue: $("sleep-effort-value"),
		nap: $("sleep-nap"),
		steps: $("sleep-steps"),
		stepsRow: $("sleep-steps-row"),
		stepsValue: $("sleep-steps-value"),
		deep: $("sleep-deep"),
		state: $("sleep-state"),
	};
	let connected = false;
	let snoozing = false;
	let supported = false; // Snooze and Nap: not known until "hid" is read
	let stepsTaken = false; // whether this Cato takes a nap's number of steps
	let busy = false;
	const effortDps = () => EFFORT_DPS[Number(ui.effort.value)] ?? EFFORT_DPS[EFFORT_DEFAULT];
	// Without a number, a nap is the chip's own: what older firmware does.
	const napSteps = () => (stepsTaken && NAP_STEPS[Number(ui.steps.value)]) || NAP_STEPS[NAP_DEFAULT];

	// Write access to the General tab lets a role use it (the Sleep tab's was its own).
	const allowed = () => document.querySelector('[data-card="device"]')?.dataset.access === "write";

	function say(text, isError = false) {
		ui.state.textContent = text;
		ui.state.classList.toggle("error", isError);
		ui.state.hidden = !text;
	}

	function show() {
		ui.menu.hidden = !connected || !allowed();
		ui.toggle.setAttribute("aria-pressed", String(snoozing));
		ui.toggle.setAttribute("aria-label", snoozing ? "Sleep (snoozing)" : "Sleep");
		ui.snoozeTitle.textContent = snoozing ? "Wake" : "Snooze";
		ui.snoozeNote.textContent = !supported ? NEEDS
			: snoozing ? "Send to devices again now"
			: "Stays on, sends nothing until moved a little";
		ui.snooze.disabled = busy || !supported;
		ui.effort.disabled = !supported;
		ui.effortValue.textContent = `${effortDps()} °/s`;
		ui.nap.disabled = busy || !supported;
		ui.nap.querySelector(".note").textContent = supported
			? "Powers down until it is carried" : NEEDS;
		ui.steps.disabled = !supported || !stepsTaken;
		ui.stepsValue.textContent = counted(napSteps());
		ui.steps.setAttribute("aria-valuetext", counted(napSteps()));
		ui.stepsRow.dataset.tip = supported && !stepsTaken ? NAP_NEEDS : NAP_TIP;
		ui.deep.disabled = busy;
		if (ui.menu.hidden) {
			close();
		}
	}

	/** On a phone the button is nearer the page's left edge than the choices are wide: they go no further than that. */
	function place() {
		const left = ui.menu.getBoundingClientRect().right - ui.options.offsetWidth;

		ui.options.style.right = `${Math.min(0, left - EDGE)}px`;
	}

	function open() {
		ui.menu.classList.add("open");
		ui.toggle.setAttribute("aria-expanded", "true");
		place();
	}

	function close() {
		ui.menu.classList.remove("open");
		ui.toggle.setAttribute("aria-expanded", "false");
	}

	// Hover opens it by CSS; this keeps aria-expanded in step, and a press
	// opens or closes it where there is no hover.
	ui.menu.addEventListener("pointerenter", (event) => {
		if (event.pointerType === "mouse") {
			ui.toggle.setAttribute("aria-expanded", "true");
		}
		place();
	});
	ui.menu.addEventListener("focusin", place);
	window.addEventListener("resize", place);
	ui.menu.addEventListener("pointerleave", (event) => {
		if (event.pointerType === "mouse" && !ui.menu.classList.contains("open")) {
			ui.toggle.setAttribute("aria-expanded", "false");
		}
		if (event.pointerType === "mouse") {
			close();
		}
	});
	ui.toggle.addEventListener("click", () => {
		if (ui.menu.classList.contains("open")) {
			close();
		} else {
			open();
		}
	});
	document.addEventListener("pointerdown", (event) => {
		if (!ui.menu.contains(event.target)) {
			close();
		}
	});
	ui.menu.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			close();
			ui.toggle.focus();
		}
	});

	async function run(action) {
		busy = true;
		say("");
		show();
		try {
			await waitFor(action);
		} catch (err) {
			if (connected && !(err instanceof Cancelled)) {
				say(err.message, true);
			}
		} finally {
			busy = false;
			show();
		}
	}

	ui.effort.value = String(kept(EFFORT_KEY, EFFORT_DPS, EFFORT_DEFAULT));
	ui.effort.addEventListener("input", show);
	ui.effort.addEventListener("change", () => {
		keep(EFFORT_KEY, effortDps());
		show();
		if (snoozing && !busy) {
			run(() => shell.run(`sleep snooze ${effortDps()}`));
		}
	});

	ui.steps.value = String(kept(NAP_KEY, NAP_STEPS, NAP_DEFAULT));
	ui.steps.addEventListener("input", show);
	ui.steps.addEventListener("change", () => {
		keep(NAP_KEY, napSteps());
		show();
	});

	ui.snooze.addEventListener("click", () => run(async () => {
		const waking = snoozing;

		await shell.run(waking ? "sleep snooze off" : `sleep snooze ${effortDps()}`);
		snoozing = !waking;
		say(waking ? "Awake." : "Snoozing: move the Cato a little to wake it.");
	}));

	ui.nap.addEventListener("click", async () => {
		const link = cato();
		const steps = napSteps(); // as they are now: what is asked is what is sent
		const command = stepsTaken ? `sleep nap ${steps}` : "sleep nap";

		close();
		if (await ask("Let the Cato nap?\n\nIt powers down and disconnects, and wakes when it is " +
			      `carried about ${counted(steps)}, or when its reset button is pressed.`,
			      { action: "Nap" })) {
			run(() => shell.fire(command, { when: () => cato() === link }));
		}
	});

	ui.deep.addEventListener("click", async () => {
		const link = cato();

		close();
		if (await ask("Put the Cato to sleep?\n\nIt powers down as far as it can and disconnects. " +
			      "Only its reset button wakes it.", { action: "Sleep", danger: true })) {
			run(() => shell.fire("sleep off", { when: () => cato() === link }));
		}
	});

	window.addEventListener("roles-applied", show);
	show();

	return {
		setConnected(value) {
			connected = value;
			if (!value) {
				snoozing = false;
				supported = false;
				stepsTaken = false;
				say("");
			}
			show();
		},
		/**
		 * From "sleep" or "hid": true or false, or undefined on firmware without
		 * Snooze; and whether a nap takes a number of steps.
		 */
		setSnoozing(value, takesSteps = false) {
			supported = value !== undefined;
			snoozing = Boolean(value);
			stepsTaken = supported && takesSteps;
			show();
		},
	};
}
