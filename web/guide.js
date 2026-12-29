// SPDX-License-Identifier: MIT
//
// The user guide (guide.md), shown from the menu and from Help, where
// Claude points at its sections. One Markdown file serves both: the page
// shows it here, and the server gives it to Claude
// (netlify/functions/report-assist.mjs).
//
// guide.md is ordinary Markdown. "## " begins a section and "### " a part of
// one. Comments say what Markdown can't, each on a line of its own, and don't
// show where it is read as plain Markdown:
//
//   <!-- group: The tabs -->            a heading over the sections after it
//   <!-- fold -->                       right under a part's heading: it folds, and is folded at first
//   <!-- picture: cato | Caption. -->   a picture (guidepics.js has them, and the smaller ones in the text)
//
// On a wide window the sections are listed in a drawer on the left, which can
// be searched, resized and hidden, and one shows at a time, with buttons to
// the one before and the next under it: each is short to scroll, which
// matters with a head mouse. On a narrow one there is no drawer: each section
// folds instead, and one unfolded is scrolled to the top.
//
// From Help it opens inside Help's panel (helppanel.js), beside what it tells
// of. It is the one guide, moved there and back, and folds there at any width.
//
// The guide opens at its first section, the Overview; and for a day after it was
// last read, where it was left (decision 147).

import { backTo, nowAt } from "./back.js";
import { renderNotes, slug } from "./notes.js";

const $ = (id) => document.getElementById(id);
const PREFIX = "guide-";
const STORE_KEY = "cato-guide";
const NARROW = window.matchMedia("(max-width: 700px)");
const MIN_WIDTH = 150;
const KEY_STEP = 16;
const PLACE_MS = 24 * 60 * 60 * 1000; // where the guide was left is kept this long
const PLACE_SAVE_MS = 500;
const AGAIN_MS = 500; // a second press this soon after the first is the same one

let loading = null;
let pictures = null; // guidepics.js, or null: the guide does without
// One per section: { node, heading, label, body, link, text, group, parts }.
// Each of its parts: { node (a <details> if it folds), heading, body, link, text, folds }.
let sections = [];
let shown = null; // the section shown, on a wide window
let host = null; // { view, left }: where it is instead of in its own window, and who to tell when it is taken from there
let folded = null; // how it was laid out last: narrow()

/** Whether each section folds under its heading, instead of one showing beside the list. */
const narrow = () => host !== null || NARROW.matches;
/** What is shown now, for the browser's Back: the guide's own window and Help's panel are two places. */
const tell = (part, by) => nowAt(host ? { help: part } : { part }, by);

const ui = {
	page: $("page-guide"),
	layout: document.querySelector("#page-guide .guide-layout"),
	main: $("guide-main"),
	text: $("guide-text"),
	toc: $("guide-toc"),
	list: $("guide-contents"),
	search: $("guide-search"),
	none: $("guide-no-match"),
	resizer: $("guide-resizer"),
	toggle: $("guide-toc-toggle"),
	all: $("guide-open-all"),
	back: $("guide-back"),
	next: $("guide-next"),
};

// ------------------------------------------------------------ Storage ---

function loadPrefs() {
	try {
		const prefs = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");

		return prefs && typeof prefs === "object" ? prefs : {};
	} catch {
		return {};
	}
}

function savePrefs(change) {
	if (document.documentElement.classList.contains("asking")) {
		return; // nothing is kept before the person has agreed (firstscreen.js)
	}
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify({ ...loadPrefs(), ...change }));
	} catch {
		// Private windows and blocked storage: the guide works without it.
	}
}

// ---------------------------------------------- Where it was left ---

// What is being read, as a heading and how far past it, for the text is of
// another length in another window: { section, at, down, open, when }. section
// and at are ids, open those of the section's parts that are unfolded. In a
// browser that keeps nothing it lasts as long as the page.
let place = null;
let saving = 0;

