// SPDX-License-Identifier: MIT
//
// The browser's Back and Forward: its buttons, a mouse's, the keys, a phone's
// gesture. They go through the places seen in MyCato as through a site's pages:
// the Cato shown, the tab, a dialog over it (any <dialog>: a page of the menu's,
// a question, Tune), and the user guide's sections. Back closes a dialog
// as Escape does. From the first place it leaves MyCato, as it leaves any site
// (decision 134).
//
// Each place is an entry in the browser's history, all with the same address.
// Whatever shows another place says so: nowAt(). What someone does makes an
// entry. What happens by itself (a Cato connects, its tabs come back) changes
// the entry there is: Back goes over what was done, not over what happened, and
// browsers pass over entries made with nothing pressed. A dialog that comes up
// by itself has no entry of its own either ("own"): Back closes that alone.
//
// An entry can't be taken out again. A dialog closed on the page leaves the one
// it opened with, "hollow": the next place takes it over, and Back passes over
// it. Going back by script as a dialog closes would clear it away, but the
// browser does that a moment later, and a press in that moment would be undone.
//
// Races:
//  - Passing over an entry takes a moment too. What is pressed meanwhile stays:
//    no entry is made until the browser is there, and that one is then for it.
//  - A dialog that came up by itself a moment before Back was pressed is not
//    closed for it: it was not seen yet.
//  - A dialog that will not close now (an upgrade under way) keeps Back from
//    changing anything: the browser is sent to where it was, once a press.

const KEY = "mycato"; // MyCato's part of an entry's state
const GUIDE = "page-guide";
const HELP = "help-panel";
const KEYS_MS = 2000; // tabs passed with the arrow keys this soon after each other are one step
const SEEN_MS = 700; // a dialog open for less than this was not seen yet
const PASS_MS = 2000; // the browser is at another entry well within this, unless it was kept from it

const ways = {}; // how to show a place again: backTo()
const scrollers = ["controls", "guide-main"].map((id) => document.getElementById(id));
const scrolled = [0, 0]; // how far down each is
const left = new Map(); // and was, as the browser left an entry: by the entry's n

// Where MyCato is. cato: the browser's id for the Cato shown; tab: the one
// open; step: further in on that tab, "<tab>:<what>"; part: the user guide's, in
// its own window; help: the same in Help's panel, or null while that shows Help.
const now = { cato: null, tab: null, step: null, part: null, help: null };
const dialogs = new Map(); // those open, by id, the last opened last: since when
let how = ""; // whose doing what was noted is: nowAt()
let noted = false; // write() is due
let pressed = navigator.userActivation?.hasBeenActive ?? true; // anything was, since the browser came to this entry
let keysAt = -Infinity; // when the entry was last made or changed with the arrow keys, if it was
let passing = null; // on the way to another entry: { seen, stay, timer }
// The entry the browser is at: a place; n, its number in this visit; base, the
// number of the one without its dialogs; own, those that came up by themselves;
// hollow, whether it was for one closed since.
let here;
let last; // the number of the last entry there is, as far as is known

/** Where MyCato is, as an entry has it. */
function place() {
	return {
		cato: now.cato,
		tab: now.tab,
		step: now.step?.startsWith(`${now.tab}:`) ? now.step : null,
		dialogs: [...dialogs.keys()],
		part: dialogs.has(GUIDE) ? now.part : null,
		help: dialogs.has(HELP) ? now.help : null,
	};
}

const SPOT = ["cato", "tab", "step", "part", "help"];
const sameSpot = (a, b) => SPOT.every((what) => (a[what] ?? null) === (b[what] ?? null)); // an entry may be from an earlier version

/** Which dialogs are open: what opened or closed since is noted. */
function look() {
	for (const dialog of document.querySelectorAll("dialog")) {
		if (!dialog.open) {
			dialogs.delete(dialog.id);
		} else if (!dialogs.has(dialog.id)) {
			dialogs.set(dialog.id, performance.now());
		}
	}
}

// ------------------------------------------------------------ Entries ---

/** Makes an entry (pushState) or changes the one there is (replaceState). @returns whether the browser did */
function save(method, entry) {
	try {
		history[method]({ ...history.state, [KEY]: entry }, "");
		return true;
	} catch {
		return false; // too many in a short time, for Safari: Back then goes over two places at once
	}
}

/** The entry the browser is at is for this place now. */
function put(to, { own = here.own, hollow = false } = {}) {
	here = { ...to, n: here.n, base: to.dialogs.length || hollow ? here.base : here.n,
		own: own.filter((id) => to.dialogs.includes(id)), hollow };
	save("replaceState", here);
}

