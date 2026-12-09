// SPDX-License-Identifier: MIT
//
// The Link buffers panel (Developer mode): a floating panel, like the
// orientation's, that reads "link buffers clear" every so often (10 s unless
// set otherwise in it) and shows what it says: how often a send on the Cato
// found no Bluetooth buffer free, and the buffers in use (firmware 0.13.5,
// src/link.c). "clear" gives the counts and starts them afresh at one go, so
// each reading covers the time since the one before, and nothing is lost
// between. A history of one line per reading shows when it happened.
//
// It stays open through a disconnection, with what it read, and carries on
// when the Cato is back. It keeps reading during an upgrade, when the buffers
// are busiest: each reading is a few hundred bytes, after the upgrade's own.

import { ShellError } from "./shell.js";

const $ = (id) => document.getElementById(id);

const STORE_KEY = "cato-buffers";
const EVERY_DEFAULT_S = 10;
const EVERY_MIN_S = 10;
const EVERY_MAX_S = 60; // and the Cato stops its link reports 2 s after (src/link.c)
const FIRST_MS = 500; // the first reading after opening or connecting
const HISTORY_MAX = 120;
const EDGE = 8;

function readStore() {
	try {
		return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
	} catch {
		return {};
	}
}

const clock = (date) => date.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });

/**
 * One reading of "link buffers clear", parsed: null if it is not one. trouble:
 * a report was lost for want of a buffer, or a frame was dropped. busy, short
 * of that: the ATT pool was all in use, or a frame waited for a buffer.
 */
export function parseReading(lines) {
	const find = (pattern) => lines.map((line) => pattern.exec(line)).find(Boolean);
	const span = find(/^In the last (\d+) s:/);
	const none = find(/^no send buffer: (.*)$/);
	const sentLine = find(/^HID reports sent: (.*)$/);
	const cc = find(/^Admin Link: (\d+) frames, (\d+) found no buffer, (\d+) waited for a slot, (\d+) dropped/);
	const flight = find(/^Admin Link: at most (\d+) in flight of (\d+), waited (\d+) ms in all, at most (\d+) ms/);
	const pool = (name) => find(new RegExp(`^${name} send buffers: (-?\\d+) free of (\\d+) now, at most (\\d+) in use`));
	const att = pool("ATT");
	const l2cap = pool("L2CAP");

	if (!none || !cc || !att) {
		return null;
	}
	const counts = (text) => text.split(",").map((part) => /^\s*(\S+) (\d+)$/.exec(part)).filter(Boolean)
		.map(([, name, count]) => [name, Number(count)]);
	const senders = counts(none[1]);
	// Firmware 0.14.2 and later: how many of each went, null before.
	const sent = sentLine ? Object.fromEntries(counts(sentLine[1])) : null;
	const links = lines.map((line) => /^link (\d+): rssi (\S+) dBm, (\d+) events, rx (\d+) ok (\d+) bad \(([\d.]+)%\), (\d+) nak, (\d+) timeouts( \(Admin Link\))?(?: "([^"]*)")?/.exec(line))
		.filter(Boolean).map((m) => ({
			n: Number(m[1]), rssi: m[2], events: Number(m[3]), ok: Number(m[4]), bad: Number(m[5]),
			loss: m[6], naks: Number(m[7]), timeouts: Number(m[8]), admin: Boolean(m[9]),
			name: m[10] || "",
		}));
	const [frames, ccNoBuffer, slotWaits, dropped] = cc.slice(1).map(Number);
	const reading = {
		seconds: span ? Number(span[1]) : null,
		senders,
		sent,
		missed: senders.reduce((sum, [, count]) => sum + count, 0),
		sentTotal: sent ? Object.values(sent).reduce((sum, count) => sum + count, 0) : null,
		cc: { frames, noBuffer: ccNoBuffer, slotWaits, dropped },
		flight: flight ? { max: Number(flight[1]), of: Number(flight[2]), wait: Number(flight[3]), longest: Number(flight[4]) } : null,
		att: { max: Number(att[3]), of: Number(att[2]) },
		l2cap: l2cap ? { max: Number(l2cap[3]), of: Number(l2cap[2]) } : null,
		links,
		counting: lines.some((line) => /^link quality: counting from now/.test(line)),
	};

	// Red: a report was lost for want of a buffer, or a frame dropped. Amber:
	// every buffer was in use at once, or a frame waited for one, but nothing
	// was lost.
	reading.trouble = reading.missed > 0 || dropped > 0;
	reading.busy = !reading.trouble && (ccNoBuffer > 0 || reading.att.max >= reading.att.of);
	return reading;
}

const SHORT = { mouse: "mouse", keyboard: "kbd", consumer: "cons", sensor: "sens", "6D": "6D" };

// The most of a device's name the panel shows.
const NAME_MAX = 12;

