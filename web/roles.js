// SPDX-License-Identifier: MIT
//
// Roles: what of the app a person gets to use. A role says, for each tab,
// whether it is hidden, can be read, or can be read and changed, and whether
// it is active only while a board is connected; and whether the console is
// there. Roles are made on the Roles tab, which shows with
// Developer mode on, and where a change counts at once; the one in force is chosen in Settings.
//
// This shapes the page, it does not secure the board: the roles are kept in
// this browser, anyone at it can choose another in Settings, and a role with
// the console can type any command. The board itself knows nothing of them.
//
// A tab that can only be read keeps what reads (what is in its head, what is marked
// data-read) and has everything else made inert. Inert, not disabled: the
// other modules go on enabling and disabling their controls as the connection
// comes and goes, and none of that is disturbed or has to be put back.

import { ask } from "./dialog.js";
import { initTabOrder } from "./taborder.js";
import { cleanLine } from "./textclean.js";

// { active: <role id>, roles: [{ id, name, tabs: { <tab>: level }, connectedOnly: { <tab>: boolean }, console }] }
const STORE_KEY = "cato-roles";
// With the built-in role these tabs are active without a board too: setting up
// roles needs none, Upgrade (General tab) lists the catalog and upgrades
// over USB a Cato that cannot connect (firmware from before the Control channel),
// and the Archive finds the backups of one that is lost or broken.
const FULL_OFFLINE = ["roles", "device", "archive"];
const FULL = "full"; // the built-in role's id
// Technical tabs, shown only with Developer mode on (Settings), whatever the role (web app 0.25.2).
const DEVELOPER_TABS = ["roles", "imu", "bonds", "hid", "mic", "files"];
const LEVELS = [["none", "Hidden"], ["read", "Read only"], ["write", "Read and write"]];
// Labels too: a press on the words beside a box that is inert still changes it (web app 0.38.2).
const CONTROLS = "button, input, select, textarea, label";
const NAME_MAX = 30;
const SETTLE_MS = 400; // a press on + this soon after the last is no other role

const $ = (id) => document.getElementById(id);

// Built-in roles beside Full access: always there, neither changed nor
// deleted. Tabs they leave out are hidden (the Roles tab named, since a role
// that says nothing of it gets it).
const BUILT_IN = [
	{
		id: "standard",
		name: "Standard",
		// Everything but the technical tabs (Tune with Pointer), all read and write
		// (Cato settings shows the technical ones' settings, changing none);
		// General (for Upgrade) and Archive also with no board, as in Full access; no console.
		tabs: {
			device: "write", bonds: "write", pointer: "write", tapper: "write", files: "write",
			tv: "write", "cato-settings": "write", gamepad: "write",
			archive: "write", profiles: "write",
			imu: "none", hid: "none", mic: "none", gestures: "none", movement: "none", roles: "none",
		},
		connectedOnly: { device: false, archive: false },
		console: false,
	},
	{
		id: "limited",
		name: "Limited",
		// General (with Upgrade), Pointer (with Tune) and TV, all read and write.
		tabs: { device: "write", pointer: "write", tv: "write", roles: "none" },
		connectedOnly: {},
		console: false,
	},
];
const BUILT_IN_IDS = new Set([FULL, ...BUILT_IN.map((role) => role.id)]);

// Tabs that were renamed: what roles kept for them under the old name holds.
// History went into Upgrade, as Other versions, and Upgrade into General
// (web app 0.23.1): General's level stands, the old Upgrade one is dropped.
const RENAMED = { builds: "device", history: "device", firmware: "device" };
// Tabs made from a part of another: a role that says nothing of one has it as it has the other.
const SPLIT = { movement: "gestures" };

function split(byTab) {
	for (const [name, from] of Object.entries(SPLIT)) {
		if (from in byTab && !(name in byTab)) {
			byTab[name] = byTab[from];
		}
	}
	return byTab;
}

function renamed(byTab) {
	for (const [old, name] of Object.entries(RENAMED)) {
		if (old in byTab && !(name in byTab)) {
			byTab[name] = byTab[old];
		}
		delete byTab[old];
	}
	delete byTab.blink; // the LED tab: its blink pattern goes with General (web app 0.31.2)
	return split(byTab);
}

