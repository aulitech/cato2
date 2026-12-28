// SPDX-License-Identifier: MIT
//
// The TV tab: a remote for a TV the board is paired with. The board is the
// TV's Bluetooth keyboard and remote, on a connection of its own, and this
// page tells it over the console what to press ("tv press", "tv release",
// "tv tap"; firmware 0.6.4 on, src/tv.c). Buttons are held as long as they
// are held here, so the TV repeats them (volume, scrolling) as it would for
// its own remote.
//
// TVs take different keys for the same thing: Google TV and Android TV (Sony,
// TCL, Hisense) act on consumer controls for everything, Samsung's Tizen on
// keyboard keys for moving about (Esc is Back, F5 Home), so what each button
// sends depends on the brand chosen. Any other consumer control, or key, can
// be sent from the row under the remote.
//
// The app buttons are kept on the Cato, in a file (tvstore.js). Which brand of TV
// each paired device is, is a setting of the Cato's ("tv brand", firmware 0.28.1);
// before that there was one for the Cato, in that file, and it still goes for a
// device that has none of its own. While pairing is open the brand to choose is
// that of the TV to come; the remote's buttons go on being the TV's there is.

import { isMissing, parseBonds } from "./shell.js";
import { CHANGED } from "./links.js";
import { initTvShortcuts } from "./tvshortcuts.js";
import { initTvStore } from "./tvstore.js";
import { cleanAscii } from "./textclean.js";

const $ = (id) => document.getElementById(id);

// "tv press" lets go by itself 3 s after the last one: press again sooner.
const HOLD_RENEW_MS = 1500;
const POLL_MS = 4000;
const PAIR_POLL_MS = 1500;

// What each button sends, by brand: a consumer control (name or number, as
// "tv" takes it) or "key <key>". null: the brand has no such button.
const ANDROID = {
	power: "power", input: "tv", settings: "settings",
	home: "home", back: "back", menu: "menu",
	up: "up", down: "down", left: "left", right: "right", ok: "select",
	volup: "volup", voldown: "voldown", mute: "mute", chup: "chup", chdown: "chdown",
	prev: "prev", rewind: "rewind", playpause: "playpause", ff: "ff", next: "next", stop: "stop",
	search: "search", voice: "voice", info: "info", guide: "guide",
};
// Keyboard for moving about, consumer controls for the rest.
const KEYBOARD_NAV = {
	...ANDROID,
	up: "key up", down: "key down", left: "key left", right: "key right", ok: "key enter",
};
const BRANDS = {
	samsung: {
		name: "Samsung (Tizen)",
		keys: { ...KEYBOARD_NAV, back: "key esc", home: "key f5", input: "key f6", settings: "key gui",
			guide: "key f7", menu: null, voice: null },
		pair: "On the TV: Settings › Connection (or General) › External Device Manager › " +
			"Input Device Manager › Bluetooth Device List, or Add Bluetooth Keyboard & Gamepad.",
	},
	lg: {
		name: "LG (webOS)",
		keys: { ...KEYBOARD_NAV, input: null, settings: null, voice: null },
		pair: "On the TV: Settings › General › Devices › External Devices › Connect " +
			"Bluetooth Controller (the path varies by year).",
	},
	sony: {
		name: "Sony (Google TV / Android TV)",
		keys: ANDROID,
		pair: "On the TV: Settings › Remotes & Accessories › Pair remote or accessory.",
	},
	tcl: {
		name: "TCL (Google TV / Android TV)",
		keys: ANDROID,
		pair: "On the TV: Settings › Remotes & Accessories › Pair remote or accessory. " +
			"TCL Roku TVs take no Bluetooth remotes or keyboards.",
	},
	hisense: {
		name: "Hisense (Google TV / Android TV)",
		keys: ANDROID,
		pair: "On the TV: Settings › Remotes & Accessories › Pair remote or accessory.",
	},
	vidaa: {
		name: "Hisense (VIDAA)",
		keys: { ...KEYBOARD_NAV, input: null, settings: null, voice: null },
		pair: "On the TV: Settings › System › Bluetooth (or Network › Bluetooth) › " +
			"Equipment Management, and pair the Cato there. Only models with Bluetooth.",
	},
	android: {
		name: "Other Google TV / Android TV",
		keys: ANDROID,
		pair: "On the TV: Settings › Remotes & Accessories › Pair remote or accessory.",
	},
};

