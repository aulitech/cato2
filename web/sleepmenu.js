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

import { ask } from "./dialog.js";

const $ = (id) => document.getElementById(id);

const NEEDS = "Needs firmware 0.15.2";

/**
 * @param shell  ShellRunner: the sleep commands go through it
 */
export function initSleepMenu({ shell }) {
	const ui = {
		menu: $("sleep-menu"),
		toggle: $("sleep-toggle"),
		options: $("sleep-options"),
		snooze: $("sleep-snooze"),
		snoozeTitle: $("sleep-snooze-title"),
		snoozeNote: $("sleep-snooze-note"),
		nap: $("sleep-nap"),
		deep: $("sleep-deep"),
		state: $("sleep-state"),
	};
	let connected = false;
	let snoozing = false;
	let supported = false; // Snooze and Nap: not known until "hid" is read
	let busy = false;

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
		ui.nap.disabled = busy || !supported;
		ui.nap.querySelector(".note").textContent = supported
			? "Powers down until carried a few steps" : NEEDS;
		ui.deep.disabled = busy;
		if (ui.menu.hidden) {
			close();
		}
	}

	function open() {
		ui.menu.classList.add("open");
		ui.toggle.setAttribute("aria-expanded", "true");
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
	});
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
			await action();
		} catch (err) {
			if (connected) {
				say(err.message, true);
			}
		} finally {
			busy = false;
			show();
		}
	}

	ui.snooze.addEventListener("click", () => run(async () => {
		const waking = snoozing;

		await shell.run(waking ? "sleep snooze off" : "sleep snooze");
		snoozing = !waking;
		say(waking ? "Awake." : "Snoozing: move the Cato a little to wake it.");
	}));

	ui.nap.addEventListener("click", async () => {
		close();
		if (await ask("Let the Cato nap?\n\nIt powers down and disconnects, and wakes when it is " +
			      "carried a few steps, or when its reset button is pressed. Moving your head " +
			      "alone won't wake it.", { action: "Nap" })) {
			run(() => shell.fire("sleep nap"));
		}
	});

	ui.deep.addEventListener("click", async () => {
		close();
		if (await ask("Put the Cato to sleep?\n\nIt powers down as far as it can and disconnects. " +
			      "Only its reset button wakes it.", { action: "Sleep", danger: true })) {
			run(() => shell.fire("sleep off"));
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
				say("");
			}
			show();
		},
		/** From "hid": true or false, or undefined on firmware without Snooze. */
		setSnoozing(value) {
			supported = value !== undefined;
			snoozing = Boolean(value);
			show();
		},
	};
}
