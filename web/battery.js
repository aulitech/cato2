// SPDX-License-Identifier: MIT
//
// Battery gauge in the top row: the level the board reports in the standard
// Bluetooth Battery Service (see src/battery.c), read on connecting and kept
// up to date by the board's notifications. A legacy Cato has the service too.
// Firmware without it shows no gauge.
//
// From firmware 0.16.4 the Admin Link's stand-in adds a second byte, 1 while
// the Cato charges, and the gauge shows a bolt then; a real Battery Service,
// or earlier firmware, has only the level, and no bolt shows.
//
// Pressing the gauge shows how the level has gone over time. The board keeps
// no history: this browser stores a reading at each change of the level or of
// charging, of every Cato it is connected to, the one shown and those behind
// (decision 91), per board in localStorage for KEEP_MS, across reloads and
// reconnects. When each board was last connected is kept beside it, so that
// a level that held and a time with no connection can be told apart.

const SERVICE = "battery_service";
const LEVEL = "battery_level";
const RETRY_MS = 300;
const RETRIES = 5;

// { <device id>: { name, points: [[seconds, percent, charging, ended], ...] } }:
// charging is 1, 0, or null if the board does not say; ended, only on the
// first reading after a break, is when the connection before it was last seen,
// in seconds. Up to web 0.31.0 a reading was [seconds, percent] only.
const STORE_KEY = "cato-battery";
const SEEN_KEY = "cato-battery-seen"; // { <device id>: seconds, connected until then at least }
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const SEEN_EVERY_MS = 60 * 1000;
// Not seen for longer than this: a break. A reload or a short drop is none.
const BREAK_MS = 3 * 60 * 1000;
// Readings of up to web 0.31.0 further apart than this were not one connection.
const OLD_GAP_MS = 25 * 60 * 1000;
const SVG = "http://www.w3.org/2000/svg";

const $ = (id) => document.getElementById(id);

/** Everything stored, without what is older than KEEP_MS. */
function loadHistory() {
	let all = {};

	try {
		all = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
	} catch {
		// nothing stored, or not ours
	}
	if (typeof all !== "object" || Array.isArray(all)) {
		all = {};
	}

	const oldest = (Date.now() - KEEP_MS) / 1000;

	for (const [id, entry] of Object.entries(all)) {
		const points = Array.isArray(entry?.points)
			? entry.points.filter((p) => Array.isArray(p) && p[0] >= oldest && p[1] >= 0 && p[1] <= 100)
			: [];

		if (points.length === 0) {
			delete all[id];
		} else {
			all[id] = { name: String(entry.name ?? ""), points };
		}
	}
	return all;
}

function loadSeen() {
	try {
		const seen = JSON.parse(localStorage.getItem(SEEN_KEY));

		return seen && typeof seen === "object" && !Array.isArray(seen) ? seen : {};
	} catch {
		return {};
	}
}

/** Until when (seconds) the board was connected after its last reading, as far as is known. */
const seenUntil = (id, last) => Math.max(last[0], Number(loadSeen()[id]) || 0);

/** Writes the history; with the storage full, without its oldest readings. */
function saveHistory(all) {
	for (let tries = 0; tries < 5; tries++) {
		try {
			localStorage.setItem(STORE_KEY, JSON.stringify(all));
			return;
		} catch {
			for (const entry of Object.values(all)) {
				entry.points.splice(0, Math.floor(entry.points.length / 4));
			}
		}
	}
	// Storage switched off: the gauge works all the same.
}

/**
 * Notes that a board is connected now, with this level and charging state:
 * a reading is stored if either changed, or if this is a new connection. Read,
 * changed and written back in one go, so that another tab's readings in
 * between are not lost.
 */