// Consumer controls (HID usage page 0x0C) to pick from; any other number works too.
const USAGES = [
	[0x030, "Power"], [0x032, "Sleep"], [0x040, "Menu"], [0x041, "Menu Pick (OK)"],
	[0x042, "Menu Up"], [0x043, "Menu Down"], [0x044, "Menu Left"], [0x045, "Menu Right"],
	[0x046, "Menu Escape"], [0x047, "Menu Value Increase"], [0x048, "Menu Value Decrease"],
	[0x060, "Data On Screen (Info)"], [0x061, "Closed Caption"], [0x063, "VCR/TV"],
	[0x065, "Snapshot"], [0x067, "Picture-in-Picture Toggle"], [0x069, "Red"], [0x06a, "Green"],
	[0x06b, "Blue"], [0x06c, "Yellow"], [0x06d, "Aspect"], [0x06f, "Brightness Up"],
	[0x070, "Brightness Down"], [0x082, "Mode Step"], [0x083, "Recall Last"],
	[0x084, "Enter Channel"], [0x088, "Media Select Computer"], [0x089, "Media Select TV"],
	[0x08a, "Media Select WWW"], [0x08b, "Media Select DVD"], [0x08d, "Program Guide"],
	[0x08f, "Media Select Games"], [0x091, "Media Select CD"], [0x093, "Media Select Tuner"],
	[0x094, "Quit"], [0x095, "Help"], [0x097, "Media Select Cable"],
	[0x098, "Media Select Satellite"], [0x09a, "Media Select Home"], [0x09c, "Channel Up"],
	[0x09d, "Channel Down"], [0x0b0, "Play"], [0x0b1, "Pause"], [0x0b2, "Record"],
	[0x0b3, "Fast Forward"], [0x0b4, "Rewind"], [0x0b5, "Next Track"], [0x0b6, "Previous Track"],
	[0x0b7, "Stop"], [0x0b8, "Eject"], [0x0b9, "Random Play"], [0x0bc, "Repeat"],
	[0x0cd, "Play/Pause"], [0x0cf, "Voice Command"], [0x0e2, "Mute"], [0x0e5, "Bass Boost"],
	[0x0e9, "Volume Up"], [0x0ea, "Volume Down"], [0x183, "Media Player / Config"],
	[0x18a, "Email"], [0x192, "Calculator"], [0x194, "My Computer"], [0x1ae, "On-screen Keyboard"],
	[0x204, "Exit"], [0x209, "Properties"], [0x221, "Search"], [0x223, "Home"], [0x224, "Back"],
	[0x225, "Forward"], [0x226, "Stop (browser)"], [0x227, "Refresh"], [0x22a, "Bookmarks"],
	[0x22d, "Zoom In"], [0x22e, "Zoom Out"], [0x232, "Full Screen"],
];

const hex = (n) => `0x${n.toString(16).padStart(3, "0")}`;

/** The reply to "tv", or null from firmware without it. */
export function parseTv(lines) {
	const find = (pattern) => lines.map((line) => pattern.exec(line)).find(Boolean);
	const tv = find(/^tv (\d+)\s+(\S+ \(\w+\))(?:\s+"(.*)")?\s+(not connected|connected, listening|connected)$/);
	const none = find(/^tv none$/);
	const pairing = find(/^pairing (?:open, (\d+) s left|closed)$/);
	const brand = find(/^brand (\S+)$/);
	const next = find(/^next brand (\S+)$/);
	const named = (match) => (match && match[1] !== "none" ? match[1] : "");

	if ((!tv && !none) || !pairing) {
		throw new Error("Unexpected reply to tv");
	}
	return {
		tv: tv && {
			index: Number(tv[1]),
			address: tv[2],
			name: tv[3] || "",
			connected: tv[4] !== "not connected",
			listening: tv[4] === "connected, listening",
		},
		pairingLeft: pairing[1] !== undefined ? Number(pairing[1]) : 0,
		// The TV's, and that of the TV to come: "" where none was chosen. Null: firmware before 0.28.1.
		brands: brand || next ? { tv: named(brand), next: named(next) } : null,
	};
}

