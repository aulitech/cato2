// SPDX-License-Identifier: MIT
//
// The Cato's console (the shell) and MCUmgr (upgrades, files), over the best
// way there is to reach it: its USB console (the shell only), then the HID
// control channel through the computer's own connection to it, then a Web
// Bluetooth connection of the page's own (console: Nordic UART Service;
// MCUmgr: SMP). See links.js and linksChanged().

import { initControls } from "./controls.js";
import { initFiles } from "./files.js";
import { initOrientation, ORIENTATION_SERVICE, ORIENTATION_VALUE } from "./orientation.js";
import { initBattery } from "./battery.js";
import { initFace } from "./face.js";
import { ShellError, ShellRunner } from "./shell.js";
import * as smp from "./smp.js";
import * as usb from "./usb.js";
import * as links from "./links.js";
import * as keystore from "./keystore.js";
import { initLayout } from "./layout.js";
import { initRoles } from "./roles.js";
import { initMenu } from "./menu.js";
import { AUDIO_SERVICE, initMic } from "./mic.js";
import { initTv } from "./tv.js";
import { initHistory } from "./history.js";
import { initAccount } from "./account.js";
import { initReport } from "./report.js";
import { ask } from "./dialog.js";

// The page's own errors and warnings, the last PAGE_LOG_MAX of them, for the
// console log a report (Help tab) can include.
const PAGE_LOG_MAX = 500;
const pageLog = [];

function keepPageLog(kind, parts) {
	const text = parts.map((part) => {
		if (part instanceof Error) {
			return part.stack || part.message;
		}
		if (typeof part === "string") {
			return part;
		}
		try {
			return JSON.stringify(part);
		} catch {
			return String(part);
		}
	}).join(" ");

	pageLog.push(`${new Date().toISOString()} ${kind}: ${text}`);
	if (pageLog.length > PAGE_LOG_MAX) {
		pageLog.shift();
	}
}

for (const kind of ["error", "warn"]) {
	const original = console[kind].bind(console);

	console[kind] = (...parts) => {
		keepPageLog(kind, parts);
		original(...parts);
	};
}
window.addEventListener("error", (event) =>
	keepPageLog("uncaught", [`${event.message}${event.filename ? ` (${event.filename}:${event.lineno})` : ""}`]));
window.addEventListener("unhandledrejection", (event) => keepPageLog("unhandled", [event.reason]));

const NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"; // browser -> board
const NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"; // board -> browser
const SMP_SERVICE = "8d53dc1d-1db7-4cd3-868b-8a527460aa84";
const SMP_CHAR = "da2e7828-fbce-4e01-ae9e-261174997c48";

// Writes start at the size that fits a 247-byte ATT MTU, which every desktop
// browser's link has. Before a transfer the link is tried at the largest size
// the board takes (its MTU is 498), see tuneLink(). A write the browser
// refuses is taken to be larger than the link's MTU, and the next size down
// is used from then on.
const WRITE_SIZES = [495, 244, 20];
const LARGE_WRITE = WRITE_SIZES[1];
const SMALL_WRITE = WRITE_SIZES[2];
const PROBE_TIMEOUT_MS = 3000;
const MAX_DEPTH = 5; // upload requests in flight at once; the board has a buffer more than this

const SMP_TIMEOUT_MS = 10000;
const REBOOT_TIMEOUT_MS = 120000;

const $ = (id) => document.getElementById(id);

// Web Bluetooth is missing in Safari, Firefox and every browser on iOS.
const BLUETOOTH = Boolean(navigator.bluetooth);
// Upgrade over USB is offered for a board already in USB mode (its drive,
// usb.DRIVE_NAMES, in the file system, or its port, seen by checkUsbMode()),
// and for one connected by its USB console, which is told to get there.
const usbOffered = () => Boolean(state.usbMode) || Boolean(state.usb);

const ui = {
	unsupported: $("unsupported"),
	connect: $("connect"),
	status: $("status"),
	deviceName: $("device-name"),
	terminal: $("terminal"),
	clear: $("clear"),
	slots: $("slots"),
	refresh: $("refresh"),
	file: $("file"),
	fileInfo: $("file-info"),
	upload: $("upload"),
	firmwareBadge: $("firmware-badge"),
	firmwareStatus: $("firmware-status"),
	firmwareLatest: $("firmware-latest"),
	upgradeBle: $("upgrade-ble"),
	upgradeUsb: $("upgrade-usb"),
	revertUsb: $("revert-usb"),
	usbPanel: $("usb-panel"),
	usbChoices: $("usb-choices"),
	usbDrive: $("usb-drive"),
	usbManual: $("usb-manual"),
	usbDownload: $("usb-download"),
	usbFindLegacy: $("usb-find-legacy"),
	usbFind: $("usb-find"),
	usbResult: $("usb-result"),
	usbGuide: $("usb-guide"),
	legacyGuide: $("legacy-guide"),
	legacyOrder: $("legacy-order"),
	legacyFind: $("legacy-find"),
	legacyNote: $("legacy-guide-note"),
	firmwareAdvanced: $("firmware-advanced"),
	upgradeProgress: $("upgrade-progress"),
	progress: $("progress"),
	progressText: $("progress-text"),
	log: $("log"),
};

let softwareOpen = false; // the Upgrade tab was showing at the last look, see checkUsbMode()

// A legacy Cato being got onto USB (renderLegacyGuide). It is kept from when
// the Cato is first seen over Bluetooth, through the double-click that takes
// it off Bluetooth, until it is upgraded, a board with this firmware is
// connected, or the user disconnects it.
const legacyGuide = {
	name: null, // the Cato's name; null: no guide
	onUsb: false, // its own drive (AULI_CATO) is plugged in: not double-clicked
	sawOnUsb: false, // it was, so the drive going means the double-click worked
	note: null, // what the last press of Find the Cato's drive came to: [text, isError]
	picking: false, // the browser's chooser is open
};
let legacyDriveCheck = 0; // the latest look for its drive: one overtaken by a later look, or a pick, is dropped

const state = {
	device: null,
	nusRx: null,
	smpChar: null,
	writeSize: LARGE_WRITE,
	packetSize: LARGE_WRITE, // the largest SMP packet a transfer sends
	tuning: null, // tuneLink() under way or done, for this connection
	depth: 1, // upload requests the board takes at once, see uploadImage()
	flight: new Map(), // those sent and not yet answered, by sequence number
	seq: 0,
	pending: null, // { seq, resolve, reject, timer }
	firmware: null, // a file chosen under Advanced
	// The build the Upgrade tab installs: { info, firmware, base, download,
	// chosen }. The published one (loadLatest()) unless another was chosen on
	// the History tab, which gives chosen: { label } (see chooseBuild()).
	latest: null,
	published: null, // the published build, to go back to
	build: null, // { name, features } of the connected board's firmware, from "version"

	latestFailed: false,
	images: [], // what the board last reported
	legacy: [], // the names of the legacy Catos this page knows are connected
	// A board in USB mode is plugged in, noticed by itself: { drive } with
	// the name of its drive if the page may write to it, else { drive: null }.
	usbMode: null,
	legacyPicked: null, // the name of a legacy Cato picked with Connect
	legacyLink: false, // the Bluetooth link to that Cato is open
	busy: false, // an upgrade is running
	expectDisconnect: false, // a Bluetooth upgrade is resetting the board
	userDisconnect: false, // the user pressed Disconnect
	reconnect: null, // the token of the reconnection under way
	consoleLocked: false, // typing in the console is off (IMU card live)
	slot: null, // where in flash the connected board's firmware runs from, once known
	firmwareVersion: null, // [major, minor, patch] of the connected board's, from "version"
	usb: null, // links.UsbConsole: the board's console on USB
	cc: null, // links.ControlLink: the board's Control identity, MyCato's own way
	hid: null, // links.HidControl: the board through the computer's connection to it
	bleOrientation: null, // the orientation characteristic, over Bluetooth
	boardName: null, // the connected board's, by whichever link
	autoLink: false, // take up the board's USB and HID links by themselves (Connect pressed, not Disconnect)
	linkWait: false, // the board's USB or HID link went by itself, and it is waited for
};

// A build made for one flash layout cannot be installed over Bluetooth on a
// board that has another: that replaces the firmware only, and it would be
// put where it was not built to run. The USB upgrade replaces the bootloader
// too, and moves a board on to the layout of the file it writes. A board's
// layout is known by where its firmware runs from, which "version" says;
// firmware from before it did has the layout that kept the SoftDevice.
const LEGACY_SLOT = 0x33000;

/** Whether a firmware file is for the flash layout the connected board has. */
function fitsBoard(firmware) {
	return !firmware || firmware.loadAddress === null || state.slot === null ||
		firmware.loadAddress === state.slot;
}

/** The published build is for the layout this board has since moved on from. */
function boardIsAhead() {
	return Boolean(state.latest) && !fitsBoard(state.latest.firmware) &&
		state.latest.firmware.loadAddress === LEGACY_SLOT;
}

/** The image the connected board runs, once its image list has been read. */
function runningImage() {
	return smpLinked() ? state.images.find((image) => image.slot === 0) ?? null : null;
}

/** The connected board already runs the published build. */
function boardUpToDate() {
	const running = runningImage();
	const latest = state.latest?.firmware;

	return Boolean(running?.hash && latest?.hash) && smp.toHex(running.hash) === smp.toHex(latest.hash);
}

/** How the build the Upgrade tab installs is called in what it says. */
function buildCalled() {
	return state.latest?.chosen ? `the chosen build (${state.latest.chosen.label})` : "the latest firmware";
}

/**
 * Why the published build cannot go to the board over Bluetooth now, or ""
 * when it can: a board with this firmware connected, its images read, and a
 * build for its flash layout that it does not already run.
 */
function bleUpgradeBlocker() {
	if (!smpLinked()) {
		return linked()
			? "Over USB the console is all there is: upgrade over USB, or connect by Bluetooth."
			: "Connect to a board with this firmware first.";
	}
	if (!state.latest) {
		return state.latestFailed ? "The latest firmware could not be downloaded." : "Checking for the latest firmware…";
	}
	if (!runningImage()) {
		return "Reading the board's firmware…";
	}
	if (boardIsAhead()) {
		return `The board's flash layout is newer than ${buildCalled()}'s.`;
	}
	if (!fitsBoard(state.latest.firmware)) {
		return `${buildCalled()} changes the flash layout: it cannot go over Bluetooth.`
			.replace(/^t/, "T");
	}
	if (boardUpToDate()) {
		return state.latest.chosen ? "The board already runs the chosen build." : "The board has the latest firmware.";
	}
	return "";
}

async function readSlot() {
	let slot = LEGACY_SLOT;

	try {
		const lines = await shell.run("version", { quiet: true });
		const match = lines.map((line) => /^image slot at 0x([0-9a-f]+)$/i.exec(line)).find(Boolean);
		// Which catalog build: firmware from before the catalog says nothing,
		// and was the standard build.
		const build = lines.map((line) => /^build (\S+):(.*)$/.exec(line)).find(Boolean);
		const version = lines.map((line) => /^firmware (\d+)\.(\d+)\.(\d+)/.exec(line)).find(Boolean);

		state.firmwareVersion = version ? version.slice(1, 4).map(Number) : null;

		if (match) {
			slot = parseInt(match[1], 16);
		}
		state.build = build
			? { name: build[1], features: build[2].trim() === "none" ? [] : build[2].trim().split(/\s+/) }
			: { name: "standard", features: ["mic", "tv"], assumed: true };
		historyTab.setBoard(state.build, runningImage()?.version ?? null);
	} catch (err) {
		if (!(err instanceof ShellError)) {
			// No answer: not known, and nothing is held back on a guess.
			return;
		}
		// Firmware from before the command existed.
	}
	state.slot = slot;
	showFirmwareStatus();
	updateControls();
	offerHid();
}

const assembler = new smp.PacketAssembler();
const decoder = new TextDecoder();
const encoder = new TextEncoder();

// ------------------------------------------------------------- Terminal ----

const term = new Terminal({
	convertEol: false,
	cursorBlink: true,
	fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
	fontSize: 13,
	scrollback: 5000,
	theme: { background: "#0a0a0a", foreground: "#f2f2f2", cursor: "#22c55e" },
});
const fit = new FitAddon.FitAddon();

term.loadAddon(fit);
term.open(ui.terminal);
fit.fit();
new ResizeObserver(() => fit.fit()).observe(ui.terminal);

// Typed in the console, here or in its popped-out window.
function sendInput(data) {
	if (linked() && !state.consoleLocked) {
		sendConsole(encoder.encode(data)).catch(() => {});
	}
}

term.onData(sendInput);

// Cards and the console drawer; told of all output for the popped-out console.
const layout = initLayout({ term, sendInput });

// Settings, the User guide, About and Privacy, behind the menu in the top row.
initMenu({
	term,
	refit: () => fit.fit(),
	about: () => {
		const info = state.latest && state.latest.info;
		const running = runningImage();
		const built = info ? new Date(info.built) : null;
		const can = (yes) => (yes ? "yes" : "not in this browser");

		return [
			["MyCato", `version ${self.MYCATO_VERSION}`],
			["Board", linked()
				? `${state.boardName || "Unnamed"}, firmware ${running ? running.version
					: state.firmwareVersion ? state.firmwareVersion.join(".") : "unknown"}`
				: "Not connected"],
			["Connected by", linked() ? linkKinds().join(", ") : "–"],
			["Latest firmware", info
				? `${info.version} (${String(info.commit).slice(0, 7)})` +
				  (built && !Number.isNaN(built.getTime())
					? `, built ${built.toLocaleDateString(undefined, { dateStyle: "medium" })}`
					: "")
				: "Not known"],
			["Bluetooth", can(BLUETOOTH)],
			["Upgrade over USB", can(usb.DRIVE_SUPPORTED)],
		];
	},
});

// Which tabs the role chosen in Settings shows, and which it may change.
initRoles();

function consoleWrite(data) {
	term.write(data);
	layout.output(data);
}

// The control cards run shell commands over the same stream as the console.
const shell = new ShellRunner({
	send: (text) => sendConsole(encoder.encode(text)),
	display: consoleWrite,
});

const battery = initBattery();
const face = initFace();
const orientation = initOrientation({
	setForward: (axis) => controls.setForward(axis),
});
const controls = initControls({
	shell,
	onForward: (axis) => orientation.showForward(axis),
	onFactoryReset: forgetDevice,
	// The IMU card's live readings use the console's line to the board.
	onLive: (live) => {
		state.consoleLocked = live;
		term.options.disableStdin = live;
		term.options.cursorBlink = !live;
		$("console-locked").hidden = !live;
	},
	onName: (name) => {
		if (name) {
			ui.deviceName.textContent = name;
		}
	},
});

/**
 * Runs a task that needs the link to itself, as a firmware upgrade does: the
 * two never run together, and the controls are off meanwhile.
 */
async function exclusive(task) {
	if (state.busy) {
		throw new Error("Something else is using the connection: wait for it to finish.");
	}
	state.busy = true;
	updateControls();
	try {
		return await task();
	} finally {
		state.busy = false;
		updateControls();
		busyEnded();
	}
}

