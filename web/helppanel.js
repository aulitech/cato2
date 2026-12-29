// SPDX-License-Identifier: MIT
//
// Help is a panel that floats over the page: the tab a report is about stays in
// view, and can be used, while the report is written (report.js; decision 148).
// Its button in the top row opens and closes it, whichever tab shows and whatever
// the role in use (roles.js): everyone can read the guide and ask for help.
//
// It is moved by its heading, or put at the left or right edge with a button,
// for whom dragging is hard; and sized by its corner. Both are kept in this
// browser. Closing it keeps what was written, until the page is loaded again.
//
// A <dialog>, but not a modal one: the page behind it works on, and the
// browser's Back closes it as it does any dialog (back.js).
//
// The user guide opens in it too, in Help's place (guideInHelp()): its steps can
// be followed on the page beside it. It opens at the section about the tab that
// shows there (guideForTab()).
//
// While a picture is taken of the page it is out of sight: aside().
//
// It can be in a window of its own (popOut()), beside MyCato or on another
// screen. It is the same Help, moved there and back with all that is in it:
// help.html is only a frame for it. What needs the user's press, or asks them
// something, has to be done by the window it is in: helpWindow().
//
// Races: a second press, meant for a button of the panel that has just moved,
// closed or gone out of sight, would land on what was behind it. The page takes
// none for a moment (shield()). The window can be closed, loaded again or lost at
// any time, and MyCato's page too: Help is then back in the page, shut
// (gone()), and a window that is there after its page went is closed.

import { backTo, nowAt } from "./back.js";
import { leaveGuide, moveGuide, showGuide, showGuideIn } from "./guide.js";
import { slug } from "./notes.js";

const STORE_KEY = "cato-help-panel"; // { side } or { left, top }, { width, height }, and out: the same of its own window: what the user chose
const EDGE = 8; // pixels kept between the panel and the edge of the page
const AGAIN_MS = 500; // a second press this soon after the first is the same one
const LOOK_MS = 1000; // how often a window that went without saying so is looked for

const $ = (id) => document.getElementById(id);
const panel = $("help-panel");
const swallow = (event) => {
	if (event.isTrusted) {
		event.preventDefault();
		event.stopImmediatePropagation();
	}
};
let place = { side: "right" };
const shielded = new Map(); // window: the timer that ends it
let openedAt = -Infinity;
let before = null; // while the guide shows: { focus, top }, where Help was
let card = null; // Help itself, in the panel or in a window of its own
let ui = null; // the parts of it used here; found once, as they may be in another document later
let popup = null; // the window opened for it: ready once it has said so
let out = null; // that window, { win, root, watch, timer }, while Help is in it

try {
	place = { ...place, ...JSON.parse(localStorage.getItem(STORE_KEY)) };
} catch {
	// Where it opens by default, then.
}

function remember() {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(place));
	} catch {
		// Private windows may refuse: it then lasts until reload.
	}
}

/** The page takes no press of a pointer for a moment. */
function shield(where = helpWindow()) {
	const presses = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"];

	clearTimeout(shielded.get(where));
	for (const type of presses) {
		where.addEventListener(type, swallow, true);
	}
	shielded.set(where, setTimeout(() => {
		for (const type of presses) {
			where.removeEventListener(type, swallow, true);
		}
	}, AGAIN_MS));
}

// Where the user left it (by default at the right, under the row of tabs),
// moved as far as it takes to be wholly on the page.
function position() {
	const maxLeft = Math.max(EDGE, window.innerWidth - panel.offsetWidth - EDGE);
	const maxTop = Math.max(EDGE, window.innerHeight - panel.offsetHeight - EDGE);
	const under = Math.max(...[document.querySelector("header"), $("tabs")].map((row) => row?.getBoundingClientRect().bottom ?? 0)) + EDGE;
	const left = place.side === "left" ? EDGE : place.side === "right" || !Number.isFinite(place.left) ? maxLeft : place.left;
	const top = Number.isFinite(place.top) ? place.top : under;

	panel.style.left = `${Math.min(Math.max(left, EDGE), maxLeft)}px`;
	panel.style.top = `${Math.min(Math.max(top, EDGE), maxTop)}px`;
	for (const button of card.querySelectorAll("[data-side]")) {
		button.setAttribute("aria-pressed", String(button.dataset.side === place.side));
	}
}