/** The reply to "tv brand": the paired devices that have one, as [{ index, address, brand }]. */
export function parseBrands(lines) {
	return lines.map((line) => /^(\d+)\s+(\S+ \(\w+\))\s+(\S+)$/.exec(line)).filter(Boolean)
		.map(([, index, address, brand]) => ({ index: Number(index), address, brand }));
}

/** A brand's name, by the word the Cato keeps for it: the word itself if a newer MyCato chose it. */
export const brandName = (id) => BRANDS[id]?.name ?? id;

/**
 * @param shell  ShellRunner
 * @param onTv   (address or null) => void: the bond that is the TV, so that
 *               the other tabs do not take it for this device
 * @param onKept () => void: the app buttons changed, or the brand for the whole Cato
 * @param kept   how to reach the Cato shown, and what is kept on it: initTvStore()'s
 *               cato, last, run, pipeline and busy
 */
export function initTv({ shell, onTv, onKept = () => {}, ...kept }) {
	const ui = {
		card: document.querySelector('[data-card="tv"]'),
		state: $("tv-state"),
		peer: $("tv-peer"),
		pair: $("tv-pair"),
		brand: $("tv-brand"),
		brandLabel: $("tv-brand-label"),
		pairHelp: $("tv-pair-help"),
		pad: $("tv-pad"),
		usage: $("tv-usage"),
		usages: $("tv-usages"),
		usageSend: $("tv-usage-send"),
		key: $("tv-key"),
		keySend: $("tv-key-send"),
		message: $("tv-message"),
		pairMessage: $("tv-pair-message"),
		appMessage: $("tv-app-message"),
	};

	let available = false;
	let supported = true;
	let status = null; // the last parseTv()
	let bonds = [];
	let held = null; // { target, button, timer }
	// Changes made here. Until the Cato has answered, and has been read once more after that, what is shown is what
	// was chosen, and the remote is not used for a TV whose brand it does not know: what was read before does not count.
	let changing = 0; // how many are under way
	let reads = 0;
	let fresh = 0; // the first read to count
	let choosing = null; // the brand chosen: { id, next }
	let switching = false; // another TV was chosen
	let pollTimer = null;
	// The board says what changed (firmware 0.9.4): no looking now and then,
	// but while pairing is open. stale: something changed while out of view.
	let notices = false;
	let stale = false;
	let loading = false;

	for (const [value, label] of USAGES) {
		ui.usages.append(new Option(`${label} (${hex(value)})`, hex(value)));
	}
	for (const [id, brand] of Object.entries(BRANDS)) {
		ui.brand.add(new Option(brand.name, id));
	}

	/** About what was sent, under the remote. */
	function message(text = "", isError = false) {
		ui.message.textContent = text;
		ui.message.classList.toggle("error", isError);
	}

	/**
	 * About the TV and its brand, right under them: it stays until one of them is used again, so that the
	 * remote below does not move while it is used.
	 */
	function sayTv(text = "", isError = false) {
		ui.pairMessage.textContent = text;
		ui.pairMessage.classList.toggle("error", isError);
	}

	// What is kept in the Cato's file: the app buttons, and a brand for the whole Cato.
	const store = initTvStore({ ...kept, say: sayKept, onChange: () => {
		update();
		onKept();
	} });

	/** About what is kept, right under the app buttons. */
	function sayKept(text = "", isError = false) {
		ui.appMessage.textContent = text;
		ui.appMessage.classList.toggle("error", isError);
	}

	/** The first of these that MyCato knows, then the one for the whole Cato. */
	const known = (...ids) => [...ids, store.brand()].find((id) => BRANDS[id]) ?? "android";
	/** Whether the brand to choose is that of a TV to come. */
	const coming = () => Boolean(status?.brands) && (!status.tv || status.pairingLeft > 0);
	const nextBrand = () => known(choosing?.next && choosing.id, status.brands.next);
	const tvBrand = () => known(choosing && !choosing.next && choosing.id, status?.brands?.tv);
	/** The one shown, to choose... */
	const shownBrand = () => (coming() ? nextBrand() : tvBrand());
	/** ...and the one whose keys the remote's buttons send. */
	const brand = () => BRANDS[coming() && !status.tv ? nextBrand() : tvBrand()];
	const visible = () => Boolean(ui.card.offsetParent);
	const sendable = () => available && supported && !switching && Boolean(status?.tv?.connected);
	// The remote's buttons, by their names here (for a shortcut's steps).
	const padButtons = () => [...ui.pad.querySelectorAll("button[data-tv]")]
		.map((button) => [button.dataset.tv, button.getAttribute("aria-label") || button.textContent.trim()]);
	// Declared below; update() runs first while it is still being set up.
	let shortcuts = null;

	function update() {
		const ready = available && supported;
		const connected = !switching && Boolean(status && status.tv && status.tv.connected);

		ui.peer.disabled = !ready;
		ui.pair.disabled = !ready;
		ui.brand.value = shownBrand();
		ui.brand.disabled = !ready || switching || !status || !(status.brands || store.can());
		ui.brandLabel.textContent = coming() && status.tv ? "New TV's brand" : "Brand";
		ui.pair.textContent = status && status.pairingLeft ? `Stop pairing (${status.pairingLeft} s)` : "Pair a TV…";
		for (const button of ui.pad.querySelectorAll("button[data-tv]")) {
			const target = brand().keys[button.dataset.tv];

			button.hidden = target === null;
			button.disabled = !ready || !connected || !target;
			button.title = target ? `Sends ${target.startsWith("key ") ? `the ${target.slice(4)} key` : target}` : "";
		}
		for (const el of [ui.usage, ui.usageSend, ui.key, ui.keySend]) {
			el.disabled = !ready || !connected;
		}
		ui.pairHelp.textContent = BRANDS[shownBrand()].pair;
		shortcuts?.update();

		if (!available) {
			ui.state.textContent = "";
		} else if (!supported) {
			ui.state.textContent = "";
		} else if (!status || !status.tv) {
			ui.state.textContent = status && status.pairingLeft ? "Pairing…" : "No TV";
		} else {
			ui.state.textContent = `${status.tv.name || "TV"} · ` +
				(status.tv.listening ? "connected" : status.tv.connected ? "connecting" : "not connected");
		}
	}

	// ---------------------------------------------------------- the board ---

	async function load() {
		if (!available) {
			return;
		}
		if (loading) {
			stale = true; // of the Cato shown before, it may be: once more after it
			return;
		}
		loading = true;
		stale = false;
		const read = ++reads;

		try {
			const lines = await shell.run("tv", { quiet: true });
			const { bonds: paired } = parseBonds(await shell.run("bonds", { quiet: true }));

			supported = true;
			if (changing || read < fresh) {
				stale = true;
				return;
			}
			bonds = paired;
			choosing = null;
			switching = false;
			showStatus(parseTv(lines));
		} catch (err) {
			if (!changing && read >= fresh) {
				status = switching && status ? { ...status, tv: null } : status; // which it is, is not known
				choosing = null;
				switching = false;
			}
			if (stale) {
				// read again just below
			} else if (isMissing(err)) {
				supported = false;
				message("This Cato's firmware has no TV remote. Install a build with it (General tab, Upgrade, Select different version) " +
					"to use this tab.", true);
			} else if (available) {
				message(err.message, true);
			}
		} finally {
			loading = false;
			update();
			schedulePoll();
			// Changed again while this read: once more.
			if (stale && available && visible() && !held) {
				queueMicrotask(load);
			}
		}
	}

	function showStatus(next) {
		const before = status && status.tv && status.tv.address;
		const wasPairing = Boolean(status && status.pairingLeft);

		status = next;
		if (wasPairing && !status.pairingLeft) {
			if (status.tv && status.tv.address !== before) {
				sayTv(`Paired: ${status.tv.name || "the new device"} is the TV.`);
			} else {
				sayTv("Pairing closed: no TV paired.");
			}
		}
		ui.peer.replaceChildren(new Option("None", "none"), ...bonds.map((bond) => new Option(
			bond.name || bond.address, String(bond.index))));
		ui.peer.value = status.tv ? String(status.tv.index) : "none";
		if ((status.tv && status.tv.address) !== before) {
			shortcuts?.stop(); // the rest of its steps is not for another TV
			onTv(status.tv ? status.tv.address : null);
		}
		if (status.tv && status.tv.connected && !status.tv.listening) {
			message("The TV is connected but has not started listening to the Cato yet. " +
				"If this lasts, pair it again.");
		}
		update();
	}

	// While pairing is open the TV is looked for often; otherwise now and
	// then, while the tab shows, for the TV coming and going.
	function schedulePoll() {
		clearTimeout(pollTimer);
		pollTimer = null;
		if (available && supported && (!notices || (status && status.pairingLeft))) {
			pollTimer = setTimeout(() => {
				if (visible() && !held) {
					load();
				} else {
					schedulePoll();
				}
			}, status && status.pairingLeft ? PAIR_POLL_MS : POLL_MS);
		}
	}

	/** A command that changes what the Cato says of the TV, and then what it says. */
	async function change(command, done = "") {
		changing++;
		if (await run(command, { say: sayTv }) && done) {
			sayTv(done);
		}
		changing--;
		fresh = reads + 1;
		await load();
	}

	/** For the Cato shown now: not sent if another is by the time its turn comes. */
	async function run(command, { quiet = false, say = message } = {}) {
		const link = kept.cato();

		try {
			await shell.run(command, { quiet, timeout: 6000, when: () => kept.cato() === link });
			return true;
		} catch (err) {
			if (available && kept.cato() === link) {
				say(err.message, true);
			}
			return false;
		}
	}

	ui.peer.addEventListener("change", async () => {
		const to = ui.peer.value;

		sayTv();
		shortcuts.stop();
		switching = true;
		update();
		await release();
		await change(`tv peer ${to}`);
	});

	/** Where to find the Cato on the TV that is to pair: by the brand chosen for it. */
	const pairingText = (begins = false) => `Pairing ${begins ? "open for 2 minutes" : "is open"}${
		status?.brands ? ", for a TV of the brand chosen above" : ""}. ${BRANDS[shownBrand()].pair} Choose ${
		document.getElementById("device-name")?.textContent || "the Cato"} there.`;

	ui.pair.addEventListener("click", async () => {
		sayTv();
		if (status && status.pairingLeft) {
			await change("tv pair stop");
		} else {
			await change("tv pair", pairingText(true));
		}
	});

	ui.brand.addEventListener("change", async () => {
		const id = ui.brand.value;

		if (!status?.brands) { // one for the Cato
			const why = store.change({ brand: id });

			sayKept(why, true);
			if (why) {
				update(); // as it is
			}
			return;
		}
		choosing = { id, next: coming() };
		sayTv(status.pairingLeft ? pairingText() : "");
		update();
		await change(`tv brand ${id} ${choosing.next ? "next" : status.tv.index}`);
	});

	// ------------------------------------------------------------ buttons ---

	async function press(target, button) {
		if (held) {
			await release();
		}
		message();
		const entry = { target, button, timer: null };

		held = entry;
		button.classList.add("held");
		if (!(await run(`tv press ${target}`, { quiet: true }))) {
			if (held === entry) {
				endHeld();
			}
			return;
		}
		// Held still: keep it pressed on the board.
		if (held === entry) {
			entry.timer = setInterval(() => run(`tv press ${target}`, { quiet: true }), HOLD_RENEW_MS);
		}
	}

	function endHeld() {
		if (held) {
			clearInterval(held.timer);
			held.button.classList.remove("held");
			held = null;
		}
	}

	async function release() {
		if (!held) {
			return;
		}
		endHeld();
		if (available) {
			await run("tv release", { quiet: true });
		}
	}

	for (const button of ui.pad.querySelectorAll("button[data-tv]")) {
		button.addEventListener("pointerdown", (event) => {
			const target = brand().keys[button.dataset.tv];

			if (event.button !== 0 || button.disabled || !target) {
				return;
			}
			button.setPointerCapture(event.pointerId);
			press(target, button);
		});
		for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
			button.addEventListener(type, () => {
				if (held && held.button === button) {
					release();
				}
			});
		}
		// From the keyboard: a tap.
		button.addEventListener("click", (event) => {
			const target = brand().keys[button.dataset.tv];

			if (event.detail === 0 && target) {
				run(`tv tap ${target}`, { quiet: true });
			}
		});
		button.addEventListener("contextmenu", (event) => event.preventDefault());
	}

	// Let go when the page loses the pointer or the user.
	window.addEventListener("blur", release);
	document.addEventListener("visibilitychange", () => {
		if (document.hidden) {
			release();
		} else if (available) {
			load();
		}
	});
	window.addEventListener("tab-shown", () => {
		if (stale && available && visible()) {
			load();
		}
		readKept();
	});

	/** Reads what is kept on the Cato once it is looked at, or sends it what was changed here and is not there yet. */
	function readKept() {
		if (available && supported && (visible() || store.waiting())) {
			store.sync();
		}
	}

	function usageTarget() {
		// A number ("0x0e9", "233"), a name from the list, or both as the list shows them.
		const text = cleanAscii(ui.usage.value);
		const number = /0x[0-9a-f]+/i.exec(text) || /^\d+$/.exec(text);
		const named = USAGES.find(([, label]) => label.toLowerCase() === text.toLowerCase());
		const value = number ? Number(number[0]) : named ? named[0] : NaN;

		if (!(value >= 1 && value <= 0x3ff)) {
			throw new Error("Choose a consumer control, or give its usage number from 0x001 to 0x3ff");
		}
		return hex(value);
	}

	ui.usageSend.addEventListener("click", async () => {
		message();
		try {
			const target = usageTarget();

			if (await run(`tv tap ${target}`)) {
				message(`Sent consumer control ${target}.`);
			}
		} catch (err) {
			message(err.message, true);
		}
	});
	ui.usage.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			ui.usageSend.click();
		}
	});

	ui.keySend.addEventListener("click", async () => {
		const key = cleanAscii(ui.key.value);

		message();
		if (!key || /[\s"\\]/.test(key)) {
			message("Enter one key, such as enter, esc, f5 or ctrl+c", true);
			return;
		}
		if (await run(`tv tap key ${key}`)) {
			message(`Sent the ${key} key.`);
		}
	});
	ui.key.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			ui.keySend.click();
		}
	});

	shortcuts = initTvShortcuts({ run, brand, buttons: padButtons, ready: sendable, message, store, sayKept });
	update();

	return {
		refresh: load,
		/**
		 * For the Cato settings tab: { brand, apps }, the name of the brand of a TV that has none of
		 * its own and the names of the app buttons; null if that cannot be read.
		 */
		async kept() {
			if (!store.can()) {
				await store.sync();
			}
			return store.buttons() ? { brand: BRANDS[known()].name, apps: store.buttons().map(({ name }) => name) } : null;
		},
		store,
		/** Whether the board says what changed, so that the tab need not look. */
		setNotices(on) {
			notices = on;
			schedulePoll();
		},
		/** The board says these topics changed (a mask of links.CHANGED). */
		changed(mask) {
			if (!(mask & (CHANGED.TV | CHANGED.DEVICES | CHANGED.BONDS))) {
				return;
			}
			stale = true;
			if (available && visible() && !held && !loading) {
				load();
			}
		},
		/** Whether the link may be used: connected, and not busy with an upgrade. */
		setAvailable(connected, busy) {
			const was = available;

			available = connected && !busy;
			if (!available) {
				shortcuts.stop();
				endHeld();
				clearTimeout(pollTimer);
				pollTimer = null;
				switching = false;
				if (!connected) {
					status = null;
					choosing = null;
					supported = true;
					message();
					sayTv();
					sayKept(store.waiting() ? "Your last change here goes to the Cato once it is connected again." : "");
				}
			}
			update();
			if (available && !was) {
				load();
				readKept();
			}
		},
	};
}
