// SPDX-License-Identifier: MIT
//
// The Cato settings tab: everything the Cato shown keeps, read with its own
// commands (none of which changes anything) and laid out in words, a heading
// for each part. Copy puts the same as plain text on the clipboard; Save
// writes it to a file.
//
// Read when the tab is shown, and again a second after the Cato last says
// something changed while it is in view (taps and gestures seen say so too).
// One read at a time, and one more if the Cato says so again meanwhile; the
// page is laid out again only if what it says changed. What each paired device has of its own (pointer,
// reports) is read with "hid peer" for each in turn, in the same turn as the
// other tabs that choose one (controls.js's eachPeer), which then chooses
// back the device the tabs were showing.

import { patternWords, showPattern } from "./colours.js";
import { GESTURES, TUNES, parseActs, parseGesture, tabOf, triggersOf, tuneTab } from "./gestures.js";
import { parseProfiles } from "./profiles.js";
import { parseBlink, parseBonds, parseControlKeys, parseHid, parseImu, parsePanel, parseTap } from "./shell.js";
import { CHANGED } from "./links.js";
import { brandName, parseBrands, parseRepeat, parseTv } from "./tv.js";
import { PAD_BUTTON_NAMES, padTriggerLabel, parsePad } from "./padbuttons.js";

const $ = (id) => document.getElementById(id);

const REPORTS = {
	mouse: "Mouse", keyboard: "Keyboard", accel: "Accelerometer", gyro: "Gyroscope",
	orientation: "Orientation", consumer: "Media keys", gamepad: "Game controller",
};
const STEPS = { names: "Names", quiet: "Quiet", fit: "Fit", screen: "Screen", pointer: "Pointer" };

// Each gesture trigger's name in words: "Head tilt, left".
const TRIGGERS = new Map(GESTURES.flatMap((gesture) => triggersOf(gesture).map(({ id, label }) =>
	[id, gesture.ways ? `${gesture.name}, ${label.toLowerCase()}` : gesture.name])));

const onOff = (on) => (on ? "On" : "Off");
// One of the Cato's axes, as the Pointer tab words them: "-y" is "Y, reversed".
const axis = (a) => (/^[+-][xyz]$/.test(a || "") ? `${a[1].toUpperCase()}${a[0] === "-" ? ", reversed" : ""}` : a);
const withUnit = (value, unit) => `${value}${unit.startsWith("°") ? "" : " "}${unit}`;
const list = (items) => (items.length ? items.join(", ") : "None");
const taps = (n) => `${n} tap${n === 1 ? "" : "s"}`;

