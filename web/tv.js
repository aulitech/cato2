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
//
// Several TVs (web app 0.38.2, decision 156): the Cato has one TV at a time that
// the remote is for ("tv peer"), and a paired device that has a brand is a TV too.
// They are listed with radio buttons. So that one stays in the list when another
// is chosen, it is given the brand shown for it if it has none of its own.

import { ask } from "./dialog.js";
import { debouncer } from "./debounce.js";
import { inProfile } from "./inprofile.js";
import { Cancelled, isMissing, parseBonds } from "./shell.js";
import { CHANGED } from "./links.js";
import { mostRecent, noteRecent } from "./recent.js";
import { waitFor } from "./waiting.js";
import { initTvShortcuts } from "./tvshortcuts.js";
import { initTvStore } from "./tvstore.js";
import { cleanAscii } from "./textclean.js";

const $ = (id) => document.getElementById(id);

// "tv press" lets go by itself 3 s after the last one: press again sooner.
const HOLD_RENEW_MS = 1500;
const POLL_MS = 4000;
const PAIR_POLL_MS = 1500;
const GO_MS = 400; // for the profile and the TV both to be read, see goToRecent()
// A second press on these undoes the first (debounce.js).
const UNDOES = ["mute", "playpause"];
const POWER_SETTLE_MS = 600; // a second press on Power by mistake does not answer its question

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
 * @param onTvs  (addresses) => void: the bonds that are TVs, so that the
 *               other tabs do not take them for this device
 * @param onKept () => void: the app buttons changed, or the brand for the whole Cato
 * @param kept   how to reach the Cato shown, and what is kept on it: initTvStore()'s
 *               cato, last, run, pipeline and busy
 */