/** The place kept, by this window or another, or null: none, or older than a day. */
function placeKept() {
	const kept = [place, loadPrefs().place]
		.filter((one) => one && typeof one.section === "string" && Date.now() - one.when >= 0 && Date.now() - one.when < PLACE_MS);

	return kept.sort((a, b) => b.when - a.when)[0] ?? null;
}

function savePlace() {
	clearTimeout(saving);
	saving = 0;
	if (place) {
		place.when = Date.now();
		savePrefs({ place });
	}
}

/** Notes what is being read. While the guide shows: closed, nothing in it is anywhere. */
function notePlace() {
	if (!shows(ui.layout) || !sections.length) {
		return;
	}
	const seen = narrow() ? all() : [shown, ...shown.parts];
	const reading = seen.filter((one) => shows(one.heading) && topOf(one.heading) < 40).at(-1) ?? seen[0];
	const entry = sections.find((one) => one === reading || one.parts.includes(reading));

	place = {
		section: idOf(entry),
		at: idOf(reading),
		down: Math.round(-topOf(reading.heading)),
		open: entry.parts.filter((part) => part.folds && part.node.open && !foundOpen.has(part)).map(idOf),
		when: Date.now(),
	};
	saving ||= setTimeout(savePlace, PLACE_SAVE_MS);
}

/** Shows the first section, or what was being read when the guide was left. by: who opened it (back.js). */
function showPlace(by) {
	const kept = placeKept();
	const entry = sections.find((one) => idOf(one) === kept?.section); // none if the guide has changed since
	const reading = entry && all().find((one) => idOf(one) === kept.at);

	setOpen(entry ?? sections[0], true);
	for (const part of entry?.parts ?? []) {
		if (part.folds && kept.open?.includes(idOf(part))) {
			part.node.open = true;
		}
	}
	show(entry ?? sections[0]);
	tell(idOf(entry ?? sections[0]), by);
	ui.main.scrollTop = 0;
	if (reading && Number.isFinite(kept.down)) {
		ui.main.scrollTop = topOf(reading.heading) + kept.down;
	}
	notePlace();
}

// ------------------------------------------------------------ Drawer ---

function showDrawer(open) {
	ui.page.dataset.toc = open ? "open" : "closed";
	ui.toggle.setAttribute("aria-pressed", String(open));
	ui.toggle.dataset.tip = open ? "Hide the contents" : "Show the contents";
}

// Wide enough for a section's name, never more than half the guide.
function setWidth(px) {
	const room = ui.layout.clientWidth || window.innerWidth;
	const width = Math.round(Math.max(MIN_WIDTH, Math.min(px, room / 2)));

	ui.toc.style.setProperty("--guide-toc-width", `${width}px`);
	ui.resizer.setAttribute("aria-valuenow", String(width));
	return width;
}

function initDrawer() {
	const prefs = loadPrefs();

	showDrawer(prefs.toc !== false);
	if (Number.isFinite(prefs.width)) {
		ui.toc.style.setProperty("--guide-toc-width", `${prefs.width}px`);
	}

	ui.toggle.addEventListener("click", () => {
		const open = ui.page.dataset.toc !== "open";

		keepPlace(() => showDrawer(open));
		savePrefs({ toc: open });
		if (open) {
			ui.search.focus();
		}
	});

	// Dragged, or moved with the arrow keys; a double-click puts back the
	// width that suits the screen.
	ui.resizer.addEventListener("pointerdown", (event) => {
		const left = ui.toc.getBoundingClientRect().left;
		const move = (e) => setWidth(e.clientX - left);
		// The capture ends on release, on a cancel, and if the guide closes
		// mid-drag: the drag ends with it, whichever comes.
		const stop = () => {
			ui.resizer.removeEventListener("pointermove", move);
			ui.resizer.removeEventListener("lostpointercapture", stop);
			savePrefs({ width: ui.toc.getBoundingClientRect().width });
		};

		event.preventDefault();
		ui.resizer.setPointerCapture(event.pointerId);
		ui.resizer.addEventListener("pointermove", move);
		ui.resizer.addEventListener("lostpointercapture", stop);
	});
	ui.resizer.addEventListener("keydown", (event) => {
		const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];

		if (step) {
			event.preventDefault();
			savePrefs({ width: setWidth(ui.toc.getBoundingClientRect().width + step) });
		}
	});
	ui.resizer.addEventListener("dblclick", () => {
		ui.toc.style.removeProperty("--guide-toc-width");
		savePrefs({ width: null });
	});
}