/** A name the Cato keeps with anything but plain ASCII as %XX. */
function unescape(text) {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/** Saves text where the user chooses; false if they chose nowhere. */
async function saveText(text, name) {
	if (!window.showSaveFilePicker) {
		const link = document.createElement("a");

		link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
		link.download = name;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 10000);
		return true;
	}

	let handle;

	try {
		handle = await window.showSaveFilePicker({
			suggestedName: name,
			types: [{ description: "Text", accept: { "text/plain": [".txt"] } }],
		});
	} catch (err) {
		if (err.name === "AbortError") {
			return false;
		}
		throw err;
	}

	const writable = await handle.createWritable();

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
 * @param shell           the ShellRunner
 * @param eachPeer        controls.js: runs a task for each paired device, chosen in turn
 * @param describeAction  controls.js: an action in a few words
 * @param tvKept          tv.js: the app buttons, and the brand of a TV that has none of its own
 * @param version         MyCato's version, for the text copied or saved
 * @returns { setAvailable(connected, busy), changed(mask) }
 */
export function initSettings({ shell, eachPeer, describeAction, tvKept, version }) {
	const ui = {
		card: document.querySelector('[data-card="cato-settings"]'),
		body: $("cato-settings-body"),
		state: $("cato-settings-state"),
		copy: $("cato-settings-copy"),
		save: $("cato-settings-save"),
		message: $("cato-settings-message"),
	};
	let available = false;
	let generation = 0; // a new one for each Cato, or each loss of one: older reads are dropped
	let loading = null;
	let again = false;
	let shown = null; // { name, groups } as last laid out
	let shownText = ""; // the same, as JSON, to tell whether a read changed anything
	let changeTimer = null;

	const visible = () => !document.hidden && Boolean(ui.card?.offsetParent);
	const say = (text, error = false) => {
		ui.message.textContent = text;
		ui.message.classList.toggle("error", error);
	};
	const run = (command) => shell.run(command, { quiet: true, timeout: 5000 });

	// A part the firmware does not have, or could not say, is left out or
	// says so: the rest still shows.
	const missing = (err) => /not found|unknown|Unexpected|not understood/i.test(err?.message || "");

	async function part(title, read) {
		try {
			return { title, ...(await read()) };
		} catch (err) {
			return missing(err) ? null : { title, rows: [["Could not read", err.message]] };
		}
	}

	/** Every part, as [{ title, rows: [[label, value, pattern?]], devices?: [{ title, rows }] }]. */
	async function readAll() {
		const bonds = await run("bonds").then(parseBonds).catch(() => null);
		const deviceName = (index, address) => {
			const bond = bonds?.bonds.find((b) => b.index === index || b.address === address);

			return bond?.name || bond?.address || address || `Paired device ${index}`;
		};
		let name = "";
		let gestures = null; // read once, for the two parts that tell of them

		/** The Gestures tab's own, or the Movement tab's. */
		const gesturePart = async (tab) => {
			gestures ??= (async () => ({
				status: parseGesture(await run("gesture")),
				acts: await run("gesture acts").then(parseActs).catch(() => []),
			}))();

			const { status, acts } = await gestures;
			const tune = status.tune || {};

			return {
				rows: [
					...(tab === "gestures" ? [["Facing the screen", `Axis ${axis(status.forward)}`]] : []),
					...Object.entries(TUNES).filter(([id]) => id in tune && tuneTab(id) === tab)
						.map(([id, t]) => [t.label, withUnit(tune[id], t.unit)]),
				],
				devices: acts.map((d) => {
					const set = Object.entries(d.actions).filter(([trigger]) => tabOf(trigger) === tab);

					return {
						title: deviceName(d.index, d.address),
						rows: set.length
							? set.map(([trigger, action]) => [TRIGGERS.get(trigger) || trigger,
								`${describeAction(action)}${d.on.has(trigger) ? "" : " (off)"}`])
							: [["Actions", "None"]],
					};
				}),
			};
		};

		const groups = [
			await part("Cato", async () => {
				[name] = await run("name");
				const lines = await run("version");
				const firmware = lines.map((l) => /^firmware (\S+)/.exec(l)).find(Boolean);
				const build = lines.map((l) => /^build (\S+?):?(?:\s+(.*))?$/.exec(l)).find(Boolean);

				return {
					rows: [
						["Name", name],
						["Firmware", firmware ? firmware[1] : lines[0] || ""],
						...(build ? [["Build", `${build[1]}${build[2] ? ` (${build[2]})` : ""}`]] : []),
					],
				};
			}),
			await part("Who it is for", async () => {
				const lines = await run("start");
				const field = (key) => {
					const m = new RegExp(`^${key} "(.*)"$`).exec(lines.find((l) => l.startsWith(`${key} `)) || "");

					return m ? unescape(m[1]) : "";
				};
				const done = /^done:\s*(.*)$/.exec(lines.find((l) => l.startsWith("done")) || "");
				const steps = done && done[1].trim() !== "none" ? done[1].trim().split(/\s+/) : [];

				return {
					rows: [
						["Worn by", field("user") || "Not given"],
						["Helped by", field("helper") || "Not given"],
						["Tune steps done", list(steps.map((s) => STEPS[s] || s))],
					],
				};
			}),
			await part("Light", async () => {
				const { pattern } = parseBlink(await run("blink"));

				return { rows: [["Pattern", patternWords(pattern).replace(/^\w/, (c) => c.toUpperCase()), pattern]] };
			}),
			await part("Paired devices", async () => {
				if (!bonds) {
					throw new Error("The Cato did not list them");
				}
				return {
					rows: [
						...bonds.bonds.map((b) => [`${b.index}`, `${b.name || b.address}${b.connected ? " (connected)" : ""}`]),
						["Used", `${bonds.used} of ${bonds.max}`],
					],
				};
			}),
			await part("Pointer and reports, for each paired device", async () => {
				const results = await eachPeer(async () => parseHid(await run("hid")));
				const devices = results.map(({ bond, value: hid }) => {
					const pointer = hid.pointer;
					const rows = [];

					if (hid.peer) {
						rows.push(["Settings", hid.peer.own ? "Its own" : "The defaults"]);
					}
					if (pointer) {
						rows.push(
							["Pointer", onOff(pointer.on)],
							["Speed", `${pointer.speedX} across, ${pointer.speedY} up and down`],
							["Acceleration", `${pointer.accel}°/s`],
							["Dead zone", `${pointer.deadzone}°/s`],
							...(pointer.smooth === undefined ? [] : [["Smoothing", pointer.smooth ? `${pointer.smooth} of 10` : "Off"]]),
							["Axes", pointer.auto ? "Automatic" : `${axis(pointer.axisX)} across; ${axis(pointer.axisY)} up and down`],
							["Facing the screen", `Axis ${axis(pointer.forward)}`],
						);
						if (pointer.joystick) {
							const joy = pointer.joystick;

							rows.push(
								["Moves by", joy.on ? "Joystick (tilt)" : "Turning"],
								["Joystick", `Dead zone ${joy.deadzone}°, speed ${joy.speed} counts/s per °, ` +
									`acceleration ${joy.accel ? `${joy.accel}°` : "off"}, full stick at ${joy.range}°`],
							);
						}
						if (pointer.floor !== undefined) {
							rows.push(["Slowest and fastest", `${pointer.floor} and ${pointer.ceiling} counts/s`]);
						}
						if (pointer.syncedWith?.length) {
							rows.push(["Kept the same as", list(pointer.syncedWith.map((i) => deviceName(i)))]);
						}
					}
					rows.push(
						["Reports", list(hid.enabled.map((r) => REPORTS[r] || r))],
						["Sensor rate", `${hid.rate} Hz`],
					);
					return { title: bond ? deviceName(bond.index, bond.address) : "No paired device", rows };
				});

				return { rows: [], devices };
			}),
			await part("Mouse buttons", async () => {
				const panel = parsePanel(await run("tap panel"));

				return {
					rows: [
						["Wait before a click", `${panel.guardMs} ms`],
						["Still for", `${panel.idleMs} ms`],
						["Focus", onOff(panel.focus)],
						["Hand", panel.leftHanded ? "Left" : "Right"],
					],
				};
			}),
			await part("Taps", async () => {
				const tap = parseTap(await run("tap"));

				return {
					rows: [
						["Time between taps", `${tap.gapMs} ms`],
						["How hard", `${tap.threshold}`],
					],
					devices: tap.devices.map((d) => ({
						title: deviceName(d.index, d.address),
						rows: [
							["Taps", onOff(d.on)],
							...d.actions.map((action, i) => [taps(i + 1), describeAction(action)]),
						],
					})),
				};
			}),
			await part("Gestures", () => gesturePart("gestures")),
			await part("Movement", () => gesturePart("movement")),
			// Firmware 0.21.1 and later: left out before.
			await part("Game controller buttons", async () => ({
				rows: [],
				devices: parsePad(await run("pad")).map((d) => ({
					title: `${deviceName(d.index, d.address)}${d.standard ? " (standard)" : ""}`,
					rows: d.buttons.map((trigger, i) => [`${i + 1} ${PAD_BUTTON_NAMES[i]}`, padTriggerLabel(trigger)]),
				})),
			})),
			await part("Motion sensor", async () => {
				const imu = parseImu(await run("imu"));
				const mode = (m) => (m === "low" ? "low power" : "high performance");

				return {
					rows: [
						["Accelerometer", `${imu.accel.odr} Hz, ±${imu.accel.range} g, ${mode(imu.accel.mode)}`],
						["Gyroscope", `${imu.gyro.odr} Hz, ±${imu.gyro.range}°/s, ${mode(imu.gyro.mode)}`],
						["Saved", imu.saved ? "Yes" : "No (the defaults at start-up)"],
					],
				};
			}),
			await part("Microphone", async () => {
				const gain = /^gain\s+(\S+ dB)/.exec((await run("mic")).find((l) => l.startsWith("gain")) || "");

				if (!gain) {
					throw new Error("Unexpected reply to mic");
				}
				return { rows: [["Gain", gain[1]]] };
			}),
			await part("TV", async () => {
				const { tv, brands } = parseTv(await run("tv"));
				const kept = await tvKept();
				// Each paired device has its own (firmware 0.28.1); before that, one for the Cato.
				const brand = brands?.tv ? brandName(brands.tv) : tv || !brands ? kept?.brand : "";
				const others = brands ? parseBrands(await run("tv brand")).filter(({ address }) => address !== tv?.address) : [];

				// Firmware 0.33.3 and later: left out before.
				const speeds = Object.entries(await run("repeat").then(parseRepeat).catch(() => ({})));

				return {
					rows: [
						["Chosen TV", tv ? tv.name || tv.address : "None"],
						...(brand ? [["Brand", brand]] : []),
						...(kept ? [["App buttons", list(kept.apps)]] : []),
						...(speeds.length ? [["Repeat speed", speeds.map(([name, { from, to, after }]) =>
							`${name} ${from} to ${to} a second in ${after} s`).join(", ")]] : []),
					],
					devices: others.map((other) => ({
						title: deviceName(other.index, other.address), rows: [["Brand", brandName(other.brand)]],
					})),
				};
			}),
			// Firmware 0.29.1 and later: left out before.
			await part("Profiles", async () => {
				const profiles = parseProfiles(await run("profile"));

				return {
					rows: [
						["In use", profiles.profiles.find(({ number }) => number === profiles.inUse)?.name ?? "All devices"],
						...profiles.profiles.map(({ name, devices }) =>
							[name, devices.map((address) => deviceName(null, address)).join(", ") || "No devices"]),
					],
				};
			}),
			await part("Browsers set up with MyCato", async () => {
				const keys = parseControlKeys(await run("control keys"));

				return {
					rows: [
						...keys.keys.map((k) => [`${k.index}`, k.label || k.id]),
						["Used", `${keys.used} of ${keys.max}`],
					],
				};
			}),
		].filter(Boolean);

		return { name, groups };
	}

	// ----------------------------------------------------------- showing ---

	function rowsList(rows) {
		const dl = document.createElement("dl");

		for (const [label, value, pattern] of rows) {
			const dt = document.createElement("dt");
			const dd = document.createElement("dd");

			dt.textContent = label;
			if (pattern) {
				const bars = document.createElement("span");

				bars.className = "pattern";
				showPattern(bars, pattern);
				dd.append(bars, " ");
			}
			dd.append(value);
			dl.append(dt, dd);
		}
		return dl;
	}

	function draw() {
		ui.body.replaceChildren();
		for (const group of shown?.groups || []) {
			const section = document.createElement("section");
			const h3 = document.createElement("h3");

			section.className = "settings-group";
			h3.textContent = group.title;
			section.append(h3);
			if (group.rows.length) {
				section.append(rowsList(group.rows));
			}
			for (const device of group.devices || []) {
				const h4 = document.createElement("h4");

				h4.textContent = device.title;
				section.append(h4, rowsList(device.rows));
			}
			ui.body.append(section);
		}
		ui.copy.disabled = !shown;
		ui.save.disabled = !shown;
	}

	/** The same as shown, as plain text. */
	function asText() {
		const stamp = new Date().toLocaleString();
		const width = (rows) => Math.max(0, ...rows.map(([label]) => label.length));
		const lines = [`${shown.name || "Cato"} settings, ${stamp}`, `Read by MyCato ${version}`];
		const rows = (list, indent) => {
			const w = width(list);

			for (const [label, value] of list) {
				lines.push(`${indent}${`${label}:`.padEnd(w + 2)}${value}`);
			}
		};

		for (const group of shown.groups) {
			lines.push("", group.title.toUpperCase());
			rows(group.rows, "  ");
			for (const device of group.devices || []) {
				lines.push(`  ${device.title}`);
				rows(device.rows, "    ");
			}
		}
		return lines.join("\n") + "\n";
	}

	// ----------------------------------------------------------- reading ---

	function load() {
		if (!available || !visible()) {
			return;
		}
		if (loading) {
			again = true;
			return;
		}
		const mine = generation;

		ui.state.textContent = shown ? "Reading again…" : "Reading…";
		loading = readAll().then((read) => {
			if (mine === generation) {
				const text = JSON.stringify(read);

				if (text !== shownText) {
					shown = read;
					shownText = text;
					draw();
				}
				say("");
			}
		}).catch((err) => {
			if (mine === generation) {
				say(`Could not read the settings: ${err.message}`, true);
			}
		}).finally(() => {
			loading = null;
			if (mine === generation) {
				ui.state.textContent = "";
			}
			if (again) {
				again = false;
				load();
			}
		});
	}

	window.addEventListener("tab-shown", ({ detail }) => {
		if (detail === "cato-settings") {
			load();
		}
	});
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden && !shown) {
			load();
		}
	});

	ui.copy.addEventListener("click", async () => {
		if (!shown) {
			return;
		}
		try {
			await navigator.clipboard.writeText(asText());
			say("Copied.");
		} catch (err) {
			say(`Could not copy: ${err.message}`, true);
		}
	});

	ui.save.addEventListener("click", async () => {
		if (!shown) {
			return;
		}
		const day = new Date().toISOString().slice(0, 10);
		const file = `${(shown.name || "Cato").replace(/[\\/:*?"<>|]+/g, " ").trim()} settings ${day}.txt`;

		try {
			await saveText(asText(), file);
			say("");
		} catch (err) {
			say(`Could not save: ${err.message}`, true);
		}
	});

	draw();

	return {
		/** The Cato says these topics changed (a mask of links.CHANGED): read again if in view. */
		changed(mask) {
			if (!(mask & ~CHANGED.BROKEN) || !available || !visible()) {
				return;
			}
			clearTimeout(changeTimer);
			changeTimer = setTimeout(load, 1000);
		},
		/** Whether the link may be used: connected, and not busy with an upgrade. */
		setAvailable(connected, busy) {
			const was = available;

			available = connected && !busy;
			if (!connected) {
				// Another Cato, or none: nothing read from the last one stays.
				generation++;
				again = false;
				clearTimeout(changeTimer);
				shown = null;
				shownText = "";
				draw();
				say("");
				ui.state.textContent = "";
			}
			if (available && !was) {
				load();
			}
		},
	};
}
