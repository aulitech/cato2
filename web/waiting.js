// SPDX-License-Identifier: MIT
//
// While MyCato waits for an answer to something pressed or changed: the tab (or
// window) it was on takes no input, so nothing is pressed twice or on what is
// about to change. If the answer takes longer than SAY_MS, a short message says
// what is waited for, with Cancel, right below what was pressed. It floats: nothing
// on the page moves. An answer sooner than that would only make it flash.
//
// Nothing is disabled or made inert for it: that would lose the keyboard's
// place. What is pressed or typed meanwhile is stopped on its way in. Letting go
// always gets through, and so does a press that began before the wait (typing in
// a field, then pressing a button: leaving the field sends what was typed).
//
// Cancel gives up what was not sent yet. What was sent may have been done all
// the same: the page is read again from the Cato, and shows how it is.

import { Cancelled } from "./shell.js";

const SAY_MS = 500;
const RECENT_MS = 1500; // a wait that begins this soon after a press is for it
const SETTLE_MS = 400; // Cancel takes no press yet: it may be the second half of a double one
const GAP = 6; // px between what was pressed and the message
const PART = ".card, dialog, #sleep-menu, #profile-choice";
const STOPPED = ["pointerdown", "mousedown", "click", "dblclick", "keydown", "beforeinput", "paste", "drop"];

const waits = new Set(); // { part, also, anchor, text, cancel, timer, said }
let last = { target: null, at: -Infinity }; // the last press or change that got through
let began = -Infinity; // the last press: when it went down,
let passed = false; // and whether it got through
let giveUp = () => {}; // see onGiveUp()
let box = null;

const partOf = (element) => element?.closest?.(PART) ?? null;
const waitOn = (element) => {
	const part = partOf(element);

	return part ? [...waits].find((wait) => wait.part === part || wait.also === part) : undefined;
};

function guard(event) {
	const target = event.target instanceof Element ? event.target : null;
	const key = event.type === "keydown" ? event.key : null;

	if (box?.contains(target) || ["Tab", "Escape", "Shift"].includes(key)) {
		return;
	}
	const wait = waitOn(target);

	if (event.type === "pointerdown") {
		began = event.timeStamp;
		passed = !wait;
	}
	// But the click of a press from before the wait gets through.
	if (wait && !(event.type === "click" && passed && began <= wait.since)) {
		event.preventDefault();
		event.stopImmediatePropagation();
		return;
	}
	if (["pointerdown", "click", "keydown"].includes(event.type)) {
		last = { target, at: event.timeStamp };
	}
}

for (const type of STOPPED) {
	window.addEventListener(type, guard, { capture: true, passive: false });
}
window.addEventListener("change", (event) => {
	last = { target: event.target, at: event.timeStamp };
}, true);

function place(wait) {
	const seen = wait.anchor?.isConnected && wait.anchor.checkVisibility?.() !== false ? wait.anchor : wait.part;
	const at = seen.getBoundingClientRect();
	const size = box.getBoundingClientRect();
	const below = seen === wait.part ? at.top + 48 : at.bottom + GAP;
	const top = below + size.height + GAP > innerHeight ? at.top - size.height - GAP : below;

	box.style.left = `${Math.max(8, Math.min(at.left, innerWidth - size.width - 8))}px`;
	box.style.top = `${Math.max(8, Math.min(top, innerHeight - size.height - 8))}px`;
}

/** While a question of MyCato's own is open (dialog.js), it is the user who is waited for. */
const asking = () => document.getElementById("ask");

function show() {
	const wait = asking()?.open ? undefined : [...waits].filter((one) => one.said).pop();

	for (const part of document.querySelectorAll("[data-waiting]")) {
		if (![...waits].some((one) => one.said && (one.part === part || one.also === part))) {
			delete part.dataset.waiting;
			part.removeAttribute("aria-busy");
		}
	}
	if (!wait) {
		box?.remove();
		return;
	}
	if (!box) {
		box = document.createElement("div");
		box.id = "waiting";
		box.append(document.createElement("span"),
			Object.assign(document.createElement("button"), { type: "button", textContent: "Cancel" }));
		box.firstChild.setAttribute("role", "status");
	}
	const [text, button] = box.children;

	for (const part of [wait.part, wait.also].filter(Boolean)) {
		part.dataset.waiting = "";
		part.setAttribute("aria-busy", "true");
	}
	button.onclick = (event) => {
		if (event.timeStamp - wait.saidAt > SETTLE_MS) {
			wait.giveUp();
		}
	};
	// Over an open window, it must be in it.
	const home = wait.part.matches("dialog") ? wait.part : document.body;

	if (box.parentNode !== home) {
		home.append(box);
	}
	if (text.textContent !== wait.text) {
		text.textContent = wait.text;
	}
	place(wait);
}

for (const type of ["scroll", "resize"]) {
	window.addEventListener(type, () => box?.isConnected && show(), { capture: true, passive: true });
}

/**
 * Runs task(wait), and waits for it as said above. Resolves and rejects as it
 * does; given up, it rejects with Cancelled at once, whatever the task still does.
 * wait.given says so to a task that would go on. A task that can no longer be
 * given up calls wait.over().
 *
 * card:   the tab it is on (its data-card). Without, that of what was pressed.
 * also:   another part that takes no input either, as what is on it is about to change
 * text:   what is waited for: "Saving on the Cato…"
 * cancel: gives up; the task is then expected to end, and is no longer waited for.
 *         Without, as onGiveUp() says: what was asked of the Cato shown
 *
 * Nobody pressed anything there just now (it was read by itself): not a wait.
 */
export function waitFor(task, { card = null, also = null, text = "Waiting for the Cato to answer…", cancel = giveUp } = {}) {
	const now = performance.now();
	const pressed = now - last.at < RECENT_MS ? last.target : null;
	const from = partOf(pressed);
	const own = card ? document.querySelector(`.card[data-card="${card}"]`) : null;
	// Pressed on that tab, or in answer to a question about it (dialog.js). Anywhere
	// else, such as in Settings, the press was for something else.
	const part = !card ? from : from && (from === own || from === asking()) ? own : null;

	if (!pressed || !part) {
		return task({ given: false });
	}
	let stop;
	const gaveUp = new Promise((resolve, reject) => {
		stop = () => reject(new Cancelled());
	});
	const wait = { part, also, anchor: from === part ? pressed.closest("button, select, input, label, a") ?? pressed : null,
		text, since: now, said: false, saidAt: 0, given: false };
	const over = () => {
		clearTimeout(wait.timer);
		if (waits.delete(wait)) {
			show();
		}
	};

	wait.over = over; // from here Cancel would do harm: no longer a wait
	wait.giveUp = () => {
		wait.given = true;
		over();
		stop();
		cancel();
	};
	wait.timer = setTimeout(() => {
		wait.said = true;
		wait.saidAt = performance.now();
		show();
	}, SAY_MS);
	waits.add(wait);
	try {
		return Promise.race([task(wait), gaveUp]).finally(over);
	} catch (err) {
		over();
		throw err;
	}
}

/** What Cancel does unless a wait has its own: app.js, for the Cato shown. */
export function onGiveUp(what) {
	giveUp = what;
}

new MutationObserver(show).observe(asking(), { attributes: true, attributeFilter: ["open"] });
