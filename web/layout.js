// SPDX-License-Identifier: MIT
//
// Page layout: the sections are tabs, which the user puts in order, but for Help,
// which a button in the top row opens in a panel over the page (helppanel.js); the console
// lives in a drawer that docks to the left, right or bottom of the window, or
// pops out into a window of its own. Everything chosen is remembered.

import { backTo, nowAt } from "./back.js";
import { initHelpPanel } from "./helppanel.js";

const STORE_KEY = "cato-layout";
const DOCKS = ["left", "bottom", "right"];
const POPOUT = "popout";
const HISTORY_BYTES = 256 * 1024; // console output replayed into a new window
const MIN_SIZE = 160;

const $ = (id) => document.getElementById(id);

// The tab that always comes first, when the role in use shows it: it cannot
// be dragged, nor another put before it. General since web app 0.23.1
// (Start, now Tune, before).
const FIRST = "device";

// The order the tabs come in, until the user puts them in another: what is
// used every day, then what sets MyCato up, then the technical ones. One
// missing here comes last.
const ORDER = ["device", "pointer", "tapper", "gestures", "movement", "gamepad", "tv", "profiles", "archive", "cato-settings", "roles",
	"imu", "bonds", "hid", "files", "mic"];

// Tabs that were renamed: a remembered order or tab follows the new name.
// History went into Upgrade, as Other versions, and Upgrade into General
// (web app 0.23.1).
const RENAMED = { builds: "device", history: "device", firmware: "device" };
// Tabs taken away, and the tab shown instead of one: Tune opens from the
// Pointer tab (web app 0.25.1); LED's blink pattern is on General (0.31.2).
const REMOVED = { start: "pointer", blink: "device" };
// Tabs made from a part of another: just after it, in an order remembered from before.
const SPLIT = { movement: "gestures" };

function load() {
	let layout;

	try {
		layout = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
	} catch {
		return {};
	}
	if (Array.isArray(layout.order)) {
		layout.order = [...new Set(layout.order.filter((name) => !(name in REMOVED)).map((name) => RENAMED[name] || name))];
		for (const [name, from] of Object.entries(SPLIT)) {
			if (layout.order.includes(from) && !layout.order.includes(name)) {
				layout.order.splice(layout.order.indexOf(from) + 1, 0, name);
			}
		}
	}
	if (RENAMED[layout.tab] || REMOVED[layout.tab]) {
		layout.tab = RENAMED[layout.tab] || REMOVED[layout.tab];
	}
	return layout;
}

function save(layout) {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(layout));
	} catch {
		// Private windows may refuse: the layout then lasts until reload.
	}
}

// ------------------------------------------------------------------- Tabs ---

const DRAG_START = 6; // pixels a tab moves before it is being dragged, not clicked

/**
 * The page's sections ("cards" in the markup and the other modules) are laid
 * out as tabs: one shows at a time, chosen from a row of tabs that the user
 * can put in order by dragging.
 *
 * The section showing has the class "open", which is what the other modules
 * look at to know whether theirs is in view.
 */