const files = initFiles({ shell, exclusive, pipeline });
const mic = initMic({ shell, enqueue });
// The firmware catalog is the repository's releases (.github/workflows/
// firmware.yml), whose files the catalog workflow mirrors onto the "firmware"
// branch: a release download cannot be read by a page on another site, the
// branch can. There, firmware.json describes the newest stable standard
// build, "the latest firmware"; the History tab (history.js) offers the rest.
const REPO = "aulitech/cato2";
const FIRMWARE_DIR = `https://raw.githubusercontent.com/${REPO}/firmware/`;
// Where firmware.json from before the catalog came from.
const RELEASE_DIR = `https://github.com/${REPO}/releases/download/firmware-latest/`;

const tv = initTv({ shell, onTv: (address) => controls.setTv(address) });
// ------------------------------------------------------- Help: reports ---

/** The board's console as the page shows it, the upgrade log and the page's own log. */
function consoleText() {
	const lines = [];
	const buffer = term.buffer.active;

	for (let i = 0; i < buffer.length; i++) {
		lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
	}
	while (lines.length && !lines.at(-1)) {
		lines.pop();
	}
	const upgradeLog = [...ui.log.children].map((line) => line.textContent);

	return [
		`MyCato ${self.MYCATO_VERSION}, ${new Date().toISOString()}`,
		"",
		"== Board console ==",
		...(lines.length ? lines : ["(empty)"]),
		"",
		"== Upgrade log ==",
		...(upgradeLog.length ? upgradeLog : ["(empty)"]),
		"",
		"== Page errors and warnings ==",
		...(pageLog.length ? pageLog : ["(none)"]),
	].join("\n");
}

// Board commands whose answers describe its configuration.
const DIAGNOSTIC_COMMANDS = ["version", "name", "bonds", "hid", "imu", "blink", "mic", "tv"];

/** What MyCato, this browser and the connected board are and say, for a report. */
async function gatherDiagnostics() {
	const agent = navigator.userAgentData;
	let high = {};

	try {
		high = agent ? await agent.getHighEntropyValues(["platformVersion", "architecture", "model", "fullVersionList"]) : {};
	} catch {
		// low-entropy values only
	}
	const brands = high.fullVersionList || agent?.brands || [];
	const brand = brands.find((entry) => !/not.?a.?brand|chromium/i.test(entry.brand)) ||
		brands.find((entry) => /chromium/i.test(entry.brand));
	const browser = brand ? `${brand.brand} ${brand.version}` : navigator.userAgent;
	const system = agent
		? `${agent.platform}${high.platformVersion ? ` ${high.platformVersion}` : ""}${high.architecture ? ` (${high.architecture})` : ""}`
		: navigator.platform;

	// MyCato's own settings, but not the signed-in account's token.
	const settings = {};

	try {
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);

			if (key.startsWith("cato-") && key !== "cato-account") {
				const value = localStorage.getItem(key);

				try {
					settings[key] = JSON.parse(value);
				} catch {
					settings[key] = value;
				}
			}
		}
	} catch {
		// storage closed to this page
	}

	let board = null;

	if (linked()) {
		const running = runningImage();
		const commands = {};

		// Not while an upgrade has the link.
		for (const command of state.busy ? [] : DIAGNOSTIC_COMMANDS) {
			try {
				commands[command] = await shell.run(command, { quiet: true, timeout: 3000 });
			} catch (err) {
				commands[command] = { error: err.message };
			}
		}
		board = {
			name: state.boardName || null,
			links: linkKinds(),
			firmware: running?.version ?? (state.firmwareVersion ? state.firmwareVersion.join(".") : null),
			build: state.build,
			imageSlot: state.slot !== null ? `0x${state.slot.toString(16)}` : null,
			images: state.images.map((image) => ({
				slot: image.slot,
				version: image.version,
				hash: image.hash ? smp.toHex(image.hash) : null,
				active: Boolean(image.active),
				confirmed: Boolean(image.confirmed),
				pending: Boolean(image.pending),
			})),
			commands,
		};
	}

	let bluetooth = null;

	try {
		bluetooth = BLUETOOTH ? await navigator.bluetooth.getAvailability() : false;
	} catch {
		// not known
	}

	const config = {
		generated: new Date().toISOString(),
		mycato: {
			version: self.MYCATO_VERSION,
			page: location.origin + location.pathname,
			installed: matchMedia("(display-mode: standalone)").matches,
			serviceWorker: Boolean(navigator.serviceWorker?.controller),
			upgradeTarget: state.latest?.chosen?.label || (state.latest ? `latest ${state.latest.info.version}` : null),
			busy: state.busy,
		},
		browser: {
			name: browser,
			system,
			userAgent: navigator.userAgent,
			brands,
			model: high.model || null,
			mobile: agent?.mobile ?? null,
			languages: navigator.languages,
			timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			online: navigator.onLine,
			cpus: navigator.hardwareConcurrency || null,
			memoryGB: navigator.deviceMemory || null,
			screen: { width: screen.width, height: screen.height, pixelRatio: devicePixelRatio, colorDepth: screen.colorDepth },
			window: { width: innerWidth, height: innerHeight },
			darkMode: matchMedia("(prefers-color-scheme: dark)").matches,
			features: {
				bluetooth: BLUETOOTH,
				bluetoothAvailable: bluetooth,
				serial: "serial" in navigator,
				hid: links.HID_SUPPORTED,
				usbDrive: usb.DRIVE_SUPPORTED,
				speechRecognition: Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
				mediaRecorder: "MediaRecorder" in window,
			},
		},
		settings,
		board,
	};
	const setup = {
		mycato: self.MYCATO_VERSION,
		browser,
		system,
		board: board ? `${board.name || "Cato"}, connected` : "not connected",
		firmware: board
			? `${board.firmware ?? "unknown"}${state.build ? ` ${state.build.name}` +
				(state.build.features.length ? ` (${state.build.features.join(", ")})` : "") : ""}`
			: null,
	};

	return { config, setup, consoleText: consoleText() };
}

// Asked for on each review and send: the board is asked again only after a
// while, and two asks at once share one answer.
let diagnostics = null;

function collectDiagnostics() {
	if (!diagnostics || performance.now() - diagnostics.at > 15000) {
		const entry = { at: performance.now(), promise: gatherDiagnostics() };

		diagnostics = entry;
		entry.promise.catch(() => {
			if (diagnostics === entry) {
				diagnostics = null;
			}
		});
	}
	return diagnostics.promise.then((facts) => ({ ...facts, consoleText: consoleText() }));
}

const account = initAccount();

initReport({ account, collect: collectDiagnostics });

const historyTab = initHistory({
	repo: REPO,
	mirror: FIRMWARE_DIR,
	loadFirmware: (name, bytes) => smp.loadFirmware(name, bytes),
	chooseBuild,
	installing: () => state.latest?.chosen?.key ?? null,
	openUpgrade: () => document.getElementById("tab-firmware")?.click(),
});

function termNote(text) {
	consoleWrite(`\r\n\x1b[2m-- ${text} --\x1b[0m\r\n`);
}

// ------------------------------------------------------------------ GATT ---

// Web Bluetooth allows one GATT operation at a time per device, so every
// write from the console and from SMP goes through this queue.
let gattQueue = Promise.resolve();

function enqueue(operation) {
	const result = gattQueue.then(operation);

	gattQueue = result.catch(() => {});
	return result;
}

function write(characteristic, bytes) {
	return enqueue(async () => {
		let offset = 0;

		while (offset < bytes.length) {
			const chunk = bytes.subarray(offset, offset + state.writeSize);

			try {
				await characteristic.writeValueWithoutResponse(chunk);
			} catch (err) {
				if (state.writeSize === SMALL_WRITE || !state.device?.gatt.connected) {
					throw err;
				}
				// Most likely larger than this link's MTU: retry in smaller
				// pieces. The board puts a packet's pieces together again.
				state.writeSize = WRITE_SIZES[WRITE_SIZES.indexOf(state.writeSize) + 1];
				if (state.writeSize === SMALL_WRITE) {
					log("Link has a small MTU; using 20-byte writes (slower).");
				}
				continue;
			}
			offset += chunk.length;
		}
	});
}

async function openServices() {
	const server = await state.device.gatt.connect();

	// First the service only this firmware has: a legacy Cato has the console
	// service too, and must not get as far as having its console attached.
	const smpService = await server.getPrimaryService(SMP_SERVICE);
	const nus = await server.getPrimaryService(NUS_SERVICE);
	const nusTx = await nus.getCharacteristic(NUS_TX);
	const nusRx = await nus.getCharacteristic(NUS_RX);

	nusTx.addEventListener("characteristicvaluechanged", (event) => {
		const value = event.target.value;

		// Only while Bluetooth is the console's way (see linksChanged()).
		// slice(): the runner may keep the bytes past this event.
		if (state.nusRx === nusRx && carriers.console === nusRx) {
			shell.feed(new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice());
		}
	});
	await nusTx.startNotifications();

	const smpChar = await smpService.getCharacteristic(SMP_CHAR);

	smpChar.addEventListener("characteristicvaluechanged", onSmpNotification);
	await smpChar.startNotifications();
	// Taken up only now that both answer: see linksChanged().
	state.nusRx = nusRx;
	state.smpChar = smpChar;

	// Not in older firmware: the viewer then says so.
	let orientationService = null;
	let orientationValue = null;

	try {
		orientationService = await server.getPrimaryService(ORIENTATION_SERVICE);
		orientationValue = await orientationService.getCharacteristic(ORIENTATION_VALUE);
	} catch {
		// no orientation stream
	}
	state.bleOrientation = orientationValue;
	// Not awaited: shown when the board answers, and whenever it changes.
	face.setSource(orientationService);
	// Not awaited: the gauge fills in when the board answers.
	battery.setSource(server);
	// Not awaited: the Mic tab can record once it has found the stream.
	mic.setSource(server);

	state.writeSize = LARGE_WRITE;
}

// ----------------------------------------------------------------- links ---
//
// The board may be reached three ways at once, and each thing goes the best
// way there is for it:
//
//   the console, and the tabs' shell commands:  USB, then HID, then Bluetooth
//   MCUmgr (upgrades, files, the image list):   HID, then Bluetooth
//   the orientation stream:                     HID, then Bluetooth
//   battery, 6D position, microphone:           Bluetooth only
//
// USB is the board's console on its USB port (links.UsbConsole); HID the
// control channel through the computer's own connection to the board
// (links.HidControl). With HID there, the page's own Bluetooth connection is
// let go: it takes one of the board's few connections, and on Windows it is
// the one that fails. linksChanged() moves each thing to its way whenever a
// link comes or goes.

/** The board can be talked to: its console has a way there. */
function linked() {
	return Boolean(state.usb || state.cc || state.hid || state.nusRx);
}

/** MCUmgr has a way to the board. */
function smpLinked() {
	return Boolean(state.cc || state.hid || state.smpChar);
}

/** The links there are now, for the status and a report. */
function linkKinds() {
	return [state.usb && "USB", state.cc && "Control", state.hid && "HID", state.nusRx && "Bluetooth"]
		.filter(Boolean);
}

function sendConsole(bytes) {
	if (state.usb) {
		return state.usb.send(bytes);
	}
	if (state.cc) {
		return state.cc.sendShell(bytes);
	}
	if (state.hid) {
		return state.hid.sendShell(bytes);
	}
	if (state.nusRx) {
		return write(state.nusRx, bytes);
	}
	return Promise.reject(new Error("Not connected"));
}

function sendSmp(packet) {
	if (state.cc) {
		return state.cc.sendSmp(packet);
	}
	if (state.hid) {
		return state.hid.sendSmp(packet);
	}
	if (state.smpChar) {
		return write(state.smpChar, packet);
	}
	return Promise.reject(new Error("Not connected"));
}

// What the console, MCUmgr and the orientation stream go over, as
// linksChanged() last set them, and whether the board was there.
const carriers = { console: null, smp: null, orientation: undefined, linked: false };

/**
 * Call whenever a link comes or goes. Moves the console, MCUmgr and the
 * orientation stream to the best link there is, and says when the board
 * comes or goes as a whole.
 */
function linksChanged() {
	const consoleCarrier = state.usb || state.cc || state.hid || state.nusRx || null;
	const smpCarrier = state.cc || state.hid || state.smpChar || null;
	const orientationSource = state.hid?.orientation || state.bleOrientation || null;
	const isLinked = Boolean(consoleCarrier);
	const was = { ...carriers };

	Object.assign(carriers, { console: consoleCarrier, smp: smpCarrier, linked: isLinked });

	if (smpCarrier !== was.smp) {
		// What was asked over the old way is not answered over the new.
		const err = new Error(smpCarrier ? "The connection changed" : "Disconnected");

		if (state.pending) {
			clearTimeout(state.pending.timer);
			state.pending.reject(err);
			state.pending = null;
		}
		dropFlight(err);
		assembler.reset();
		state.tuning = null;
		state.depth = 1;
		state.packetSize = LARGE_WRITE;
	}
	if (consoleCarrier !== was.console) {
		shell.reset();
	}
	if (orientationSource !== was.orientation || isLinked !== was.linked) {
		carriers.orientation = orientationSource;
		orientation.setSource(orientationSource, isLinked);
	}

	if (!isLinked) {
		if (was.linked) {
			boardGone();
		}
		return;
	}
	state.boardName = state.usb?.name || state.cc?.name || state.hid?.name || state.device?.name ||
		state.boardName;
	if (!was.linked) {
		boardCame();
		return;
	}
	showLinked();
	if (consoleCarrier !== was.console) {
		// Whatever the tabs were asking went with the old way.
		controls.refresh();
	}
	if (smpCarrier && smpCarrier !== was.smp && !state.busy) {
		refreshSlots().catch((err) => log(`Could not read image list: ${err.message}`));
	}
	updateControls();
}

function showLinked() {
	setStatus("connected", `Connected (${linkKinds().join(", ")})`);
	ui.deviceName.textContent = state.boardName || "Unnamed device";
}

/** The board is there, by one link or more, where it was not. */
function boardCame() {
	endLegacyGuide(); // a board with this firmware: no legacy Cato to see to
	state.linkWait = false;
	showLinked();
	rememberBoard(state.boardName);
	termNote(`connected to ${state.boardName || "device"} (${linkKinds().join(", ")})`);
	updateControls();
	// The first command also draws the shell prompt.
	controls.refresh();
	readSlot();
	if (!state.busy && smpLinked()) {
		refreshSlots().catch((err) => log(`Could not read image list: ${err.message}`));
	}
	if (!smpLinked() && !state.busy) {
		// By USB alone: Bluetooth for the rest, if it can be had.
		bluetoothBesides();
	}
}

/** The board is no longer there by any link. */
function boardGone() {
	queueMicrotask(showFirmwareStatus);
	state.slot = null;
	state.build = null;
	state.firmwareVersion = null;
	historyTab.setBoard(null, null);
	diagnostics = null; // a report describes the board connected then
	state.images = []; // the next board connected is read afresh
	if (!state.reconnect && !state.linkWait) {
		setStatus("disconnected", state.expectDisconnect ? "Rebooting…" : "Disconnected");
	}
	termNote("disconnected");
	updateControls();
}

// The board last connected, by name, so that a reload, or the board coming
// back, finds the same one among several.
const BOARD_KEY = "cato-board";

function rememberBoard(name) {
	try {
		if (name) {
			localStorage.setItem(BOARD_KEY, name);
		} else {
			localStorage.removeItem(BOARD_KEY);
		}
	} catch {
		// Not remembered, then.
	}
}

function rememberedBoard() {
	try {
		return localStorage.getItem(BOARD_KEY);
	} catch {
		return null;
	}
}

/**
 * While an upgrade or a file transfer has the link, no link is taken up or
 * let go (except to find the board again after an upgrade's reset): that
 * happens when it ends.
 */