/** The reading as a few short lines, none wrapping. */
export function renderReading(r) {
	const short = (name) => name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name;
	const width = Math.max(0, ...r.links.map((l) => short(l.name).length));
	const named = (l) => width ? `${short(l.name).padEnd(width)} ` : "";
	const rows = [
		r.sent
			? ["hid", r.senders.map(([name, count]) => `${SHORT[name] || name} ${r.sent[name] ?? 0}/${count}`).join(" · ")]
			: ["no buf", r.senders.map(([name, count]) => `${SHORT[name] || name} ${count}`).join(" · ")],
		["admin", `${r.cc.frames} fr · ${r.cc.slotWaits} slot · ${r.cc.noBuffer} buf · ${r.cc.dropped} drop` +
			(r.flight ? ` · ≤${r.flight.max}/${r.flight.of} · ${r.flight.wait} ms` : "")],
		["pools", `ATT ≤${r.att.max}/${r.att.of}` + (r.l2cap ? ` · L2CAP ≤${r.l2cap.max}/${r.l2cap.of}` : "")],
		...r.links.map((l) => [`link ${l.n}${l.admin ? "*" : ""}`,
			`${named(l)}${l.rssi} dBm · ${l.loss}% lost · ${l.naks} nak · ${l.timeouts} t/o · ${l.events} ev`]),
	];

	if (r.counting) {
		rows.push(["links", "counting from now"]);
	}
	return rows.map(([label, text]) => `${label.padEnd(8)}${text}`).join("\n");
}

/** One history line. */
export function historyLine(r) {
	const links = r.links.map((l) => `L${l.n}${l.admin ? "*" : ""} ${l.rssi} ${l.loss}%`).join(" ");

	const hid = r.sent ? `hid ${r.sentTotal}/${r.missed}` : `buf ${r.missed}`;

	return `${hid} · drop ${r.cc.dropped} · ATT ${r.att.max}/${r.att.of}${links ? ` · ${links}` : ""}`;
}

/**
 * @param shell  ShellRunner: "link buffers clear" goes through it, quietly
 */
