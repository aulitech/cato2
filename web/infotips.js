// SPDX-License-Identifier: MIT
//
// Long explanations, hidden behind an (i). A fixed explanation on the page (a
// p.note without an id: one with an id is a live message, and is left as it
// is) longer than LONG characters is hidden, and an (i) button in the heading
// of the part it explains shows it, in its place, and hides it again. Short
// notes, units and live messages stay in view.
//
// The heading is the nearest one before the explanation in the same part: a
// heading among the elements before it, else its container's, out to the
// page's own. In Settings, the (i) follows the setting's name. A heading with
// more than one explanation gets one (i) for them all.
//
// Explanations at one place, of one heading, are in one frame (decision 183).
//
// An explanation opens right below its heading, wherever it is written: the
// Roles tab's is written after 15 rows of settings (web app 0.38.2).
//
// What explains a whole tab has its (i) in the tab's top right corner, always
// at the same place, and shows right under it, at the top, wherever it is
// written: the tab's own heading does not show (its tab names it), and further
// down it could open out of sight (the TV tab's is under the remote). It stands
// in the centre of the tab, its words from the left (decision 181).
//
// An explanation of more than one paragraph is a part of its own, hidden in the
// page, with its (i) where an element says so: data-info, the part's id, and
// data-about, what it is about (General's blink pattern). A question's is
// dialog.js's (ask(), more).
//
// Each stays as this browser last left it, also when the page is loaded again.
// Until then the whole tab's is open on the tabs in OPEN, and the rest shut.
//
// Explanations already in a <details> are left there. The (i) is never made inert on a read-only tab (roles.js): it only
// shows text.

const LONG = 110; // characters: shorter notes stay in view
const HEADINGS = "h2, h3, h4";
const CONTAINERS = ".card, dialog";
const TAB = "#panels > .card";
const OPEN = ["pointer", "tapper", "gestures", "movement"]; // by data-card
const STORE_KEY = "cato-info"; // { <which one>: open }, those once pressed

let made = 0;

/** The words of an element, its whitespace collapsed. */
const words = (element) => element.textContent.replace(/\s+/g, " ").trim();

/** The explanations to hide: long, fixed, not already behind a disclosure. */
function explanations(root) {
	return [...root.querySelectorAll("p.note:not([id]):not([role])")]
		.filter((p) => !p.closest("details, .info-text") && words(p).length > LONG);
}

/**
 * Where the (i) for an explanation goes: { heading } to put it at the end of
 * a heading, { heading, tab } to put it in the corner of the tab with that
 * heading, or { before } to put it just before an element. below: the
 * explanation is to be right below that heading, which is beside what it is in.
 */
function placeFor(p) {
	if (p.parentElement.matches(".setting > div")) {
		return { before: p };
	}
	for (let node = p; node && !node.matches(CONTAINERS); node = node.parentElement) {
		for (let before = node.previousElementSibling; before; before = before.previousElementSibling) {
			if (before.matches(HEADINGS)) {
				return { heading: before, below: true };
			}
		}
		const head = node.parentElement?.matches(CONTAINERS)
			? node.parentElement.querySelector(":scope > .card-head h2, :scope > .page-head h2")
			: null;

		if (head) {
			return node.parentElement.matches(TAB) ? { heading: head, tab: node.parentElement } : { heading: head };
		}
	}
	return { before: p };
}

/**
 * What an explanation without a heading is about: the words before it, as a
 * setting's name. A live message there (an element with an id, such as
 * "Not signed in") is no name: then the heading above the setting's.
 */
function nameBefore(p) {
	let text = "";

	for (let node = p.parentElement.firstChild; node && node !== p; node = node.nextSibling) {
		if (!node.id || node.tagName === "LABEL") {
			text += ` ${node.textContent}`;
		}
	}
	text = text.replace(/\s+/g, " ").trim();
	if (!text) {
		for (let before = p.closest(".setting")?.previousElementSibling; before; before = before.previousElementSibling) {
			if (before.matches(HEADINGS)) {
				text = words(before);
				break;
			}
		}
	}
	return text.slice(0, 60);
}

