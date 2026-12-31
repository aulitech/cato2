// SPDX-License-Identifier: MIT
//
// The Catos this browser knows, in the top bar: each Cato's name, the colours
// on its light, and whether it is connected. Choosing one shows it in every
// tab of MyCato; Add a Cato opens the browser's list to connect another.
// MyCato stays connected to all of them it can reach (app.js keeps the
// connections); this keeps the list.
//
// The bar has the one shown, and a press opens the list of all of them, with
// Add a Cato as its last line. With none known, the bar has Add a Cato itself.
//
// They replace the Bluetooth button: Add a Cato connects one, and each Cato's
// own Bluetooth mark connects, disconnects or forgets it (app.js asks which).
//
// Kept in localStorage: [{ id, name, pattern, paused }], in the order they
// were added. id is the browser's id for the Cato's Admin Link, which it may
// change (move()); paused is set by Disconnect, so the Cato is not connected
// again by itself (even after a reload) until it is chosen.

import { showPattern } from "./colours.js";

// The Bluetooth mark, small: its colour (index.html) says how the Cato is connected.
export const BT = '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" ' +
	'stroke-linejoin="round" aria-hidden="true"><path d="M5 5.5 13 12.3 9 15.8V2.2l4 3.5L5 12.5"/></svg>';

const KEY = "cato-catos";

function read() {
	try {
		const list = JSON.parse(localStorage.getItem(KEY) || "[]");

		return Array.isArray(list) ? list.filter((cato) => cato && typeof cato.id === "string" && cato.id) : [];
	} catch {
		return [];
	}
}

function write(list) {
	try {
		localStorage.setItem(KEY, JSON.stringify(list));
	} catch {
		// Not kept: the list lasts until the page closes.
	}
}

const ARROW = '<svg class="cato-arrow" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
	'stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
const WORDS = { connected: "connected", connecting: "connecting", off: "not connected" };

/**
 * nav holds the one shown (picked) and what it opens (menu): the list of all of
 * them (list), and Add a Cato (add) below it; onSelect(id), onLight(id, status) and onAdd() are called when they are pressed.
 */