function initTabs(layout, persist) {
	const container = $("controls");
	const cards = [...container.querySelectorAll(":scope > .card")];
	const rank = (card) => (ORDER.indexOf(card.dataset.card) + 1) || ORDER.length + 1;
	const sections = cards.filter((card) => card.dataset.card !== "help") // Help is no tab: helppanel.js
		.sort((a, b) => rank(a) - rank(b));
	const tabbed = document.createElement("div");
	const tablist = document.createElement("div");
	const panels = document.createElement("div");
	const tabs = new Map(); // section name -> its tab
	let live = true; // a board is connected: see setLive()
	let bare = false; // this browser knows no Cato: see setBare()

	initHelpPanel({ card: cards.find((card) => card.dataset.card === "help"), button: $("help-toggle") });
	tabbed.id = "tabbed";
	tablist.id = "tabs";
	tablist.setAttribute("role", "tablist");
	tablist.setAttribute("aria-label", "Sections");
	panels.id = "panels";
	panels.append($("welcome")); // shows there with no Cato known and no tab open (index.html)
	tabbed.append(tablist, panels);
	container.append(tabbed);

	const orderNow = () => [...tablist.children].map((tab) => tab.dataset.tab);
	const watching = []; // to be told that the order has changed: the Roles tab (taborder.js)
	let moving = false; // a tab is being dragged

	/** The remembered order first; tabs added since then follow in their own. The first tab ahead of them all. */
	function arrange() {
		const names = [...tabs.keys()];
		const order = (layout.order || []).filter((name) => tabs.has(name));
		const all = [...new Set([FIRST, ...order, ...names])].filter((name) => tabs.has(name));

		if (all.join() !== orderNow().join()) {
			const focused = tablist.contains(document.activeElement) ? document.activeElement : null;

			tablist.append(...all.map((name) => tabs.get(name)));
			focused?.focus({ preventScroll: true });

			// The tab showing in sight, in the row only: the page stays where it is, as the
			// order can be changed further down (the Roles tab).
			const box = tablist.querySelector('[aria-selected="true"]')?.getBoundingClientRect();
			const row = tablist.getBoundingClientRect();

			if (box) {
				tablist.scrollLeft += Math.min(0, box.left - row.left) || Math.max(0, box.right - row.right);
			}
		}
	}

	/** Keeps an order the user made, or with null none: the one the tabs come in. */
	function remember(order) {
		layout.order = order || undefined;
		persist({ order: true });
		arrange();
		watching.forEach((run) => run());
	}

	// Put in order, or reset, in another window of this browser. A tab being
	// dragged here ends with an order of its own.
	window.addEventListener("storage", (event) => {
		if ((event.key === STORE_KEY || event.key === null) && !moving) {
			layout.order = load().order;
			arrange();
			watching.forEach((run) => run());
		}
	});

	// With no board connected (see setLive) only the tabs the role in use
	// keeps active then can be chosen (roles.js marks them), and a tab with
	// news on it (its dot, "flagged", below).
	const activeOffline = (tab) => tab.dataset.offline === "on" || tab.classList.contains("flagged");
	// The one shown when none was chosen.
	const firstShown = () => [...tablist.children].find((tab) => !tab.hidden);

	/** by: "user" or "keys" if someone chose it (back.js), nothing if it shows by itself. */
	function select(name, { focus = false, by = "" } = {}) {
		if (!live && !activeOffline(tabs.get(name))) {
			return;
		}
		for (const [other, tab] of tabs) {
			const selected = other === name;

			tab.setAttribute("aria-selected", String(selected));
			tab.tabIndex = selected ? 0 : -1;
			$(`panel-${other}`).classList.toggle("open", selected);
			if (selected && focus) {
				tab.focus();
			}
			if (selected) {
				tab.scrollIntoView({ block: "nearest", inline: "nearest" });
			}
		}
		layout.tab = name;
		persist();
		nowAt({ tab: name }, by);
		// For the tabs that read again what changed while they were not showing.
		window.dispatchEvent(new CustomEvent("tab-shown", { detail: name }));
	}

	// With no board connected the tabs are hidden and none of them is chosen
	// (the "offline" class), but for those the role in use keeps active then.
	// The tab that was showing comes back with the board.

	/** With no board: shuts the tab showing, unless it is one that stays active (all: that one too). */
	function settle(all = false) {
		for (const [name, tab] of tabs) {
			if (tab.getAttribute("aria-selected") === "true" && (all || !(activeOffline(tab) && !tab.hidden))) {
				tab.setAttribute("aria-selected", "false");
				$(`panel-${name}`).classList.remove("open");
				nowAt({ tab: null });
			}
		}
		// One tab stays reachable from the keyboard: the one showing, or the
		// first that can be chosen.
		const stop = [...tablist.children].find((tab) => tab.getAttribute("aria-selected") === "true") ||
			[...tablist.children].find((tab) => !tab.hidden && activeOffline(tab));

		for (const tab of tablist.children) {
			tab.tabIndex = tab === stop ? 0 : -1;
			tab.setAttribute("aria-disabled", String(!activeOffline(tab)));
		}
	}

	// The role in use, or what it says of the tabs, has changed.
	window.addEventListener("roles-applied", () => {
		if (!live) {
			settle();
		}
	});

	function setLive(value) {
		if (value === live) {
			return;
		}
		live = value;
		tabbed.classList.toggle("offline", !live);
		if (live) {
			for (const tab of tablist.children) {
				tab.removeAttribute("aria-disabled");
			}

			const back = tabs.get(layout.tab);
			const first = firstShown();

			// Not one the role in use hides (roles.js).
			if (back && !back.hidden) {
				select(layout.tab);
			} else if (first) {
				select(first.dataset.tab);
			}
			return;
		}
		settle(bare);
	}

	/**
	 * Whether this browser knows no Cato. As the last one goes, the tab showing
	 * is shut, so that the welcome message is seen; one opened after that stays.
	 */
	function setBare(value) {
		if (value === bare) {
			return;
		}
		bare = value;
		if (bare && !live) {
			settle(true);
		}
	}

	/**
	 * The first tab in the user's order that the role in use shows: chosen
	 * now if a Cato is connected, else the one that comes back with it.
	 */
	function home() {
		const first = firstShown();

		if (first) {
			show(first.dataset.tab);
		}
	}

	/** A tab the role in use shows: chosen now if a Cato is connected, else the one that comes back with it. by: see select(). */
	function show(name, by) {
		if (!tabs.has(name) || tabs.get(name).hidden) {
			return;
		}
		if (live) {
			select(name, { by });
		} else {
			layout.tab = name;
			persist();
		}
	}

	backTo({
		/** The browser's Back: a tab as it was open, or none (with no Cato connected). */
		tab(name) {
			if (name === null) {
				if (!live) {
					settle(true);
				}
				return !live;
			}
			const tab = tabs.get(name);

			if (!tab || tab.hidden || (!live && !activeOffline(tab))) {
				return false;
			}
			select(name, { focus: tablist.contains(document.activeElement) }); // the keyboard's place goes with it
			return true;
		},
	});

	// A wheel that only turns up and down moves the row sideways.
	tablist.addEventListener("wheel", (event) => {
		if (tablist.scrollWidth > tablist.clientWidth && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
			event.preventDefault();
			tablist.scrollLeft += event.deltaY;
		}
	}, { passive: false });

	for (const card of sections) {
		const name = card.dataset.card;
		const tab = document.createElement("button");

		tab.type = "button";
		tab.id = `tab-${name}`;
		tab.dataset.tab = name;
		tab.textContent = card.querySelector("h2").textContent;
		tab.setAttribute("role", "tab");
		tab.setAttribute("aria-controls", `panel-${name}`);
		tab.title = name === FIRST ? "Always the first tab" : "Drag to move this tab";
		card.id = `panel-${name}`;
		tabs.set(name, tab);
		card.setAttribute("role", "tabpanel");
		card.setAttribute("aria-labelledby", tab.id);
		panels.append(card);

		tab.addEventListener("keydown", (event) => {
			const all = [...tablist.children].filter((one) => !one.hidden);
			const at = all.indexOf(tab);
			const to = {
				ArrowLeft: at - 1,
				ArrowRight: at + 1,
				Home: 0,
				End: all.length - 1,
			}[event.key];

			if (to === undefined) {
				return;
			}
			event.preventDefault();
			select(all[(to + all.length) % all.length].dataset.tab, { focus: true, by: "keys" });
		});

		// A press that moves is a drag: the tab trades places with whichever
		// tab the pointer is over. One that does not is a click, and selects.
		let start = null;
		let dragging = false;
		let passed = null; // the tab last traded with, until the pointer leaves it

		const onMove = (event) => {
			if (!dragging) {
				if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_START) {
					return;
				}
				dragging = moving = true;
				tab.classList.add("dragging");
			}

			const over = document.elementFromPoint(event.clientX, event.clientY)
				?.closest("#tabs > [role=tab]");

			if (!over || over === tab || over.dataset.tab === FIRST) {
				passed = null;
				return;
			}
			if (over === passed) {
				return;
			}

			const all = [...tablist.children];

			over[all.indexOf(over) > all.indexOf(tab) ? "after" : "before"](tab);
			passed = over;
		};

		// Listened for on the window: moving the tab in the page would end a
		// pointer capture it held.
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onUp);
			tab.classList.remove("dragging");
			moving = false;
			if (dragging) {
				remember(orderNow());
			} else {
				select(name, { by: "user" });
			}
			dragging = false;
		};

		tab.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) {
				return;
			}
			if (name === FIRST) {
				// Not dragged: a press is a click.
				tab.addEventListener("pointerup", () => select(name, { by: "user" }), { once: true });
				return;
			}
			start = { x: event.clientX, y: event.clientY };
			passed = null;
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onUp);
		});
		// From the keyboard, and from anything else that clicks without a pointer:
		// roles.js too, which does as the tab showing is hidden.
		tab.addEventListener("click", (event) => {
			if (event.detail === 0) {
				select(name, { by: event.isTrusted ? "user" : "" });
			}
		});
	}

	arrange();
	delete layout.folded; // from when sections were cards that folded

	select(tabs.has(layout.tab) ? layout.tab : tablist.firstElementChild.dataset.tab);

	// News on a tab that is not showing would go unseen: a firmware upgrade on
	// offer puts a dot on the General tab, where Upgrade is.
	const badge = $("firmware-badge");

	// With no board connected that also makes it a tab that can be chosen.
	// Losing the dot does not shut it if it is showing (an upgrade over USB
	// ends that way, with its outcome on the tab): it is shut on leaving it.
	new MutationObserver(() => {
		const tab = tabs.get("device");

		tab.classList.toggle("flagged", /available|found|update mode/i.test(badge.textContent));
		if (!live) {
			if (tab.getAttribute("aria-selected") === "true") {
				tab.setAttribute("aria-disabled", String(!activeOffline(tab)));
			} else {
				settle(); // which tabs can be chosen, and reached by keyboard
			}
		}
	}).observe(badge, { childList: true, characterData: true, subtree: true });

	/**
	 * The tabs that can be opened with no Cato, while the welcome message shows
	 * in the tabs' place (index.html): { name, label } each, for the menu. Not
	 * the first, General, which has only Upgrade then: the message has it too.
	 */
	function away() {
		return !bare || live || panels.querySelector(":scope > .open") ? [] : [...tablist.children]
			.filter((tab) => tab.dataset.tab !== FIRST && !tab.hidden && activeOffline(tab))
			.map((tab) => ({ name: tab.dataset.tab, label: tab.textContent }));
	}

	const order = {
		first: FIRST,
		get: orderNow,
		set: remember,
		reset: () => remember(null),
		isDefault: () => orderNow().join() === [...tabs.keys()].join(),
		onChange: (run) => watching.push(run),
	};

	return { setLive, setBare, away, open: (name) => select(name, { focus: true, by: "user" }), home, show, order };
}

