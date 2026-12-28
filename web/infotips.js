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
// What explains a whole tab has its (i) in the tab's top right corner, always
// at the same place, and shows right under it, at the top, wherever it is
// written: the tab's own heading does not show (its tab names it), and further
// down it could open out of sight (the TV tab's is under the remote).
//
// An explanation of more than one paragraph is a part of its own, hidden in the
// page, with its (i) where an element says so: data-info, the part's id, and
// data-about, what it is about (General's blink pattern). A question's is
// dialog.js's (ask(), more).
//
// Explanations already in a <details> (Pointer's "How it works") are left
// there. The (i) is never made inert on a read-only tab (roles.js): it only
// shows text.

const LONG = 110; // characters: shorter notes stay in view
const HEADINGS = "h2, h3, h4";
const CONTAINERS = ".card, dialog";
const TAB = "#panels > .card";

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
 * heading, or { before } to put it just before an element.
 */
function placeFor(p) {
	if (p.parentElement.matches(".setting > div")) {
		return { before: p };
	}
	for (let node = p; node && !node.matches(CONTAINERS); node = node.parentElement) {
		for (let before = node.previousElementSibling; before; before = before.previousElementSibling) {
			if (before.matches(HEADINGS)) {
				return { heading: before };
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

/** An (i): shows and hides the parts whose ids its aria-controls has. */
export function infoButton(about) {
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

		button.setAttribute("aria-expanded", String(open));
		for (const id of button.getAttribute("aria-controls").split(" ")) {
			document.getElementById(id).hidden = !open;
		}
	});
	return button;
}

/** Hides the long explanations under root, each behind an (i). */
export function initInfoTips(root = document) {
	const byHeading = new Map();
	const atTop = new Map(); // by tab: the last of its explanations, at its top

	for (const place of root.querySelectorAll("[data-info]")) {
		const button = infoButton(place.dataset.about);

		button.setAttribute("aria-controls", place.dataset.info);
		place.append(button);
	}
	for (const p of explanations(root)) {
		p.id = `info-${++made}`;
		p.hidden = true;
		p.classList.add("info-text");
		const { heading, tab, before } = placeFor(p);

		if (tab) {
			if (atTop.has(tab)) {
				atTop.get(tab).after(p);
			} else {
				tab.querySelector(":scope > .card-body").prepend(p);
			}
			atTop.set(tab, p);
		}
		let button = byHeading.get(heading);

		if (button) {
			button.setAttribute("aria-controls", `${button.getAttribute("aria-controls")} ${p.id}`);
			continue;
		}
		button = infoButton(heading ? words(heading) : nameBefore(p));
		button.setAttribute("aria-controls", p.id);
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
}