/** The window Help is in: the page's, or its own. */
export const helpWindow = () => out?.win ?? window;
/** Whether Help shows, wherever it is. */
export const helpShows = () => panel.open || Boolean(out);
/** What holds it there. */
const root = () => out?.root ?? panel;
const active = () => root().ownerDocument.activeElement;

function show() {
	if (out) {
		out.win.focus();
		return;
	}
	if (!panel.open) {
		openedAt = performance.now();
		panel.show();
		position();
	}
	panel.focus({ preventScroll: true }); // the keyboard goes on from it
}

function close() {
	if (panel.open) {
		panel.close();
	}
}

/** Help shows in the panel, or the guide does. */
function showIn(guide) {
	card.classList.toggle("guide", guide);
	ui.view.hidden = !guide;
	ui.title.textContent = guide ? "User guide" : "Help";
	ui.back.hidden = !guide;
	ui.larger.hidden = !guide;
}

/** Help again, as it was left. The guide has gone from the panel (guide.js). */
function helpAgain() {
	const { focus, top } = before ?? {};
	const inside = root().contains(active()) || active() === root().ownerDocument.body;

	before = null;
	showIn(false);
	ui.body.scrollTop = top ?? 0; // not every browser keeps it while hidden
	nowAt({ help: null });
	if (helpShows() && inside) {
		(focus?.isConnected ? focus : root()).focus({ preventScroll: true });
	}
}

/**
 * The user guide in Help's panel, instead of Help.
 *
 * @param section  a section or a part of one (its id); else where the guide was left
 * @param by       who asked for it: nowAt() in back.js
 * @param resume   true: where the guide was left, if that is in this section
 */
export function guideInHelp(section, { by = "user", resume = false } = {}) {
	if (!before) {
		before = { focus: root().contains(active()) ? active() : null, top: ui.body.scrollTop };
		if (by) {
			shield(); // a second press would land on something in the guide, or on the way back
		}
		showIn(true);
	}
	return showGuideIn(ui.view, section, { by, resume, left: helpAgain });
}

/** The guide there at the section about the tab that shows, "<its name> tab"; with none showing, where it was left. */
export function guideForTab() {
	const tab = document.querySelector('#tabs > [aria-selected="true"]');

	return guideInHelp(tab ? slug(`${tab.textContent} tab`) : undefined, { resume: true });
}

/**
 * Out of sight, for a picture of the page.
 *
 * @returns  () => void, brings it back
 */
export function aside() {
	if (out) {
		return () => {}; // not over the page
	}
	const focused = panel.contains(document.activeElement) ? document.activeElement : null;

	shield();
	panel.classList.add("aside");
	return () => {
		panel.classList.remove("aside");
		if (panel.open && (document.activeElement === document.body || !document.activeElement)) {
			focused?.focus({ preventScroll: true }); // what does not show loses it
		}
	};
}

// ------------------------------------------- In a window of its own ---

/** Tells report.js that Help goes out of sight or to another window: a recording ends with the window it began in. */
const leaving = () => card.dispatchEvent(new Event("help-leaving"));

/** Moves Help to another holder, maybe in another document. What was scrolled stays so. */
function moveTo(holder) {
	const scrolled = [...card.querySelectorAll("*")].filter((el) => el.scrollTop).map((el) => [el, el.scrollTop]);

	leaving();
	moveGuide(() => {
		holder.append(card);
		for (const [el, top] of scrolled) {
			el.scrollTop = top;
		}
	});
}