function holding() {
	return state.busy && !state.expectDisconnect;
}

function busyEnded() {
	if (state.autoLink) {
		autoLink();
	}
	dropBluetooth();
}

/** Takes up the board's USB console. */
function adoptUsb(link) {
	// Another board's, while this one is connected another way.
	if (state.usb || holding() || (linked() && state.boardName && link.name !== state.boardName)) {
		link.close();
		return false;
	}
	state.usb = link;
	link.ondata = (bytes) => {
		if (state.usb === link && carriers.console === link) {
			shell.feed(bytes.slice());
		}
	};
	link.onclose = () => {
		if (state.usb === link) {
			state.usb = null;
			linkLost();
		}
	};
	linksChanged();
	return true;
}

/** Takes up the HID control channel to the board, and lets Bluetooth go. */
function adoptHid(link) {
	if (state.hid || holding() || (linked() && state.boardName && link.name !== state.boardName)) {
		link.close();
		return false;
	}
	state.hid = link;
	state.linkWait = false;
	link.onshell = (bytes) => {
		if (state.hid === link && carriers.console === link) {
			shell.feed(bytes);
		}
	};
	link.onsmp = (bytes) => {
		if (state.hid === link && carriers.smp === link) {
			onSmpBytes(bytes);
		}
	};
	link.onclose = (reason) => {
		if (state.hid === link) {
			state.hid = null;
			if (reason === "taken") {
				log("Another page, or another computer, is using the Cato's HID control channel now.", "warn");
			}
			linkLost(reason === "taken");
		}
	};
	linksChanged();
	dropBluetooth();
	return true;
}

/**
 * Takes up the board's Control identity, MyCato's own way to it: HID, and
 * the paired Bluetooth connection, are let go.
 */
function adoptCc(link) {
	if (state.cc || holding() || (linked() && state.boardName && link.name !== state.boardName)) {
		link.close();
		return false;
	}
	state.cc = link;
	state.linkWait = false;
	rememberControl(link.device.id);
	link.onshell = (bytes) => {
		if (state.cc === link && carriers.console === link) {
			shell.feed(bytes);
		}
	};
	link.onsmp = (bytes) => {
		if (state.cc === link && carriers.smp === link) {
			onSmpBytes(bytes);
		}
	};
	link.onclose = (reason) => {
		if (state.cc === link) {
			state.cc = null;
			linkLost(reason === "taken");
		}
	};
	linksChanged();
	dropHid();
	dropBluetooth();
	return true;
}

/** With the Control link there, HID is not needed. */
function dropHid() {
	const hid = state.hid;

	if (!state.cc || !hid || holding()) {
		return;
	}
	state.hid = null;
	hid.close();
	linksChanged();
}

// The browser's id for the board's Control identity, to find it again.
const CONTROL_KEY = "cato-control";

function rememberControl(id) {
	try {
		if (id) {
			localStorage.setItem(CONTROL_KEY, id);
		} else {
			localStorage.removeItem(CONTROL_KEY);
		}
	} catch {
		// Not remembered, then.
	}
}

/** What this browser is called on the board's list of MyCato keys. */
function controlLabel() {
	const agent = navigator.userAgentData;
	const system = agent?.platform || (/windows/i.test(navigator.userAgent) ? "Windows"
		: /android/i.test(navigator.userAgent) ? "Android" : /mac/i.test(navigator.userAgent) ? "macOS" : "");
	const brand = agent?.brands?.find((entry) => !/not.?a.?brand|chromium/i.test(entry.brand))?.brand || "Chrome";

	return `MyCato on ${system || "a computer"}, ${brand}`.slice(0, 40);
}

const BLINK_COLOURS = {
	r: ["red", "#e5484d"], g: ["green", "#30a46c"], b: ["blue", "#3e82f7"], y: ["yellow", "#f5d90a"],
	c: ["cyan", "#22c3d6"], m: ["magenta", "#d24bd0"], w: ["white", "#ffffff"],
};

/** Asks the user whether the board blinks this pattern; resolves true if it does. */
function confirmPattern(pattern) {
	const colours = [...pattern];
	const row = document.createElement("p");

	row.className = "blink-check";
	row.setAttribute("aria-hidden", "true");
	for (const c of colours) {
		const dot = document.createElement("span");

		dot.style.background = BLINK_COLOURS[c][1];
		row.append(dot);
	}
	row.append(Object.assign(document.createElement("span"), { className: "gap" }));
	const names = colours.map((c) => BLINK_COLOURS[c][0]).join(", ");

	return ask(`Does the Cato blink ${names}, then pause?\n\n` +
		"Look at the Cato's light: it shows four colours, each for a second with a short gap between, then goes " +
		"dark for two seconds and starts again. If it shows these four, in this order, press Yes, they match. " +
		"If not, press No: someone nearby may be interfering, and MyCato keeps nothing.",
	{ action: "Yes, they match", cancel: "No", nodes: [row] })
		.then((answer) => answer === true);
}

/**
 * Opens the Control link to a device; the user's key check and refusals are
 * said in the log. Only when asked (enrol) does it set up a key: never when
 * reconnecting by itself.
 */
async function openControl(device, enrol = true) {
	const link = new links.ControlLink(device, {
		keys: keystore, confirm: confirmPattern, label: controlLabel(), enrol,
	});

	try {
		return await link.open();
	} catch (err) {
		if (err instanceof links.Refused && enrol) {
			const why = {
				"pairing-off": "The Cato is not accepting new devices. On a device already connected to it, open " +
					"the Connections tab and tick Allow new devices to pair, then press Connect.",
				"full": "The Cato already has 8 MyCato keys. Remove one (Connections tab, or \"control keys remove\" " +
					"in the console), then press Connect.",
				"not-confirmed": "Nothing was kept: the patterns did not match, or no answer came.",
				"link-small": "This Bluetooth link is too small for the Control channel.",
			}[err.reason] || err.message;

			log(why, err.reason === "not-confirmed" ? "warn" : "error");
		}
		throw err;
	}
}

/**
 * With HID or the Control link there, the page's own paired Bluetooth
 * connection is let go (see above), unless an upgrade is using it.
 */
function dropBluetooth() {
	if (!(state.hid || state.cc) || holding()) {
		return;
	}
	state.reconnect = null;
	if (state.device?.gatt.connected) {
		state.userDisconnect = true;
		state.device.gatt.disconnect();
	}
}

const LINK_WAIT_EVERY_MS = 3000;

/**
 * The USB or HID link went by itself (unplugged, switched off, restarted).
 * If that was the last, the board is waited for: it comes back by itself
 * (plugged in again; the computer reconnects to it), unless another page
 * took it over.
 */
function linkLost(taken = false) {
	if (!taken && state.autoLink && !linked() && !state.reconnect) {
		state.linkWait = true;
		setStatus("connecting", "Reconnecting…");
		waitForLinks();
	}
	linksChanged();
	updateControls();
}

/** Looks for the board's links every few seconds, while waiting for it. */
async function waitForLinks() {
	while (state.linkWait && !linked()) {
		await sleep(LINK_WAIT_EVERY_MS);
		if (state.linkWait && !linked()) {
			await autoLink();
		}
	}
	if (!linked() && !state.linkWait) {
		updateControls();
	}
}

let linking = null; // autoLink() under way

/**
 * Takes up the board's USB and HID links, where the page has been allowed
 * them before and they are there. One look at a time; resolves with whether
 * the board is connected.
 */
function autoLink(any = false) {
	linking ??= findLinks(any).finally(() => {
		linking = null;
	});
	return linking;
}

/**
 * With any (Connect pressed), whichever board is there, the one connected
 * last first. Otherwise (a reload, the board coming back) that board only:
 * never another that happens to be plugged in.
 */
async function findLinks(any) {
	if (!state.autoLink || holding()) {
		return linked();
	}
	const prefer = state.boardName || rememberedBoard();
	const wanted = (link) => any || !prefer || link.name === prefer;

	if (!state.usb) {
		const found = await links.findUsbConsole(prefer);

		if (found && !(state.autoLink && wanted(found) && adoptUsb(found))) {
			found.close();
		}
	}
	if (!state.cc && state.autoLink) {
		const found = await findControl();

		if (found && !(state.autoLink && wanted(found) && adoptCc(found))) {
			found.close();
		}
	}
	if (!state.cc && !state.hid && state.autoLink) {
		const found = await links.findHidControl(state.boardName || prefer);

		if (found && !(state.autoLink && wanted(found) && adoptHid(found))) {
			found.close();
		}
	}
	return linked();
}

/** The Control identity this browser connected to last, if the browser still lets the page use it. */
async function findControl() {
	let id = null;

	try {
		id = localStorage.getItem(CONTROL_KEY);
	} catch {
		// Nothing remembered.
	}
	if (!id || !BLUETOOTH || !navigator.bluetooth.getDevices) {
		return null;
	}
	const device = (await navigator.bluetooth.getDevices().catch(() => [])).find((known) => known.id === id);

	if (!device || !await keystore.get(device.id)) {
		return null;
	}
	try {
		return await openControl(device, false);
	} catch (err) {
		if (err instanceof links.Refused && err.reason === "unknown") {
			// It no longer knows this browser (a factory reset): Connect sets up a key again.
			rememberControl(null);
			log("The Cato no longer knows this browser: press Connect to set it up again.", "warn");
		}
		return null; // off, away, or no longer knows this browser
	}
}

/**
 * Bluetooth for what USB cannot carry, when the board has no HID link: once,
 * quietly, to a board this browser has been allowed before.
 */
let besides = false; // bluetoothBesides() under way

async function bluetoothBesides() {
	if (besides) {
		return;
	}
	besides = true;
	try {
		// After the look for the HID link, which would make it needless.
		await linking;
		await bluetoothBesidesNow();
	} finally {
		besides = false;
	}
}

async function bluetoothBesidesNow() {
	if (!BLUETOOTH || !navigator.bluetooth.getDevices || state.cc || state.hid || state.smpChar ||
	    state.reconnect || !state.boardName || !state.autoLink) {
		return;
	}
	const device = (await navigator.bluetooth.getDevices().catch(() => []))
		.find((known) => known.name === state.boardName);

	if (!device || state.hid || state.smpChar || !linked()) {
		return;
	}
	useDevice(device);
	try {
		await openServicesInTime(CONNECT_ATTEMPT_MS);
	} catch {
		state.userDisconnect = true;
		device.gatt.disconnect();
		state.userDisconnect = false;
		state.nusRx = null;
		state.smpChar = null;
		state.bleOrientation = null;
		return;
	}
	rememberDevice(device.id);
	linksChanged();
	dropBluetooth(); // HID came meanwhile
}

const HID_OFFERED_KEY = "cato-hid-offered";

/**
 * Over Bluetooth, to a board whose firmware has the HID control channel
 * (0.7.1 on): once, the user is offered the computer's own connection to the
 * board instead, which the browser lets the page use only once chosen.
 */
async function offerHid() {
	const version = state.firmwareVersion;

	if (!links.HID_SUPPORTED || state.hid || !state.nusRx || state.busy || !version ||
	    version[0] * 10000 + version[1] * 100 + version[2] < 701) {
		return;
	}
	try {
		if (localStorage.getItem(HID_OFFERED_KEY)) {
			return;
		}
		localStorage.setItem(HID_OFFERED_KEY, "1");
	} catch {
		return; // not asked on every visit, then
	}
	const yes = await ask("Let MyCato reach the Cato through this computer?\n\n" +
		"This computer already has a connection to the Cato, as its mouse. Through it, MyCato " +
		"keeps working when the Cato's Bluetooth connections are all in use, and on Windows " +
		"without restarting Chrome. In the list that opens, choose the Cato.",
	{ action: "Choose the Cato" });

	if (yes) {
		await useHidChosen();
	}
}

/** Has the user choose the board among those the computer is connected to. */
async function useHidChosen() {
	if (holding()) {
		log("Wait for the upgrade or file transfer to finish, then try again.", "warn");
		return;
	}
	try {
		const link = await links.chooseHidControl();

		if (link) {
			state.autoLink = true;
			if (!adoptHid(link)) {
				log(`That is another Cato than ${state.boardName}.`, "error");
			}
		}
	} catch (err) {
		if (err.name !== "NotFoundError") {
			log(`Could not use the computer's connection to the Cato: ${err.message}`, "error");
		}
	}
}

/** Connect, by USB: the user chooses the board's port. */
async function connectUsb() {
	const port = await navigator.serial.requestPort({ filters: links.CONSOLE_FILTERS });
	let link;

	setStatus("connecting", "Connecting…");
	try {
		link = await new links.UsbConsole(port).open();
	} catch (err) {
		setStatus("disconnected", "Disconnected");
		log(`Could not open the Cato's USB console (${err.message}). If another program has ` +
		    "it open (a terminal, another MyCato window), close that, then press Connect.", "error");
		return;
	}
	state.autoLink = true;
	adoptUsb(link);
	await autoLink(); // and its HID link, if allowed before
}

if (links.SERIAL_SUPPORTED) {
	// A port allowed before, plugged in.
	navigator.serial.addEventListener("connect", (event) => {
		if (state.autoLink && !state.usb && links.isConsolePort(event.target)) {
			autoLink();
		}
	});
}
if (links.HID_SUPPORTED) {
	navigator.hid.addEventListener("connect", (event) => {
		if (state.autoLink && !state.hid && links.isControlDevice(event.device)) {
			autoLink();
		}
	});
	navigator.hid.addEventListener("disconnect", (event) => {
		if (state.hid?.device === event.device) {
			state.hid.gone("gone");
		}
	});
}

// The board the user last connected to is remembered by the id the browser
// gives it, so that a reload can pick it up again without asking.
const DEVICE_KEY = "cato-device";
const RECONNECT_EVERY_MS = 2000;
const RECONNECT_FIRST_MS = 1000;
const RECONNECT_ATTEMPT_MS = 15000;
const CONNECT_ATTEMPT_MS = 20000; // Connect gives up after this
const RECONNECT_HINT_AFTER = 3; // failed attempts, on Windows

// Chrome on Windows keeps its own record of a Bluetooth device for as long as
// it runs. If Windows pairs the Cato (in its Bluetooth settings) after Chrome
// first saw it, that record goes stale: connecting hangs or fails until
// Chrome is restarted. Asking Chrome to forget the device may clear it.
const WINDOWS = /windows/i.test(navigator.userAgentData?.platform || navigator.userAgent);
const STALE_KEY = "cato-windows-forgot"; // this browser session: forgetting was tried
// Windows' Bluetooth settings, opened from the page (Windows asks first).
const BLUETOOTH_SETTINGS = { label: "Open Bluetooth settings", href: "ms-settings:bluetooth" };

function staleTried(value) {
	try {
		if (value === undefined) {
			return sessionStorage.getItem(STALE_KEY) === "1";
		}
		if (value) {
			sessionStorage.setItem(STALE_KEY, "1");
		} else {
			sessionStorage.removeItem(STALE_KEY);
		}
	} catch {
		// Private windows may refuse: then for this page only.
		state.staleTried = value ?? state.staleTried;
		return Boolean(state.staleTried);
	}
	return Boolean(value);
}