/** Which were left open or shut in this browser. */
function kept() {
	try {
		const all = JSON.parse(localStorage.getItem(STORE_KEY));

		return all && typeof all === "object" ? all : {};
	} catch {
		return {};
	}
}

function keep(key, open) {
	try {
		// Read again: another window may have kept one since.
		localStorage.setItem(STORE_KEY, JSON.stringify({ ...kept(), [key]: open }));
	} catch {
		// Remembered until reload only.
	}
}

/** Shows or hides what an (i) is for. */
function setOpen(button, open) {
	button.setAttribute("aria-expanded", String(open));
	for (const id of button.getAttribute("aria-controls").split(" ")) {
		document.getElementById(id).hidden = !open;
	}
}

/** An (i): shows and hides the parts whose ids its aria-controls has. pressed(open): told of it. */
export function infoButton(about, pressed = () => {}) {
	const button = document.createElement("button");

	button.type = "button";
	button.className = "info-button";
	button.dataset.read = "";
	button.setAttribute("aria-expanded", "false");
	button.setAttribute("aria-label", about ? `About ${about}` : "More about this");
	button.title = "More about this";
	button.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill="none" '
		+ 'stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="4.9" r="1" fill="currentColor"/>'
		+ '<path d="M8 7.2v4.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
	button.addEventListener("click", () => {
		const open = button.getAttribute("aria-expanded") !== "true";

		setOpen(button, open);
		pressed(open);
	});
	return button;
}

/** Puts the long explanations under root behind an (i) each, open or shut as they were left. */
export function initInfoTips(root = document) {
	const byHeading = new Map();
	const frames = new Map(); // by heading: what holds its explanations, right below it or at its tab's top
	const all = new Map(); // which one -> its (i)
	/** An (i) that is remembered: by its tab or page, and what it is about there. */
	const add = (place, about, tab) => {
		const part = place.closest(CONTAINERS);
		let key = tab ? tab.dataset.card : `${part?.dataset.card || part?.id || ""}/${about}`;

		while (all.has(key)) {
			key += "+";
		}
		all.set(key, infoButton(about, (open) => keep(key, open)));
		return all.get(key);
	};

	for (const place of root.querySelectorAll("[data-info]")) {
		const button = add(place, place.dataset.about);

		button.setAttribute("aria-controls", place.dataset.info);
		place.append(button);
	}
	for (const p of explanations(root)) {
		const { heading, tab, before, below } = placeFor(p);
		const about = heading ? words(heading) : nameBefore(p);

		if (frames.has(heading) && (tab || below)) {
			frames.get(heading).append(p);
			continue;
		}
		let shown = p; // what the (i) shows and hides

		if (tab || below) {
			shown = document.createElement("div");
			shown.className = "note";
			if (tab) {
				shown.classList.add("tab-info");
				tab.querySelector(":scope > .card-body").prepend(shown);
			} else {
				heading.after(shown);
			}
			shown.append(p);
			frames.set(heading, shown);
		}
		shown.id = `info-${++made}`;
		shown.hidden = true;
		shown.classList.add("info-text");
		let button = byHeading.get(heading);

		if (button) {
			button.setAttribute("aria-controls", `${button.getAttribute("aria-controls")} ${shown.id}`);
			continue;
		}
		button = add(shown, about, tab);
		button.setAttribute("aria-controls", shown.id);
		if (tab) {
			tab.querySelector(":scope > .card-head").append(button);
		} else if (heading) {
			heading.append(button);
		} else {
			before.before(button);
		}
		if (heading) {
			byHeading.set(heading, button);
		}
	}
	const left = kept();

	for (const [key, button] of all) {
		setOpen(button, typeof left[key] === "boolean" ? left[key] : OPEN.includes(key));
	}
}