// ---------------------------------------------------------------- Console ---

/**
 * @param term       the page's terminal
 * @param sendInput  (string) => void, what is typed in the popped-out console
 * @param showFree   () => void, its button for free memory
 * @returns { output(bytes|string), clear(), setConnected(boolean) }: to be told
 *          of everything shown, and of a board connecting or going
 */
export function initLayout({ term, sendInput, showFree }) {
	const layout = load();
	// What another window has done to the tabs' order stands, unless it is the order that changes here.
	const persist = ({ order = false } = {}) => save(order ? layout : { ...layout, order: load().order });
	const body = document.body;
	const drawer = $("console");
	const resizer = $("console-resizer");
	const toggle = $("console-toggle");
	const closer = $("console-close");
	const encoder = new TextEncoder();
	let history = [];
	let historyBytes = 0;
	let popup = null;
	let popupReady = false;

	if (!DOCKS.includes(layout.dock)) {
		layout.dock = "right";
	}
	layout.open = layout.open !== false;

	const tabs = initTabs(layout, persist);

	// The page starts with no board connected.
	tabs.setLive(false);

	const poppedOut = () => Boolean(popup && !popup.closed);

	function show() {
		const out = poppedOut();
		// Without Developer mode its button goes with it (index.html, decision 132).
		const hide = body.classList.contains("developer") ? "Hide the console"
			: "Hide the console. To bring it back, turn on Developer mode in Settings.";

		body.dataset.dock = layout.dock;
		body.dataset.console = out ? "popout" : layout.open ? "open" : "closed";
		drawer.style.setProperty("--console-side", `${layout.side || 480}px`);
		drawer.style.setProperty("--console-bottom", `${layout.bottom || 300}px`);
		toggle.setAttribute("aria-pressed", String(out || layout.open));
		// An icon: what it does is in its label, shown on mouseover.
		toggle.dataset.tip = out ? "The console is in its own window: bring it to the front"
			: layout.open ? hide : "Show the console";
		toggle.setAttribute("aria-label", out ? "Console, in its own window" : "Console");
		closer.title = hide;
		for (const button of drawer.querySelectorAll("[data-dock]")) {
			button.setAttribute("aria-pressed", String(button.dataset.dock === layout.dock));
		}
	}

	/** Where the console's own window is, and how large: it opens there again. */
	function notePlace(at = popup && !popup.closed &&
		{ left: popup.screenX, top: popup.screenY, width: popup.innerWidth, height: popup.innerHeight }) {
		if (!at || !Object.values(at).every(Number.isFinite) || !(at.width > 0 && at.height > 0)) {
			return; // minimised, or gone
		}
		if (JSON.stringify(at) !== JSON.stringify(layout.window)) {
			layout.window = at;
			persist();
		}
	}

	function closePopup() {
		if (popup) {
			notePlace();
			popup.close();
		}
		popup = null;
		popupReady = false;
	}

	function dock(where) {
		closePopup();
		layout.dock = where;
		layout.open = true;
		persist();
		show();
		term.focus();
	}

	function popOut() {
		if (poppedOut()) {
			popup.focus();
			return;
		}
		popupReady = false;
		const { left, top, width = 760, height = 480 } = layout.window ?? {};
		const at = Number.isFinite(left) && Number.isFinite(top) ? `,left=${left},top=${top}` : "";

		popup = window.open("console.html", "cato-console", `popup,width=${width},height=${height}${at}`);
		if (!popup) {
			// Blocked by the browser: the drawer stays.
			return;
		}
		show();
	}

	for (const button of drawer.querySelectorAll("[data-dock]")) {
		button.addEventListener("click", () => {
			if (button.dataset.dock === POPOUT) {
				popOut();
			} else {
				dock(button.dataset.dock);
			}
		});
	}

	closer.addEventListener("click", () => {
		if (closer.matches(":focus-visible")) {
			toggle.focus(); // the keyboard's place, as this button goes; there for as long as it is on it
		}
		layout.open = false;
		persist();
		show();
	});

	toggle.addEventListener("click", () => {
		if (poppedOut()) {
			popup.focus();
			return;
		}
		layout.open = !layout.open;
		persist();
		show();
		if (layout.open) {
			term.focus();
		}
	});
	window.addEventListener("developer-mode", show);

	// The popped-out console is a page of its own, fed over messages.
	window.addEventListener("message", (event) => {
		if (event.origin !== location.origin || !popup || event.source !== popup) {
			return;
		}

		const message = event.data || {};

		if (message.type === "console-ready") {
			popupReady = true;
			for (const chunk of history) {
				popup.postMessage({ type: "console-output", bytes: chunk }, location.origin);
			}
		} else if (message.type === "console-input") {
			sendInput(String(message.data));
		} else if (message.type === "console-free") {
			showFree();
		} else if (message.type === "console-clear") {
			clear(false);
		} else if (message.type === "console-dock" || message.type === "console-closed") {
			notePlace(message.at);
			popup = null;
			popupReady = false;
			layout.open = true;
			show();
		}
	});

	// A window closed without saying so (a crash, a kill) is noticed too.
	setInterval(() => {
		if (popup && popup.closed) {
			popup = null;
			popupReady = false;
			show();
		} else if (popupReady) {
			notePlace();
		}
	}, 1000);
	window.addEventListener("pagehide", () => {
		// Nothing is saved now: Reset in Settings has just removed the layout, and loads the page again.
		popup?.close();
		popup = null;
	});

	// Dragging the bar between cards and console resizes the drawer.
	const sideways = () => !getComputedStyle($("workspace")).flexDirection.startsWith("column");

	function resizeTo(event) {
		const box = $("workspace").getBoundingClientRect();
		let size;

		if (!sideways()) {
			size = box.bottom - event.clientY;
			layout.bottom = Math.round(Math.max(MIN_SIZE, Math.min(size, box.height - MIN_SIZE)));
		} else {
			size = layout.dock === "left" ? event.clientX - box.left : box.right - event.clientX;
			layout.side = Math.round(Math.max(MIN_SIZE, Math.min(size, box.width - MIN_SIZE)));
		}
		show();
	}

	resizer.addEventListener("pointerdown", (event) => {
		event.preventDefault();
		resizer.setPointerCapture(event.pointerId);
		resizer.addEventListener("pointermove", resizeTo);
	});

	const endResize = () => {
		resizer.removeEventListener("pointermove", resizeTo);
		persist();
	};

	resizer.addEventListener("pointerup", endResize);
	resizer.addEventListener("pointercancel", endResize);
	resizer.addEventListener("keydown", (event) => {
		const step = { ArrowLeft: -24, ArrowUp: 24, ArrowRight: 24, ArrowDown: -24 }[event.key];

		if (!step) {
			return;
		}
		event.preventDefault();
		if (!sideways()) {
			layout.bottom = Math.max(MIN_SIZE, (layout.bottom || 300) + step);
		} else {
			// Towards the cards makes the drawer bigger.
			const grow = (layout.dock === "left") === (event.key === "ArrowRight" ||
								    event.key === "ArrowDown");

			layout.side = Math.max(MIN_SIZE, (layout.side || 480) + (grow ? 24 : -24));
		}
		persist();
		show();
	});

	function clear(tellPopup = true) {
		history = [];
		historyBytes = 0;
		term.clear();
		if (tellPopup && poppedOut() && popupReady) {
			popup.postMessage({ type: "console-clear" }, location.origin);
		}
	}

	show();

	return {
		/** Everything written to the terminal, for the popped-out copy. */
		output(data) {
			const bytes = typeof data === "string" ? encoder.encode(data) : data.slice();

			history.push(bytes);
			historyBytes += bytes.length;
			while (historyBytes > HISTORY_BYTES && history.length > 1) {
				historyBytes -= history.shift().length;
			}
			if (poppedOut() && popupReady) {
				popup.postMessage({ type: "console-output", bytes }, location.origin);
			}
		},
		clear,
		/** Whether a board is connected: without one no tab is chosen. */
		setConnected: tabs.setLive,
		/** Whether no Cato is known: the welcome message then shows, until a tab is opened. */
		setBare: tabs.setBare,
		/** The tabs the welcome message shows in place of, that can be opened all the same; and to open one. */
		tabsAway: tabs.away,
		openTab: tabs.open,
		/** Back to the first tab: a different Cato has connected. */
		home: tabs.home,
		/** Shows a tab by its name (its card's data-card), if the role in use has it; by "user" if someone chose it (back.js). */
		show: tabs.show,
		/** The order the tabs are in, for the Roles tab: { first, get(), set(names), reset(), isDefault(), onChange(run) }. */
		tabOrder: tabs.order,
	};
}