/** Connecting to the board, given up after a while: it can hang for good. */
async function openServicesInTime(ms) {
	let timer;

	try {
		await Promise.race([
			openServices(),
			new Promise((resolve, reject) => {
				timer = setTimeout(() => reject(Object.assign(new Error("The Cato did not answer in time."),
					{ name: "TimeoutError" })), ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Connect failed on Windows with the Cato just listed, so in range: most
 * likely Chrome's record of it went stale when Windows paired it. The first
 * time, Chrome is asked to forget the Cato and the user to choose it again;
 * after that, only restarting Chrome helps.
 */
async function recoverOnWindows(device, err) {
	state.userDisconnect = true;
	device.gatt.disconnect();
	state.userDisconnect = false;
	device.removeEventListener("gattserverdisconnected", onDisconnected);
	if (state.device === device) {
		state.device = null;
	}
	// A connection that got part of the way before the time ran out.
	state.nusRx = null;
	state.smpChar = null;
	rememberDevice(null);
	setStatus("disconnected", "Disconnected");
	updateControls();
	log(`Could not connect: ${err.message}`, "error");

	if (!staleTried() && device.forget) {
		staleTried(true);
		try {
			await device.forget();
		} catch {
			// Then choosing again will tell.
		}
		const again = await ask("MyCato could not reach the Cato. Choose it again?\n\n" +
			"On Windows this happens when Windows paired the Cato while Chrome was open: Chrome keeps an old record " +
			"of it. MyCato has asked Chrome to forget that record. Press Choose again and pick the Cato from the list.\n\n" +
			(links.HID_SUPPORTED
				? "Or press Through Windows: MyCato then reaches the Cato through Windows' own connection to it " +
				  "(firmware 0.7.1 or later), and Chrome's record does not matter.\n\n"
				: "") +
			"If that does not work either: Open Bluetooth settings, remove the Cato there, and connect it from MyCato " +
			"instead, which pairs it for both.",
		{ action: "Choose again", link: BLUETOOTH_SETTINGS, alternative: links.HID_SUPPORTED ? "Through Windows" : null });

		if (again === "alternative") {
			await useHidChosen();
		} else if (again) {
			// Straight to the list: how the Cato is connected is known.
			state.autoLink = true;
			connectBluetooth().catch((err) => {
				if (err.name !== "NotFoundError") {
					setStatus("disconnected", "Disconnected");
					log(`Could not connect: ${err.message}`, "error");
				}
				updateControls();
			});
		}
		return;
	}
	const copy = await ask("Restart Chrome to connect to the Cato.\n\n" +
		(links.HID_SUPPORTED
			? "Or press Through Windows, to reach the Cato through Windows' own connection to it (firmware " +
			  "0.7.1 or later), with no restart.\n\n"
			: "") +
		"Chrome is still holding an old record of the Cato from before Windows paired it, and only a restart clears it. " +
		"Close every Chrome window and open Chrome again, or paste chrome://restart into the address bar and press Enter. " +
		"Then press Connect.\n\n" +
		"To keep it from happening again: Open Bluetooth settings, remove the Cato there, restart Chrome, and " +
		"connect the Cato from MyCato, which pairs it for both MyCato and Windows. If it still fails, make sure " +
		"the Cato allows new devices to pair (Connections tab, from a device already paired).",
	{ action: "Copy chrome://restart", link: BLUETOOTH_SETTINGS,
	  alternative: links.HID_SUPPORTED ? "Through Windows" : null });

	if (copy === "alternative") {
		await useHidChosen();
	} else if (copy) {
		navigator.clipboard?.writeText("chrome://restart").then(
			() => log("Copied chrome://restart: paste it into the address bar and press Enter."),
			() => log("Type chrome://restart into the address bar and press Enter."));
	}
}

function rememberDevice(id) {
	try {
		if (id) {
			localStorage.setItem(DEVICE_KEY, id);
		} else {
			localStorage.removeItem(DEVICE_KEY);
		}
	} catch {
		// Not remembered, then.
	}
}

function useDevice(device) {
	if (state.device && state.device !== device) {
		state.device.removeEventListener("gattserverdisconnected", onDisconnected);
	}
	state.device = device;
	device.addEventListener("gattserverdisconnected", onDisconnected);
}

// A legacy Cato says what it is in the Device Information service's PnP ID:
// Nordic's vendor ID and the product ID the earlier firmware used.
const DEVICE_INFORMATION = 0x180a;
const PNP_ID = 0x2a50;
const LEGACY_VENDOR = 0x1915;
const LEGACY_PRODUCT = 0x52dd;

/**
 * Whether a connected device that lacks this firmware's services is a legacy
 * Cato. One that will not say (the PnP ID cannot be read) is taken for one if
 * it has the console service, which the earlier firmware had too.
 */
async function isLegacyCato(server) {
	try {
		const info = await server.getPrimaryService(DEVICE_INFORMATION);
		const pnp = await (await info.getCharacteristic(PNP_ID)).readValue();

		// Source of the IDs, then vendor, product and version, little endian.
		return pnp.byteLength >= 5 && pnp.getUint16(1, true) === LEGACY_VENDOR &&
			pnp.getUint16(3, true) === LEGACY_PRODUCT;
	} catch {
		return server.getPrimaryService(NUS_SERVICE).then(() => true, () => false);
	}
}

/**
 * Connect: the board's links allowed before, if they are there; otherwise
 * the user says how the board is connected, and chooses it.
 */
async function connect() {
	state.autoLink = true;
	setStatus("connecting", "Connecting…");
	await linking; // a look for the board under way, for that board only

	// A Cato on USB, allowed before: that one, or another?
	const plugged = state.usb ? null : await links.findUsbConsole(state.boardName || rememberedBoard());

	if (plugged) {
		setStatus("disconnected", "Disconnected");
		const answer = await ask(`Reconnect ${plugged.name}?\n\n` +
			`${plugged.name} is plugged into this computer by USB. To connect another Cato, choose another.`,
		{ action: `Reconnect ${plugged.name}`, alternative: "Choose another" });

		if (answer === true && state.autoLink && !linked()) {
			setStatus("connecting", "Connecting…");
			if (adoptUsb(plugged)) {
				await autoLink(true); // and its HID link, if allowed before
				return;
			}
		}
		await plugged.close();
		if (answer !== "alternative") {
			state.autoLink = linked();
			updateControls();
			return;
		}
	} else if (await autoLink(true)) {
		return;
	}
	setStatus("disconnected", "Disconnected");

	let how = "alternative"; // Bluetooth

	if (links.SERIAL_SUPPORTED) {
		how = BLUETOOTH
			? await ask("How is the Cato connected?\n\n" +
				"USB cable: it is plugged into this computer. Bluetooth: it is not.\n\n" +
				"The first time, the browser asks you to choose the Cato from a list. After that, " +
				"MyCato finds it by itself, by USB when it is plugged in.",
			{ action: "USB cable", alternative: "Bluetooth" })
			: true;
	}
	if (how === true) {
		await connectUsb();
	} else if (how === "alternative") {
		await connectBluetooth();
	} else {
		state.autoLink = false;
	}
}

/**
 * What a chosen device is: "control", a board's Control identity (by its
 * name, or, since a browser may show an old name, by asking it for the
 * Control service); "usual", a board without it; or an Error if it could not
 * be reached to ask. The connection made to ask is left up for the way that
 * follows.
 */
async function identityOf(device) {
	if (links.isControlIdentity(device)) {
		return "control";
	}
	let timer;
	let server;

	try {
		server = await Promise.race([device.gatt.connect(), new Promise((resolve, reject) => {
			timer = setTimeout(() => reject(Object.assign(new Error("The Cato did not answer in time."),
				{ name: "TimeoutError" })), CONNECT_ATTEMPT_MS);
		})]);
	} catch (err) {
		return err;
	} finally {
		clearTimeout(timer);
	}
	try {
		await server.getPrimaryService(links.CC_SERVICE);
		return "control";
	} catch {
		return "usual";
	}
}

/** Connect, by Bluetooth: the user chooses the board in the browser's list. */
async function connectBluetooth() {
	const device = await navigator.bluetooth.requestDevice({
		filters: [{ services: [links.CC_SERVICE] }, { services: [NUS_SERVICE] }, { namePrefix: "Cato" },
			{ namePrefix: "XIAO" }],
		optionalServices: [links.CC_SERVICE, NUS_SERVICE, SMP_SERVICE, ORIENTATION_SERVICE, AUDIO_SERVICE,
			DEVICE_INFORMATION, "battery_service"],
	});

	setStatus("connecting", "Connecting…");
	const identity = await identityOf(device);

	if (identity instanceof Error) {
		// Not reached at all: on Windows, most likely Chrome's stale record.
		if (WINDOWS) {
			useDevice(device);
			await recoverOnWindows(device, identity);
			return;
		}
		throw identity;
	}
	// A board's Control identity ("… CC"): MyCato's own way, no pairing.
	if (identity === "control") {
		state.autoLink = true;
		try {
			const link = await openControl(device);

			if (!adoptCc(link)) {
				log(`That is another Cato than ${state.boardName}.`, "error");
			}
		} catch (err) {
			setStatus("disconnected", "Disconnected");
			if (!(err instanceof links.Refused)) {
				log(`Could not connect: ${err.message}`, "error");
			}
		}
		updateControls();
		return;
	}
	// The board's usual identity: firmware without the Control channel.
	useDevice(device);
	setStatus("connecting", "Connecting…");
	state.legacyPicked = null;
	state.legacyLink = false;
	try {
		await openServicesInTime(CONNECT_ATTEMPT_MS);
	} catch (err) {
		// Connected, but without this firmware's services.
		if (err.name !== "NotFoundError" || !device.gatt.connected) {
			if (WINDOWS && state.device === device) {
				await recoverOnWindows(device, err);
				return;
			}
			if (err.name === "TimeoutError") {
				state.userDisconnect = true;
				device.gatt.disconnect();
				state.userDisconnect = false;
			}
			throw err;
		}

		const name = device.name || "The device chosen";

		if (await isLegacyCato(device.gatt)) {
			// A legacy Cato stays connected, for the page to know it is
			// there, but there is nothing on it for the tabs or the console
			// to talk to: all that is offered is its upgrade over USB.
			// Without the " (1)" it adds for the host: see usb.legacyBaseName().
			state.legacyPicked = usb.legacyBaseName(name);
			state.legacyLink = true;
			battery.setSource(device.gatt);
			setStatus("connected", "Connected: legacy Cato");
			ui.deviceName.textContent = name;
			termNote(`connected to ${name}, a legacy Cato: it can only be upgraded, over USB`);
			log(`${name} is a legacy Cato. It can only be upgraded over USB: follow the ` +
			    "steps on the Upgrade tab, in their order.", "warn");
		} else {
			state.userDisconnect = true;
			device.gatt.disconnect();
			setStatus("disconnected", "Disconnected");
			log(`${name} is not a Cato this page can use.`, "error");
		}
		showFirmwareStatus();
		updateControls();
		if (state.legacyLink) {
			// Nothing to do with a legacy Cato but upgrade it.
			const tab = $("tab-firmware");

			if (!tab.hidden) {
				tab.click();
			}
		}
		return;
	}
	staleTried(false);
	rememberDevice(device.id);
	onConnected();
}

/** A legacy Cato is known to be connected, or one was picked with Connect. */
function legacyFound() {
	return state.legacy.length > 0 || Boolean(state.legacyPicked);
}

/**
 * Keeps trying to connect to the current device until it works or the user
 * stops it. Used when the link drops by itself (the board restarted, slept,
 * went out of range) and for the remembered board after a reload.
 */
async function reconnect() {
	const device = state.device;
	const attempt = {};

	state.reconnect = attempt;
	if (!linked()) {
		setStatus("connecting", "Reconnecting…");
	}
	updateControls();

	// Not straight away: the browser is still taking the old connection down,
	// and a connection asked for at that moment can hang for good.
	await sleep(RECONNECT_FIRST_MS);
	let failures = 0;

	while (state.reconnect === attempt) {
		let timer;

		try {
			// An attempt that neither works nor fails is given up, and made again.
			await Promise.race([
				openServices(),
				new Promise((resolve, reject) => {
					timer = setTimeout(() => reject(new Error("Timed out")),
							   RECONNECT_ATTEMPT_MS);
				}),
			]);
		} catch (err) {
			console.warn("Reconnecting:", err.message);
			failures++;
			// The board may simply be off or away; or Chrome's record of it stale.
			if (WINDOWS && failures === RECONNECT_HINT_AFTER && state.reconnect === attempt && !linked()) {
				setStatus("connecting", "Reconnecting… If the Cato is on and nearby, press Disconnect, then Connect.");
			}
			// Not back yet, hung, or only half connected: start over shortly.
			// Disconnecting also abandons a connection still being made.
			if (state.reconnect === attempt) {
				device.gatt.disconnect();
			}
			await sleep(RECONNECT_EVERY_MS);
			continue;
		} finally {
			clearTimeout(timer);
		}
		if (state.reconnect !== attempt) {
			// Stopped while the connection was being made.
			device.gatt.disconnect();
			return;
		}
		state.reconnect = null;
		rememberDevice(device.id);
		onConnected();
	}
}

function stopReconnecting() {
	state.reconnect = null;
	state.linkWait = false;
	state.autoLink = false;
	rememberBoard(null);
	rememberDevice(null);
	state.device?.gatt.disconnect();
	setStatus("disconnected", "Disconnected");
	updateControls();
}

// Reloading or closing the page while it is trying to reconnect ends the
// attempt for good: the page that loads next does not take it up again.
window.addEventListener("pagehide", () => {
	if (state.reconnect) {
		stopReconnecting();
	}
});

// After a reload: the browser still holds the permission for the board (where
// it lets a page ask, see getDevices), so connect to it again without asking.
async function restoreConnection() {
	let id = null;

	try {
		id = localStorage.getItem(DEVICE_KEY);
	} catch {
		// Nothing remembered.
	}
	if (!id && !rememberedBoard()) {
		return;
	}
	// The board's USB and HID links first; and from now on whenever they
	// come, which they do by themselves when it is plugged in or switched on.
	state.autoLink = true;
	if (await autoLink()) {
		return;
	}
	// A board with a Control identity this browser has a key for: waited
	// for, by that identity, not by the paired way (which on Windows is the
	// one that hangs).
	let control = null;

	try {
		control = localStorage.getItem(CONTROL_KEY);
	} catch {
		// Nothing remembered.
	}
	if (control && state.autoLink && !linked()) {
		state.linkWait = true;
		setStatus("connecting", "Reconnecting…");
		updateControls();
		waitForLinks();
		return;
	}
	if (!id || !BLUETOOTH || !navigator.bluetooth.getDevices) {
		return;
	}

	const device = (await navigator.bluetooth.getDevices().catch(() => []))
		.find((known) => known.id === id);

	if (device && !state.device && !linked()) {
		useDevice(device);
		reconnect();
	}
}

/** The Bluetooth link is up. */
function onConnected() {
	state.autoLink = true;
	linksChanged();
	dropBluetooth(); // HID came while it was being made
}

function onDisconnected() {
	const wasConnected = Boolean(state.nusRx);
	const byUser = state.userDisconnect;

	battery.setSource(null);

	if (state.legacyLink) {
		// A legacy Cato going: by Disconnect, or restarting for its upgrade.
		// There is no connection to get back; restarted, it stays the Cato
		// the upgrade is about until that is done.
		state.legacyLink = false;
		state.userDisconnect = false;
		if (byUser) {
			state.legacyPicked = null;
			endLegacyGuide();
		}
		ui.deviceName.textContent = "";
		setStatus("disconnected", "Disconnected");
		termNote("disconnected");
		showFirmwareStatus();
		updateControls();
		return;
	}

	state.userDisconnect = false;
	face.setSource(null);
	mic.setSource(null);
	state.nusRx = null;
	state.smpChar = null;
	state.bleOrientation = null;
	// What went over Bluetooth moves to another link, or the board is gone.
	linksChanged();
	if (state.reconnect) {
		// A failed attempt at reconnecting: the loop carries on.
		return;
	}
	updateControls();
	// Not asked for, not the reset of a Bluetooth upgrade, which waits for the
	// board itself, and with no other link to the board: get it back.
	if (wasConnected && !byUser && !state.expectDisconnect && !linked() && !state.linkWait) {
		reconnect();
	}
}

/**
 * After a factory reset the board no longer knows this computer, so the
 * connection is not to be had back: no reconnecting, and the browser's
 * permission for the board is given up, as is the memory of it.
 */
async function forgetDevice() {
	const device = state.device;

	state.userDisconnect = true;
	state.reconnect = null;
	rememberDevice(null);
	unlink();
	if (!device) {
		state.userDisconnect = false;
		return;
	}
	// The board restarts half a second after the command; let it go first.
	await sleep(1000);
	try {
		if (device.forget) {
			await device.forget();
		}
	} catch {
		// The permission stays, then; nothing else depends on it.
	}
	if (device.gatt.connected) {
		device.gatt.disconnect();
	}
	device.removeEventListener("gattserverdisconnected", onDisconnected);
	if (state.device === device) {
		state.device = null;
	}
	// The link may have gone without its event, the listener being removed.
	if (state.nusRx || state.smpChar) {
		state.userDisconnect = true;
		onDisconnected();
	}
	state.userDisconnect = false;
	setStatus("disconnected", "Disconnected");
	ui.deviceName.textContent = "";
	updateControls();
}

/**
 * Lets go of every link at once, and takes up none by itself until Connect.
 * The Bluetooth connection itself is the caller's to end, after this.
 */
function unlink() {
	const { usb: usbLink, cc, hid } = state;

	state.autoLink = false;
	state.linkWait = false;
	state.reconnect = null;
	rememberBoard(null);
	state.usb = null;
	state.cc = null;
	state.hid = null;
	usbLink?.close();
	cc?.close();
	hid?.close();
	if (state.nusRx) {
		face.setSource(null);
		mic.setSource(null);
		battery.setSource(null);
		state.nusRx = null;
		state.smpChar = null;
		state.bleOrientation = null;
	}
	linksChanged();
}

function disconnect() {
	state.userDisconnect = Boolean(state.device?.gatt.connected);
	rememberDevice(null);
	unlink();
	if (state.userDisconnect) {
		state.device.gatt.disconnect();
	}
	setStatus("disconnected", "Disconnected");
	updateControls();
}

// ------------------------------------------------------------------- SMP ---

function onSmpNotification(event) {
	const value = event.target.value;

	// Only while Bluetooth is MCUmgr's way (see linksChanged()).
	if (event.target === state.smpChar && carriers.smp === state.smpChar) {
		onSmpBytes(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
	}
}

/** Part of an MCUmgr response, or several, from whichever link carries them. */
function onSmpBytes(bytes) {
	let packet;

	try {
		packet = assembler.push(bytes);
	} catch (err) {
		assembler.reset();
		if (state.pending) {
			clearTimeout(state.pending.timer);
			state.pending.reject(new Error(`Bad response: ${err.message}`));
			state.pending = null;
		}
		dropFlight(new Error(`Bad response: ${err.message}`));
		return;
	}

	// One notification may end one response and hold the next.
	for (; packet; packet = assembler.push(new Uint8Array(0))) {
		const flown = state.flight.get(packet.seq);

		if (flown) {
			// The board answers in the order it was asked. Requests sent
			// before this one and still unanswered never reached it, or
			// their answers were lost: no need to wait out their time.
			for (const [seq, earlier] of state.flight) {
				if (seq === packet.seq) {
					break;
				}
				clearTimeout(earlier.timer);
				state.flight.delete(seq);
				earlier.reject(Object.assign(new Error("No response from the board"), { lost: true }));
			}
			clearTimeout(flown.timer);
			state.flight.delete(packet.seq);
			flown.resolve(packet.payload);
		} else if (state.pending && packet.seq === state.pending.seq) {
			clearTimeout(state.pending.timer);
			state.pending.resolve(packet.payload);
			state.pending = null;
		}
	}
}

/** Gives up on every upload request sent and not yet answered. */
function dropFlight(err) {
	for (const flown of state.flight.values()) {
		clearTimeout(flown.timer);
		flown.reject(err);
	}
	state.flight.clear();
}

/**
 * Sends a request without waiting for the one before it to be answered.
 * Gives a promise of its response, whatever the board answered.
 */
function flyAny(seq, packet) {
	const response = new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			state.flight.delete(seq);
			reject(new Error("No response from the board"));
		}, SMP_TIMEOUT_MS);

		state.flight.set(seq, { resolve, reject, timer });
	});

	// Awaited by the caller in its turn, which may be after it has failed.
	response.catch(() => {});
	sendSmp(packet).catch((err) => {
		const flown = state.flight.get(seq);

		if (flown) {
			clearTimeout(flown.timer);
			state.flight.delete(seq);
			flown.reject(err);
		}
	});
	return response;
}

/** As flyAny(), for a request whose refusal is a failure. */
function fly(seq, packet) {
	const response = flyAny(seq, packet).then((payload) => {
		const rc = smp.responseError(payload);

		if (rc) {
			throw new Error(`Board refused the request: ${smp.describeError(rc)}`);
		}
		return payload;
	});

	response.catch(() => {});
	return response;
}

/**
 * Runs a transfer that keeps several requests in flight, for the Files tab.
 * The task is given the largest packet to send, how many requests the board
 * takes at once, and send(), which sends a request without waiting for the
 * ones before it and gives a promise of its response, a refusal included. A
 * request that the board passed over (it answered a later one) is rejected
 * with an error whose "lost" is true.
 * The task runs in the queue of requests, so that no other is sent among its
 * own, and whatever it leaves in flight is dropped when it ends.
 */
async function pipeline(task) {
	const packetSize = await tuneLink();
	const depth = state.depth;

	const run = async () => {
		if (!smpLinked()) {
			throw new Error("Not connected");
		}
		assembler.reset();
		try {
			return await task({
				packetSize,
				depth,
				send(op, group, id, payload, version) {
					const seq = nextSeq();

					return flyAny(seq, smp.encodePacket(op, group, id, seq, payload, version));
				},
			});
		} finally {
			dropFlight(new Error("Transfer stopped"));
		}
	};
	const result = smpQueue.then(run);

	smpQueue = result.catch(() => {});
	return result;
}

// One request at a time: each waits for the previous response.
let smpQueue = Promise.resolve();

function sendPacket(seq, packet, timeout = SMP_TIMEOUT_MS) {
	const run = async () => {
		if (!smpLinked()) {
			throw new Error("Not connected");
		}

		const response = new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				state.pending = null;
				reject(new Error("No response from the board"));
			}, timeout);

			state.pending = { seq, resolve, reject, timer };
		});

		// Awaited below; this only stops an early rejection being reported
		// as unhandled while the write is still in flight.
		response.catch(() => {});

		assembler.reset();
		try {
			await sendSmp(packet);
		} catch (err) {
			if (state.pending) {
				clearTimeout(state.pending.timer);
				state.pending = null;
			}
			throw err;
		}

		const payload = await response;
		const rc = smp.responseError(payload);

		if (rc) {
			throw new Error(`Board refused the request: ${smp.describeError(rc)}`);
		}
		return payload;
	};

	const result = smpQueue.then(run);

	smpQueue = result.catch(() => {});
	return result;
}