// ------------------------------------------------------------ Search ---

const highlights = typeof Highlight === "function" && CSS.highlights ? CSS.highlights : null;
let foundOpen = new Set(); // the parts a search opened, to fold again after it

function words(query) {
	return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The text of a part of the page, without what is drawn in its pictures. */
function* textIn(node) {
	const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (found) => (
		found.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT
			: found.ariaHidden === "true" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP));

	while (walker.nextNode()) {
		yield walker.currentNode;
	}
}

const textOf = (node) => [...textIn(node)].map((text) => text.data).join(" ").toLowerCase();

// The words found in the guide's text, marked (where the browser can).
function mark(found) {
	if (!highlights) {
		return;
	}
	if (!found.length) {
		highlights.delete("guide-search");
		return;
	}
	const ranges = [];

	for (const node of textIn(ui.text)) {
		const text = node.data.toLowerCase();

		for (const word of found) {
			for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
				const range = new Range();

				range.setStart(node, at);
				range.setEnd(node, at + word.length);
				ranges.push(range);
			}
		}
	}
	highlights.set("guide-search", new Highlight(...ranges));
}

// Lists the sections with all the words, and under each its parts with all
// of them. Those that fold open, so that the words marked can be seen, once a
// word is long enough to tell them apart; and fold again when the search ends.
function filter() {
	const query = words(ui.search.value);
	const opens = query.some((word) => word.length > 2);
	const stillOpen = new Set();
	const groups = new Set();
	let shown = 0;

	for (const entry of sections) {
		const match = query.every((word) => entry.text.includes(word));

		entry.link.parentElement.hidden = !match;
		shown += match;
		if (match) {
			groups.add(entry.group);
		}
		for (const part of entry.parts) {
			const has = query.length > 0 && query.every((word) => part.text.includes(word));

			part.link.parentElement.hidden = !has;
			if (part.folds && has && opens && (!part.node.open || foundOpen.has(part))) {
				part.node.open = true;
				stillOpen.add(part);
			}
		}
	}
	for (const part of foundOpen) {
		if (!stillOpen.has(part)) {
			part.node.open = false;
		}
	}
	foundOpen = stillOpen;
	for (const label of ui.list.querySelectorAll(".guide-group")) {
		label.hidden = !groups.has(label.textContent);
	}
	ui.none.hidden = shown > 0 || !sections.length;
	mark(query);
}

function initSearch() {
	ui.search.addEventListener("input", filter);
	ui.search.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			firstFound()?.click();
		} else if (event.key === "Escape" && ui.search.value) {
			// Clears the search first; a second Escape closes the guide.
			event.preventDefault();
			ui.search.value = "";
			filter();
		}
	});
}

// Where Enter goes: a section or part whose heading has the words, or else the first listed.
function firstFound() {
	const query = words(ui.search.value);
	const listed = [...ui.list.querySelectorAll("a")].filter((link) => !link.closest("[hidden]"));

	return listed.find((link) => query.length && query.every((word) => link.textContent.toLowerCase().includes(word))) ?? listed[0];
}

// ---------------------------------------------- Sections and their parts ---

const all = () => sections.flatMap((entry) => [entry, ...entry.parts]);
const idOf = (target) => target.heading.id.slice(PREFIX.length);
const topOf = (node) => node.getBoundingClientRect().top - ui.main.getBoundingClientRect().top;
// Not in a section that is hidden or folded. (An older iPhone's browser has only the second way.)
const shows = (node) => (node.checkVisibility ? node.checkVisibility() : node.offsetParent !== null);

