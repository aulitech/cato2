// SPDX-License-Identifier: MIT
//
// The Catos this browser knows, as vertical tabs at the side of the page:
// each Cato's name, the colours on its light, and whether it is connected.
// Choosing one shows it in every tab of MyCato; Add a Cato opens the
// browser's list to connect another. MyCato stays connected to all of them
// it can reach (app.js keeps the connections); this keeps the list.
//
// They replace the Bluetooth button: Add a Cato connects one, and each tab's
// own Bluetooth mark connects, disconnects or forgets its Cato (app.js asks which).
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

/**
 * The list and its tabs. nav holds the tabs (list) and Add a Cato (add);
 * onSelect(id) and onAdd() are called when they are pressed.
 */
export function initCatos({ nav, list, add, onSelect, onLight, onAdd }) {
	let catos = read();
	// What render() last showed, for the next call with no arguments.
	let shown = { selected: null, states: new Map(), hidden: false };
	let lastDrawn = "";

	add.addEventListener("click", () => onAdd());

	/**
	 * A Cato's tab: its Bluetooth mark, coloured by how it is connected (a
	 * button: onLight(id, status), which asks whether to disconnect, or to
	 * connect, or to forget it), and its name and colours (the tab itself: onSelect(id)).
	 */
	function tab(cato, selected, status) {
		const row = document.createElement("div");
		const light = document.createElement("button");
		const b = document.createElement("button");
		const name = document.createElement("span");
		const pattern = document.createElement("span");
		const called = cato.name || "Unnamed Cato";
		const words = { connected: "connected", connecting: "connecting", off: "not connected" }[status];

		row.className = "cato-tab";
		row.setAttribute("role", "presentation");
		row.dataset.state = status;
		row.dataset.id = cato.id;
		row.setAttribute("aria-selected", String(selected));
		light.type = "button";
		light.className = "cato-tab-bt";
		light.innerHTML = BT;
		light.title = status === "off" ? `${called}: not connected. Press to connect or forget`
			: status === "connecting" ? `${called}: connecting. Press to stop`
			: `${called}: connected. Press to disconnect or forget`;
		light.setAttribute("aria-label", light.title);
		light.addEventListener("click", () => onLight(cato.id, status));
		b.type = "button";
		b.className = "cato-tab-main";
		b.setAttribute("role", "tab");
		b.setAttribute("aria-selected", String(selected));
		name.className = "cato-tab-name";
		name.textContent = called;
		pattern.className = "pattern cato-tab-pattern";
		pattern.setAttribute("role", "img");
		showPattern(pattern, cato.pattern || "");
		pattern.hidden = !cato.pattern;
		b.title = `${called}: ${words}`;
		b.setAttribute("aria-label", `${called}, ${words}`);
		b.append(name, pattern);
		b.addEventListener("click", () => onSelect(cato.id));
		row.append(light, b);
		return row;
	}

	/**
	 * Draws the tabs: selected is the id of the Cato shown, states each one's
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
		const held = list.contains(document.activeElement) ? document.activeElement : null;
		const heldId = held?.closest(".cato-tab").dataset.id;

		list.replaceChildren(...catos.map((cato) => tab(cato, cato.id === selected, states.get(cato.id) || "off")));
		if (held) {
			[...list.children].find((row) => row.dataset.id === heldId)
				?.querySelector(`.${held.className}`)?.focus({ preventScroll: true });
		}
		// Shown with no Catos too: Add a Cato is the way to connect one.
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
		/** The browser has another id for the Cato now: its tab stays, as it was. */
		move(from, to) {
			const cato = catos.find((entry) => entry.id === from);

			if (!cato || from === to) {
				return;
			}
			catos = catos.filter((entry) => entry.id !== to); // one tab for one Cato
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