function noteLevel({ id, name }, percent, charging) {
	const all = loadHistory();
	const entry = all[id] ?? { name: "", points: [] };
	const last = entry.points.at(-1);
	const now = Math.round(Date.now() / 1000);
	const until = last ? seenUntil(id, last) : 0;
	// abs(): a computer's clock set back is a break too.
	const broken = Boolean(last) && Math.abs(now - until) * 1000 > BREAK_MS;

	if (!last || broken || last[1] !== percent || (last[2] ?? null) !== charging) {
		entry.name = name || entry.name;
		entry.points.push(broken ? [now, percent, charging, until] : [now, percent, charging]);
		all[id] = entry;
		saveHistory(all);
	}
	try {
		const seen = Object.fromEntries(Object.entries(loadSeen()).filter(([other]) => all[other]));

		localStorage.setItem(SEEN_KEY, JSON.stringify({ ...seen, [id]: now }));
	} catch {
		// as above
	}
}

/** The browser has another id for a Cato now (from, to): its readings go on under that one. */
export function moveReadings(from, to) {
	const all = loadHistory();
	const seen = loadSeen();

	if (all[from]) {
		all[to] = {
			name: all[to]?.name || all[from].name,
			points: [...all[from].points, ...(all[to]?.points ?? [])].sort((a, b) => a[0] - b[0]),
		};
		delete all[from];
		saveHistory(all);
	}
	if (seen[from]) {
		seen[to] = Math.max(Number(seen[from]) || 0, Number(seen[to]) || 0);
		delete seen[from];
		try {
			localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
		} catch {
			// as in saveHistory()
		}
	}
}

/**
 * The readings as stretches of one level, oldest first: { start, end (ms),
 * percent, charging, joined: the next one follows without a break }.
 */
function stretches(points, lastEnd) {
	return points.map(([seconds, percent, charging], i) => {
		const start = seconds * 1000;
		const next = points[i + 1];
		let end = lastEnd, joined = false;

		if (next) {
			joined = next.length < 4 && (next.length > 2 || next[0] * 1000 - start <= OLD_GAP_MS);
			end = joined ? next[0] * 1000 : (next[3] ?? seconds) * 1000;
		}
		return { start, end: Math.max(start, end), percent, charging: charging === 1, joined };
	});
}

function svg(tag, attributes, text) {
	const node = document.createElementNS(SVG, tag);

	for (const [name, value] of Object.entries(attributes)) {
		node.setAttribute(name, value);
	}
	if (text !== undefined) {
		node.textContent = text;
	}
	return node;
}

/** Draws stretches (see above) from "from" to "to" (ms). */
function drawChart(chart, parts, from, to) {
	const W = 600, H = 260, LEFT = 40, RIGHT = 12, TOP = 10, BOTTOM = 28;
	const x = (ms) => LEFT + ((ms - from) / Math.max(to - from, 1)) * (W - LEFT - RIGHT);
	const y = (percent) => TOP + (1 - percent / 100) * (H - TOP - BOTTOM);
	const days = (to - from) > 2 * 24 * 60 * 60 * 1000;

	chart.replaceChildren();
	for (const percent of [0, 25, 50, 75, 100]) {
		chart.append(
			svg("line", { class: "grid", x1: LEFT, x2: W - RIGHT, y1: y(percent), y2: y(percent) }),
			svg("text", { class: "label", x: LEFT - 6, y: y(percent) + 4, "text-anchor": "end" }, `${percent}%`));
	}
	for (let i = 0; i <= 4; i++) {
		const ms = from + ((to - from) * i) / 4;
		const when = new Date(ms);
		const label = days
			? when.toLocaleDateString(undefined, { day: "numeric", month: "short" })
			: when.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

		chart.append(svg("text", {
			class: "label", x: x(ms), y: H - 8,
			"text-anchor": i === 0 ? "start" : i === 4 ? "end" : "middle",
		}, label));
	}

	// Where it charged, shaded, under the line.
	const shown = parts.filter((part) => part.end >= from && part.start <= to);

	for (const { start, end } of shown.filter((part) => part.charging)) {
		const left = x(Math.max(start, from));

		chart.append(svg("rect", {
			class: "charging", x: left.toFixed(1), y: TOP,
			width: Math.max(x(Math.min(end, to)) - left, 1).toFixed(1), height: H - TOP - BOTTOM,
		}));
	}

	// One line for each connection: level until a change, then a step.
	let run = [];

	for (const { start, end, percent, joined } of shown) {
		run.push([x(Math.max(start, from)), y(percent)], [x(Math.min(end, to)), y(percent)]);
		if (joined) {
			continue;
		}
		drawRun(chart, run);
		run = [];
	}
	drawRun(chart, run);
}