function scrollTo(entry, smooth) {
	const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	// A long way at once: rolled, it takes a second, and nothing on the way can be read.
	const near = Math.abs(topOf(entry.node)) < 2 * ui.main.clientHeight;

	entry.node.scrollIntoView({ block: "start", behavior: smooth && near && !reduced ? "smooth" : "instant" });
}

// Narrow: a section folded or not. Wide, none is folded: one shows at a time (show, below).
// Either way the browser's own search still finds what doesn't show ("beforematch", at the end).
function setOpen(entry, open) {
	entry.node.classList.toggle("open", open);
	entry.body.hidden = open || !narrow() ? false : "until-found";
	entry.heading.querySelector("button")?.setAttribute("aria-expanded", String(open));
}

/** Wide: shows one section and no other; it is marked in the drawer. */
function show(entry) {
	const at = sections.indexOf(entry);

	shown = entry;
	for (const one of sections) {
		one.node.hidden = narrow() || one === entry ? false : "until-found";
		if (one === entry) {
			one.link.setAttribute("aria-current", "true");
		} else {
			one.link.removeAttribute("aria-current");
		}
	}
	for (const [button, to] of [[ui.back, sections[at - 1]], [ui.next, sections[at + 1]]]) {
		button.hidden = !to;
		button.querySelector("strong").textContent = to?.label ?? "";
	}
	// In view in the drawer, but never moving the list under the pointer.
	if (!ui.toc.matches(":hover")) {
		entry.link.scrollIntoView({ block: "nearest" });
	}
	labelAll();
}

/**
 * Goes to a section or a part of one, whatever is folded over it; the keyboard
 * goes on from there. by: who chose it, for the browser's Back (back.js).
 */
function goTo(target, { smooth = false, by = "user" } = {}) {
	const entry = sections.find((one) => one === target || one.parts.includes(target));
	const showing = narrow() || entry === shown;

	setOpen(entry, true);
	show(entry);
	tell(idOf(target), by);
	if (target.folds) {
		target.node.open = true;
		foundOpen.delete(target); // asked for: it stays open
	}
	if (target === entry && !narrow()) {
		ui.main.scrollTop = 0;
	} else {
		scrollTo(target, smooth && showing);
	}
	const heading = target.folds ? target.heading.parentElement : target.heading;

	if (!target.folds) {
		heading.tabIndex = -1;
	}
	heading.focus({ preventScroll: true });
	notePlace(); // also where nothing had to be scrolled
}

// Does something that changes the length of the text, what is being read staying where it is.
function keepPlace(change) {
	const seen = narrow() ? all() : shown ? [shown, ...shown.parts] : [];
	const reading = seen.filter((one) => shows(one.heading) && topOf(one.heading) < 40).at(-1);
	const before = reading && topOf(reading.heading);

	change();
	if (reading && ui.main.scrollTop > 0) {
		ui.main.scrollTop += topOf(reading.heading) - before;
	}
}

// What folds of what shows: the section's parts; on a narrow window, every section and its parts.
const folding = () => [
	...(narrow() ? sections.map((entry) => ({ open: entry.node.classList.contains("open"), set: (open) => setOpen(entry, open) })) : []),
	...(narrow() ? sections : sections.filter((entry) => entry === shown)).flatMap((entry) => entry.parts).filter((part) => part.folds)
		.map(({ node }) => ({ open: node.open, set: (open) => { node.open = open; } })),
];

function labelAll() {
	const folds = folding();

	ui.all.hidden = !folds.length;
	ui.all.textContent = folds.every((one) => one.open) ? "Fold all" : "Open all";
}

function initAll() {
	ui.all.addEventListener("click", () => {
		const open = ui.all.textContent === "Open all";

		foundOpen.clear();
		keepPlace(() => folding().forEach((one) => one.set(open)));
		labelAll();
	});
	// A part opened or folded by hand stays so when a search ends.
	ui.text.addEventListener("click", (event) => {
		const folded = event.target.closest("summary")?.parentElement;

		for (const part of foundOpen) {
			if (part.node === folded) {
				foundOpen.delete(part);
			}
		}
	});
	// "toggle" doesn't bubble: heard on its way down.
	ui.text.addEventListener("toggle", labelAll, true);
}