function nextSeq() {
	state.seq = (state.seq + 1) & 0xff;
	return state.seq;
}

function request(op, group, id, payload, timeout) {
	const seq = nextSeq();

	return sendPacket(seq, smp.encodePacket(op, group, id, seq, payload), timeout);
}

/**
 * Finds how fast this link can carry a transfer, once per connection, and
 * gives the largest SMP packet to send. Two things are found out:
 *
 * - How large a packet the board takes. It puts a packet together from
 *   several writes, so one request can carry about 2.4 kB and wait for one
 *   answer, where a single write carries a tenth of that.
 * - Whether the link carries writes of the board's full MTU. The browser does
 *   not say what the MTU is, and some drop an oversized write silently, so
 *   one full-size request is sent that the board echoes: no echo, no
 *   full-size writes.
 *
 * A board that will not say (other firmware) is sent packets as before.
 */
function tuneLink() {
	const link = carriers.smp;
	const current = () => carriers.smp === link;

	if (state.tuning?.link === link) {
		return state.tuning.done;
	}

	const tune = async () => {
		let packet = LARGE_WRITE;

		try {
			const params = await request(smp.OP_READ, smp.GROUP_OS, smp.OS_PARAMS);

			if (Number.isInteger(params.buf_size) && params.buf_size > LARGE_WRITE) {
				// Short of the buffer, as the board's own tools leave it.
				packet = params.buf_size - 16;
			}
			if (Number.isInteger(params.buf_count) && current()) {
				// One buffer is kept back for the board's answers.
				state.depth = Math.max(1, Math.min(MAX_DEPTH, params.buf_count - 1));
			}
		} catch {
			// Not a board that says: as before.
		}

		// Over HID the channel cuts packets up itself: nothing to find out.
		if (current() && link === state.smpChar && packet >= WRITE_SIZES[0] &&
		    state.writeSize === LARGE_WRITE) {
			// A request of exactly one full-size write: the header, a map of
			// one text string under "d", and the string.
			const text = "x".repeat(WRITE_SIZES[0] - smp.HEADER_SIZE - 6);

			state.writeSize = WRITE_SIZES[0];
			try {
				const echo = await request(smp.OP_WRITE, smp.GROUP_OS, smp.OS_ECHO, { d: text },
							   PROBE_TIMEOUT_MS);

				if (echo.r !== text) {
					throw new Error("Not echoed");
				}
			} catch {
				// Unless the link was found too small while trying (or was
				// lost, or is another by now), back to the size known to work.
				if (current() && state.writeSize === WRITE_SIZES[0]) {
					state.writeSize = LARGE_WRITE;
				}
			}
		}
		// Only for the connection it was measured on.
		if (current()) {
			state.packetSize = packet;
		}
		return current() ? packet : LARGE_WRITE;
	};

	state.tuning = { link, done: tune() };
	return state.tuning.done;
}

async function readSlots() {
	const payload = await request(smp.OP_READ, smp.GROUP_IMAGE, smp.IMAGE_STATE);

	return payload.images || [];
}

// ------------------------------------------------------------------ OTA ----

function renderSlots(images) {
	ui.slots.replaceChildren();

	if (!images.length) {
		const row = ui.slots.insertRow();

		row.insertCell().textContent = "No images reported";
		row.cells[0].colSpan = 4;
		return;
	}

	for (const image of images) {
		const row = ui.slots.insertRow();
		const flags = ["active", "confirmed", "pending"].filter((flag) => image[flag]);

		row.insertCell().textContent = image.slot === 0 ? "Running" : "Standby";
		row.insertCell().textContent = image.version;
		row.insertCell().textContent = image.hash ? smp.toHex(image.hash).slice(0, 16) : "–";
		row.insertCell().textContent = flags.join(", ") || "–";
	}
}

async function refreshSlots() {
	const images = await readSlots();

	state.images = images;
	renderSlots(images);
	if (state.build) {
		historyTab.setBoard(state.build, runningImage()?.version ?? null);
	}
	showFirmwareStatus();
	updateControls(); // Upgrade over Bluetooth waits on the board's images
	return images;
}

/** Makes a firmware file the one to upload; get() resolves to its bytes. */
async function selectFirmware(name, get, source = "") {
	state.firmware = null;
	ui.fileInfo.textContent = "";
	ui.fileInfo.classList.remove("error");

	try {
		state.firmware = await smp.loadFirmware(name, await get());
		ui.fileInfo.textContent =
			`${source}${state.firmware.name} · version ${state.firmware.version} · ` +
			`${state.firmware.size.toLocaleString()} bytes`;
	} catch (err) {
		ui.fileInfo.textContent = err.message;
		ui.fileInfo.classList.add("error");
	}
	updateControls();
}

async function chooseFile() {
	const file = ui.file.files[0];

	if (file) {
		await selectFirmware(file.name, async () => new Uint8Array(await file.arrayBuffer()));
	} else {
		state.firmware = null;
		ui.fileInfo.textContent = "";
		updateControls();
	}
}


async function fetchFirmwareFile(name, base = FIRMWARE_DIR) {
	const response = await fetch(base + name, { cache: "no-cache" });

	if (!response.ok) {
		throw new Error(`Could not download ${name} (${response.status})`);
	}
	return response;
}

// Fetches the published build once: its description, and the Bluetooth
// upgrade package, which also tells whether the board already runs it.
async function loadLatest() {
	try {
		const info = await (await fetchFirmwareFile("firmware.json")).json();

		if (!info.dfu || !info.usb) {
			throw new Error("Incomplete firmware description");
		}

		const bytes = new Uint8Array(await (await fetchFirmwareFile(info.dfu)).arrayBuffer());

		state.published = {
			info,
			firmware: await smp.loadFirmware(info.dfu, bytes),
			base: FIRMWARE_DIR,
			// The release the catalog mirror took it from; before the catalog, the rolling one.
			download: info.release && info.usbAsset
				? `https://github.com/${REPO}/releases/download/${info.release}/${info.usbAsset}`
				: RELEASE_DIR + info.usb,
			chosen: null,
		};
		// A build chosen meanwhile stays chosen.
		if (!state.latest?.chosen) {
			setInstallBuild(state.published);
		}
	} catch {
		state.latestFailed = true;
	}
	showFirmwareStatus();
	updateControls();
}

function setInstallBuild(build) {
	state.latest = build;
	if (build) {
		ui.usbDownload.href = build.download;
	}
}

/**
 * The History tab: install this build rather than the published one, or go
 * back to that with null. Not while an upgrade runs.
 */
function chooseBuild(build) {
	if (state.busy) {
		throw new Error("An upgrade is under way: choose a build when it is done.");
	}
	setInstallBuild(build || state.published);
	showFirmwareStatus();
	updateControls();
}