/** Another entry, for this place, after the one the browser is at. */
function add(to) {
	const next = { ...to, n: here.n + 1, base: !to.dialogs.length ? here.n + 1 : here.dialogs.length ? here.base : here.n,
		own: here.own.filter((id) => to.dialogs.includes(id)), hollow: false };

	if (!save("pushState", next)) {
		put(to);
		return;
	}
	left.set(here.n, [...scrolled]);
	here = next;
	last = here.n;
}

/** What was noted since the last time, all at once: another entry for it, or the one there is changed. */
function write() {
	noted = false;
	if (passing) {
		return; // once the browser is there: arrived()
	}
	const to = place();
	const by = how;
	const gone = here.dialogs.filter((id) => !to.dialogs.includes(id));
	const came = to.dialogs.filter((id) => !here.dialogs.includes(id));
	const moved = !sameSpot(to, here);

	how = "";
	if (!gone.length && !came.length && !moved) {
		return;
	}
	const same = to.cato === here.cato && to.tab === here.tab;
	const closed = gone.some((id) => !here.own.includes(id)) || (same && here.step !== null && to.step === null)
		|| (same && Boolean(here.help) && to.help === null);
	const chosen = pressed && (came.length > 0 || (moved && by !== ""));
	const running = by === "keys" && performance.now() - keysAt < KEYS_MS;

	keysAt = by === "keys" ? performance.now() : -Infinity;
	if (chosen && !closed && !here.hollow && !running) {
		add(to);
	} else {
		put(to, { own: pressed ? here.own : [...here.own, ...came], hollow: closed ? same && !came.length : here.hollow && !chosen });
	}
}

function note() {
	if (!noted) {
		noted = true;
		queueMicrotask(write); // a Cato and its tab, say, change in one go
	}
}

/**
 * Another place shows now.
 *
 * @param change  what of it changed: { cato, tab, step, part, help }, see now
 * @param by      "user": someone chose it; "keys": with the arrow keys, one step
 *                of several; nothing: it happened by itself
 */
export function nowAt(change, by = "") {
	Object.assign(now, change);
	how ||= by;
	note();
}

/**
 * How to show a place again: { cato(id, tab, typed), tab(name), step(what),
 * part(id), help(id) }, each from what shows it. null stands for none, for tab,
 * step and help.
 * typed: whether something was typed just now, for the Cato showing.
 *
 * @returns  each: whether it did. Not if it can't be shown now, such as a
 *           Cato that is not connected any more: Back passes over it
 */
export function backTo(way) {
	Object.assign(ways, way);
}

// ---------------------------------------------------- Back and Forward ---

/** Closes a dialog as Escape does. @returns whether it closed */
function shut(id) {
	const dialog = document.getElementById(id);

	// Not requestClose(): not every browser has it.
	if (dialog.dispatchEvent(new Event("cancel", { cancelable: true })) && dialog.open) {
		dialog.close();
	}
	look();
	return !dialog.open;
}

/** On to another entry, steps away. stay: whatever that one is for, what shows now stays. */
function pass(steps, stay = false) {
	const n = here.n + steps;

	if (n > last || (n < 0 && history.length <= last + 1)) {
		return; // there is none
	}
	passing = { seen: JSON.stringify(place()), stay, timer: setTimeout(arrived, PASS_MS) };
	history.go(steps);
}

/** The browser is there, or was kept from it. */
function arrived() {
	clearTimeout(passing?.timer);
	passing = null;
	note(); // what was not written meanwhile
}

/** The browser went to another entry of MyCato's: shows what that is for. */
function land(to) {
	const from = here;
	const steps = from.n - to.n; // to where it was

	look();
	const stay = !steps || (passing && (passing.stay || passing.seen !== JSON.stringify(place())));

	if (!passing) {
		left.set(from.n, [...scrolled]);
	}
	here = to;
	last = Math.max(last, to.n);
	pressed = false;
	how = "";
	arrived();
	if (stay) {
		put(place());
		return;
	}
	const over = [...dialogs.keys()].reverse().filter((id) => !to.dialogs.includes(id)); // the last opened first
	const own = over.findIndex((id) => from.own.includes(id));
	// One that came up by itself is closed alone, if it was seen; those over it before.
	const going = own < 0 ? over : own > 0 ? over.slice(0, own)
		: performance.now() - dialogs.get(over[0]) > SEEN_MS ? [over[0]] : [];

	if (!going.every(shut) || own >= 0) {
		pass(steps, true); // to where it was
		return;
	}
	const elsewhere = to.tab !== now.tab || to.step !== place().step || (to.cato !== null && to.cato !== now.cato);
	let shown = show(to) || over.length > 0;

	if (steps < 0) {
		for (const id of to.dialogs) {
			shown = (!dialogs.has(id) && reopen(id, to)) || shown;
		}
	}
	if (shown) {
		put(place());
		scroll(left.get(to.n));
	} else if (steps < 0) {
		pass(1);
	} else if (to.n > 0 || !elsewhere || !ways.tab) {
		// For what shows already, or can't be shown now. If for a dialog closed since, all of its entries at once.
		pass((to.dialogs.length && !dialogs.has(to.dialogs[0]) && to.base - to.n) || -1);
	} else {
		put(place()); // the first: not out of MyCato because the Cato is away
	}
}