export function initBuffers({ shell }) {
	const ui = {
		toggle: $("buffers-toggle"),
		panel: $("buffers-panel"),
		head: $("buffers-head"),
		state: $("buffers-state"),
		close: $("buffers-close"),
		every: $("buffers-every"),
		now: $("buffers-now"),
		out: $("buffers-out"),
		history: $("buffers-history"),
	};
	const stored = readStore();
	let open = false;
	let every = Number(stored.every) >= EVERY_MIN_S && Number(stored.every) <= EVERY_MAX_S
		? Number(stored.every) : EVERY_DEFAULT_S;
	let place = stored.place || {};
	let connected = false;
	let supported = true; // the firmware has "link buffers", as far as is known
	let timer = null;
	let reading = null; // the reading under way
	let gen = 0; // a reading from before a disconnection or closing is not shown

	ui.every.value = every;

	function save() {
		try {
			localStorage.setItem(STORE_KEY, JSON.stringify({ open, every, place }));
		} catch {
			// for this visit only
		}
	}

	const developer = () => document.body.classList.contains("developer");

	function say(text, isError = false) {
		ui.state.textContent = text;
		ui.state.classList.toggle("error", isError);
	}

	function showState() {
		if (!connected) {
			say("Disconnected: resumes when back");
		} else if (!supported) {
			say("Needs firmware 0.13.5", true);
		} else {
			say("");
		}
		ui.now.disabled = !connected || !supported || Boolean(reading);
	}

	// ------------------------------------------------------------ reading ---

	function schedule(ms = every * 1000) {
		clearTimeout(timer);
		timer = null;
		if (open && connected && supported) {
			timer = setTimeout(read, ms);
		}
	}

	async function read() {
		if (!open || !connected || !supported) {
			return;
		}
		if (reading) {
			// One from before (a closing and opening, say) is still out: after it.
			schedule(FIRST_MS);
			return;
		}
		const mine = gen;
		// The next reading is due this long after this one is sent, not after
		// its reply: the Cato counts the interval from the command, and turns
		// the link reports off 2 s after it, so a slow reply must not push the
		// next one past that.
		const due = Date.now() + every * 1000;

		clearTimeout(timer);
		timer = null;
		reading = shell.run(`link buffers clear ${every}`, { quiet: true, timeout: 4000 });
		showState();
		try {
			const lines = (await reading).filter((line) => line.trim() && line.trim() !== "Counting afresh");

			if (mine === gen) {
				show(lines);
			}
		} catch (err) {
			if (mine === gen) {
				if (err instanceof ShellError) {
					supported = false;
				} else if (connected) {
					say(`Could not read: ${err.message}`, true);
				}
			}
		} finally {
			reading = null;
			if (mine === gen) {
				showState();
				schedule(Math.max(0, due - Date.now()));
			}
		}
	}

	function show(lines) {
		const at = new Date();
		const reading = parseReading(lines);

		if (!reading) {
			ui.out.textContent = `${clock(at)}\n${lines.join("\n")}`;
			return;
		}
		ui.out.textContent = `${clock(at)} · ${reading.seconds ?? "?"} s\n${renderReading(reading)}`;
		ui.out.classList.toggle("trouble", reading.trouble);
		ui.out.classList.toggle("busy", reading.busy);
		const item = document.createElement("li");

		item.textContent = `${clock(at)}  ${historyLine(reading)}`;
		item.title = renderReading(reading);
		item.classList.toggle("trouble", reading.trouble);
		item.classList.toggle("busy", reading.busy);
		ui.history.prepend(item);
		while (ui.history.children.length > HISTORY_MAX) {
			ui.history.lastElementChild.remove();
		}
	}

	// ------------------------------------------------------------ the panel ---

	function position() {
		const maxLeft = Math.max(EDGE, window.innerWidth - ui.panel.offsetWidth - EDGE);
		const maxTop = Math.max(EDGE, window.innerHeight - ui.panel.offsetHeight - EDGE);
		const under = document.querySelector("header").getBoundingClientRect().bottom + EDGE;
		const left = Number.isFinite(place.left) ? place.left : maxLeft;
		const top = Number.isFinite(place.top) ? place.top : under;

		ui.panel.style.left = `${Math.min(Math.max(left, EDGE), maxLeft)}px`;
		ui.panel.style.top = `${Math.min(Math.max(top, EDGE), maxTop)}px`;
	}

	// In the browser's top layer, over the page; put in again when a dialog opens over it.
	function raise() {
		if (!ui.panel.showPopover) {
			return;
		}
		try {
			if (ui.panel.matches(":popover-open")) {
				ui.panel.hidePopover();
			}
			ui.panel.showPopover();
		} catch {
			// its z-index, then
		}
	}

	function setOpen(value) {
		open = value;
		gen++;
		ui.panel.classList.toggle("open", open);
		ui.toggle.setAttribute("aria-pressed", String(open));
		ui.toggle.dataset.tip = open ? "Hide the link buffers panel" : "Watch the Bluetooth send buffers (link buffers)";
		if (open) {
			raise();
			position();
		} else if (ui.panel.hidePopover && ui.panel.matches(":popover-open")) {
			ui.panel.hidePopover();
		}
		save();
		showState();
		schedule(FIRST_MS);
	}

	ui.toggle.addEventListener("click", () => setOpen(!open));
	ui.close.addEventListener("click", () => setOpen(false));
	ui.panel.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			setOpen(false);
			ui.toggle.focus();
		}
	});
	ui.now.addEventListener("click", () => read());
	ui.every.addEventListener("change", () => {
		const value = Math.round(Number(ui.every.value));

		every = Math.min(Math.max(Number.isFinite(value) ? value : EVERY_DEFAULT_S, EVERY_MIN_S), EVERY_MAX_S);
		ui.every.value = every;
		save();
		showState();
		if (!reading) {
			schedule();
		}
	});

	// Moved by its heading, sized by its corner, as the orientation panel.
	ui.head.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 || event.target.closest("button, input")) {
			return;
		}
		const box = ui.panel.getBoundingClientRect();
		const dx = event.clientX - box.left;
		const dy = event.clientY - box.top;
		const move = (moved) => {
			place.left = moved.clientX - dx;
			place.top = moved.clientY - dy;
			position();
		};
		const end = () => {
			ui.head.removeEventListener("pointermove", move);
			ui.head.removeEventListener("pointerup", end);
			ui.head.removeEventListener("pointercancel", end);
			place.left = ui.panel.offsetLeft;
			place.top = ui.panel.offsetTop;
			save();
		};

		ui.head.setPointerCapture(event.pointerId);
		ui.head.addEventListener("pointermove", move);
		ui.head.addEventListener("pointerup", end);
		ui.head.addEventListener("pointercancel", end);
		event.preventDefault();
	});
	if (Number.isFinite(place.width) && Number.isFinite(place.height)) {
		ui.panel.style.width = `${place.width}px`;
		ui.panel.style.height = `${place.height}px`;
	}
	new ResizeObserver(() => {
		const width = parseFloat(ui.panel.style.width);
		const height = parseFloat(ui.panel.style.height);

		if (!open) {
			return;
		}
		if (Number.isFinite(width) && Number.isFinite(height) && (width !== place.width || height !== place.height)) {
			place.width = width;
			place.height = height;
			save();
		}
		position();
	}).observe(ui.panel);
	window.addEventListener("resize", () => open && position());
	const dialogs = new MutationObserver((changes) => {
		if (open && changes.some((change) => change.target.open)) {
			raise();
		}
	});

	for (const dialog of document.querySelectorAll("dialog")) {
		dialogs.observe(dialog, { attributes: true, attributeFilter: ["open"] });
	}

	// Developer mode turned off: the button goes (index.html), and the panel with it.
	new MutationObserver(() => {
		if (!developer() && open) {
			setOpen(false);
		}
	}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

	// Open as it was left, in Developer mode.
	queueMicrotask(() => {
		if (stored.open && developer()) {
			setOpen(true);
		}
	});
	showState();

	return {
		/** The Cato is there or not; busy (an upgrade) does not stop the readings. */
		setConnected(value) {
			if (value === connected) {
				return;
			}
			connected = value;
			gen++;
			if (connected) {
				supported = true; // as the firmware may have changed
				schedule(FIRST_MS);
			} else {
				clearTimeout(timer);
				timer = null;
			}
			showState();
		},
	};
}