/** One line on where the board stands against the latest build. */
function showFirmwareStatus() {
	const latest = state.latest;
	const running = runningImage();
	let text;
	let kind = "";
	let badge = "";

	// How to get Upgrade over USB, which shows only for a board in USB mode.
	const toUsb = usb.DRIVE_SUPPORTED
		? "plug it into this computer by USB and double-tap its reset button: " +
		  `Upgrade over USB shows when its drive (${usb.DRIVE_NAMES}) appears.`
		: "open this page in Chrome or Edge on a computer.";

	if (state.usbMode && !state.busy && latest) {
		text = `A board in USB mode is plugged in` +
			(state.usbMode.drive ? ` (drive ${state.usbMode.drive})` : "") +
			`. Press Upgrade over USB to install ${buildCalled()} on it` +
			(state.usbMode.drive ? "." : `: the first time, choose its drive (${usb.DRIVE_NAMES}).`);
		kind = "update";
		badge = "Board in USB mode found";
	} else if (!latest) {
		text = state.latestFailed
			? "The latest firmware could not be downloaded. Check the internet connection and reload."
			: "Checking for the latest firmware…";
	} else if ((legacyFound() || legacyGuide.name) && !running) {
		const names = legacyNames();
		const several = names.length > 1;
		const how = usb.DRIVE_SUPPORTED ? "follow the steps below, in their order." : toUsb;

		text = (several
			? `Legacy Catos were found (${names.join(", ")}). They ` +
			  "can only be upgraded over USB, one at a time: for each, " + how +
			  " Their settings and paired devices are not kept."
			: `A legacy Cato (${names[0]}) was found. It can only be ` +
			  "upgraded over USB: " + how + " Its settings and paired devices are not kept.");
		kind = "update";
		badge = "Legacy Cato found";
	} else if (!BLUETOOTH) {
		text = usb.DRIVE_SUPPORTED
			? "To upgrade the board, " + toUsb
			: "This browser has no Bluetooth: open the page in Chrome or Edge to upgrade the board.";
	} else if (!running) {
		text = "Connect to check the board's firmware.";
	} else if (boardUpToDate()) {
		text = latest.chosen ? "The board runs the chosen build." : "The board has the latest firmware.";
		kind = "ok";
		badge = latest.chosen ? "Installed" : "Up to date";
	} else if (boardIsAhead()) {
		text = `This board's flash layout is newer than ${buildCalled()}'s, which was made for ` +
			"an earlier flash layout and cannot be installed on it.";
	} else if (!fitsBoard(latest.firmware)) {
		text = (latest.chosen ? `${buildCalled()} is ready to install`.replace(/^t/, "T")
			: "A newer firmware is available") + ". It changes the board's flash layout, so this " +
			"once it has to be installed over USB: " + toUsb +
			" Settings and paired devices are kept.";
		kind = "update";
		badge = latest.chosen ? "Build chosen" : "Update available";
	} else if (latest.chosen) {
		text = `${buildCalled()} is ready to install.`.replace(/^t/, "T");
		kind = "update";
		badge = "Build chosen";
	} else {
		text = "A newer firmware is available.";
		kind = "update";
		badge = "Update available";
	}

	ui.firmwareStatus.textContent = text;
	ui.firmwareStatus.className = kind;
	ui.firmwareBadge.textContent = badge;

	if (latest) {
		const built = new Date(latest.info.built);
		const when = Number.isNaN(built.getTime())
			? ""
			: `, built ${built.toLocaleDateString(undefined, { dateStyle: "medium" })}`;

		ui.firmwareLatest.textContent = (latest.chosen
			? `Chosen: ${latest.chosen.label}${when}`
			: `Latest: version ${latest.info.version}${when}`) +
			(running ? ` · On the board: version ${running.version}` : "");
	}
}

function setProgress(fraction, text) {
	ui.progress.value = fraction;
	ui.progressText.textContent = text;
}

/**
 * Sends the image to the board's standby slot.
 *
 * The board takes a while over each request (it erases and writes flash), and
 * the link takes about as long to carry one. So a few requests are kept in
 * flight: the next is on its way while the board works on the last. Each says
 * where in the image it belongs, the board takes them in the order sent, and
 * every answer says where the board has got to. An answer that is not where
 * its request ended (the board dropped or refused one) puts the upload back
 * in step: those in flight are let land, and sending carries on from where
 * the board says it is. That also resumes a partial upload.
 */
async function uploadImage(image) {
	const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", image));
	// As large as the board takes: write() splits a packet into as many
	// writes as the link needs, and the board reassembles them.
	const packetSize = await tuneLink();
	const depth = state.depth;

	const run = async () => {
		const started = performance.now();
		const flight = []; // { end, response }, in the order sent
		let next = 0; // where the next request starts
		let done = 0; // how far the board has said it has got
		let stalled = 0;

		if (!smpLinked()) {
			throw new Error("Not connected");
		}
		assembler.reset();
		try {
			while (done < image.length) {
				// The first request goes alone: it starts the upload, and
				// its answer says where a partial one resumes.
				while (flight.length < (done === 0 ? 1 : depth) && next < image.length) {
					const seq = nextSeq();
					const chunk = smp.encodeUploadChunk(image, sha, next, seq, packetSize);

					flight.push({ end: chunk.next, response: fly(seq, chunk.packet) });
					next = chunk.next;
				}

				const { end, response } = flight.shift();
				let { off } = await response;

				if (typeof off !== "number") {
					throw new Error("Board sent an unexpected upload response");
				}
				if (off !== end) {
					// Out of step. The answers still to come say where the
					// board ends up.
					for (const later of flight.splice(0)) {
						const payload = await later.response;

						if (typeof payload.off === "number") {
							off = payload.off;
						}
					}
					stalled = off <= done ? stalled + 1 : 0;
					if (stalled > 3) {
						throw new Error("Upload is not making progress");
					}
					next = off;
				}
				done = off;

				const seconds = (performance.now() - started) / 1000;
				const rate = done / 1024 / Math.max(seconds, 0.1);

				setProgress(done / image.length,
					    `${Math.round((done / image.length) * 100)}% · ${rate.toFixed(1)} kB/s`);
			}
		} finally {
			dropFlight(new Error("Upload stopped"));
		}
	};

	// In the queue of requests, so that no other is sent among these.
	const result = smpQueue.then(run);

	smpQueue = result.catch(() => {});
	return result;
}

async function waitForReboot(hid) {
	const deadline = Date.now() + REBOOT_TIMEOUT_MS;

	if (hid) {
		// The computer reconnects to the board by itself, and the page takes
		// the HID link up again when it does (autoLink()).
		while ((state.cc === hid || state.hid === hid) && Date.now() < deadline) {
			await sleep(250);
		}
		while (!smpLinked() && Date.now() < deadline) {
			await sleep(1000);
			// Not waiting on a look that never ends: the deadline still counts.
			await Promise.race([autoLink(), sleep(Math.max(0, deadline - Date.now()))]);
		}
		if (!smpLinked()) {
			throw new Error("The board did not come back after the reset. Reconnect to check its state.");
		}
		return;
	}

	// Wait for the link to drop, then for the board to come back.
	while (state.device.gatt.connected && Date.now() < deadline) {
		await sleep(250);
	}

	while (Date.now() < deadline) {
		await sleep(3000);
		try {
			await openServices();
			return;
		} catch {
			// Still swapping images; try again.
		}
	}
	throw new Error("The board did not come back after the reset. Reconnect to check its state.");
}

async function upgrade(firmware) {
	ui.log.replaceChildren();
	if (!fitsBoard(firmware)) {
		log("This firmware is built for another flash layout than the board has, and cannot " +
		    "be installed over Bluetooth. Upgrade over USB instead.", "error");
		return;
	}
	state.busy = true;
	updateControls();
	ui.upgradeProgress.hidden = false;

	try {
		log(`Uploading version ${firmware.version}…`);
		setProgress(0, "0%");
		await uploadImage(firmware.image);
		log("Upload complete.");

		const uploaded = (await refreshSlots()).find((image) => image.slot === 1);

		if (!uploaded) {
			throw new Error("The uploaded image does not appear in the standby slot");
		}

		await request(smp.OP_WRITE, smp.GROUP_IMAGE, smp.IMAGE_STATE,
			      { hash: uploaded.hash, confirm: false });
		log("Image marked for a test boot. Resetting the board…");

		const hid = state.cc || state.hid; // the upgrade's way, or null for paired Bluetooth

		state.expectDisconnect = true;
		await request(smp.OP_WRITE, smp.GROUP_OS, smp.OS_RESET).catch(() => {
			// The board may reset before its reply gets through.
		});

		setProgress(1, "Swapping images…");
		await waitForReboot(hid);
		state.expectDisconnect = false;
		if (!hid) {
			onConnected();
		}

		const running = (await refreshSlots()).find((image) => image.slot === 0);
		const sameImage = running?.hash && smp.toHex(running.hash) === smp.toHex(uploaded.hash);

		if (sameImage && running.confirmed) {
			log(`Done. The board is running version ${running.version}.`, "ok");
			setProgress(1, "Done");
		} else if (sameImage) {
			log(`Version ${running.version} is running but has not confirmed itself yet. ` +
			    "If it does not, the board reverts on its next reset.", "warn");
			setProgress(1, "Running, not confirmed");
		} else {
			throw new Error("The board is still on its previous firmware: it did not accept " +
					"the new one. Upgrading over USB will get it there.");
		}
	} catch (err) {
		log(err.message, "error");
		setProgress(0, "Failed");
	} finally {
		state.expectDisconnect = false;
		state.busy = false;
		updateControls();
		busyEnded();
	}
}

// ------------------------------------------------------------------- UI ----

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(text, kind = "") {
	const line = document.createElement("li");

	line.textContent = text;
	if (kind) {
		line.className = kind;
	}
	ui.log.append(line);
	line.scrollIntoView({ block: "nearest" });
}

/**
 * The state of the connection, beside the board's name. Being disconnected
 * is not put in words, nor is trying to reconnect: the Connect button says
 * the one, and an amber dot alone the other.
 */
function setStatus(kind, text) {
	const quiet = text === "Disconnected" || text === "Reconnecting…";

	ui.status.dataset.state = kind;
	ui.status.textContent = quiet ? "" : text;
	if (text === "Reconnecting…") {
		ui.status.title = "Trying to reconnect";
		ui.status.setAttribute("aria-label", "Trying to reconnect");
	} else {
		ui.status.title = "";
		ui.status.removeAttribute("aria-label");
	}
}

function updateControls() {
	const connected = linked();
	const smpConnected = smpLinked();

	// One button, two states: Connect, and Disconnect for as long as there is
	// a connection or one is being won back.
	const on = connected || state.legacyLink || Boolean(state.reconnect) || state.linkWait;

	ui.connect.textContent = on ? "Disconnect" : "Connect";
	ui.connect.classList.toggle("primary", !on);
	ui.connect.classList.toggle("disconnect", on);
	ui.connect.setAttribute("aria-pressed", String(on));
	ui.connect.title = (state.reconnect || state.linkWait) && !connected && !state.legacyLink
		? "Stop trying to reconnect" : "";
	ui.connect.disabled = state.busy;
	ui.refresh.disabled = !smpConnected || state.busy;
	ui.file.disabled = state.busy;
	// A legacy Cato takes this firmware over USB and no other way.
	const usbOnly = legacyFound() && !connected;

	// Shown only for a board connected now that can take the latest build
	// over Bluetooth and does not have it (bleUpgradeBlocker); disabled while
	// anything is under way.
	const bleBlocker = bleUpgradeBlocker();
	ui.upgradeBle.hidden = Boolean(bleBlocker);
	ui.firmwareAdvanced.hidden = usbOnly;
	// Kept while an upgrade over USB runs (its steps showing): the board
	// leaves USB mode as it installs.
	ui.upgradeUsb.hidden = !usbOffered() && !(state.busy && !ui.usbPanel.hidden);
	// Beside it, with Developer mode on (index.html): the way back.
	ui.revertUsb.hidden = ui.upgradeUsb.hidden;
	ui.revertUsb.disabled = state.busy;
	ui.upgradeUsb.classList.toggle("primary", usbOnly || !BLUETOOTH || Boolean(state.usbMode) ||
		(connected && !smpConnected));

	ui.upload.disabled = !smpConnected || state.busy || !state.firmware;
	ui.upgradeBle.disabled = state.busy || Boolean(bleBlocker);
	// Writing a build for the earlier layout over a board that has moved on
	// leaves it unable to start, until a current build is written by USB.
	ui.upgradeUsb.disabled = state.busy || !state.latest || boardIsAhead();
	if (!BLUETOOTH && !links.SERIAL_SUPPORTED && !links.HID_SUPPORTED) {
		ui.connect.disabled = true;
	}
	ui.usbFindLegacy.disabled = state.busy;
	ui.usbFind.disabled = state.busy;
	ui.usbDrive.disabled = state.busy;
	// The console has nothing to talk to without a board: it and its button
	// are dimmed (index.html).
	document.body.classList.toggle("no-board", !connected);
	// The tabs are for a board that is there: also while an upgrade waits for
	// it to restart, which the Upgrade tab is showing the progress of.
	// And for a legacy Cato picked with Connect that has gone off Bluetooth
	// on its way to USB mode, whose guide is on the Upgrade tab.
	layout.setConnected(connected || state.legacyLink || state.busy || Boolean(state.legacyPicked));
	// No shell commands while an upgrade has the link busy.
	controls.setConnected(connected && !state.busy);
	files.setConnected(smpConnected);
	mic.setAvailable(connected, state.busy);
	tv.setAvailable(connected, state.busy);
	renderLegacyGuide();
}

ui.connect.addEventListener("click", async () => {
	if (linked() || state.legacyLink) {
		disconnect();
		return;
	}
	if (state.reconnect || state.linkWait) {
		stopReconnecting();
		return;
	}
	try {
		await connect();
	} catch (err) {
		// Closing the device chooser is not an error worth reporting.
		if (err.name !== "NotFoundError") {
			setStatus("disconnected", "Disconnected");
			log(`Could not connect: ${err.message}`, "error");
		}
		updateControls();
	}
});

ui.refresh.addEventListener("click", () => {
	refreshSlots().catch((err) => log(`Could not read image list: ${err.message}`, "error"));
});
ui.file.addEventListener("change", chooseFile);
ui.upload.addEventListener("click", () => upgrade(state.firmware));
ui.upgradeBle.addEventListener("click", () => {
	// Things may have changed since the button was last brought up to date.
	if (state.busy || bleUpgradeBlocker()) {
		updateControls();
		return;
	}
	ui.usbPanel.hidden = true;
	upgrade(state.latest.firmware);
});

// ------------------------------------------------------ Upgrade over USB ---
//
// One press does as much as the browser lets it: restart the board into USB
// mode (where it is a drive, see usb.DRIVE_NAMES), then write the firmware file onto
// that drive. The browser has the user pick a USB device and the drive the
// first time; after that the page may use them without asking.

const DRIVE_WAIT_MS = 12000; // a restart into USB mode takes a few seconds
const DOUBLE_TAP_WAIT_MS = 60000;
const DOUBLE_TAP = "Double-tap the board's reset button";

/** The remembered drives the page may write to. */
async function usableDrives(ask = false) {
	const drives = [];

	for (const drive of await usb.rememberedDrives()) {
		if (await usb.mayWriteDrive(drive, ask)) {
			drives.push(drive);
		}
	}
	return drives;
}

function showUsbResult(text, kind = "") {
	ui.usbResult.textContent = text;
	ui.usbResult.className = `note ${kind}`;
}

/** The USB file of a build (the one to install now, by default). */
async function downloadUsbFirmware(build = state.latest) {
	const name = build.info.usb;
	const bytes = new Uint8Array(await (await fetchFirmwareFile(name, build.base)).arrayBuffer());

	if (!usb.isUf2(bytes)) {
		throw new Error(`${name} is not a firmware file`);
	}
	return bytes;
}

let usbAttempt = 0; // counts presses, so that an overtaken wait can tell

function usbBusy(busy) {
	if (busy) {
		usbAttempt++;
	}
	state.busy = busy;
	updateControls();
	if (!busy) {
		busyEnded();
	}
}

// An upgrade waits, not busy, while the user double-taps the board or picks
// its drive, and another press may start a new attempt meanwhile. So an
// attempt takes the page back only if it is still the latest (usbResume), and
// at its end lets go only of what is still its own (usbRelease): never of a
// newer attempt's hold.
function usbResume() {
	state.busy = true;
	updateControls();
}

function usbRelease(attempt) {
	if (attempt === usbAttempt) {
		usbBusy(false);
	}
}