/** The button says what it does now, and the top row's where Help is. */
function label() {
	const text = out ? "Put back in MyCato" : "Open in its own window";

	ui.popout.title = text;
	ui.popout.setAttribute("aria-label", out ? "Put Help back in MyCato" : "Open Help in its own window");
	ui.popout.setAttribute("aria-pressed", String(Boolean(out)));
	ui.toggle.setAttribute("aria-expanded", String(helpShows()));
	ui.toggle.dataset.tip = out ? "Help is in its own window: bring it to the front" : ui.tip;
}

/** As the page looks: light or dark, Developer mode. */
function dress(doc) {
	for (const name of ["data-theme", "data-app"]) {
		const value = document.documentElement.getAttribute(name);

		if (value === null) {
			doc.documentElement.removeAttribute(name);
		} else {
			doc.documentElement.setAttribute(name, value);
		}
	}
	doc.body.className = document.body.className;
}

function popOut() {
	if (popup && !popup.closed) {
		popup.focus(); // on its way
		return;
	}
	// As it was the last time; the first time as large as the panel is now.
	const { left, top, width = panel.offsetWidth, height = panel.offsetHeight } = place.out ?? {};
	const at = Number.isFinite(left) && Number.isFinite(top) ? `,left=${left},top=${top}` : "";

	popup = window.open("help.html", "cato-help", `popup,width=${width},height=${height}${at}`);
	ui.state.textContent = popup ? "" : "The browser blocked the window. Allow pop-ups for MyCato, then try again.";
}

/** The window is there, or there again after it was loaded anew: Help goes into it. */
function moveOut(win) {
	const doc = win.document;

	if (out) {
		return;
	}
	for (const style of document.querySelectorAll('style, link[rel="stylesheet"]')) {
		doc.head.append(doc.importNode(style, true));
	}
	dress(doc);
	const watch = new MutationObserver(() => dress(doc));

	watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
	watch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
	const holder = doc.getElementById("help-panel");

	moveTo(holder);
	out = { win, root: holder, watch, timer: setInterval(() => win.closed && gone(), LOOK_MS) };
	holder.addEventListener("keydown", onEscape);
	win.addEventListener("pagehide", gone);
	panel.close();
	nowAt({ help: null }); // the browser's Back is the page's: not for what is in another window
	label();
	win.focus();
	holder.focus({ preventScroll: true });
}

/** Help back in the page. showing: in its panel, else shut. */
function moveIn(showing) {
	const { win, watch, timer } = out;

	clearInterval(timer);
	watch.disconnect();
	win.removeEventListener("pagehide", gone);
	if (win.outerWidth > 0 && win.innerWidth > 0) {
		place.out = { left: win.screenX, top: win.screenY, width: win.innerWidth, height: win.innerHeight };
		remember();
	}
	if (showing) {
		openedAt = performance.now();
		panel.show(); // first: nothing can be scrolled in one that is shut
	}
	moveTo(panel);
	out = null;
	if (showing) {
		position();
		show();
	} else if (before) {
		leaveGuide(); // Help, the next time
	}
	label();
}

/** Its window was closed, or is being loaded again: it then says that it is ready once more. */
function gone() {
	if (out) {
		moveIn(false);
	}
}

/** Closes the window, once Help is out of it. */
function shut() {
	popup?.close();
	popup = null;
}

function onEscape(event) {
	if (event.key !== "Escape" || event.defaultPrevented) {
		return;
	}
	if (before) {
		leaveGuide();
	} else if (!out) {
		close();
	}
}

function initWindow() {
	window.addEventListener("message", (event) => {
		if (event.origin === location.origin && popup && event.source === popup && event.data?.type === "help-ready") {
			moveOut(popup);
		}
	});
	// The page goes, or is loaded again: nothing in the window would work without it.
	window.addEventListener("pagehide", () => {
		gone();
		shut();
	});
	ui.popout.addEventListener("click", () => {
		if (!out) {
			popOut();
			return;
		}
		shield(window); // where it comes back to
		moveIn(true);
		shut();
		window.focus();
	});
}