/**
 * A part unfolded by hand that runs past the end of what shows goes to the top
 * of it, so that as much as fits can be read. One that fits stays where it is.
 */
function initUnfold() {
	let pressed = null;
	let movedAt = -Infinity;

	ui.text.addEventListener("click", (event) => {
		const node = event.target.closest("summary")?.parentElement;

		if (!node) {
			return;
		}
		if (performance.now() - movedAt < AGAIN_MS) {
			event.preventDefault(); // a second press: another part may be under the pointer by now
			return;
		}
		pressed = node.open ? null : node;
	});
	ui.text.addEventListener("toggle", ({ target }) => {
		if (target !== pressed || !target.open) {
			return;
		}
		pressed = null;
		if (target.getBoundingClientRect().bottom > ui.main.getBoundingClientRect().bottom) {
			movedAt = performance.now();
			scrollTo({ node: target }, true);
		}
	}, true);
}

// Wide: plain headings, one section showing. Narrow: each heading a button that folds its section.
function applyMode() {
	folded = narrow();
	ui.layout.classList.toggle("guide-folding", folded);
	for (const entry of sections) {
		if (narrow()) {
			const button = document.createElement("button");

			button.type = "button";
			button.className = "guide-fold";
			button.textContent = entry.label;
			button.setAttribute("aria-controls", entry.body.id);
			button.addEventListener("click", () => {
				const open = !entry.node.classList.contains("open");

				setOpen(entry, open);
				labelAll();
				if (open) {
					shown = entry;
					tell(idOf(entry));
					scrollTo(entry, true);
				}
				notePlace();
			});
			entry.heading.replaceChildren(button);
		} else {
			entry.heading.textContent = entry.label;
		}
		setOpen(entry, entry.node.classList.contains("open"));
	}
	if (sections.length) {
		show(shown ?? sections[0]);
	}
}

// ---------------------------------------------------------- The page ---

const made = (name, className, ...inside) => {
	const node = document.createElement(name);

	node.className = className;
	node.append(...inside);
	return node;
};

// Drawn when it is first seen: a 3D model takes a file of its own, and room on the graphics card.
const unseen = new Set(); // still to be drawn
/** Whether the guide is in another window, with Help (helppanel.js). This one is not told what is seen there. */
const elsewhere = () => ui.layout.ownerDocument !== document;
const whenSeen = "IntersectionObserver" in window ? new IntersectionObserver((seen) => {
	for (const { isIntersecting, target } of seen) {
		if (isIntersecting) {
			whenSeen.unobserve(target);
			unseen.delete(target);
			showPicture(target);
		}
	}
}, { root: ui.main, rootMargin: "200px" }) : null;

function showPicture(figure) {
	const art = pictures.picture(figure.dataset.picture);

	if (art) {
		figure.prepend(art);
	} else {
		figure.remove(); // the text says it all without
	}
}

/** In another window, what waits to be seen is drawn at once. */
function drawUnseen() {
	if (!elsewhere()) {
		return;
	}
	for (const node of unseen) {
		whenSeen.unobserve(node);
		showPicture(node);
	}
	unseen.clear();
}

/**
 * Help goes to another window or comes back, by move(), with the guide if it is
 * in it: what is being read stays in view, though the lines are of another length.
 */
export function moveGuide(move) {
	const showing = shows(ui.layout) && sections.length > 0;

	if (showing) {
		notePlace();
	}
	const { at, down } = place ?? {};
	const reading = showing && all().find((one) => idOf(one) === at);

	move();
	drawUnseen();
	if (reading) {
		ui.main.scrollTop += topOf(reading.heading) + down;
	}
}

function figure(name, caption) {
	const node = made("figure", "guide-picture", made("figcaption", "", caption));

	node.dataset.picture = name;
	if (name === "model" && whenSeen && !elsewhere()) {
		unseen.add(node);
		whenSeen.observe(node);
	} else {
		showPicture(node);
	}
	return node;
}