export function initTv({ shell, onTvs, onKept = () => {}, makeRoom = () => {}, ...kept }) {
	const ui = {
		card: document.querySelector('[data-card="tv"]'),
		list: $("tv-list"),
		other: $("tv-other"),
		outside: $("tv-outside"),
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
	let listOf = null; // the Cato they were read from: a press on its list is not for another
	let branded = []; // the paired devices that have a brand: parseBrands()
	let told = ""; // the TVs the other tabs were told of
	let held = null; // { target, button, timer }
	let powerAsked = null; // while Power is asked about: looks whether it still can be
	// Changes made here. Until the Cato has answered, and has been read once more after that, what is shown is what
	// was chosen, and the remote is not used for a TV whose brand it does not know: what was read before does not count.
	let changing = 0; // how many are under way
	let reads = 0;
	let fresh = 0; // the first read to count
	let choosing = null; // the brand chosen: { id, next }
	let switching = false; // another TV was chosen, or none...
	let chosen = null; // ...the address of that one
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

	/** Whether the Cato shown has said which TV its remote is for. */
	const tvKnown = () => Boolean(status && !status.lost && kept.cato() && listOf === kept.cato());

	// What is kept in the Cato's file: the app buttons, and a brand for the whole Cato.
	const store = initTvStore({ ...kept, say: sayKept,
		tv: () => (switching ? { address: chosen, sure: false }
			: tvKnown() ? { address: status.tv?.address ?? null, sure: true }
			: { address: undefined, sure: false }),
		several: () => !tvKnown() || tvs().length > 1,
		paired: () => bonds.map(({ address }) => address), onChange: () => {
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

		ui.pair.disabled = !ready;
		drawTvs(ready);
		ui.brand.value = shownBrand();
		ui.brand.disabled = !ready || switching || !status || !(status.brands || store.can());
		ui.brandLabel.textContent = coming() && status.tv ? "New TV's brand" : "Brand";
		ui.pair.textContent = status && status.pairingLeft ? `Stop pairing (${status.pairingLeft} s)`
			: tvs().length ? "Pair another TV…" : "Pair a TV…";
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
		powerAsked?.();
	}

	const tvName = (bond) => bond.name || `Device ${bond.index}`;
	/** The paired devices that are TVs, in the order of the Connections tab. */
	const tvs = () => (status ? bonds.filter(({ address }) => address === status.tv?.address ||
		branded.some((one) => one.address === address)) : []);

	/** A TV's line: a radio button, what is known of it, and a cross. Made once, then kept, so that it stays under the pointer. */
	function rowFor(address) {
		const have = [...ui.list.children].find((row) => row.dataset.address === address);

		if (have) {
			return have;
		}
		const row = document.createElement("div");
		const label = document.createElement("label");
		const radio = Object.assign(document.createElement("input"), { type: "radio", name: "tv-chosen", value: address });
		const words = document.createElement("span");
		const cross = document.createElement("button");

		row.className = "tv-one";
		row.dataset.address = address;
		label.className = "tv-pick";
		words.className = "tv-words";
		words.append(document.createElement("strong"), Object.assign(document.createElement("span"), { className: "note" }));
		label.append(radio, words);
		cross.type = "button";
		cross.className = "icon-button tv-not";
		cross.dataset.tip = "Not a TV";
		cross.innerHTML = '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
			'aria-hidden="true" focusable="false"><path d="M4.5 4.5l9 9M13.5 4.5l-9 9"/></svg>';
		radio.addEventListener("change", () => pick(address));
		cross.addEventListener("click", () => leaveOut(address));
		row.append(label, cross);
		return row;
	}

	function drawTvs(ready) {
		// Those in the profile in use: the others get nothing.
		const list = tvs().filter(({ address }) => inProfile(address));
		const outside = tvs().find(({ address }) => address === status.tv?.address && !inProfile(address));
		const rows = list.map(({ address }) => rowFor(address));
		const others = bonds.filter((bond) => status && inProfile(bond.address) && !list.includes(bond));

		if (rows.length !== ui.list.children.length || rows.some((row, i) => row !== ui.list.children[i])) {
			ui.list.replaceChildren(...rows);
		}
		ui.list.hidden = !rows.length;
		ui.outside.hidden = !outside;
		ui.outside.textContent = outside
			? `The remote is for ${tvName(outside)}, which is not in this profile: its buttons do nothing.` : "";
		for (const [i, bond] of list.entries()) {
			const row = rows[i];
			const [name, note] = row.querySelectorAll(".tv-words > *");
			const radio = row.querySelector("input");
			const cross = row.querySelector(".tv-not");
			const now = bond.address === status.tv?.address;
			const id = now ? tvBrand() : branded.find((one) => one.address === bond.address)?.brand;

			name.textContent = tvName(bond);
			note.textContent = `${brandName(id)} · ${now && status.tv.connected && !status.tv.listening ? "connecting"
				: (now ? status.tv.connected : bond.connected) ? "connected" : "not connected"}`;
			radio.checked = bond.address === (switching ? chosen : status.tv?.address);
			radio.disabled = cross.disabled = !ready;
			cross.setAttribute("aria-label", `${tvName(bond)} is not a TV`);
			row.classList.toggle("in-use", radio.checked);
		}
		// Not while it is open: it would close.
		const options = [new Option("Use a paired device…", ""), ...others.map((bond) => new Option(tvName(bond), bond.address))];
		const same = options.length === ui.other.options.length &&
			options.every((option, i) => option.text === ui.other.options[i].text && option.value === ui.other.options[i].value);

		if (!same) {
			ui.other.replaceChildren(...options);
		}
		ui.other.hidden = !others.length;
		ui.other.disabled = !ready;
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
		const link = kept.cato();

		try {
			const lines = await shell.run("tv", { quiet: true });
			const { bonds: paired } = parseBonds(await shell.run("bonds", { quiet: true }));
			const says = parseTv(lines);
			const brands = says.brands ? parseBrands(await shell.run("tv brand", { quiet: true })) : [];

			supported = true;
			if (changing || read < fresh || kept.cato() !== link) {
				stale = true;
				return;
			}
			bonds = paired;
			listOf = link;
			branded = brands;
			choosing = null;
			switching = false;
			showStatus(says);
		} catch (err) {
			if (!changing && read >= fresh) {
				status = switching && status ? { ...status, tv: null, lost: true } : status; // which it is, is not known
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
				sayTv(`Paired: ${status.tv.name || "the new device"}. The remote is for it now.`);
			} else {
				sayTv("Pairing closed: no TV paired.");
			}
		}
		if ((status.tv && status.tv.address) !== before) {
			shortcuts?.stop(); // the rest of its steps is not for another TV
		}
		const all = tvs().map(({ address }) => address);

		if (all.join() !== told) {
			told = all.join();
			onTvs(all);
		}
		if (status.tv && inProfile(status.tv.address)) {
			noteRecent(recentOf(), status.tv.address, "tv");
		}
		store.turned();
		if (status.tv && status.tv.connected && !status.tv.listening) {
			message("The TV is connected but has not started listening to the Cato yet. " +
				"If this lasts, pair it again.");
		}
		update();
		goToRecent();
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

	/**
	 * Commands that change what the Cato says of its TVs, one after the other until one fails, and then what it
	 * says. All go to the Cato shown at the press. first: what is best done before them, if it can be.
	 */
	async function change(commands, { done = "", first = async () => [] } = {}) {
		const link = kept.cato();
		let went = true;

		changing++;
		await waitFor(async (wait) => {
			for (const command of await first().catch(() => [])) {
				if (!wait.given) {
					await run(command, { link, say: () => {} });
				}
			}
			for (const command of [commands].flat()) {
				went &&= !wait.given && await run(command, { link, say: sayTv });
			}
		}, { card: "tv" }).catch(() => {
			went = false; // given up: what the Cato has is read below
		});
		if (went && done && kept.cato() === link) {
			sayTv(done);
		}
		changing--;
		fresh = reads + 1;
		await load();
	}

	/**
	 * The brand shown for the TV there is, where it has none of its own (paired before firmware 0.28.1, or never
	 * chosen): with it, it stays among the TVs when another is chosen.
	 */
	async function keepListed() {
		const { tv, brands } = status ?? {};

		if (!tv || !brands || brands.tv) {
			return [];
		}
		if (!store.can()) {
			await store.sync(); // the brand for the whole Cato is in there
		}
		return store.can() ? [`tv brand ${known()} ${tv.index}`] : [];
	}

	/** For the Cato shown now: not sent if another is by the time its turn comes. */
	async function run(command, { quiet = false, say = message, link = kept.cato() } = {}) {
		try {
			await shell.run(command, { quiet, timeout: 6000, when: () => kept.cato() === link });
			return true;
		} catch (err) {
			if (available && kept.cato() === link && !(err instanceof Cancelled)) {
				say(err.message, true);
			}
			return false;
		}
	}

	/** Before another TV, or none: what is under way for this one ends, and the remote waits. */
	async function leave(to) {
		sayTv();
		shortcuts.stop();
		switching = true;
		chosen = to;
		update();
		await release();
	}

	/** The remote is for this one now. A paired device that was no TV becomes one, with the brand shown. */
	async function choose(address) {
		const bond = bonds.find((one) => one.address === address);

		if (!bond || !status || !available || kept.cato() !== listOf) {
			update();
			return;
		}
		const first = keepListed; // of the TV there is
		const next = !status.tv && status.brands ? nextBrand() : null;
		const listed = tvs().includes(bond) || !status.brands;

		await leave(address);
		await change([`tv peer ${bond.index}`, ...(listed ? [] : [`tv brand ${next ?? known()} ${bond.index}`])], { first });
	}

	/** It was chosen by a press: it is also connected, if there is room or the user makes some. */
	async function pick(address) {
		await choose(address);
		if (status?.tv?.address === address) {
			makeRoom(address, { note: ui.pairMessage, card: "tv" });
		}
	}

	const recentOf = () => (kept.cato()?.remote ? "helper" : kept.cato()?.device?.id);
	let goingTimer = null;
	let wentTo = null; // the last one gone to by itself, from which: once, should the Cato refuse it

	/**
	 * The remote is for a TV outside the profile in use, where its buttons do nothing: it goes to the one used
	 * last of those in the profile, or to the only one. A moment later, as the profile and the TV are read
	 * one after the other: both have to be as they are now.
	 */
	function goToRecent() {
		clearTimeout(goingTimer);
		goingTimer = setTimeout(async () => {
			const from = status?.tv?.address;

			if (!from || inProfile(from)) {
				wentTo = from ? null : wentTo;
				return;
			}
			const list = tvs().filter(({ address }) => inProfile(address));
			const to = mostRecent(recentOf(), list, "tv") ?? (list.length === 1 ? list[0] : null);
			const way = `${from} ${to?.address}`;

			if (to && way !== wentTo && available && supported && visible() && tvKnown() && !kept.cato().remote &&
			    !changing && !switching && !loading && !held && !status.pairingLeft) {
				wentTo = way;
				await choose(to.address);
			}
		}, GO_MS);
	}

	/** It stays paired, but is no TV any more: once the user says so. */
	async function leaveOut(address) {
		const link = kept.cato();
		// As it is now: which one it is, and whether it is chosen, may change while the question is open.
		const listed = () => available && kept.cato() === link && link === listOf && tvs().find((one) => one.address === address);
		const name = listed() && tvName(listed());

		if (!name || !await ask(`Take ${name} off the list of TVs?\n\nIt stays paired with the Cato, but its brand is forgotten.` +
			(status.tv?.address === address ? " The remote is for no TV then, until you choose one." : ""),
		{ action: "Take it off", still: () => Boolean(listed()) }) || !listed()) {
			return;
		}
		const bond = listed();
		const now = status.tv?.address === address;
		const forget = status.brands ? [`tv brand none ${bond.index}`] : [];

		if (now) {
			await leave(null);
		} else {
			sayTv();
		}
		await change([...(now ? ["tv peer none"] : []), ...forget]);
	}

	ui.other.addEventListener("change", () => {
		const address = ui.other.value;

		ui.other.value = "";
		if (address) {
			pick(address);
		}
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
			// The new one's brand is this one's until another is chosen: so that it has one, whichever pairs.
			const next = status?.brands && !status.tv && !status.brands.next ? [`tv brand ${nextBrand()} next`] : [];

			await change([...next, "tv pair"], { done: pairingText(true), first: keepListed });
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

	const twice = debouncer();
	/** A button of the remote, for the TV it is for now: on another TV it is another press. */
	const which = (button) => `${kept.cato()?.device?.id} ${status?.tv?.address} ${button.dataset.tv}`;
	const counts = (button, event) => twice.counts(which(button), event.timeStamp, UNDOES.includes(button.dataset.tv));

	/**
	 * Power is asked about first: off, a TV takes nothing from the Cato any more,
	 * so that it can't be turned on again from here. The question goes away if
	 * the remote is for another TV meanwhile, or for none that is connected.
	 */
	async function askPower(button) {
		const { address, name } = status?.tv ?? {};
		const id = kept.cato()?.device?.id;
		const still = () => !button.disabled && status?.tv?.address === address && kept.cato()?.device?.id === id;

		if (powerAsked || !still()) {
			return;
		}
		message();
		const gone = new Promise((resolve) => {
			powerAsked = () => still() || resolve(false);
		});

		try {
			if (await ask(`Turn off ${name || "the TV"}?\n\nIt can't be turned back on from here. ` +
				"You will need the TV's own remote, or the button on the TV.",
			{ action: "Turn off", danger: true, until: gone, settle: POWER_SETTLE_MS, still }) && still()) {
				await run(`tv tap ${brand().keys.power}`, { quiet: true });
			}
		} finally {
			powerAsked = null;
		}
	}

	for (const button of ui.pad.querySelectorAll("button[data-tv]")) {
		if (button.dataset.tv === "power") {
			button.addEventListener("click", () => askPower(button));
			continue;
		}
		button.addEventListener("pointerdown", (event) => {
			const target = brand().keys[button.dataset.tv];

			if (event.button !== 0 || button.disabled || !target || !counts(button, event)) {
				return;
			}
			button.setPointerCapture(event.pointerId);
			press(target, button);
		});
		for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
			button.addEventListener(type, (event) => {
				if (held && held.button === button) {
					twice.ended(which(button), event.timeStamp);
					release();
				}
			});
		}
		// From the keyboard: a tap.
		button.addEventListener("click", (event) => {
			const target = brand().keys[button.dataset.tv];

			if (event.detail === 0 && target && counts(button, event)) {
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
	window.addEventListener("profile-devices", () => {
		update();
		goToRecent();
	});
	window.addEventListener("tab-shown", goToRecent);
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

	shortcuts = initTvShortcuts({ run, brand, buttons: padButtons, ready: sendable, message, store, sayKept,
		// Whose the app buttons are, where there are several TVs.
		whose: () => (tvs().length > 1 && status?.tv ? tvName(bonds.find(({ address }) => address === status.tv.address) ?? status.tv) : "") });
	update();

	return {
		refresh: load,
		/**
		 * For the Cato settings tab: { brand, apps }, the name of the brand of a TV that has none of
		 * its own and the names of the app buttons; null if that cannot be read.
		 */
		async kept() {
			if (!status) {
				await load(); // whose they are
			}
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
					bonds = [];
					branded = [];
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