function drawRun(chart, run) {
	if (run.length === 0) {
		return;
	}
	const flat = run.every((p) => p[1] === run[0][1]);

	if (flat && run.at(-1)[0] - run[0][0] < 2) {
		chart.append(svg("circle", { class: "dot", cx: run[0][0].toFixed(1), cy: run[0][1].toFixed(1), r: 2.5 }));
	} else {
		chart.append(svg("polyline", {
			class: "level", points: run.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" "),
		}));
	}
}

function toCsv(points) {
	const rows = points.map(([seconds, percent, charging]) =>
		`${new Date(seconds * 1000).toISOString()},${percent},${charging === 1 ? "yes" : charging === 0 ? "no" : ""}`);

	return ["time,battery_percent,charging", ...rows].join("\r\n") + "\r\n";
}

/** Saves text where the user chooses; false if they chose nowhere. */
async function saveText(text, name) {
	if (!window.showSaveFilePicker) {
		// A browser without the chooser: an ordinary download.
		const link = document.createElement("a");

		link.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
		link.download = name;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 10000);
		return true;
	}

	let handle;

	try {
		handle = await window.showSaveFilePicker({
			suggestedName: name,
			types: [{ description: "CSV", accept: { "text/csv": [".csv"] } }],
		});
	} catch (err) {
		if (err.name === "AbortError") {
			return false;
		}
		throw err;
	}

	const writable = await handle.createWritable();

	// Nothing is in the file until close(): a failure leaves no half of one.
	try {
		await writable.write(text);
		await writable.close();
	} catch (err) {
		await writable.abort().catch(() => {});
		throw err;
	}
	return true;
}

/**
 * @returns { setSource(server), follow(link) }: setSource() with the GATT
 * server of the Cato shown once connected, and with nothing after
 * disconnecting; follow() with each Admin Link opened, shown or behind, whose
 * readings are then stored until it closes.
 */