function drawerLink(target) {
	const link = document.createElement("a");

	link.href = `#${target.heading.id}`;
	link.textContent = target.label;
	link.addEventListener("click", (event) => {
		event.preventDefault();
		goTo(target, { smooth: true });
	});
	target.link = link;
	return made("li", "", link);
}

// guide.md as the page: groups of sections, each with its parts (see the top of this file).
function build(markdown) {
	const out = document.createDocumentFragment();
	const inside = document.createElement("template");
	const lines = markdown.split(/\r?\n/);
	let group = "";
	let entry = null;
	let part = null;
	let text = []; // the lines since the last heading or picture

	const flush = () => {
		if (entry && text.join("").trim()) {
			inside.innerHTML = renderNotes(text.join("\n"), { anchors: PREFIX, inlined: pictures?.inlinePicture });
			(part ?? entry).body.append(inside.content);
		}
		text = [];
	};
	const heading = (level, label) => {
		const node = made(`h${level}`, "guide-heading", label);

		node.id = PREFIX + slug(label);
		return node;
	};

	sections = [];
	shown = null;
	foundOpen.clear();
	lines.forEach((line, i) => {
		const [, level, label] = /^(##|###) +(.+?)\s*$/.exec(line) ?? [];
		const [, kind, value = "", caption = ""] = /^<!--\s*(group|fold|picture)(?::\s*([^|]*?)\s*(?:\|\s*(.*?)\s*)?)?-->\s*$/.exec(line) ?? [];

		if (level === "##") {
			flush();
			const body = made("div", "guide-section-body");

			part = null;
			entry = { heading: heading(3, label), label, body, group, parts: [] };
			body.id = `${entry.heading.id}-body`;
			entry.node = made("section", "guide-section", entry.heading, body);
			sections.push(entry);
			out.append(entry.node);
		} else if (level === "###" && entry) {
			flush();
			const folds = /^<!--\s*fold\s*-->/.test(lines[i + 1] ?? "");

			part = { heading: heading(4, label), label, body: made("div", "guide-part-body"), folds };
			part.node = folds
				? made("details", "guide-part", made("summary", "", part.heading), part.body)
				: made("section", "guide-part", part.heading, part.body);
			entry.parts.push(part);
			entry.body.append(part.node);
		} else if (kind === "group") {
			flush();
			group = value;
			out.append(made("p", "guide-group", value));
		} else if (kind === "picture" && entry) {
			flush();
			if (pictures) {
				(part ?? entry).body.append(figure(value, caption));
			}
		} else if (!kind) {
			text.push(line);
		}
	});
	flush();
	ui.text.replaceChildren(out);

	group = "";
	ui.list.replaceChildren(...sections.flatMap((one) => {
		const item = drawerLink(one);
		const label = one.group !== group ? [made("li", "guide-group", one.group)] : [];

		one.text = textOf(one.node);
		item.append(made("ol", "", ...one.parts.map((its) => {
			its.text = textOf(its.node);
			return drawerLink(its);
		})));
		group = one.group;
		return [...label, item];
	}));
	applyMode();
	filter();
}

function load() {
	loading ||= Promise.all([
		fetch("guide.md", { cache: "no-cache" }).then((response) => {
			if (!response.ok) {
				throw new Error(String(response.status));
			}
			return response.text();
		}),
		import("./guidepics.js").catch((err) => {
			console.warn("The guide without its pictures:", err.message);
			return null;
		}),
	])
		.then(([markdown, module]) => {
			pictures = module;
			build(markdown);
		})
		.catch((err) => {
			loading = null;
			throw err;
		});
	return loading;
}

// --------------------------------------------------------------- Init ---

if (loadPrefs().place && !placeKept()) {
	savePrefs({ place: undefined }); // older than a day
}
applyMode();
initDrawer();
initSearch();
initAll();
initUnfold();
// The window made narrow or wide: the section read goes on showing.
NARROW.addEventListener("change", () => {
	if (folded === narrow()) {
		return; // it is in Help's panel
	}
	if (!shown) {
		applyMode();
	} else {
		sections.forEach((entry) => setOpen(entry, entry === shown));
		applyMode();
		scrollTo(shown, false);
	}
});
for (const [button, step] of [[ui.back, -1], [ui.next, 1]]) {
	button.addEventListener("click", () => goTo(sections[sections.indexOf(shown) + step]));
}
// Found by the browser's own search in a section that isn't showing, or is folded.
ui.text.addEventListener("beforematch", (event) => {
	const entry = sections.find((one) => one.node === event.target || one.body === event.target);

	if (entry) {
		setOpen(entry, true);
		show(entry);
	}
});
// The links from one part of the guide to another. In a table, all of a row
// goes where its first link does: easier to hit with a head mouse than a word.
ui.text.addEventListener("click", (event) => {
	const link = event.target.closest("a")
		?? (event.target.ownerDocument.getSelection().isCollapsed ? event.target.closest("tr")?.querySelector("a") : null);
	const href = link?.getAttribute("href") ?? "";

	if (href.startsWith(`#${PREFIX}`)) {
		event.preventDefault();
		const target = all().find((one) => one.heading.id === href.slice(1));

		if (target) {
			goTo(target, { smooth: true });
		}
	}
});
ui.page.addEventListener("close", () => {
	highlights?.delete("guide-search");
	savePlace();
});
// What is being read, noted as it changes: when the guide closes, or the page goes, it is too late to look.
ui.main.addEventListener("scroll", notePlace, { passive: true });
ui.text.addEventListener("toggle", notePlace, true);
window.addEventListener("pagehide", () => saving && savePlace());
// As menu.js does for the other pages: its button, and a click outside it, close it.
ui.page.addEventListener("click", (event) => {
	if (event.target === ui.page || event.target.closest(".page-close")) {
		ui.page.close();
	}
});

/** Tidy, each time it opens: no search, and all that folds folded, but for what is shown then. */
function tidy() {
	ui.search.value = "";
	filter();
	for (const entry of sections) {
		setOpen(entry, false);
		for (const part of entry.parts) {
			if (part.folds) {
				part.node.open = false;
			}
		}
	}
	if (folded !== narrow()) {
		applyMode();
	}
}

/** Shows what was asked for, once the guide is there. */
async function open(section, by, resume = false) {
	const where = host;

	try {
		await load();
	} catch {
		ui.text.textContent = "The user guide could not be loaded. Check the internet connection and try again.";
		return;
	}
	if (where !== host) {
		return; // closed, or opened elsewhere, meanwhile
	}
	const target = section && all().find((one) => idOf(one) === section);

	if (target && !(resume && placeKept()?.section === section)) {
		goTo(target, { by });
	} else {
		showPlace(by);
	}
}

/** Opens the guide in its own window: at a section or a part of one (its id, as the server names it) if given, else where it was left. */
export async function showGuide(section) {
	if (!ui.page.open) {
		leaveGuide();
		tidy();
		ui.page.showModal();
	}
	await open(section, "");
}

/**
 * Opens it in an element of the page instead.
 *
 * @param view     the element
 * @param section  as for showGuide()
 * @param by       who asked for it: nowAt() in back.js
 * @param resume   true: where it was left instead, if that is in this section
 * @param left     () => void: it was taken from there, or leaveGuide() was called
 */
export async function showGuideIn(view, section, { by = "user", resume = false, left = () => {} } = {}) {
	if (host?.view !== view) {
		leaveGuide();
		host = { view, left };
		view.append(ui.layout);
		drawUnseen();
		tidy();
	}
	await open(section, by, resume);
}

/** Back from there into its own window, which stays closed. */
export function leaveGuide() {
	if (!host) {
		return;
	}
	const { left } = host;

	savePlace();
	host = null;
	ui.page.append(ui.layout);
	left();
}

// The browser's Back and Forward: the section or part read before, or the guide itself again.
backTo({ part: showGuide });