/** Starts an upgrade: gets the board into USB mode by whatever way needs no asking. */
async function upgradeOverUsb() {
	if (!usbOffered() || state.busy) {
		updateControls(); // the board left USB mode since the button was shown
		return;
	}
	// A board already in USB mode is installed on straight away, below,
	// whatever else is about.
	if (!linked() && legacyFound() && !state.usbMode) {
		await upgradeLegacy();
		return;
	}
	endGuide(true);
	ui.usbPanel.hidden = false;
	ui.usbChoices.hidden = true;
	ui.usbDrive.hidden = true;
	ui.log.replaceChildren();
	usbBusy(true);

	const mine = usbAttempt;

	try {
		// First, while the press still counts for the browser's permission.
		const drives = await usableDrives(true);
		const mounted = await usb.mountedDrive(drives);

		if (mounted) {
			await installFromDrive(mounted);
			return;
		}

		let kind = null;

		if (linked()) {
			showUsbResult("Restarting the board into USB mode…");
			await shell.fire("bootloader");
			kind = usb.KIND_CURRENT;
		} else {
			showUsbResult("Looking for the board on USB…");
			kind = await usb.restartKnownIntoUsbMode();
		}

		if (kind) {
			await afterRestart(kind, drives);
		} else {
			ui.usbFindLegacy.hidden = !usb.HID_SUPPORTED;
			ui.usbFind.hidden = !usb.SERIAL_SUPPORTED;
			ui.usbChoices.hidden = !usb.HID_SUPPORTED && !usb.SERIAL_SUPPORTED;
			ui.usbDrive.hidden = !usb.DRIVE_SUPPORTED;
			showUsbResult(ui.usbChoices.hidden
				? `${DOUBLE_TAP} to put it in USB mode.`
				: "Plug the board into this computer and choose what it is. If its " +
				  `drive (${usb.DRIVE_NAMES}) is already showing, choose the drive instead.`);
		}
	} catch (err) {
		showUsbResult(`Could not upgrade over USB (${err.message}). ${DOUBLE_TAP} to put ` +
			      "the board in USB mode, then choose its drive.", "error");
		ui.usbDrive.hidden = !usb.DRIVE_SUPPORTED;
	} finally {
		usbRelease(mine);
	}
}

/**
 * The board has been told to restart into USB mode: carry on to its drive.
 * A board that does not get there has to be double-tapped.
 */
async function afterRestart(kind, drives) {
	const found = kind === usb.KIND_BOOTLOADER
		? `Found ${usb.describe(kind)}.`
		: `Found ${usb.describe(kind)} and told it to restart into USB mode.`;

	ui.usbChoices.hidden = true;

	if (!usb.DRIVE_SUPPORTED) {
		ui.usbManual.open = true;
		showUsbResult(`${found} A drive named ${usb.DRIVE_NAMES} appears: download the ` +
			      "firmware file and copy it there. If no drive appears, " +
			      `${DOUBLE_TAP.toLowerCase()}.`, "ok");
		return;
	}

	drives = drives || await usableDrives();
	if (kind === usb.KIND_UNKNOWN) {
		showUsbResult(`Found ${usb.describe(kind)}. ${DOUBLE_TAP} to put it in USB ` +
			      "mode.", "error");
	} else if (!drives.length) {
		ui.usbDrive.hidden = false;
		showUsbResult(`${found} When the drive named ${usb.DRIVE_NAMES} appears, choose ` +
			      "it to install the firmware. If none appears within a few seconds, " +
			      `${DOUBLE_TAP.toLowerCase()}.`, "ok");
		return;
	} else {
		showUsbResult(`${found} Waiting for its drive…`);
	}

	let drive = kind === usb.KIND_UNKNOWN
		? null
		: await usb.waitForDrive(drives, DRIVE_WAIT_MS);

	if (!drive) {
		// It did not switch by itself. Its drive may be one not seen before
		// (the two names), so the button stays while known drives are watched.
		ui.usbDrive.hidden = false;
		showUsbResult(`The board did not switch to USB mode. ${DOUBLE_TAP}` +
			      (drives.length ? "." : ", then choose its drive " +
			      `(${usb.DRIVE_NAMES}).`), "error");
		if (!drives.length) {
			return;
		}
		// Not busy meanwhile, so that the drive can be chosen by hand.
		usbBusy(false);

		const attempt = usbAttempt;

		drive = await usb.waitForDrive(drives, DOUBLE_TAP_WAIT_MS);
		if (!drive || attempt !== usbAttempt) {
			return;
		}
		usbResume();
	}
	await installFromDrive(drive);
}

/**
 * Writes the latest firmware onto the board's drive, then checks that the
 * board started it: one that cannot start its firmware comes straight back as
 * a drive, and a legacy Cato whose firmware was not replaced comes back on
 * Bluetooth as it was.
 */
async function installFromDrive(drive) {
	const legacy = guide.active ? guide.name : legacyGuide.name;

	ui.usbChoices.hidden = true;
	ui.usbDrive.hidden = true;
	// A restart that had to be done by hand stays marked as having failed.
	if (guide.active && ui.usbGuide.children[1].dataset.state !== "failed") {
		guideStep(1, "done");
	}
	guideStep(2, "done");

	if (!guide.bytes) {
		guideStep(0, "doing");
		showUsbResult("Downloading the firmware…");
	}

	// The build this install is of, from here to its end.
	const build = guide.bytes && guide.build ? guide.build : state.latest;
	const bytes = guide.bytes || await downloadUsbFirmware(build);

	guideStep(0, "done");
	guideStep(3, "doing");
	showUsbResult("Installing. Leave the board plugged in.");
	ui.upgradeProgress.hidden = false;
	try {
		const taken = await usb.installOnDrive(drive, build.info.usb, bytes,
			(fraction) => setProgress(fraction, `${Math.round(fraction * 100)} %`));

		if (!taken) {
			guideStep(3, "failed");
			ui.usbDrive.hidden = false;
			showUsbResult("The board did not take the firmware. Choose the drive to " +
				      "try again.", "error");
			return;
		}
		guideStep(3, "done");
		guideStep(4, "doing");
		setProgress(1, "Installed");
		showUsbResult("Installed. Checking that the board starts the new firmware…");

		const started = await usb.driveStaysGone(drive, STARTED_CHECK_MS);

		if (!started) {
			guideStep(4, "failed");
			ui.usbDrive.hidden = false;
			showUsbResult("The board went back to USB mode instead of starting the new " +
				      "firmware. Choose the drive to install it again.", "error");
		} else if (legacy && await usb.legacyConnected(legacy)) {
			guideStep(4, "failed");
			showUsbResult(`${legacy} is back on Bluetooth with its earlier firmware: the ` +
				      "upgrade did not take. Press Upgrade over USB to try again.", "error");
		} else {
			guideStep(4, "done");
			showUsbResult(`Firmware ${build.info.version} is installed and the board ` +
				      "has started it." + (legacy
				? ` It is a new device now: it is called Cato_ and four characters, has default settings, and is paired with nothing. Remove ${legacy} in this computer's Bluetooth settings, then press Connect and pick the new name. The Firmware card then shows the version it runs.`
				: ""), "ok");
			state.legacyPicked = null;
			endGuide();
			endLegacyGuide();
			showFirmwareStatus();
		}
	} finally {
		ui.upgradeProgress.hidden = true;
	}
}

// ----------------------------------------------------- Revert over USB ---
//
// The way back to a legacy Cato: recovery.uf2 (built by tools/recovery, served
// with the page) puts back the legacy firmware and its flash layout, and on
// the board's next start wipes its settings, paired devices and files. Only
// a board already in USB mode, and only with Developer mode on.

const RECOVERY_FILE = "recovery.uf2";
const RECOVERY_VERSION = "1.0.1";

async function revertOverUsb() {
	if (!usbOffered() || state.busy) {
		updateControls();
		return;
	}
	if (!await ask(`Revert the board to the legacy Cato firmware ${RECOVERY_VERSION}?\n\n` +
		       "Everything on it is erased: settings, paired devices and files. It then " +
		       "starts as a legacy Cato on its first day, and can be upgraded again over USB.",
		       { action: "Revert", danger: true })) {
		return;
	}
	// The board may have left USB mode, or something else started, meanwhile.
	if (!usbOffered() || state.busy) {
		updateControls();
		return;
	}
	endGuide(true);
	ui.usbPanel.hidden = false;
	ui.usbChoices.hidden = true;
	ui.usbDrive.hidden = true;
	ui.log.replaceChildren();
	usbBusy(true);

	const mine = usbAttempt;

	try {
		// The drive first, while the press on Revert still counts for the browser.
		let drive = await usb.mountedDrive(await usableDrives(true));

		if (!drive) {
			showUsbResult(`Choose the board's drive, named ${usb.DRIVE_NAMES}…`);
			drive = await usb.chooseDrive();
		}

		showUsbResult(`Downloading the legacy firmware ${RECOVERY_VERSION}…`);

		const response = await fetch(RECOVERY_FILE, { cache: "no-cache" });

		if (!response.ok) {
			throw new Error(`${RECOVERY_FILE} could not be downloaded (${response.status})`);
		}

		const bytes = new Uint8Array(await response.arrayBuffer());

		if (!usb.isUf2(bytes)) {
			throw new Error(`${RECOVERY_FILE} is not a firmware file`);
		}

		showUsbResult("Reverting. Leave the board plugged in.");
		ui.upgradeProgress.hidden = false;

		const taken = await usb.installOnDrive(drive, RECOVERY_FILE, bytes,
			(fraction) => setProgress(fraction, `${Math.round(fraction * 100)} %`));

		if (!taken) {
			showUsbResult("The board did not take the file. Press Revert over USB to try again.", "error");
			return;
		}
		setProgress(1, "Written");
		showUsbResult("Written. The board is wiping itself, its red LED lit, and restarting…");
		if (!await usb.driveStaysGone(drive, STARTED_CHECK_MS)) {
			showUsbResult("The board went back to USB mode instead of starting the legacy " +
				      "firmware. Press Revert over USB to try again.", "error");
			return;
		}
		showUsbResult(`Reverted: the board runs the legacy Cato firmware ${RECOVERY_VERSION} ` +
			      "with nothing kept from before, and its drive is AULI_CATO again. Remove it " +
			      "in this computer's Bluetooth settings, then pair again.", "ok");
	} catch (err) {
		showUsbResult(err.name === "AbortError"
			? "Nothing was chosen: the board was not changed."
			: err.name === "NotFoundError"
			? `That is not the board's drive. Choose the one named ${usb.DRIVE_NAMES}.`
			: `Could not revert (${err.message}). The board was not changed if it is still ` +
			  "in USB mode.", "error");
	} finally {
		ui.upgradeProgress.hidden = true;
		usbRelease(mine);
	}
}

// ------------------------------------------------ Upgrading a legacy Cato ---
//
// A legacy Cato is found over Bluetooth, where it takes the command to restart
// into USB mode, and upgraded over USB, where its drive then appears. Each
// step is shown, and none is taken for done until it has been seen to be:
//
//   1. The firmware is downloaded first, so that nothing has been done to
//      the Cato if that fails.
//   2. The command is sent. The Cato does not answer it: it has worked when
//      the Cato drops off Bluetooth.
//   3. Its drive appears. A Cato that is not plugged in finds no USB and goes
//      back to normal after a few seconds, which shows as it returning on
//      Bluetooth: the user is told to plug it in. One that does neither has
//      to be double-tapped, as does one that never restarted.
//   4. The firmware is written, and 5. seen to have started (installFromDrive).

const GUIDE_STEPS = [
	"Download the firmware",
	"Restart the Cato into USB mode, over Bluetooth",
	"Check that it restarted and is on USB",
	"Install the firmware",
	"Check that the new firmware started",
];
const LEGACY_GONE_MS = 8000; // to drop off Bluetooth once told to restart
const LEGACY_DRIVE_MS = 20000; // for its drive to mount, or for it to come back instead
const STARTED_CHECK_MS = 10000; // watching that the new firmware stays up
const DOUBLE_TAP_LEGACY = "With the Cato plugged into this computer, double-tap its reset " +
	"button (two quick presses)";

// The legacy upgrade under way: which Cato, and the firmware already fetched,
// of the build it was fetched for: another chosen on the History tab while the
// user is busy with the board is not mixed with it.
const guide = { active: false, name: null, bytes: null, build: null };

function startGuide(name) {
	guide.active = true;
	guide.name = name;
	guide.bytes = null;
	guide.build = null;
	ui.usbGuide.replaceChildren(...GUIDE_STEPS.map((text) => {
		const item = document.createElement("li");

		item.textContent = text;
		return item;
	}));
	ui.usbGuide.hidden = false;
}

/** Marks a step "doing", "done" or "failed". Nothing happens outside a legacy upgrade. */
function guideStep(index, stepState) {
	if (guide.active) {
		ui.usbGuide.children[index].dataset.state = stepState;
	}
}

function endGuide(hide = false) {
	guide.active = false;
	guide.name = null;
	guide.bytes = null;
	guide.build = null;
	if (hide) {
		ui.usbGuide.hidden = true;
	}
}

/**
 * After the restart command: the Cato's drive if it mounts, "back" if the
 * Cato returns on Bluetooth instead, null if neither happens in time. Without
 * a drive the page may look at, only the return can be seen.
 */
async function legacyDriveOrReturn(name, drives, attempt) {
	const deadline = Date.now() + LEGACY_DRIVE_MS;

	while (Date.now() < deadline && attempt === usbAttempt) {
		const drive = await usb.mountedDrive(drives);

		if (drive) {
			return drive;
		}
		if (await usb.legacyConnected(name)) {
			return "back";
		}
		await sleep(400);
	}
	return null;
}

function legacyNotOnUsb(name) {
	guideStep(2, "failed");
	ui.usbDrive.hidden = true;
	showUsbResult(`${name} restarted, found no USB connection, and went back to normal. ` +
		      "Plug it into this computer with a USB cable (one that carries data, not " +
		      "only power), then press Upgrade over USB again.", "error");
}

/**
 * Upgrades a legacy Cato. With choose, or when more than one is connected,
 * the user picks it in the browser's list first.
 */