export function initCatos({ nav, picked, menu, list, add, onSelect, onLight, onAdd }) {
	let catos = read();
	// What render() last showed, for the next call with no arguments.
	let shown = { selected: null, states: new Map(), hidden: false };
	let lastDrawn = "";

	add.addEventListener("click", () => {
		setOpen(false, true); // the keyboard's place: what had it is hidden now
		onAdd();
	});

	// ---------------------------------------------- opening the list ---

	const opener = () => picked.querySelector(".cato-tab-main");

	/** Opens or shuts the list; focus: the keyboard goes with it. */
	function setOpen(open, focus = false) {
		if (open === menu.classList.contains("open")) {
			return;
		}
		menu.classList.toggle("open", open);
		opener()?.setAttribute("aria-expanded", String(open));
		if (open && focus) {
			(list.querySelector('[aria-current="true"]') ?? list.querySelector(".cato-tab-main") ?? add).focus();
		} else if (!open && focus) {
			opener()?.focus();
		}
	}

	document.addEventListener("click", (event) => {
		if (!nav.contains(event.target)) {
			setOpen(false);
		}
	});
	window.addEventListener("popstate", () => setOpen(false)); // the browser's Back: see back.js
	nav.addEventListener("keydown", (event) => {
		const mains = [...list.querySelectorAll(".cato-tab-main"), add];
		const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];

		if (!menu.classList.contains("open")) {
			if (by && catos.length && event.target === opener()) {
				event.preventDefault();
				setOpen(true, true);
			}
		} else if (event.key === "Escape") {
			event.stopPropagation();
			setOpen(false, true);
		} else if (by) {
			const at = mains.indexOf(document.activeElement);

			event.preventDefault();
			mains[(at < 0 ? 0 : at + by + mains.length) % mains.length].focus();
		}
	});
	nav.addEventListener("focusout", (event) => {
		if (event.relatedTarget && !nav.contains(event.relatedTarget)) {
			setOpen(false);
		}
	});

	/**
	 * A Cato: its Bluetooth mark, coloured by how it is connected (a button:
	 * onLight(id, status), which asks whether to disconnect, or to connect, or
	 * to forget it), and its name and colours (a button). In the bar (opens),
	 * that opens the list; in the list it chooses the Cato.
	 */
	function tab(cato, selected, status, opens = false) {
		const row = document.createElement("div");
		const light = document.createElement("button");
		const b = document.createElement("button");
		const name = document.createElement("span");
		const pattern = document.createElement("span");
		const called = cato.name || "Unnamed Cato";
		const words = WORDS[status];

		row.className = opens ? "cato-tab cato-picked" : "cato-tab";
		row.dataset.state = status;
		row.dataset.id = cato.id;
		row.dataset.selected = String(selected);
		light.type = "button";
		light.className = "cato-tab-bt";
		light.innerHTML = BT;
		light.title = status === "off" ? `${called}: not connected. Press to connect or forget`
			: status === "connecting" ? `${called}: connecting. Press to stop`
			: `${called}: connected. Press to disconnect or forget`;
		light.setAttribute("aria-label", light.title);
		light.addEventListener("click", () => {
			setOpen(false);
			onLight(cato.id, status);
		});
		b.type = "button";
		b.className = "cato-tab-main";
		name.className = "cato-tab-name";
		name.textContent = called;
		pattern.className = "pattern cato-tab-pattern";
		pattern.setAttribute("role", "img");
		showPattern(pattern, cato.pattern || "");
		pattern.hidden = !cato.pattern;
		b.title = opens ? `${called}: ${words}. Press to choose or add a Cato` : `${called}: ${words}`;
		b.setAttribute("aria-label", opens ? `Cato: ${called}, ${words}` : `${called}, ${words}`);
		b.append(name, pattern);
		if (opens) {
			openerOf(b);
		} else {
			b.append(Object.assign(document.createElement("span"), { className: "cato-tab-state", textContent: words }));
			b.setAttribute("aria-current", String(selected));
			b.addEventListener("click", () => {
				setOpen(false, true);
				onSelect(cato.id);
			});
		}
		row.append(light, b);
		return row;
	}

	/** What opens the list: with an arrow. */
	function openerOf(button) {
		button.setAttribute("aria-expanded", String(menu.classList.contains("open")));
		button.setAttribute("aria-controls", menu.id);
		button.insertAdjacentHTML("beforeend", ARROW);
		button.addEventListener("click", (event) => setOpen(!menu.classList.contains("open"), event.detail === 0));
	}

	/** In the bar, with none shown: what opens the list or, with none known, adds one. */
	function noneShown() {
		const row = document.createElement("div");
		const b = Object.assign(document.createElement("button"), { type: "button", className: "cato-tab-main" });

		row.className = "cato-tab cato-picked";
		row.dataset.id = row.dataset.state = "";
		b.append(Object.assign(document.createElement("span"), { className: "cato-tab-name", textContent: catos.length ? "Choose a Cato" : "Add a Cato" }));
		if (catos.length) {
			openerOf(b);
		} else {
			b.addEventListener("click", () => onAdd());
		}
		row.append(b);
		return row;
	}

	/**
	 * Draws them: selected is the id of the Cato shown, states each one's
	 * "connected", "connecting" or "off"; hidden hides them all (a helper's
	 * page, or no Bluetooth).
	 */
	function render(selected = shown.selected, states = shown.states, hidden = shown.hidden) {
		shown = { selected, states, hidden };
		// Drawn again only when something changed: a tab rebuilt under the
		// pointer would cut short a head mouse's dwell on it.
		const drawn = JSON.stringify([catos, selected, [...states], hidden]);

		if (drawn === lastDrawn) {
			return;
		}
		lastDrawn = drawn;
		// The keyboard's place, if it is on one of them: kept as they are drawn again.
		const held = [list, picked].some((part) => part.contains(document.activeElement)) ? document.activeElement : null;
		const heldId = held?.closest(".cato-tab").dataset.id;
		const heldInBar = picked.contains(held);
		const one = catos.find((cato) => cato.id === selected);
		const drawTab = (cato, opens) => tab(cato, cato.id === selected, states.get(cato.id) || "off", opens);

		if (!catos.length) {
			setOpen(false);
		}
		picked.replaceChildren(one ? drawTab(one, true) : noneShown());
		list.replaceChildren(...catos.map((cato) => drawTab(cato)));
		if (held) {
			(heldInBar ? picked.firstElementChild : [...list.children].find((row) => row.dataset.id === heldId))
				?.querySelector(`.${held.className}`)?.focus({ preventScroll: true });
			if (document.activeElement === document.body) {
				opener().focus({ preventScroll: true }); // the one it was on has gone
			}
		}
		// Shown with no Catos too: it then has Add a Cato.
		nav.hidden = hidden;
		document.body.classList.toggle("has-catos", !nav.hidden);
	}

	/** Changes what is known of a Cato (name, pattern, paused). One not in the list, such as one just forgotten, is left out of it, unless adding. */
	function note(id, changes, adding) {
		if (!id) {
			return;
		}
		const cato = catos.find((entry) => entry.id === id);
		const clean = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));

		if (cato) {
			if (Object.entries(clean).every(([key, value]) => cato[key] === value)) {
				return;
			}
			Object.assign(cato, clean);
		} else if (adding) {
			catos.push({ id, name: "", pattern: "", paused: false, ...clean });
		} else {
			return;
		}
		write(catos);
		render();
	}

	return {
		render,
		/** The keyboard goes to the Cato shown. */
		focus: () => opener()?.focus(),
		/** The Catos, in order: copies. */
		all: () => catos.map((cato) => ({ ...cato })),
		get: (id) => {
			const cato = catos.find((entry) => entry.id === id);

			return cato ? { ...cato } : null;
		},
		/** Adds the Cato, or changes what is known of it. */
		add: (id, changes = {}) => note(id, changes, true),
		/** Changes what is known of a Cato in the list. */
		note: (id, changes) => note(id, changes, false),
		/** The browser has another id for the Cato now: it stays where it was. */
		move(from, to) {
			const cato = catos.find((entry) => entry.id === from);

			if (!cato || from === to) {
				return;
			}
			catos = catos.filter((entry) => entry.id !== to); // one line for one Cato
			cato.id = to;
			write(catos);
			render();
		},
		/** Forgets the Cato. */
		remove(id) {
			catos = catos.filter((entry) => entry.id !== id);
			write(catos);
			render();
		},
	};
}