export function initBattery() {
	const gauge = $("battery");
	const page = $("page-battery");
	let characteristic = null;
	let current = null; // the connection whose level is shown: an older one's late answer is dropped
	let device = null; // { id, name } of the board connected, for its history
	let percentNow = null;
	let chargingNow = null; // null: the board does not say
	const followed = new Set(); // the Admin Links open

	function drawHistory() {
		if (!page.open || !device) {
			return;
		}

		const all = loadHistory()[device.id]?.points ?? [];
		const to = Date.now();
		const span = Number($("battery-range").value) * 60 * 60 * 1000;
		const parts = stretches(all, percentNow !== null || all.length === 0 ? to : seenUntil(device.id, all.at(-1)) * 1000);
		// From the first reading, so that a short history fills the chart.
		const first = parts[0]?.start ?? to;
		const from = to - first > SEEN_EVERY_MS ? Math.max(to - span, first) : to - span;

		$("battery-title").textContent = device.name ? `Battery: ${device.name}` : "Battery";
		drawChart($("battery-chart"), parts, from, to);
		$("battery-summary").textContent = all.length === 0
			? "No readings yet."
			: `Now ${percentNow ?? all.at(-1)[1]}%. ${all.length} reading${all.length === 1 ? "" : "s"} since `
			  + `${new Date(all[0][0] * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.`;
		$("battery-export").disabled = all.length === 0;
	}

	/** Stores the shown Cato's reading, if anything changed. */
	function record() {
		if (device && percentNow !== null) {
			noteLevel(device, percentNow, chargingNow);
			drawHistory();
		}
	}

	function recordLink(link) {
		const value = link.battery.value;

		if (!link.closed && value?.byteLength >= 1) {
			noteLevel({ id: link.device.id, name: link.name }, Math.min(100, value.getUint8(0)),
				value.byteLength >= 2 ? value.getUint8(1) : null);
		}
	}

	// Still connected: what tells a level that held from a break.
	setInterval(() => {
		record();
		for (const link of followed) {
			if (link.closed) {
				followed.delete(link);
			} else {
				recordLink(link);
			}
		}
	}, SEEN_EVERY_MS);

	function show(percent, charging = null) {
		percentNow = percent;
		chargingNow = charging === null ? null : Number(charging);
		gauge.hidden = percent === null;
		if (percent === null) {
			delete gauge.dataset.charging;
			return;
		}
		$("battery-fill").style.width = `${percent}%`;
		$("battery-percent").textContent = `${percent}%`;
		gauge.dataset.level = percent <= 10 ? "empty" : percent <= 20 ? "low" : "ok";
		if (charging) {
			gauge.dataset.charging = "";
		} else {
			delete gauge.dataset.charging;
		}
		const state = charging ? ", charging" : "";

		gauge.setAttribute("aria-label", `Battery ${percent}%${state}: show its history`);
		gauge.title = `The Cato's battery: ${percent}%${state}. Press for its history.`;
		record();
	}

	/** A level value: the percent, and the charging byte if there is one. */
	function showValue(value) {
		if (value.byteLength >= 1) {
			show(Math.min(100, value.getUint8(0)), value.byteLength >= 2 ? value.getUint8(1) === 1 : null);
		}
	}

	function onValue(event) {
		if (event.target === characteristic) {
			showValue(event.target.value);
		}
	}

	// Another Bluetooth operation may be under way: the browser then refuses
	// this one, so it is tried again a few times.
	async function attempt(operation, connection) {
		for (let tries = 0; ; tries++) {
			try {
				return await operation();
			} catch (err) {
				if (tries >= RETRIES || err.name === "NotFoundError" || current !== connection) {
					throw err;
				}
				await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
			}
		}
	}

	gauge.addEventListener("click", () => {
		if (!page.open) {
			page.showModal();
		}
		drawHistory();
	});
	$("battery-range").addEventListener("change", drawHistory);
	// Readings stored by another tab connected to the same board.
	window.addEventListener("storage", (event) => {
		if (event.key === STORE_KEY || event.key === SEEN_KEY) {
			drawHistory();
		}
	});

	let exporting = false;

	$("battery-export").addEventListener("click", async () => {
		const note = $("battery-export-note");

		if (exporting || !device) {
			return;
		}
		exporting = true;
		// The board connected now: a reconnection while the chooser is open
		// does not change whose readings are saved.
		const { id, name } = device;

		try {
			const points = loadHistory()[id]?.points ?? [];
			const file = `${(name || "cato").replace(/[^\w.-]+/g, "_")}-battery.csv`;

			await saveText(toCsv(points), file);
			note.textContent = "";
		} catch (err) {
			note.textContent = `Could not save: ${err.message}`;
		} finally {
			exporting = false;
		}
	});

	return {
		follow(link) {
			if (link.closed || !link.battery || followed.has(link)) {
				return;
			}
			followed.add(link);
			link.battery.addEventListener("characteristicvaluechanged", () => recordLink(link));
			recordLink(link); // what it said before this
		},
		async setSource(server) {
			const connection = {};

			if (characteristic) {
				characteristic.removeEventListener("characteristicvaluechanged", onValue);
			}
			characteristic = null;
			current = connection;
			device = null;
			show(null);
			if (!server) {
				if (page.open) {
					page.close();
				}
				return;
			}
			if (server.device?.id) {
				device = { id: server.device.id, name: server.device.name ?? "" };
			}
			$("battery-export-note").textContent = "";
			try {
				const service = await attempt(() => server.getPrimaryService(SERVICE), connection);
				const level = await attempt(() => service.getCharacteristic(LEVEL), connection);
				const value = await attempt(() => level.readValue(), connection);

				if (current !== connection) {
					return; // disconnected, or connected afresh, meanwhile
				}
				characteristic = level;
				level.addEventListener("characteristicvaluechanged", onValue);
				showValue(value);
				await attempt(() => level.startNotifications(), connection);
			} catch {
				// No battery service (earlier firmware), or the link dropped:
				// no gauge, or the level as last read.
			}
		},
	};
}
