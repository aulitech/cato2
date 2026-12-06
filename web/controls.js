// SPDX-License-Identifier: MIT
//
// Control cards: a GUI for the board's shell commands (name, blink, imu,
// bonds, sleep). Each control runs the same command a user would
// type in the console and shows the board's own reply or error.

import { ask } from "./dialog.js";
import { parseBlink, parseBonds, parseBroken, parseControlKeys, parseHid, parseImu, parseImuRead, parseTap, ShellError } from "./shell.js";
import { CHANGED } from "./links.js";

const $ = (id) => document.getElementById(id);

const BLINK_STEPS = {
	"r": "#e5484d",
	"g": "#30a46c",
	"b": "#3e82f7",
	"y": "#f5d90a",
	"c": "#22c3d6",
	"m": "#d24bd0",
	"w": "#ffffff",
	"-": "transparent",
};

const ODR_OPTIONS = ["0", "12.5", "26", "52", "104", "208", "416", "833", "1660", "3330", "6660"];
const RANGE_OPTIONS = {
	accel: [["2", "±2 g"], ["4", "±4 g"], ["8", "±8 g"], ["16", "±16 g"]],
	gyro: [["125", "±125 dps"], ["250", "±250 dps"], ["500", "±500 dps"],
	       ["1000", "±1000 dps"], ["2000", "±2000 dps"]],
};
const MODE_OPTIONS = [["high", "High perf."], ["low", "Low power"]];

const HID_RATE_OPTIONS = [["10", "10 Hz"], ["25", "25 Hz"], ["50", "50 Hz"], ["100", "100 Hz"]];
const HID_REPORTS = [["mouse", "Mouse"], ["keyboard", "Keyboard"], ["accel", "Accelerometer"],
		     ["gyro", "Gyroscope"], ["orientation", "Orientation"], ["consumer", "Consumer control"]];

const LIVE_INTERVAL_MS = 400;

/**
 * @param shell   ShellRunner
 * @param onName  (string) => void, called when the board's name is known
 * @param controlKeyId  () => the first four bytes (hex) of this browser's
 *                Control key for the board connected, or null
 */
const BOND_NAME_MAX = 14; // as on the board

// Tapper (firmware 0.10.1): what each number of taps can do.
const TAP_KINDS = [["none", "Nothing"], ["click", "Mouse click"], ["key", "Key"], ["consumer", "Media control"]];
const TAP_BUTTONS = [["left", "Left button"], ["right", "Right button"], ["middle", "Middle button"]];
const TAP_CONTROLS = [
	["playpause", "Play/pause"], ["next", "Next track"], ["prev", "Previous track"], ["stop", "Stop"],
	["volup", "Volume up"], ["voldown", "Volume down"], ["mute", "Mute"],
	["home", "Home"], ["back", "Back"], ["menu", "Menu"], ["select", "Select"],
	["up", "Up"], ["down", "Down"], ["left", "Left"], ["right", "Right"],
	["chup", "Channel up"], ["chdown", "Channel down"], ["power", "Power"],
];
// The direction of a tap, as the IMU gives it: the axis it came along, and its sign.
const tapDirection = (dir) => `${dir[0] === "-" ? "−" : "+"}${dir.slice(1).toUpperCase()}`;
// MyCato asks the Cato to listen for taps this long while the tab shows, renewed before it ends.
const TAP_WATCH_S = 60;
const TAP_WATCH_RENEW_MS = 45000;