function load() {
	let stored = {};

	try {
		stored = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
	} catch {
		// nothing stored, or not ours
	}

	const roles = (Array.isArray(stored.roles) ? stored.roles : [])
		.filter((role) => role && typeof role.id === "string" && !BUILT_IN_IDS.has(role.id) &&
				  typeof role.name === "string" && role.tabs && typeof role.tabs === "object")
		.map((role) => ({
			id: role.id,
			name: role.name,
			tabs: renamed({ ...role.tabs }),
			connectedOnly: renamed(role.connectedOnly && typeof role.connectedOnly === "object" ? { ...role.connectedOnly } : {}),
			console: Boolean(role.console),
		}));

	return {
		roles,
		active: [...BUILT_IN, ...roles].some((role) => role.id === stored.active) ? stored.active : FULL,
	};
}

function save(store) {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(store));
	} catch {
		// Private windows may refuse: the roles then last until reload.
	}
}

/**
 * Call once the tabs have been built (initLayout) and the settings page set up (initMenu).
 * withhold: tabs hidden whatever the role, as the site does not have what they need, until offer().
 * order: the order the tabs are in, and to change it (layout.js). It is no part of a role: every one has the same.
 */
export function initRoles({ withhold = [], order }) {
	const withheld = new Set(withhold);
	// Every tab, Roles among them: that one also needs Developer mode to show. Help is none: it is for everyone (helppanel.js).
	const cards = [...document.querySelectorAll("#panels > .card")];
	const names = new Map(cards.map((card) => [card.dataset.card, $(`tab-${card.dataset.card}`).textContent]));
	const select = $("setting-role");
	const picker = $("role-shown");
	const adder = $("role-add");
	const deleter = $("role-delete");
	const nameInput = $("role-name");
	const consoleBox = $("role-console");
	const message = $("roles-message");
	let store = load();
	let shown = store.active; // id of the role the Roles tab shows
	let addedAt = -Infinity;

	const activeRole = () => [...BUILT_IN, ...store.roles].find((role) => role.id === store.active) || null;
	// A tab a role says nothing about (it was added to the app since) is
	// hidden; the Roles tab, which roles made before it was theirs to decide
	// say nothing about, is not.
	const roleLevel = (role, tab) => !role ? "write"
		: ["read", "write"].includes(role.tabs[tab]) ? role.tabs[tab]
		: tab === "roles" && !(tab in role.tabs) ? "write" : "none";
	// A helper session (helper.js) narrows the role: the side without
	// control reads only, and a helper's page leaves some tabs out. In a
	// helper's page, the role is the one the user gave them (levels), not
	// this browser's.
	let session = { readOnly: false, hide: [], console: true, levels: null };
	const level = (role, tab) => {
		const base = session.levels ? session.levels[tab] ?? "none" : roleLevel(role, tab);

		return session.hide.includes(tab) ? "none" : session.readOnly && base === "write" ? "read" : base;
	};
	const connectedOnly = (role, tab) => !role ? !FULL_OFFLINE.includes(tab) : role.connectedOnly[tab] !== false;

	// --------------------------------------------------------- in force ---

	function restrict(card) {
		const readOnly = card.dataset.access === "read";

		for (const control of card.querySelectorAll(CONTROLS)) {
			const reads = (element) => Boolean(element?.closest(".card-head, [data-read]"));

			control.inert = readOnly && !reads(control) && !reads(control.control); // (a label's own)
		}
	}

	function apply() {
		const role = activeRole();

		for (const card of cards) {
			const name = card.dataset.card;
			const access = level(role, name);
			const tab = $(`tab-${name}`);

			card.dataset.access = access;
			tab.hidden = access === "none" || withheld.has(name) ||
				(DEVELOPER_TABS.includes(name) && !document.body.classList.contains("developer"));
			// For layout.js, which dims the tab and keeps it shut with no board.
			tab.dataset.offline = connectedOnly(role, name) ? "off" : "on";
			restrict(card);
		}
		window.dispatchEvent(new Event("roles-applied"));

		// The tab showing may have gone: the first one left takes over.
		const tabs = [...document.querySelectorAll("#tabs > [role=tab]")];
		const showing = tabs.find((tab) => tab.getAttribute("aria-selected") === "true");

		// With no board connected none shows, and that is left be (layout.js).
		if (showing ? showing.hidden : !$("tabbed").classList.contains("offline")) {
			tabs.find((tab) => !tab.hidden)?.click();
		}
		document.body.classList.toggle("no-tabs", tabs.every((tab) => tab.hidden));
		document.body.classList.toggle("no-console", (Boolean(role) && !role.console) || !session.console);
		// "Face forward" in the Orientation panel changes a pointer setting (Pointer tab).
		$("orientation-zero").inert = level(role, "pointer") !== "write";
	}

	// Controls a tab makes later (the list of files, say) are held to it too.
	for (const card of cards) {
		new MutationObserver(() => restrict(card)).observe(card, { childList: true, subtree: true });
	}
	window.addEventListener("developer-mode", apply);

	// --------------------------------------------------------- Settings ---

	function fillSelect() {
		select.replaceChildren(new Option("Full access", FULL),
			...[...BUILT_IN, ...store.roles].map((role) => new Option(role.name, role.id)));
		select.value = store.active;
	}

	select.addEventListener("change", () => {
		// The roles as they are now, not as they were when the page loaded.
		store = load();
		store.active = [...BUILT_IN, ...store.roles].some((role) => role.id === select.value) ? select.value : FULL;
		save(store);
		shown = store.active;
		refresh();
	});

	// --------------------------------------------------------- Roles tab ---

	// Full access as the tab shows it. In force it is no role: null (activeRole()).
	const everything = {
		id: FULL,
		name: "Full access",
		tabs: Object.fromEntries([...names.keys()].map((tab) => [tab, "write"])),
		connectedOnly: Object.fromEntries(FULL_OFFLINE.map((tab) => [tab, false])),
		console: true,
	};
	const everyRole = () => [everything, ...BUILT_IN, ...store.roles];
	const shownRole = () => everyRole().find((role) => role.id === shown) || everything;

	function say(text = "", isError = false) {
		message.textContent = text;
		message.classList.toggle("error", isError);
	}

	function fillPicker() {
		if (!everyRole().some((role) => role.id === shown)) {
			shown = store.active; // deleted, here or in another window
		}
		picker.replaceChildren(...everyRole().map((role) =>
			new Option(role.name + (role.id === store.active ? " (in use)" : ""), role.id)));
		picker.value = shown;
	}

	/** Shows the role chosen: one's own to be changed, those that are always there to be read. */
	function fillForm() {
		const role = shownRole();
		const fixed = BUILT_IN_IDS.has(role.id);

		// Not under someone typing: another window may have changed the role meanwhile.
		if (document.activeElement !== nameInput || nameInput.dataset.role !== role.id) {
			nameInput.value = role.name;
		}
		nameInput.dataset.role = role.id;
		nameInput.disabled = fixed;
		deleter.disabled = fixed;
		for (const tab of names.keys()) {
			$(`role-tab-${tab}`).value = roleLevel(role, tab);
			$(`role-tab-${tab}`).disabled = fixed;
			$(`role-live-${tab}`).checked = connectedOnly(role, tab);
			$(`role-live-${tab}`).disabled = fixed;
		}
		consoleBox.checked = role.console;
		consoleBox.disabled = fixed;
		say(fixed ? "This role can't be changed. Press + for one of your own that starts like it." : "");
	}

	/**
	 * Changes the role shown, at once: only what was pressed, in the role as it
	 * is stored now, since another window may have changed the rest of it.
	 */
	function change(how) {
		store = load();

		const role = store.roles.find((entry) => entry.id === shown);

		if (role) {
			how(role);
			save(store);
		}
		refresh();
		if (!role) {
			say("That role was deleted in another window.", true);
		}
	}

	const taken = (name, but) => everyRole().some((role) => role.id !== but && role.name.toLowerCase() === name.toLowerCase());

	picker.addEventListener("change", () => {
		shown = picker.value;
		store = load();
		refresh();
	});

	adder.addEventListener("click", () => {
		if (performance.now() - addedAt < SETTLE_MS) {
			nameInput.focus({ preventScroll: true }); // a second press by mistake: on with the name
			nameInput.select();
			return;
		}
		addedAt = performance.now();
		store = load();

		const like = shownRole();
		let name = "New role";

		for (let n = 2; taken(name); n++) {
			name = `New role ${n}`;
		}
		shown = `role-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		store.roles.push({
			id: shown,
			name,
			tabs: Object.fromEntries([...names.keys()].map((tab) => [tab, roleLevel(like, tab)])),
			connectedOnly: Object.fromEntries([...names.keys()].map((tab) => [tab, connectedOnly(like, tab)])),
			console: like.console,
		});
		save(store);
		refresh();
		nameInput.focus({ preventScroll: true });
		nameInput.select();
	});

	deleter.addEventListener("click", async () => {
		const role = shownRole();

		if (BUILT_IN_IDS.has(role.id) || !await ask(`Delete the role ${role.name}?` +
					(role.id === store.active ? "\n\nIt is the one in use: Full access takes its place." : ""),
					{ action: "Delete", danger: true })) {
			return;
		}
		store = load();
		store.roles = store.roles.filter((entry) => entry.id !== role.id);
		if (store.active === role.id) {
			store.active = FULL;
		}
		save(store);
		refresh();
		picker.focus({ preventScroll: true }); // the button is gone with the role
	});

	nameInput.addEventListener("change", () => {
		const id = nameInput.dataset.role;
		const name = cleanLine(nameInput.value, NAME_MAX);

		store = load();
		if (id !== shown || BUILT_IN_IDS.has(id)) {
			return;
		}
		if (!name || taken(name, id)) {
			// What was typed stays, to be put right; the role keeps the name it had.
			say(name ? `There is already a role called ${name}.` : "Give the role a name.", true);
			return;
		}
		nameInput.value = name;
		change((role) => {
			role.name = name;
		});
	});
	consoleBox.addEventListener("change", () => {
		const on = consoleBox.checked;

		change((role) => {
			role.console = on;
		});
	});

	// One row of the form for each tab, with a handle to put the tabs in order.
	const rows = new Map([...names].map(([tab, title]) => {
		const row = document.createElement("div");
		const cell = Object.assign(document.createElement("span"), { className: "role-tab" });
		const label = Object.assign(document.createElement("label"), { textContent: title, htmlFor: `role-tab-${tab}` });
		const choice = document.createElement("select");
		const live = Object.assign(document.createElement("input"), { type: "checkbox", id: `role-live-${tab}` });

		row.className = "role-row";
		choice.id = `role-tab-${tab}`;
		choice.append(...LEVELS.map(([value, text]) => new Option(text, value)));
		live.setAttribute("aria-label", `${title}: active only when connected`);
		choice.addEventListener("change", () => {
			const to = choice.value;

			change((role) => {
				role.tabs[tab] = to;
			});
		});
		live.addEventListener("change", () => {
			const on = live.checked;

			change((role) => {
				role.connectedOnly[tab] = on;
			});
		});
		cell.append(label);
		row.append(cell, choice, live);
		return [tab, { row, title, cell }];
	}));

	$("role-tabs").replaceChildren(...[...rows.values()].map(({ row }) => row));
	initTabOrder({ list: $("role-tabs"), rows, order, state: $("tab-order-state"), told: $("tab-order-told"), reset: $("tab-order-reset") });
	nameInput.maxLength = NAME_MAX;

	function refresh() {
		fillSelect();
		fillPicker();
		fillForm();
		apply();
	}

	// Roles changed, or another chosen, in another tab of this browser.
	window.addEventListener("storage", (event) => {
		if (event.key === STORE_KEY) {
			store = load();
			refresh();
		}
	});

	refresh();

	return {
		/** Whether a tab that needs something of the site is there: if not, it is hidden whatever the role. */
		offer(tab, on) {
			if (withheld.has(tab) === on) {
				withheld[on ? "delete" : "add"](tab);
				apply();
			}
		},
		/**
		 * For a helper session: { readOnly, hide: [tabs], console }, or null
		 * when it ends.
		 */
		setSession(narrowed) {
			session = { readOnly: false, hide: [], console: true, levels: null, ...narrowed };
			if (session.levels) {
				session.levels = split({ ...session.levels }); // from a page of the user's that may be an earlier version
			}
			apply();
		},
		/** The roles there are, to give a helper: [{ id, name }], Full access first. */
		choices() {
			store = load();
			return [{ id: FULL, name: "Full access" }, ...[...BUILT_IN, ...store.roles].map(({ id, name }) => ({ id, name }))];
		},
		/** What a role gives: { levels: { tab: "none" | "read" | "write" }, console }, Full access if none such. */
		grant(id) {
			store = load();
			const role = [...BUILT_IN, ...store.roles].find((entry) => entry.id === id) || null;

			return {
				name: role ? role.name : "Full access",
				levels: Object.fromEntries(cards.map((card) => [card.dataset.card, roleLevel(role, card.dataset.card)])),
				console: !role || Boolean(role.console),
			};
		},
	};
}
