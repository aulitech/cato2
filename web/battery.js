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
// no history: the readings are the ones this browser saw while connected,
// kept per board in localStorage for KEEP_MS, across reloads and reconnects.

const SERVICE = "battery_service";
const LEVEL = "battery_level";
const RETRY_MS = 300;
const RETRIES = 5;

const STORE_KEY = "cato-battery"; // { <device id>: { name, points: [[seconds, percent], ...] } }
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
// A reading is stored when the level changes, and at least this often while
// connected, so that a level that stays put still draws as a line.
const STEADY_MS = 10 * 60 * 1000;
// Readings further apart than this were not one connection: the line breaks.
const GAP_MS = 25 * 60 * 1000;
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

/**
 * Adds a reading to a board's history. Read, changed and written back in one
 * go, so that another tab's readings in between are not lost.
 * @returns whether it was stored
 */
function storeReading(device, percent) {
	const all = loadHistory();
	const entry = all[device.id] ?? { name: "", points: [] };
	const last = entry.points.at(-1);
	const now = Date.now();

	if (last && last[1] === percent && now - last[0] * 1000 < STEADY_MS - 5000) {
		return false;
	}
	entry.name = device.name ?? entry.name;
	entry.points.push([Math.round(now / 1000), percent]);
	all[device.id] = entry;
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(all));
	} catch {
		return false; // storage full or switched off: the gauge works all the same
	}
	return true;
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

/** Draws readings ([seconds, percent], oldest first) from "from" to "to" (ms). */
function drawChart(chart, points, from, to) {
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

	// One line for each stretch of readings without a gap.
	let run = [];
	const flush = () => {
		if (run.length === 1) {
			chart.append(svg("circle", { class: "dot", cx: run[0][0], cy: run[0][1], r: 2.5 }));
		} else if (run.length > 1) {
			chart.append(svg("polyline", { class: "level", points: run.map((p) => p.join(",")).join(" ") }));
		}
		run = [];
	};
	let before = null;

	for (const [seconds, percent] of points) {
		const ms = seconds * 1000;

		if (before !== null && ms - before > GAP_MS) {
			flush();
		}
		run.push([x(ms).toFixed(1), y(percent).toFixed(1)]);
		before = ms;
	}
	flush();
}

function toCsv(points) {
	const rows = points.map(([seconds, percent]) => `${new Date(seconds * 1000).toISOString()},${percent}`);

	return ["time,battery_percent", ...rows].join("\r\n") + "\r\n";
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

/** @returns { setSource(server) }: call with the GATT server once connected, and with nothing after disconnecting. */
export function initBattery() {
	const gauge = $("battery");
	const page = $("page-battery");
	let characteristic = null;
	let current = null; // the connection whose level is shown: an older one's late answer is dropped
	let device = null; // { id, name } of the board connected, for its history
	let percentNow = null;
	let steady = 0;

	function drawHistory() {
		if (!page.open || !device) {
			return;
		}

		const all = loadHistory()[device.id]?.points ?? [];
		const to = Date.now();
		const span = Number($("battery-range").value) * 60 * 60 * 1000;
		const points = all.filter((p) => p[0] * 1000 >= to - span);
		// From the first reading shown, so that a short history fills the chart.
		const from = points.length > 1 ? Math.max(to - span, points[0][0] * 1000) : to - span;

		$("battery-title").textContent = device.name ? `Battery: ${device.name}` : "Battery";
		drawChart($("battery-chart"), points, from, to);
		$("battery-summary").textContent = all.length === 0
			? "No readings yet."
			: `Now ${percentNow ?? all.at(-1)[1]}%. ${all.length} reading${all.length === 1 ? "" : "s"} since `
			  + `${new Date(all[0][0] * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.`;
		$("battery-export").disabled = all.length === 0;
	}

	function record() {
		if (device && percentNow !== null && storeReading(device, percentNow)) {
			drawHistory();
		}
	}

	function show(percent, charging = false) {
		percentNow = percent;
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
			show(Math.min(100, value.getUint8(0)), value.byteLength >= 2 && value.getUint8(1) === 1);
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
		if (event.key === STORE_KEY) {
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

			note.textContent = await saveText(toCsv(points), file)
				? `Saved ${points.length} reading${points.length === 1 ? "" : "s"}.`
				: "";
		} catch (err) {
			note.textContent = `Could not save: ${err.message}`;
		} finally {
			exporting = false;
		}
	});

	return {
		async setSource(server) {
			const connection = {};

			if (characteristic) {
				characteristic.removeEventListener("characteristicvaluechanged", onValue);
			}
			clearInterval(steady);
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
			steady = setInterval(record, STEADY_MS);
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