/**
 * Puts Help's card into the panel.
 *
 * @param help    the card
 * @param button  its button in the top row, which opens and closes it, and says whether it is open
 */
export function initHelpPanel({ card: help, button }) {
	const head = help.querySelector(".card-head");

	card = help;
	ui = { toggle: button, tip: button.dataset.tip, body: help.querySelector(".help"), view: $("help-guide-view"), title: $("help-panel-title"),
		back: $("help-back"), larger: $("help-larger"), popout: $("help-popout"), state: $("help-state") };
	panel.append(card);
	initWindow();
	new MutationObserver(() => {
		label();
	}).observe(panel, { attributes: true, attributeFilter: ["open"] });
	button.addEventListener("click", () => {
		if (!panel.open) {
			show(); // or to the front, in its own window
		} else if (performance.now() - openedAt > AGAIN_MS) { // a quick second press does not close it again
			close();
		}
	});

	$("help-close").addEventListener("click", () => {
		if (out) {
			moveIn(false);
			shut();
			return;
		}
		shield();
		close();
	});
	$("help-back").addEventListener("click", () => {
		shield();
		leaveGuide();
	});
	$("help-larger").addEventListener("click", () => {
		shield();
		showGuide(); // in its own window, at the same place
	});
	panel.addEventListener("close", () => {
		if (out || panel.open) {
			return; // it is in its own window, or open again
		}
		leaving();
		if (before) {
			leaveGuide(); // Help, the next time
		}
	});
	backTo({
		/** The browser's Back: a part of the guide in the panel, or Help. */
		help(part) {
			if (out) {
				return;
			}
			if (part) {
				guideInHelp(part, { by: "" });
			} else if (before) {
				leaveGuide();
			}
		},
	});
	for (const mover of card.querySelectorAll("[data-side]")) {
		mover.addEventListener("click", () => {
			shield();
			place.side = mover.dataset.side;
			position();
			remember();
		});
	}
	panel.addEventListener("keydown", onEscape);

	// Dragged by its heading.
	head.addEventListener("pointerdown", (event) => {
		if (out || event.button !== 0 || event.target.closest("button")) {
			return;
		}
		const box = panel.getBoundingClientRect();
		const dx = event.clientX - box.left;
		const dy = event.clientY - box.top;
		let moved = false;
		const move = (to) => {
			moved = true;
			place.side = null;
			place.left = to.clientX - dx;
			place.top = to.clientY - dy;
			position();
		};
		// The capture ends on release, on a cancel, and if the panel closes meanwhile.
		const end = () => {
			head.removeEventListener("pointermove", move);
			head.removeEventListener("lostpointercapture", end);
			if (moved && panel.open) {
				// Where it ended up, not where the pointer went beyond the page.
				place.left = panel.offsetLeft;
				place.top = panel.offsetTop;
				remember();
			}
		};

		event.preventDefault();
		head.setPointerCapture(event.pointerId);
		head.addEventListener("pointermove", move);
		head.addEventListener("lostpointercapture", end);
	});

	// Sized by its corner: the browser writes the size chosen into its style.
	if (Number.isFinite(place.width) && Number.isFinite(place.height)) {
		panel.style.width = `${place.width}px`;
		panel.style.height = `${place.height}px`;
	}
	new ResizeObserver(() => {
		const width = parseFloat(panel.style.width);
		const height = parseFloat(panel.style.height);

		if (!panel.open) {
			return;
		}
		if (Number.isFinite(width) && Number.isFinite(height) && (width !== place.width || height !== place.height)) {
			// Sized from its left edge, which stays where it is.
			Object.assign(place, { side: place.side === "right" ? null : place.side, left: panel.offsetLeft, top: panel.offsetTop, width, height });
			remember();
		}
		position();
	}).observe(panel);
	window.addEventListener("resize", () => {
		if (panel.open) {
			position();
		}
	});
}