export function initControls({ shell, onName, onForward, onFactoryReset, onLive, controlKeyId = () => null }) {
	const cards = document.querySelectorAll("#controls .card:not([data-card='firmware'], [data-card='roles'], [data-card='mic'], [data-card='tv'], [data-card='help'])");
	let connected = false;
	let liveTimer = null;

	// ------------------------------------------------------------ helpers ---

	// The bond that is the TV (tv.js), if any. The board says which bonds are
	// connected, not which one this page uses, so a connected bond is taken
	// to be this device unless it is the TV, which has its own connection.
	let tvAddress = null;
	const isMe = (bond) => bond.connected && bond.address !== tvAddress;
	const isTv = (bond) => bond.address === tvAddress;

	/** A paired device, by its name; without one, by its address in Developer mode and its number otherwise. */
	const describeBond = (bond) => bond.name ||
		(document.body.classList.contains("developer") ? bond.address : `paired device ${bond.index}`);

	function message(card, text = "", isError = false) {
		const el = document.querySelector(`[data-card="${card}"] .message`);

		el.textContent = text;
		el.classList.toggle("error", isError);
	}

	// Controls inside .developer-only stay disabled without Developer mode
	// (Settings): what they show can be read, not changed.
	const developerMode = () => document.body.classList.contains("developer");

	function setEnabled(enabled) {
		for (const card of cards) {
			for (const el of card.querySelectorAll("button, input, select")) {
				el.disabled = !enabled || (!developerMode() && Boolean(el.closest(".developer-only")));
			}
		}
	}

	window.addEventListener("developer-mode", () => setEnabled(connected));

	/** Runs one card action, reporting the board's error message if it fails. */
	async function act(card, action, done = "") {
		message(card);
		try {
			await action();
			message(card, done);
			return true;
		} catch (err) {
			if (connected) {
				message(card, err.message, true);
			}
			return false;
		}
	}

	function fill(select, options) {
		for (const option of options) {
			const [value, label] = Array.isArray(option) ? option : [option, option];

			select.add(new Option(label, value));
		}
	}

	/** Quotes free text as one shell argument. */
	function quote(text) {
		if (/["\\]/.test(text)) {
			throw new Error('Quotes (") and backslashes (\\) are not supported');
		}
		return `"${text}"`;
	}

	// -------------------------------------------------------------- board ---

	async function loadName() {
		const [name] = await shell.run("name");

		$("name-input").value = name || "";
		onName(name || "");
	}

	$("name-apply").addEventListener("click", () => act("device", async () => {
		const name = $("name-input").value.trim();

		if (!name) {
			throw new Error("Enter a name");
		}
		await shell.run(`name ${quote(name)}`);
		await loadName();
	}, "Renamed. Other devices may show the old name for a while."));

	$("reboot").addEventListener("click", async () => {
		if (await ask("Restart the board?\n\nYou are disconnected for a moment; settings are kept.",
			      { action: "Restart" })) {
			act("device", () => shell.fire("reboot"));
		}
	});

	$("factory-reset").addEventListener("click", async () => {
		if (await ask("Reset the board to factory defaults?\n\nThis erases its name, blink, " +
			      "IMU and HID settings and all paired devices, then restarts it. The app " +
			      "forgets the board and does not reconnect.\n\nTo connect again, first " +
			      "remove (forget) the board in the Bluetooth settings of this and every " +
			      "other paired device.", { action: "Reset", danger: true })) {
			act("device", async () => {
				await shell.fire("factory_reset confirm");
				await onFactoryReset();
			});
		}
	});

	// -------------------------------------------------------------- blink ---

	function drawBlinkPreview() {
		const preview = $("blink-preview");

		preview.replaceChildren();
		for (const step of $("blink-pattern").value) {
			const dot = document.createElement("span");

			dot.style.setProperty("--swatch", BLINK_STEPS[step] ?? "transparent");
			dot.title = step in BLINK_STEPS ? step : `${step} (not a valid step)`;
			preview.append(dot);
		}
	}

	for (const [step, colour] of Object.entries(BLINK_STEPS)) {
		const button = document.createElement("button");
		const swatch = document.createElement("span");

		swatch.className = "swatch";
		swatch.style.setProperty("--swatch", colour);
		button.append(swatch);
		button.title = step === "-" ? "Off" : `Add ${step}`;
		button.setAttribute("aria-label", button.title);
		button.addEventListener("click", () => {
			const input = $("blink-pattern");

			if (input.value.length < input.maxLength) {
				input.value += step;
				drawBlinkPreview();
			}
		});
		$("blink-palette").append(button);
	}

	$("blink-backspace").addEventListener("click", () => {
		$("blink-pattern").value = $("blink-pattern").value.slice(0, -1);
		drawBlinkPreview();
	});
	$("blink-pattern").addEventListener("input", drawBlinkPreview);

	async function loadBlink() {
		const blink = parseBlink(await shell.run("blink"));

		$("blink-rate").value = blink.rate;
		$("blink-pattern").value = blink.pattern;
		drawBlinkPreview();
	}

	$("blink-apply").addEventListener("click", () => act("blink", async () => {
		try {
			await shell.run(`blink rate ${$("blink-rate").value || 0}`);
			await shell.run(`blink pattern ${quote($("blink-pattern").value)}`);
		} finally {
			await loadBlink().catch(() => {});
		}
	}, "Applied and saved."));

	// ---------------------------------------------------------------- imu ---

	for (const sensor of ["accel", "gyro"]) {
		fill($(`${sensor}-odr`), ODR_OPTIONS.map((odr) => [odr, odr === "0" ? "Off" : odr]));
		fill($(`${sensor}-range`), RANGE_OPTIONS[sensor]);
		fill($(`${sensor}-mode`), MODE_OPTIONS);

		for (const setting of ["odr", "range", "mode"]) {
			const select = $(`${sensor}-${setting}`);

			select.addEventListener("change", () => act("imu", async () => {
				try {
					await shell.run(`imu ${sensor} ${setting} ${select.value}`);
				} finally {
					await loadImu().catch(() => {});
				}
			}, "Applied. Save to keep it after a reset."));
		}
	}

	async function loadImu() {
		const imu = parseImu(await shell.run("imu"));

		for (const sensor of ["accel", "gyro"]) {
			$(`${sensor}-odr`).value = imu[sensor].odr;
			$(`${sensor}-range`).value = imu[sensor].range;
			$(`${sensor}-mode`).value = imu[sensor].mode;
		}
		$("imu-saved").textContent = imu.saved ? "Saved configuration" : "Default configuration";
	}

	async function readImu(quiet) {
		const reading = parseImuRead(await shell.run("imu read", { quiet }));

		["x", "y", "z"].forEach((axis, i) => {
			$(`accel-${axis}`).textContent = reading.accel[i].toFixed(2);
			$(`gyro-${axis}`).textContent = reading.gyro[i].toFixed(2);
		});
		$("imu-temp").textContent = reading.temp === null ? "–" : reading.temp.toFixed(1);
	}

	// Readings are live while the card is open: read again and again, kept out
	// of the console so that it stays readable.
	const imuCard = document.querySelector('[data-card="imu"]');
	let liveRunning = false;
	let livePaused = false; // by the button on the card
	let liveReported = false;

	function stopLive() {
		clearTimeout(liveTimer);
		liveTimer = null;
	}

	const liveWanted = () => connected && !livePaused && imuCard.classList.contains("open");

	async function liveTick() {
		liveTimer = null;
		if (liveRunning || !liveWanted()) {
			return;
		}
		liveRunning = true;
		try {
			await readImu(true);
		} catch {
			// A reading lost, to a busy link or a board on its way out: the
			// next one is tried all the same, while the card stays open.
		}
		liveRunning = false;
		if (liveWanted() && liveTimer === null) {
			liveTimer = setTimeout(liveTick, LIVE_INTERVAL_MS);
		}
	}

	function syncLive() {
		const live = liveWanted();
		const toggle = $("imu-live-toggle");

		toggle.textContent = livePaused ? "Play" : "Pause";
		toggle.title = livePaused ? "Read the sensor continuously" : "Stop reading the sensor";
		toggle.setAttribute("aria-pressed", String(!livePaused));
		$("imu-live-note").textContent = livePaused ? "Readings paused" : "";

		// The readings share the console's line to the board, and each one
		// would wipe what is being typed there: the console is told to hold off.
		if (live !== liveReported) {
			liveReported = live;
			onLive(live);
		}

		if (!liveWanted()) {
			stopLive();
		} else if (liveTimer === null && !liveRunning) {
			liveTick();
		}
	}

	$("imu-live-toggle").addEventListener("click", () => {
		livePaused = !livePaused;
		syncLive();
	});

	new MutationObserver(syncLive).observe(imuCard, { attributes: true, attributeFilter: ["class"] });

	$("imu-save").addEventListener("click", () => act("imu", async () => {
		await shell.run("imu save");
		await loadImu();
	}, "Saved; applied again at every boot."));

	$("imu-reset").addEventListener("click", async () => {
		if (await ask("Return the IMU to its default configuration?\n\nThe saved " +
			      "configuration is forgotten.", { action: "Reset", danger: true })) {
			act("imu", async () => {
				await shell.run("imu reset");
				await loadImu();
			}, "Reset to defaults.");
		}
	});

	$("reg-read").addEventListener("click", () => act("imu", async () => {
		const lines = await shell.run(
			`imu reg read ${$("reg-read-addr").value.trim()} ${$("reg-read-count").value || 1}`,
			{ timeout: 8000 });

		$("imu-reg-output").textContent = lines.join("\n");
	}));

	$("reg-write").addEventListener("click", () => act("imu", async () => {
		const addr = $("reg-write-addr").value.trim();

		await shell.run(`imu reg write ${addr} ${$("reg-write-value").value.trim()}`);
		$("imu-reg-output").textContent = (await shell.run(`imu reg read ${addr}`)).join("\n");
		await loadImu();
	}, "Written."));

	// -------------------------------------------------------------- bonds ---

	async function removeBond(bond) {
		const warning = isMe(bond)
			? "\n\nThis is the device you are connected with: removing it disconnects you, " +
			  "and you must also forget the board in this device's Bluetooth settings " +
			  "before pairing again."
			: "";

		if (!(await ask(`Remove ${describeBond(bond)}?${warning}`,
				{ action: "Remove", danger: true }))) {
			return;
		}
		act("bonds", async () => {
			if (isMe(bond)) {
				await shell.fire(`bonds remove ${bond.index}`);
			} else {
				await shell.run(`bonds remove ${bond.index}`);
				await loadBonds();
			}
		});
	}

	async function loadBonds() {
		const state = parseBonds(await shell.run("bonds"));

		// Bonds are numbered as listed: a changed list means changed numbers.
		if (state.bonds.map((bond) => bond.address).join() !==
		    knownBonds.map((bond) => bond.address).join()) {
			hidPeer = null;
		}
		knownBonds = state.bonds;
		const list = $("bonds-list");

		list.replaceChildren();
		for (const bond of state.bonds) {
			const row = list.insertRow();
			const remove = document.createElement("button");

			const name = document.createElement("input");
			const address = document.createElement("div");

			row.insertCell().textContent = bond.index;

			// A name for the device, kept on the board; its Bluetooth address
			// underneath, with Developer mode on (the class, see index.html).
			name.type = "text";
			name.maxLength = BOND_NAME_MAX;
			name.value = bond.name;
			name.placeholder = "Name this device";
			name.setAttribute("aria-label", `Name of paired device ${bond.index}`);
			name.addEventListener("change", () => act("bonds", async () => {
				try {
					await shell.run(`bonds name ${bond.index} ${name.value.trim()}`.trim());
				} finally {
					await loadBonds().catch(() => {});
				}
			}, "Saved."));
			address.className = "note mono developer-hidden";
			address.textContent = bond.address;
			row.insertCell().append(name, address);
			row.insertCell().textContent = isTv(bond) ? (bond.connected ? "TV, connected" : "TV")
				: isMe(bond) ? "this device" : "";
			remove.textContent = "Remove";
			remove.className = "small";
			remove.addEventListener("click", () => removeBond(bond));
			row.insertCell().append(remove);
		}
		if (!state.bonds.length) {
			list.insertRow().insertCell().textContent = "No paired devices.";
		}

		$("bonds-summary").textContent = `${state.used} of ${state.max} used`;
	}

	// ------------------------------------------------------ broken links ---

	// "12 s ago", "3 min ago", "2 h ago".
	function ago(seconds) {
		return seconds < 90 ? `${seconds} s ago`
			: seconds < 90 * 60 ? `${Math.round(seconds / 60)} min ago`
			: `${Math.round(seconds / 3600)} h ago`;
	}

	// Devices that keep trying to connect with a pairing the board no longer
	// has: shown only when there are any, and only by firmware that lists them.
	async function loadBroken() {
		let broken;

		try {
			broken = parseBroken(await shell.run("bonds broken", { quiet: true }));
		} catch (err) {
			if (err instanceof ShellError) {
				$("broken").hidden = true; // firmware before 0.9.3
				return;
			}
			throw err;
		}
		const list = $("broken-list");

		list.replaceChildren();
		for (const device of broken) {
			const row = list.insertRow();
			const name = document.createElement("div");
			const address = document.createElement("div");

			name.textContent = device.name || "A device that did not say its name";
			address.className = "note mono";
			address.textContent = device.address;
			row.insertCell().append(name, address);
			row.insertCell().textContent = `${device.tries} ${device.tries === 1 ? "try" : "tries"}, ` +
				`last ${ago(device.agoSeconds)}`;
		}
		$("broken-summary").textContent = broken.length ? String(broken.length) : "";
		$("broken").hidden = !broken.length;
	}

	$("broken-clear").addEventListener("click", () => act("bonds", async () => {
		await shell.run("bonds broken clear", { quiet: true });
		await loadBroken();
	}));

	// ------------------------------------------------------- MyCato keys ---

	async function removeKey(key) {
		const mine = key.id === controlKeyId();
		const warning = mine
			? "\n\nThat is this browser's key. MyCato stays connected for now; the next time it " +
			  "connects, it sets up a new key, with the blink check."
			: "\n\nThat browser sets up a new key the next time it connects, with the blink check.";

		if (!(await ask(`Remove the key of ${key.label || "a MyCato"}?${warning}`,
				{ action: "Remove", danger: true }))) {
			return;
		}
		act("bonds", async () => {
			await shell.run(`control keys remove ${key.index}`);
			await loadKeys();
		});
	}

	async function loadKeys() {
		let state;

		try {
			state = parseControlKeys(await shell.run("control keys", { quiet: true }));
		} catch (err) {
			if (err instanceof ShellError) {
				// Firmware without the Control channel.
				$("cc-keys").hidden = true;
				return;
			}
			throw err;
		}
		const list = $("cc-keys-list");

		$("cc-keys").hidden = false;
		list.replaceChildren();
		for (const key of state.keys) {
			const row = list.insertRow();
			const remove = document.createElement("button");

			row.insertCell().textContent = key.index;
			row.insertCell().textContent = key.label || "MyCato";
			row.insertCell().textContent = key.id === controlKeyId() ? "this browser" : "";
			remove.textContent = "Remove";
			remove.className = "small";
			remove.addEventListener("click", () => removeKey(key));
			row.insertCell().append(remove);
		}
		if (!state.keys.length) {
			list.insertRow().insertCell().textContent = "No MyCato keys.";
		}
		$("cc-keys-summary").textContent = `${state.used} of ${state.max} used`;
	}

	$("bonds-remove-all").addEventListener("click", async () => {
		if (await ask("Remove all paired devices, including this one?\n\nYou are " +
			      "disconnected, and each device must forget the board in its Bluetooth " +
			      "settings before pairing again.", { action: "Remove all", danger: true })) {
			act("bonds", () => shell.fire("bonds remove all"));
		}
	});

	// -------------------------------------------------------------- sleep ---

	$("sleep-motion").addEventListener("click", async () => {
		const mg = $("sleep-threshold").value || 125;

		if (await ask(`Put the board to sleep?\n\nIt wakes when it is moved (more than ${mg} mg) ` +
			      "or reset.", { action: "Sleep" })) {
			act("sleep", () => shell.fire(`sleep motion ${mg}`));
		}
	});

	$("sleep-off").addEventListener("click", async () => {
		if (await ask("Put the board into deep sleep?\n\nOnly its reset button wakes it.",
			      { action: "Sleep" })) {
			act("sleep", () => shell.fire("sleep off"));
		}
	});

	// ---------------------------------------------------------------- hid ---

	fill($("hid-rate"), HID_RATE_OPTIONS);

	$("hid-peer").addEventListener("change", () => act("hid", async () => {
		hidPeer = Number($("hid-peer").value);
		try {
			await shell.run(`hid peer ${hidPeer}`);
		} finally {
			await loadHid().catch(() => {});
		}
	}));

	const hidSwitches = {};
	let knownBonds = []; // as last listed, for the choice of device
	let hidPeer = null; // the number of the device the settings shown are for
	let airSupported = false; // firmware from before the air mouse has no such command

	for (const [report, label] of HID_REPORTS) {
		const wrapper = document.createElement("label");
		const box = document.createElement("input");

		box.type = "checkbox";
		box.disabled = true;
		box.addEventListener("change", () => act("hid", async () => {
			try {
				await shell.run(`hid ${box.checked ? "enable" : "disable"} ${report}`);
				// The air mouse has no switch of its own: it goes with the mouse.
				if (report === "mouse" && airSupported) {
					await shell.run(`hid air ${box.checked ? "on" : "off"}`);
				}
			} finally {
				await loadHid().catch(() => {});
			}
		}, "Applied and saved."));
		wrapper.append(box, ` ${label}`);
		$("hid-reports").append(wrapper);
		hidSwitches[report] = box;
	}

	const AIR_AXES = ["+x", "-x", "+y", "-y", "+z", "-z"]
		.map((axis) => [axis, `gyro ${axis[1].toUpperCase()}${axis[0] === "-" ? ", reversed" : ""}`]);

	fill($("air-axis-x"), AIR_AXES);
	fill($("air-axis-y"), AIR_AXES);
	// The Pointer tab: its settings are part of what "hid" reports.
	const airSetting = (id, command) => $(id).addEventListener("change", () => act("pointer", async () => {
		try {
			await shell.run(command());
		} finally {
			await loadHid().catch(() => {});
		}
	}, "Applied and saved."));

	const airSpeed = () => `hid air speed ${$("air-speed-x").value} ${$("air-speed-y").value}`;

	airSetting("air-speed-x", airSpeed);
	airSetting("air-speed-y", airSpeed);
	airSetting("air-accel", () => `hid air accel ${$("air-accel").value}`);
	airSetting("air-deadzone", () => `hid air deadzone ${$("air-deadzone").value}`);
	// Until fixed axes have been chosen once, start from the firmware's defaults.
	const manualAxes = () =>
		`hid air axes ${$("air-axis-x").value || "-z"} ${$("air-axis-y").value || "-x"}`;

	airSetting("air-mode", () => ($("air-mode").value === "auto" ? "hid air axes auto" : manualAxes()));
	airSetting("air-axis-x", manualAxes);
	airSetting("air-axis-y", manualAxes);

	// Mouse, keyboard and sensor settings are kept for each paired device. The
	// board is told which one the commands are about ("hid peer"); to begin
	// with that is this device, the one the app is connected from.
	async function readHid() {
		try {
			return parseHid(await shell.run("hid"));
		} catch (err) {
			// With several devices paired the board wants one chosen first.
			if (!(err instanceof ShellError) || !/hid peer/.test(err.message)) {
				throw err;
			}
			await shell.run(`hid peer ${(knownBonds.find(isMe) ||
						     knownBonds[0] || { index: 1 }).index}`);
			return parseHid(await shell.run("hid"));
		}
	}

	async function loadHid() {
		let hid = await readHid();

		if (hid.peer) {
			const mine = knownBonds.find(isMe);
			const wanted = hidPeer || (mine && mine.index);

			// Someone else may have chosen another device since.
			if (wanted && wanted !== hid.peer.index &&
			    knownBonds.some((bond) => bond.index === wanted)) {
				await shell.run(`hid peer ${wanted}`);
				hid = parseHid(await shell.run("hid"));
			}
			hidPeer = hid.peer.index;
		}

		const select = $("hid-peer");

		$("hid-peer-row").hidden = !hid.peer;
		select.replaceChildren(...(hid.peer ? knownBonds : []).map((bond) => new Option(
			`${bond.name || bond.address}${isTv(bond) ? " (TV)" : isMe(bond) ? " (this device)" : ""}`,
			bond.index)));
		if (hid.peer) {
			select.value = String(hid.peer.index);
		}

		const rate = String(hid.rate);

		airSupported = Boolean(hid.air);
		// Shown, and set, on the orientation viewer.
		onForward(hid.air ? hid.air.forward : null);
		$("hid-air").hidden = !hid.air;
		$("pointer-none").hidden = Boolean(hid.air);
		$("pointer-none").textContent = "This board's firmware has no pointer.";
		$("air-state").textContent = "";
		if (hid.air) {
			$("air-state").textContent = hid.air.on && hid.enabled.includes("mouse") ? "On" : "Off";
			$("air-speed-x").value = hid.air.speedX;
			$("air-speed-y").value = hid.air.speedY;
			$("air-accel").value = hid.air.accel;
			$("air-deadzone").value = hid.air.deadzone;
			$("air-mode").value = hid.air.auto ? "auto" : "manual";
			$("air-manual").hidden = hid.air.auto;
			if (!hid.air.auto) {
				$("air-axis-x").value = hid.air.axisX;
				$("air-axis-y").value = hid.air.axisY;
			}
		}

		for (const [report, box] of Object.entries(hidSwitches)) {
			box.checked = hid.enabled.includes(report);
		}
		if (![...$("hid-rate").options].some((option) => option.value === rate)) {
			$("hid-rate").add(new Option(`${rate} Hz`, rate));
		}
		$("hid-rate").value = rate;
		$("hid-hosts").textContent = hid.listening.length
			? `${hid.hosts} connected, in use`
			: "No computer is using it yet";
	}

	// When this computer is one of the board's HID hosts, what the board types
	// and clicks comes straight back to this page: a typed space or Enter
	// presses whichever button has focus, and a mouse click lands on the button
	// under the pointer. Left alone, that button would run its command again,
	// and again. So focus is taken off the button first, and clicks are ignored
	// while a command runs and for a moment after it.
	const HID_ECHO_MS = 500;
	let hidBusy = false;
	let hidQuietUntil = 0;

	const hidAction = (id, command) => $(id).addEventListener("click", async () => {
		if (hidBusy || performance.now() < hidQuietUntil) {
			return;
		}
		hidBusy = true;
		document.activeElement?.blur();
		try {
			await act("hid", () => shell.run(
				typeof command === "function" ? command() : command, { timeout: 10000 }));
		} finally {
			hidBusy = false;
			hidQuietUntil = performance.now() + HID_ECHO_MS;
		}
	});

	hidAction("hid-move", () => `hid mouse move ${$("hid-dx").value || 0} ${$("hid-dy").value || 0}`);
	hidAction("hid-click-left", "hid mouse click left");
	hidAction("hid-click-right", "hid mouse click right");
	hidAction("hid-scroll-up", "hid mouse scroll 3");
	hidAction("hid-scroll-down", "hid mouse scroll -3");
	hidAction("hid-key-send", () => {
		const key = $("hid-key").value.trim();

		if (!key || /\s/.test(key)) {
			throw new Error("Enter one key, such as enter or ctrl+c");
		}
		quote(key);
		return `hid key ${key}`;
	});
	hidAction("hid-type", () => {
		if (!$("hid-text").value) {
			throw new Error("Enter some text");
		}
		// Typing takes about 30 ms a character.
		return `hid type ${quote($("hid-text").value)}`;
	});

	$("hid-rate").addEventListener("change", () => act("hid", async () => {
		try {
			await shell.run(`hid rate ${$("hid-rate").value}`);
		} finally {
			await loadHid().catch(() => {});
		}
	}, "Applied and saved."));

	// ---------------------------------------------------------- lifecycle ---

	async function refresh() {
		await act("device", loadName);
		await act("blink", loadBlink);
		await act("imu", loadImu);
		await act("bonds", loadBonds);
		await act("bonds", loadBroken);
		await act("bonds", loadKeys);
		await act("hid", loadHid);
		await act("tapper", loadTapper);
		tapWatching();
	}

	$("refresh-all").addEventListener("click", refresh);

	// ----------------------------------------------------------- tapper ---

	let tapSupported = true;

	function tapActionControls(bond, taps, action) {
		const row = document.createElement("div");
		const label = Object.assign(document.createElement("label"), {
			textContent: `${taps} tap${taps > 1 ? "s" : ""}`, htmlFor: `tap-kind-${bond.index}-${taps}`,
		});
		const kind = document.createElement("select");
		const value = document.createElement("span");
		const send = (command) => act("tapper", async () => {
			try {
				await shell.run(command);
			} finally {
				await loadTapper().catch(() => {});
			}
		}, "Saved.");
		let input = null;

		row.className = "row tap-action";
		kind.id = `tap-kind-${bond.index}-${taps}`;
		kind.append(...TAP_KINDS.map(([v, text]) => new Option(text, v)));
		kind.value = action.kind;

		const valueFor = (chosen, current) => {
			if (chosen === "click" || chosen === "consumer") {
				const choice = document.createElement("select");
				const list = chosen === "click" ? TAP_BUTTONS : TAP_CONTROLS;

				choice.append(...list.map(([v, text]) => new Option(text, v)));
				choice.value = list.some(([v]) => v === current) ? current : list[0][0];
				choice.setAttribute("aria-label", `${label.textContent}: ${chosen === "click" ? "button" : "control"}`);
				return choice;
			}
			if (chosen === "key") {
				const text = Object.assign(document.createElement("input"), {
					type: "text", value: current, placeholder: "enter, space, a, ctrl+c", maxLength: 15,
				});

				text.setAttribute("aria-label", `${label.textContent}: key`);
				return text;
			}
			return null;
		};
		const showValue = (chosen, current) => {
			input = valueFor(chosen, current);
			value.replaceChildren(...(input ? [input] : []));
			input?.addEventListener("change", () => {
				const v = input.value.trim();

				if (v) {
					send(`tap set ${bond.index} ${taps} ${kind.value} ${v}`);
				}
			});
		};

		showValue(action.kind, action.value);
		kind.addEventListener("change", () => {
			showValue(kind.value, "");
			if (kind.value === "none") {
				send(`tap set ${bond.index} ${taps} none`);
			} else if (kind.value !== "key") {
				// A list: its first choice applies at once. A key waits to be typed.
				send(`tap set ${bond.index} ${taps} ${kind.value} ${input.value}`);
			} else {
				input.focus();
			}
		});
		row.append(label, kind, value);
		return row;
	}

	async function loadTapper() {
		let tap;

		try {
			tap = parseTap(await shell.run("tap", { quiet: true }));
		} catch (err) {
			if (err instanceof ShellError) {
				tapSupported = false;
				$("tap-settings").hidden = true;
				$("tap-none").hidden = false;
				$("tap-none").textContent = "This Cato's firmware has no Tapper. Upgrade it (Upgrade tab) to use this tab.";
				$("tap-last").textContent = "";
				return;
			}
			throw err;
		}
		tapSupported = true;
		$("tap-settings").hidden = false;
		$("tap-none").hidden = true;
		$("tap-last").textContent = tap.last
			? `Last: ${tap.last.count} tap${tap.last.count > 1 ? "s" : ""}, ` +
			  `${tap.last.directions.map(tapDirection).join(" ")}, ${tap.last.agoSeconds} s ago`
			: "No taps yet";
		if (document.activeElement !== $("tap-gap")) {
			$("tap-gap").value = tap.gapMs;
		}
		if (document.activeElement !== $("tap-threshold")) {
			$("tap-threshold").value = tap.threshold;
		}

		// Each paired device, by the name it has on the Connections tab.
		const names = new Map(parseBonds(await shell.run("bonds", { quiet: true })).bonds
			.map((bond) => [bond.address, bond.name]));
		const list = $("tap-devices");
		const focused = document.activeElement?.closest?.("#tap-devices") ? document.activeElement.id : null;

		list.replaceChildren(...tap.devices.map((bond) => {
			const box = document.createElement("div");
			const head = document.createElement("div");
			const on = Object.assign(document.createElement("input"), { type: "checkbox", checked: bond.on });
			const onLabel = document.createElement("label");
			const title = document.createElement("h3");

			box.className = "tap-device";
			head.className = "row";
			title.className = "card-subhead";
			title.textContent = names.get(bond.address) || bond.address;
			on.id = `tap-on-${bond.index}`;
			onLabel.htmlFor = on.id;
			onLabel.textContent = "Taps act for this device";
			on.addEventListener("change", () => act("tapper", async () => {
				try {
					await shell.run(`tap ${on.checked ? "on" : "off"} ${bond.index}`);
				} finally {
					await loadTapper().catch(() => {});
				}
			}, "Saved."));
			head.append(on, onLabel);
			box.append(title, head, ...bond.actions.map((action, i) => tapActionControls(bond, i + 1, action)));
			return box;
		}));
		if (!tap.devices.length) {
			list.replaceChildren(Object.assign(document.createElement("p"), {
				className: "note", textContent: "No paired devices yet: pair one (Connections tab) to give taps something to do.",
			}));
		}
		// Built afresh: the same control keeps the focus.
		if (focused) {
			$(focused)?.focus();
		}
		setEnabled(connected);
	}

	const tapSetting = (id, command, min, max) => $(id).addEventListener("change", () => act("tapper", async () => {
		const value = Math.round(Number($(id).value));

		if (!(value >= min && value <= max)) {
			throw new Error(`Give a number from ${min} to ${max}.`);
		}
		try {
			await shell.run(`${command} ${value}`);
		} finally {
			await loadTapper().catch(() => {});
		}
	}, "Saved."));

	tapSetting("tap-gap", "tap gap", 100, 1500);
	tapSetting("tap-threshold", "tap threshold", 1, 31);

	// While the tab shows, the Cato listens for taps, so that they can be tried.
	let tapWatch = null;

	function tapWatching() {
		const card = [...cards].find((el) => el.dataset.card === "tapper");
		const showing = connected && tapSupported && !document.hidden && Boolean(card?.offsetParent);

		if (showing && !tapWatch) {
			const renew = () => shell.run(`tap watch ${TAP_WATCH_S}`, { quiet: true }).catch(() => {});

			renew();
			tapWatch = setInterval(renew, TAP_WATCH_RENEW_MS);
		} else if (!showing && tapWatch) {
			clearInterval(tapWatch);
			tapWatch = null;
			if (connected) {
				shell.run("tap watch 0", { quiet: true }).catch(() => {});
			}
		}
	}

	window.addEventListener("tab-shown", tapWatching);
	document.addEventListener("visibilitychange", tapWatching);

	// --------------------------------------------- what the board says changed ---
	//
	// The board says which topics changed (links.CHANGED, firmware 0.9.4), on
	// its own and in one small frame at most a second. Each is read again
	// where it shows: now, if its tab is in view, or else when the tab is next
	// shown (or the window comes back). One read at a time each, and one more
	// if the board says so again meanwhile. Quietly: a card's message, such as
	// the "Saved." of a change made here, stays.

	const readers = [
		// The name also shows at the top: read wherever the tab is.
		{ topics: CHANGED.NAME, cards: ["device"], load: loadName, always: true },
		{ topics: CHANGED.BLINK, cards: ["blink"], load: loadBlink },
		{ topics: CHANGED.IMU, cards: ["imu"], load: loadImu },
		{ topics: CHANGED.BONDS | CHANGED.DEVICES, cards: ["bonds"], load: loadBonds },
		{ topics: CHANGED.BROKEN, cards: ["bonds"], load: loadBroken },
		{ topics: CHANGED.KEYS, cards: ["bonds"], load: loadKeys },
		{ topics: CHANGED.HID | CHANGED.BONDS | CHANGED.DEVICES, cards: ["hid", "pointer"], load: loadHid },
		{ topics: CHANGED.TAP | CHANGED.BONDS, cards: ["tapper"], load: loadTapper },
	].map((reader) => ({ ...reader, stale: false, running: null, again: false }));

	const inView = (reader) => !document.hidden && (reader.always ||
		reader.cards.some((card) => Boolean([...cards].find((el) => el.dataset.card === card)?.offsetParent)));

	function reread(reader) {
		if (!reader.stale || !connected || !inView(reader)) {
			return;
		}
		if (reader.running) {
			reader.again = true;
			return;
		}
		reader.stale = false;
		reader.running = reader.load().catch(() => {
			// Said by the next read, or the next action on the tab.
		}).finally(() => {
			reader.running = null;
			if (reader.again) {
				reader.again = false;
				reader.stale = true;
				reread(reader);
			}
		});
	}

	const rereadAll = () => readers.forEach(reread);

	window.addEventListener("tab-shown", rereadAll);
	document.addEventListener("visibilitychange", rereadAll);

	return {
		refresh,
		/** The board says these topics changed (a mask of links.CHANGED). */
		changed(mask) {
			for (const reader of readers) {
				if (mask & reader.topics) {
					reader.stale = true;
					reread(reader);
				}
			}
		},
		/** Sets the board axis that points at the screen, for the pointer. */
		async setForward(axis) {
			try {
				await shell.run(`hid air forward ${axis}`);
			} finally {
				await loadHid().catch(() => {});
			}
		},
		/** The bond that is the TV, by address, or null: see isMe(). */
		setTv(address) {
			if (address !== tvAddress) {
				tvAddress = address;
				if (connected) {
					act("bonds", loadBonds);
				}
			}
		},
		setConnected(value) {
			connected = value;
			setEnabled(value);
			syncLive();
			// Changes held back while busy (an upgrade), now read.
			rereadAll();
			tapWatching();
		},
	};
}
