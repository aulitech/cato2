// SPDX-License-Identifier: MIT
//
// The user guide (guide.md), shown from the menu and from the Help tab, where
// Claude points at its sections. One Markdown file serves both: the page
// renders it here (notes.js), and the server gives it to Claude
// (netlify/functions/report-assist.mjs).
//
// On a wide window the sections are listed in a drawer on the left, which
// can be searched, resized and hidden. On a narrow one there is no drawer:
// each section folds instead, all folded when the guide opens, and one
// unfolded is scrolled to the top.

import { renderNotes } from "./notes.js";

const $ = (id) => document.getElementById(id);
const PREFIX = "guide-";
const STORE_KEY = "cato-guide";
const NARROW = window.matchMedia("(max-width: 700px)");
const MIN_WIDTH = 150;
const KEY_STEP = 16;

let loading = null;
// One per section: { section, heading, label (its HTML), body, link, text }.
let sections = [];

const ui = {
	page: $("page-guide"),
	main: $("guide-main"),
	text: $("guide-text"),
	toc: $("guide-toc"),
	list: $("guide-contents"),
	search: $("guide-search"),
	none: $("guide-no-match"),
	resizer: $("guide-resizer"),
	toggle: $("guide-toc-toggle"),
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
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify({ ...loadPrefs(), ...change }));
	} catch {
		// Private windows and blocked storage: the guide works without it.
	}
}

// ------------------------------------------------------------ Drawer ---

function showDrawer(open) {
	ui.page.dataset.toc = open ? "open" : "closed";
	ui.toggle.setAttribute("aria-pressed", String(open));
	ui.toggle.dataset.tip = open ? "Hide the contents" : "Show the contents";
}

// Wide enough for a section's name, never more than half the guide.
function setWidth(px) {
	const room = ui.page.querySelector(".guide-layout").clientWidth || window.innerWidth;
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

		showDrawer(open);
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

function words(query) {
	return query.toLowerCase().split(/\s+/).filter(Boolean);
}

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
	const walker = document.createTreeWalker(ui.text, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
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

function filter() {
	const query = words(ui.search.value);
	let shown = 0;

	for (const entry of sections) {
		const match = query.every((word) => entry.text.includes(word));

		entry.link.parentElement.hidden = !match;
		shown += match;
	}
	ui.none.hidden = shown > 0 || !sections.length;
	mark(query);
}

function initSearch() {
	ui.search.addEventListener("input", filter);
	ui.search.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			event.preventDefault();
			sections.find((entry) => !entry.link.parentElement.hidden)?.link.click();
		} else if (event.key === "Escape" && ui.search.value) {
			// Clears the search first; a second Escape closes the guide.
			event.preventDefault();
			ui.search.value = "";
			filter();
		}
	});
}

// ---------------------------------------------------------- Sections ---

function scrollTo(entry, smooth) {
	const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

	entry.section.scrollIntoView({ block: "start", behavior: smooth && !reduced ? "smooth" : "instant" });
}

function setOpen(entry, open) {
	entry.section.classList.toggle("open", open);
	entry.heading.querySelector("button")?.setAttribute("aria-expanded", String(open));
}

// Wide: plain headings. Narrow: each heading a button that folds its section.
function applyMode() {
	for (const entry of sections) {
		if (NARROW.matches) {
			const button = document.createElement("button");

			button.type = "button";
			button.className = "guide-fold";
			button.innerHTML = entry.label;
			button.setAttribute("aria-controls", entry.body.id);
			button.addEventListener("click", () => {
				const open = !entry.section.classList.contains("open");

				setOpen(entry, open);
				if (open) {
					scrollTo(entry, true);
				}
			});
			entry.heading.replaceChildren(button);
			setOpen(entry, entry.section.classList.contains("open"));
		} else {
			entry.heading.innerHTML = entry.label;
		}
	}
}

// The section at the top of the guide, marked in the drawer.
function markCurrent() {
	const top = ui.main.getBoundingClientRect().top + 24;
	let current = sections[0];

	for (const entry of sections) {
		if (entry.section.getBoundingClientRect().top > top) {
			break;
		}
		current = entry;
	}
	for (const entry of sections) {
		if (entry === current) {
			entry.link.setAttribute("aria-current", "true");
		} else {
			entry.link.removeAttribute("aria-current");
		}
	}
}

// Each heading and what follows it, up to the next, made one section.
function build(markdown) {
	// The page's own heading names it already.
	const html = renderNotes(markdown.replace(/^# .*$/m, ""), { anchors: PREFIX });
	const flat = document.createElement("div");
	const out = document.createDocumentFragment();
	let entry = null;

	flat.innerHTML = html;
	sections = [];
	for (const node of [...flat.childNodes]) {
		if (node.nodeType === Node.ELEMENT_NODE && node.id?.startsWith(PREFIX)) {
			const section = document.createElement("section");
			const body = document.createElement("div");

			section.className = "guide-section";
			body.className = "guide-section-body";
			body.id = `${node.id}-body`;
			node.classList.add("guide-heading");
			section.append(node, body);
			out.append(section);
			entry = { section, heading: node, label: node.innerHTML, body };
			sections.push(entry);
		} else if (entry) {
			entry.body.append(node);
		} else {
			out.append(node);
		}
	}
	ui.text.replaceChildren(out);

	ui.list.replaceChildren(...sections.map((entry) => {
		const item = document.createElement("li");
		const link = document.createElement("a");

		link.href = `#${entry.heading.id}`;
		link.textContent = entry.heading.textContent;
		link.addEventListener("click", (event) => {
			event.preventDefault();
			scrollTo(entry, true);
		});
		entry.link = link;
		entry.text = `${entry.heading.textContent} ${entry.body.textContent}`.toLowerCase();
		item.append(link);
		return item;
	}));
	applyMode();
	filter();
}

function load() {
	loading ||= fetch("guide.md", { cache: "no-cache" })
		.then((response) => {
			if (!response.ok) {
				throw new Error(String(response.status));
			}
			return response.text();
		})
		.then(build)
		.catch((err) => {
			loading = null;
			throw err;
		});
	return loading;
}

// --------------------------------------------------------------- Init ---

initDrawer();
initSearch();
NARROW.addEventListener("change", applyMode);
{
	let pending = false;

	ui.main.addEventListener("scroll", () => {
		if (!pending) {
			pending = true;
			requestAnimationFrame(() => {
				pending = false;
				markCurrent();
			});
		}
	}, { passive: true });
}
ui.page.addEventListener("close", () => highlights?.delete("guide-search"));

/** Opens the guide, at a section (its id, as the server names it) if given. */
export async function showGuide(section) {
	const page = ui.page;

	if (!page.open) {
		// A fresh start each time: no search, and on a narrow screen every
		// section folded.
		ui.search.value = "";
		for (const entry of sections) {
			setOpen(entry, false);
		}
		filter();
		page.showModal();
	}
	try {
		await load();
	} catch {
		ui.text.textContent = "The user guide could not be loaded. Check the internet connection and try again.";
		return;
	}
	const target = section && sections.find((entry) => entry.heading.id === PREFIX + section);

	if (target) {
		setOpen(target, true);
		scrollTo(target, false);
	} else {
		ui.main.scrollTop = 0;
	}
	markCurrent();
}