/** Out of the field being typed in on a tab, so that what was typed is kept, as when another tab is pressed. @returns whether any was */
function leaveField() {
	const field = document.activeElement;
	const changed = () => {
		typed = true;
	};
	let typed = false;

	if (field?.closest("#panels")) {
		field.addEventListener("change", changed);
		field.blur();
		field.removeEventListener("change", changed);
	}
	return typed;
}

/** Shows an entry's Cato, tab, step and part of the guide. @returns whether anything of that is new */
function show(to) {
	const another = to.cato !== null && to.cato !== now.cato;
	const typed = (another || to.tab !== now.tab) && leaveField();
	let shown = false;

	if (another) {
		if (!ways.cato?.(to.cato, to.tab, typed)) {
			return false;
		}
		if (to.cato !== now.cato) {
			return true; // it says why not now, or shows in a moment
		}
		shown = true;
	}
	if (to.tab !== now.tab) {
		if (!ways.tab?.(to.tab)) {
			return shown;
		}
		shown = true;
	}
	if (to.step !== place().step) {
		shown = Boolean(ways.step?.(to.step)) || shown;
	}
	if (dialogs.has(GUIDE) && to.part !== null && to.part !== now.part) {
		ways.part(to.part);
		shown = true;
	}
	if (dialogs.has(HELP) && to.dialogs.includes(HELP) && (to.help ?? null) !== now.help) {
		ways.help?.(to.help ?? null);
		shown = true;
	}
	return shown;
}

/** Forward to a dialog: only a page that has a button. A question or a form is not opened again. */
function reopen(id, { part, help }) {
	const button = document.querySelector(id === "page-battery" ? "#battery" : id === HELP ? "#help-toggle" : `#menu [data-page="${id.replace("page-", "")}"]`);

	if (id === GUIDE) {
		ways.part?.(part);
	} else if (button && !button.hidden) {
		button.click();
		if (id === HELP && help) {
			ways.help?.(help);
		}
	}
	look();
	return dialogs.has(id);
}

/** As far down as it was, once it is laid out: the guide goes to its section first. */
function scroll(tops) {
	if (tops) {
		requestAnimationFrame(() => scrollers.forEach((element, i) => {
			element.scrollTop = tops[i];
		}));
	}
}

// ---------------------------------------------------------------- Init ---

const valid = (entry) => Number.isInteger(entry?.n) && Array.isArray(entry.dialogs) && Array.isArray(entry.own);

// The page was loaded again, or come back to: its numbers go on.
last = valid(history.state?.[KEY]) ? history.state[KEY].n : 0;
here = { n: last, base: last, own: [] };
look();
put(place());

window.addEventListener("popstate", (event) => {
	const to = event.state?.[KEY];

	if (valid(to)) {
		land(to);
		return;
	}
	// A link to this page with something after # in it, such as a helper's invitation: the same place.
	here = { ...here, n: here.n + 1, base: here.n + 1 };
	last = here.n;
	pressed = false;
	put(place());
});
for (const [i, element] of scrollers.entries()) {
	element.addEventListener("scroll", () => {
		scrolled[i] = element.scrollTop;
	}, { passive: true });
}
// What lets a page make entries, in the browsers that count.
for (const type of ["mousedown", "pointerup", "keydown", "click"]) {
	window.addEventListener(type, (event) => {
		pressed ||= event.isTrusted && event.key !== "Escape";
	}, true);
}
const watch = new MutationObserver(() => {
	look();
	note();
});

for (const dialog of document.querySelectorAll("dialog")) {
	watch.observe(dialog, { attributes: true, attributeFilter: ["open"] });
}