async function upgradeLegacy(choose = false) {
	ui.usbPanel.hidden = false;
	ui.usbChoices.hidden = true;
	ui.usbDrive.hidden = true;
	ui.log.replaceChildren();
	endGuide(true);
	usbBusy(true);

	const attempt = usbAttempt;

	try {
		// While the press still counts for the browser: the Cato first, if it
		// has to be picked, since that cannot be asked later.
		// The one picked with Connect if there is one, else the only one known.
		const known = choose ? [] : await usb.knownLegacyCatos();
		const wanted = state.legacyPicked;
		let cato = known.find((entry) => wanted && usb.sameLegacy(entry.name, wanted)) ||
			(known.length === 1 && !wanted ? known[0] : null);

		if (!cato) {
			showUsbResult(known.length > 1
				? "More than one legacy Cato is connected. Choose the one to upgrade in " +
				  "the list the browser shows…"
				: "Choose the legacy Cato in the list the browser shows…");
			cato = await usb.chooseLegacyCato();
			if (!cato) {
				showUsbResult("Nothing was chosen.");
				return;
			}
		}

		const { name, device } = cato;
		// If the Cato had to be picked, that used up the press: the drive is
		// then looked at only if the page already may.
		const drives = await usableDrives(known.includes(cato));

		startGuide(name);

		guideStep(0, "doing");
		showUsbResult("Downloading the firmware…");
		try {
			guide.build = state.latest;
			guide.bytes = await downloadUsbFirmware(guide.build);
		} catch (err) {
			guideStep(0, "failed");
			showUsbResult(`Could not download the firmware (${err.message}). Nothing was ` +
				      `done to ${name}. Check the internet connection and try again.`, "error");
			return;
		}
		guideStep(0, "done");

		// Already in USB mode, by a double-tap: straight to installing.
		const mounted = await usb.mountedDrive(drives);

		if (mounted) {
			await installFromDrive(mounted);
			return;
		}

		guideStep(1, "doing");
		showUsbResult(`Telling ${name} to restart into USB mode…`);

		let restarted = false;
		// Firmware before 1.0.0 takes no commands over Bluetooth: it is
		// upgraded by a double-tap. Set to its version, or "" if it did not
		// answer "init" (which such firmware does not).
		let tooOld = null;

		try {
			const { restarting, version } = await usb.sendLegacyToUsbMode(device);

			if (restarting) {
				log(`${name} has firmware ${version.text}: told it to restart into USB mode.`);
				restarted = await usb.waitForLegacy(name, false, LEGACY_GONE_MS);
			} else {
				tooOld = version ? version.text : "";
			}
		} catch (err) {
			console.warn("Restarting the legacy Cato:", err.message);
		}

		let found = null;

		if (restarted) {
			guideStep(1, "done");
			guideStep(2, "doing");
			if (drives.length) {
				showUsbResult(`${name} has restarted. Waiting for its drive…`);
			} else {
				// The page has no drive it may look at yet: the user points
				// it at the one that appears. Meanwhile the Cato is watched
				// for coming back, which means it is not plugged in.
				ui.usbDrive.hidden = false;
				showUsbResult(`${name} has restarted. A drive named ${usb.DRIVE_NAMES} ` +
					      "appears within a few seconds: choose it to install the " +
					      "firmware. If none appears, check the USB cable.", "ok");
				usbBusy(false);
				if (await legacyDriveOrReturn(name, drives, attempt) === "back") {
					legacyNotOnUsb(name);
				}
				return;
			}
			found = await legacyDriveOrReturn(name, drives, attempt);
			if (found === "back") {
				legacyNotOnUsb(name);
				return;
			}
		} else if (tooOld !== null) {
			// Not a failure: for this firmware the button is the way.
			ui.usbGuide.children[1].textContent = "Restart the Cato into USB mode: double-tap its reset button";
			guideStep(1, "doing");
		} else {
			guideStep(1, "failed");
		}

		if (!found) {
			// It did not restart, or restarted and shows no drive: the
			// button on the board does what the command could not.
			guideStep(2, "doing");
			ui.usbDrive.hidden = false;
			showUsbResult((restarted
				? `${name} restarted, but no drive appeared. `
				: tooOld !== null
				? `${name} has firmware ${tooOld ? `${tooOld}, ` : ""}older than 1.0.0, which ` +
				  "cannot be told to restart into USB mode over Bluetooth. "
				: `${name} did not restart when told to over Bluetooth. `) +
				`${DOUBLE_TAP_LEGACY}: a drive named ${usb.DRIVE_NAMES} appears. ` +
				(drives.length ? "The upgrade then carries on by itself."
					       : "Then choose that drive."), "error");
			if (!drives.length) {
				return;
			}
			// Not busy meanwhile, so that the drive can be chosen by hand.
			usbBusy(false);

			const waiting = usbAttempt;

			found = await usb.waitForDrive(drives, DOUBLE_TAP_WAIT_MS);
			if (!found || waiting !== usbAttempt) {
				return;
			}
			usbResume();
		}
		await installFromDrive(found);
	} catch (err) {
		showUsbResult(`Could not upgrade the legacy Cato (${err.message}). ` +
			      `${DOUBLE_TAP_LEGACY}, then choose the drive named ${usb.DRIVE_NAMES}.`,
			      "error");
		ui.usbDrive.hidden = !usb.DRIVE_SUPPORTED;
	} finally {
		usbRelease(attempt);
		checkLegacy();
	}
}

// Runs one step that the user started with a button.
async function usbStep(waiting, step) {
	usbBusy(true);

	const mine = usbAttempt;

	showUsbResult(waiting);
	try {
		await step();
	} catch (err) {
		showUsbResult({
			AbortError: "Nothing was chosen.",
			NotFoundError: "That is not the board. For the drive, choose the one named " +
				       `${usb.DRIVE_NAMES}; if the board is not listed, ` +
				       `${DOUBLE_TAP.toLowerCase()}.`,
		}[err.name] || `Could not reach the board (${err.message}). ${DOUBLE_TAP} to put ` +
			       "it in USB mode, then choose its drive.", "error");
		ui.usbDrive.hidden = !usb.DRIVE_SUPPORTED;
	} finally {
		usbRelease(mine);
		checkLegacy();
	}
}

ui.upgradeUsb.addEventListener("click", upgradeOverUsb);
ui.revertUsb.addEventListener("click", revertOverUsb);
ui.usbFindLegacy.addEventListener("click", () => upgradeLegacy(true));
ui.usbFind.addEventListener("click", () => {
	endGuide(true); // not a legacy Cato after all
	usbStep("Choose the board in the list the browser shows…",
		async () => afterRestart(await usb.restartSerialIntoUsbMode()));
});
ui.usbDrive.addEventListener("click", () => usbStep(
	`Choose the drive named ${usb.DRIVE_NAMES}…`,
	async () => installFromDrive(await usb.chooseDrive())));

// A legacy Cato the page has been given access to before is noticed as soon
// as it connects to this computer over Bluetooth (the browser reveals no
// others without being asked).
let legacyCheck = 0; // the latest look: one that ends after a later one began is dropped

async function checkLegacy() {
	const mine = ++legacyCheck;
	const catos = await usb.knownLegacyCatos().catch(() => []);
	const names = catos.map((cato) => cato.name);

	if (mine !== legacyCheck) {
		return; // a device came or went meanwhile, and a later look has it
	}
	if (names.join() !== state.legacy.join()) {
		state.legacy = names;
		showFirmwareStatus();
		updateControls();
	}
}

// Each time the Upgrade tab is opened (layout.js marks it "open").
new MutationObserver(() => {
	const open = $("panel-firmware").classList.contains("open");

	if (open && !softwareOpen) {
		checkLegacy();
		checkUsbMode();
		checkLegacyDrive();
	}
	softwareOpen = open;
}).observe($("panel-firmware"), { attributes: true, attributeFilter: ["class"] });

if (usb.HID_SUPPORTED) {
	navigator.hid.addEventListener("connect", checkLegacy);
	navigator.hid.addEventListener("disconnect", checkLegacy);
}
if (usb.SERIAL_SUPPORTED) {
	navigator.serial.addEventListener("connect", checkLegacy);
	navigator.serial.addEventListener("disconnect", checkLegacy);
}
checkLegacy();

// ------------------------------------------------- the legacy guide ---
//
// A legacy Cato seen over Bluetooth is upgraded over USB, and the user gets
// it there: double-click, then plug in, then let the page at its drive. The
// order is the user's to keep, and the guide says so. The page watches for
// the Cato's own drive (AULI_CATO), which means it is plugged in but was not
// double-clicked, and for its drive in USB mode (checkUsbMode), which means it
// is ready: Upgrade over USB then shows.

// A function declaration, not a constant: updateControls() may draw the
// guide before this part of the module has run.
function permissionReminder() {
	return "A browser lets a page use a USB drive only once you have chosen it and " +
		"allowed access: when the browser asks, allow it. If no " +
		`${usb.DRIVE_NAMES} drive appears on this computer, or the browser will not let ` +
		"you choose it or allow access, USB access may be disallowed on this computer: " +
		"consult your IT department.";
}

function legacyNames() {
	return [...new Set([...state.legacy, state.legacyPicked, legacyGuide.name].filter(Boolean))];
}

function endLegacyGuide() {
	legacyDriveCheck++; // a look under way is for the guide that was
	Object.assign(legacyGuide, { name: null, onUsb: false, sawOnUsb: false, note: null });
	ui.legacyGuide.hidden = true;
}

function renderLegacyGuide() {
	if (!legacyGuide.name && !linked() && legacyFound()) {
		legacyGuide.name = legacyNames()[0];
	}

	// While an upgrade over USB runs, its own steps show instead.
	const show = Boolean(legacyGuide.name) && !linked() && Boolean(state.latest) &&
		usb.DRIVE_SUPPORTED && !(state.busy && !ui.usbPanel.hidden);

	ui.legacyGuide.hidden = !show;
	if (!show) {
		return;
	}

	const steps = [...ui.legacyOrder.children];
	const mark = (...marks) => steps.forEach((step, i) => {
		if (marks[i]) {
			step.dataset.state = marks[i];
		} else {
			delete step.dataset.state;
		}
	});
	let text;
	let isError = false;

	if (state.usbMode) {
		mark("done", "done", "done");
		text = `Found the Cato's drive${state.usbMode.drive ? `, ${state.usbMode.drive}` : ""}. ` +
			"Press Upgrade over USB.";
	} else if (legacyGuide.onUsb) {
		mark("doing", "done");
		text = `The Cato is plugged in but not ready: its own drive, ${usb.LEGACY_DRIVE_NAME}, ` +
			"is showing. Double-click its reset button now: two quick presses.";
		isError = true;
	} else if (legacyGuide.note) {
		mark("", "", "doing");
		[text, isError] = legacyGuide.note;
	} else if (legacyGuide.sawOnUsb) {
		mark("done", "done", "doing");
		text = `${usb.LEGACY_DRIVE_NAME} has gone: the double-click worked. Now press Find the ` +
			"Cato's drive and choose AULI-UPDAT.";
	} else {
		mark();
		text = "MyCato does not see the Cato's drive yet. " + permissionReminder();
	}
	ui.legacyFind.hidden = Boolean(state.usbMode);
	ui.legacyFind.disabled = legacyGuide.picking || state.busy;
	ui.legacyNote.textContent = text;
	ui.legacyNote.classList.toggle("error", isError);
}

/** Looks for the legacy Cato's own drive, AULI_CATO: plugged in, not double-clicked. */
async function checkLegacyDrive() {
	if (!legacyGuide.name) {
		return;
	}

	const mine = ++legacyDriveCheck;
	const onUsb = await usb.legacyOnUsb().catch(() => false);

	if (mine !== legacyDriveCheck || !legacyGuide.name || onUsb === legacyGuide.onUsb) {
		return;
	}
	legacyGuide.onUsb = onUsb;
	legacyGuide.sawOnUsb ||= onUsb;
	legacyGuide.note = null; // about how things were
	renderLegacyGuide();
}

ui.legacyFind.addEventListener("click", async () => {
	if (legacyGuide.picking || state.busy) {
		return;
	}
	legacyGuide.picking = true;
	legacyGuide.note = null;
	renderLegacyGuide();
	try {
		// Straight to the chooser, while the press still counts for the browser.
		const { kind } = await usb.pickCatoDrive();

		legacyDriveCheck++; // what was chosen is newer than any look under way
		if (kind === "legacy") {
			legacyGuide.onUsb = true;
			legacyGuide.sawOnUsb = true;
		} else if (kind === "other") {
			legacyGuide.note = ["That is not the Cato's drive. Choose the one named AULI-UPDAT. " +
					    "If it is not there, check the three steps above, in their order.", true];
		} else {
			legacyGuide.onUsb = false;
		}
		await checkUsbMode();
	} catch (err) {
		legacyGuide.note = err.name === "AbortError"
			? [`No drive was chosen. ${permissionReminder()}`, true]
			: err.name === "SecurityError" || err.name === "NotAllowedError"
			? ["This browser is not allowed to open USB drives on this computer. Consult your " +
			   "IT department.", true]
			: [`Could not open the drive (${err.message}). ${permissionReminder()}`, true];
	} finally {
		legacyGuide.picking = false;
		renderLegacyGuide();
	}
});

// ------------------------------------------- a board in USB mode, noticed ---
//
// No browser says when a drive is plugged in. But a board in USB mode is also
// a serial port, and the browser does say when a port it has been allowed
// before is plugged in or out. That is the cue to look at the drives the page
// may write to. A drive is also looked for when the page loads and when the
// Upgrade tab is opened, for a board put in USB mode while the page was not
// looking. Nothing is installed without a press of Upgrade over USB.

let usbModeCheck = 0; // the latest look: one that ends after a later one began is dropped

async function checkUsbMode() {
	const mine = ++usbModeCheck;
	const [ports, drives] = await Promise.all([
		usb.knownBootloaderPorts().catch(() => []),
		usableDrives(false).catch(() => []),
	]);
	const drive = drives.length ? await usb.mountedDrive(drives).catch(() => null) : null;

	if (mine !== usbModeCheck) {
		return;
	}

	const found = ports.length > 0 || Boolean(drive);
	const before = state.usbMode;

	state.usbMode = found ? { drive: drive ? drive.name : null } : null;
	if (JSON.stringify(before) === JSON.stringify(state.usbMode)) {
		return;
	}
	if (found && state.busy && !ui.usbDrive.hidden) {
		// An upgrade is waiting for the drive to be chosen by hand.
		showUsbResult(`A board in USB mode is plugged in: press Choose the board's drive… ` +
			      `and pick ${usb.DRIVE_NAMES}.`, "ok");
	}
	showFirmwareStatus();
	updateControls();
}

if (usb.SERIAL_SUPPORTED) {
	for (const event of ["connect", "disconnect"]) {
		navigator.serial.addEventListener(event, checkUsbMode);
		navigator.serial.addEventListener(event, checkLegacyDrive);
	}
}
checkUsbMode();

// A drive chosen before but whose port never was makes no event: while the
// Upgrade tab is in view it, and a legacy Cato's own drive, are looked for
// every few seconds. Not during an
// upgrade, which watches the drive itself, and one look at a time.
const USB_MODE_POLL_MS = 2000;
let usbModeLooking = false;

setInterval(async () => {
	if (usbModeLooking || state.busy || document.hidden || !usb.DRIVE_SUPPORTED ||
	    !$("panel-firmware").classList.contains("open")) {
		return;
	}
	usbModeLooking = true;
	try {
		await Promise.all([checkUsbMode(), checkLegacyDrive()]);
	} finally {
		usbModeLooking = false;
	}
}, USB_MODE_POLL_MS);

ui.clear.addEventListener("click", () => {
	layout.clear();
	term.focus();
});

window.addEventListener("beforeunload", (event) => {
	if (state.busy) {
		event.preventDefault();
	}
});

// Installable and usable offline (see sw.js).
if ("serviceWorker" in navigator) {
	navigator.serviceWorker.register("sw.js").catch((err) => {
		console.warn("Service worker registration failed:", err);
	});
}

if (!BLUETOOTH) {
	ui.unsupported.hidden = false;
	ui.connect.disabled = true;
	// Bluetooth upgrades are not offered: USB is the way.
	document.body.classList.add("no-bluetooth");
	ui.upgradeUsb.classList.add("primary");
	ui.upgradeUsb.hidden = !usbOffered();
	// Nor, without Bluetooth, is there usually any way to reach USB devices.
	if (!usb.DRIVE_SUPPORTED && document.body.classList.contains("developer")) {
		ui.usbPanel.hidden = false;
		ui.usbManual.open = true;
	}
} else {
	updateControls();
}
setStatus("disconnected", "Disconnected");
loadLatest();
restoreConnection();
