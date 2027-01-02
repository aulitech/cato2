// SPDX-License-Identifier: MIT
//
// The Cato's console (the shell), MCUmgr (upgrades, files) and the rest, over
// its Admin Link on Bluetooth (MyCato's own, never paired): see links.js
// and linksChanged(). Over USB, MyCato only writes firmware onto the drive of
// a Cato in update mode (usb.js).

// First: in the iOS app, it gives the page Bluetooth (native.js).
import { NATIVE } from "./native.js";
import { initControls } from "./controls.js";
import { initArchive, moveBackupMark, wasOffered } from "./archive.js";
import { initFiles } from "./files.js";
import { initOrientation } from "./orientation.js";
import { initPadView } from "./padview.js";
import { initInfoTips } from "./infotips.js";
import { initTextClean } from "./textclean.js";
import { initPages } from "./pages.js";
import { initTopMessages } from "./topmessages.js";
import { initUpgradeAll, moveDriveName } from "./upgradeall.js";
import { initBuffers } from "./buffers.js";
import { initSleepMenu } from "./sleepmenu.js";
import { initBattery, moveReadings } from "./battery.js";
import { initFace } from "./face.js";
import { Cancelled, isMissing, parseControlKeys, runOnLink, ShellError, ShellRunner } from "./shell.js";
import * as smp from "./smp.js";
import * as usb from "./usb.js";
import * as links from "./links.js";
import * as keystore from "./keystore.js";
import { initLayout } from "./layout.js";
import { initRoles } from "./roles.js";
import { initMenu } from "./menu.js";
import { showGuide } from "./guide.js";
import { forgetUsed, moveUsed } from "./pointerfirst.js";
import { forgetRecent, moveRecent } from "./recent.js";
import { initRoom } from "./room.js";
import { Stop } from "./stop.js";
import { initMic } from "./mic.js";
import { initTv } from "./tv.js";
import { initProfiles } from "./profiles.js";
import { onGiveUp } from "./waiting.js";
import { initGestures } from "./gestures.js";
import { initSettings } from "./settings.js";
import { initStart } from "./start.js";
import { initHelper } from "./helper.js";
import { initHistory } from "./history.js";
import { initAccount } from "./account.js";
import { initReport } from "./report.js";
import { ask } from "./dialog.js";
import { backTo, nowAt } from "./back.js";
import { confirmSetup, showPattern } from "./colours.js";
import { initCatos } from "./catos.js";

// This runs once the person has agreed to what MyCato does with their data
// (firstscreen.js, which loads it). Should they take that back, the page is loaded
// again: not in the middle of an upgrade; and in the iOS app a Cato's
// connection outlasts the page, so it is ended first.
window.mycatoFirstScreen.running({
	notNow: () => (state.busy || state.upgradingAll
		? "An upgrade or a file transfer is under way. Untick this once it is done." : ""),
	letGo: async () => {
		if (NATIVE) {
			giveUpLooks();
			await Promise.all(allLinks().filter((link) => !link.remote).map((link) => link.close()));
		}
	},
});

// The page's own errors and warnings, the last PAGE_LOG_MAX of them, for the
// console log a report (Help) can include.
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

// The SMP packet size a board that does not say takes (see tuneLink()).
const LARGE_WRITE = 244;
const MAX_DEPTH = 5; // upload requests in flight at once; the board has a buffer more than this

const SMP_TIMEOUT_MS = 10000;
// The first request of an upload, which may wait for the board to erase the
// whole standby slot (firmware 0.9.5, when it has not done so beforehand).
const SMP_FIRST_UPLOAD_TIMEOUT_MS = 90000;
// After an upgrade's reset: MCUboot swaps the images first, about 40 s for a
// whole image, with no Bluetooth. Looking for the board meanwhile only leaves
// attempts hanging, which Chrome on a Mac does not get over (each later one
// failing too), so the first look waits for most of the swap; then the board
// is looked for, as the USB upgrade does, until it is back.
const REBOOT_TIMEOUT_MS = 300000;
const REBOOT_FIRST_LOOK_MS = 25000;
const REBOOT_STILL_MS = 60000; // "still waiting" this often

const $ = (id) => document.getElementById(id);

// Web Bluetooth is missing in Safari, Firefox and every browser on iOS.
const BLUETOOTH = Boolean(navigator.bluetooth);
// Upgrade over USB is offered wherever the browser can write to a drive: the
// user puts the Cato in update mode by hand, and chooses its drive.
const usbOffered = () => usb.DRIVE_SUPPORTED;

const ui = {
	unsupported: $("unsupported"),
	connect: $("connect"), // hidden: the Catos' list, Add a Cato and Disconnect do what it did
	status: $("status"),
	deviceName: $("device-name"),
	reconnectNote: $("reconnect-note"),
	devicePattern: $("device-pattern"),
	terminal: $("terminal"),
	clear: $("clear"),
	free: $("console-free"),
	firmwareBadge: $("firmware-badge"),
	firmwareStatus: $("firmware-status"),
	firmwareLatest: $("firmware-latest"),
	upgradeBle: $("upgrade-ble"),
	upgradeUsb: $("upgrade-usb"),
	revertUsb: $("revert-usb"),
	usbPanel: $("usb-panel"),
	usbDrive: $("usb-drive"),
	usbResult: $("usb-result"),
	upgradeProgress: $("upgrade-progress"),
	progress: $("progress"),
	progressText: $("progress-text"),
	log: $("log"),
};

// The Catos Chrome on a Mac is stuck on (links.js, Stuck), by id: how many
// connections in a row found no answer to the service lookup. One may be a
// slow link; from the second the top bar says what helps, which is only to
// quit Chrome. Such a Cato is tried less often: each try takes 15 s, in which
// no other Cato is connected to.
const stuck = new Map(); // id → { times, until }
const STUCK_TIMES = 2;
const STUCK_RETRY_MS = 60000;

// The browser's id for the Cato's Admin Link, to find it again after
// a reload or when it comes back. Forgotten on Disconnect: the page then
// connects only when Connect is pressed.
const CONTROL_KEY = "cato-control";
// The browser's id for the Cato connected last, kept apart from the one
// above, which is cleared when key setup fails: only a different Cato goes
// back to the first tab.
const LAST_CATO_KEY = "cato-last-connected";

// The Catos this browser knows, in the top bar (catos.js; see Catos, below).
const catoList = initCatos({
	nav: $("catos"),
	picked: $("cato-picked"),
	list: $("cato-list"),
	menu: $("cato-menu"),
	add: $("cato-add"),
	onSelect: (id) => selectCato(id),
	onLight: (id, status) => catoLight(id, status),
	onAdd: () => addCato(),
});

// The welcome message, with no Cato known: showWelcome().
const welcome = $("welcome");

let softwareOpen = false; // Upgrade (General tab) was showing at the last look, see checkUsbMode()

const state = {
	packetSize: LARGE_WRITE, // the largest SMP packet a transfer sends
	tuning: null, // tuneLink() under way or done, for this connection
	depth: 1, // upload requests the board takes at once, see uploadImage()
	flight: new Map(), // those sent and not yet answered, by sequence number
	seq: 0,
	pending: null, // { seq, resolve, reject, timer }
	// The build Upgrade (General tab) installs: { info, firmware, base, download,
	// chosen }. The published one (loadLatest()) unless another was chosen on
	// Other versions, which gives chosen: { label } (see chooseBuild()).
	latest: null,
	published: null, // the published build, to go back to
	build: null, // { name, features } of the connected board's firmware, from "version"

	latestFailed: false,
	images: [], // what the board last reported
	// A Cato in update mode is plugged in, noticed by itself: { drive }, the
	// name of its drive (one chosen before, so the page may write to it).
	usbMode: null,
	// A legacy Cato's own drive (AULI_CATO), chosen before, is plugged in:
	// not in update mode.
	legacyDrive: false,
	busy: false, // an upgrade is running
	expectDisconnect: false, // a Bluetooth upgrade is resetting the board
	disconnecting: false, // the Bluetooth button shows it (showDisconnecting())
	consoleLocked: false, // typing in the console is off (IMU card live)
	slot: null, // where in flash the connected board's firmware runs from, once known
	firmwareVersion: null, // [major, minor, patch] of the connected board's, from "version"
	cc: null, // links.ControlLink: the board's Admin Link, MyCato's one way to it
	boardName: null, // the connected board's
	autoLink: false, // take up the board's Control link by itself (Connect pressed, not Disconnect)
	linkWait: false, // the Control link went by itself, and the board is waited for
	restoring: false, // after a reload, the first look for the Cato connected to last
	upgradingAll: false, // Upgrade all connected Catos under way (upgradeall.js)
	linkGen: 0, // up by one when reconnecting is given up: a look begun before does not count
	controlBusyUntil: 0, // another MyCato has the Admin Link: not tried again before this
};

// Reconnecting by itself (showReconnect()): when the next look for the Cato
// begins, while waiting between looks, 0 while one is under way; the top
// bar's countdown's timer, while it shows.
let retryAt = 0;
let reconnectTicker = null;

// A build made for one flash layout cannot be installed over Bluetooth on a
// board that has another: that replaces the firmware only, and it would be
// put where it was not built to run. The USB upgrade replaces the bootloader
// too, and moves a board on to the layout of the file it writes. A board's
// layout is known by where its firmware runs from, which "version" says;
// firmware from before it did has the layout that kept the SoftDevice.
const LEGACY_SLOT = 0x33000;
// Where the firmware runs from in each flash layout, oldest first: the one
// that kept the SoftDevice, then slot 0 at 0x6000, then (firmware 0.16.8)
// at 0x7000, with the upgrade slot on the QSPI flash.
const LAYOUT_SLOTS = [LEGACY_SLOT, 0x6000, 0x7000];
// Moving to this layout erases the files (the QSPI flash is shared out anew).
const QSPI_SLOT = 0x7000;

/** Whether a firmware file is for the flash layout the connected board has. */
function fitsBoard(firmware) {
	return !firmware || firmware.loadAddress === null || state.slot === null ||
		firmware.loadAddress === state.slot;
}

/** The published build is for a layout this board has since moved on from. */
function boardIsAhead() {
	if (!state.latest || fitsBoard(state.latest.firmware)) {
		return false;
	}
	const build = LAYOUT_SLOTS.indexOf(state.latest.firmware.loadAddress);
	const board = LAYOUT_SLOTS.indexOf(state.slot);

	return build >= 0 && board >= 0 && build < board;
}

/** The image the connected board runs, once its image list has been read. */
function runningImage() {
	return smpLinked() ? state.images.find((image) => image.slot === 0) ?? null : null;
}

/**
 * The connected board already runs the published build: the very image, or
 * the same version of the same build (Other versions says the same, history.js).
 * The same source built again (the preview build of a release, a local
 * build) is a different image, as the build records its commit, but nothing
 * newer: not offered as an upgrade. A chosen build counts only as the very
 * image, so it can always be installed.
 */
function boardUpToDate() {
	const running = runningImage();
	const latest = state.latest;

	if (Boolean(running?.hash && latest?.firmware?.hash) && smp.toHex(running.hash) === smp.toHex(latest.firmware.hash)) {
		return true;
	}
	if (!running || !latest || latest.chosen || !state.build) {
		return false;
	}
	const version = versionOf(running.version) ?? state.firmwareVersion;
	const published = versionOf(latest.info?.version);

	return Boolean(version && published) && version.join(".") === published.join(".") &&
		state.build.name === (latest.info.variant || "standard");
}

/** A version's [major, minor, patch], from "0.19.2" or "0.19.2+3", or null. */
function versionOf(text) {
	const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ""));

	return match ? match.slice(1, 4).map(Number) : null;
}

/**
 * The connected Cato runs a later version than the published build (a
 * preview build, say): not an upgrade, so not offered. A build chosen in
 * Other versions is still installed when asked.
 */
function boardIsNewer() {
	if (!state.latest || state.latest.chosen || boardUpToDate()) {
		return false;
	}
	const running = versionOf(runningImage()?.version) ?? state.firmwareVersion;
	const latest = versionOf(state.latest.info?.version);

	return Boolean(running && latest) && atLeast(running, latest) && running.join(".") !== latest.join(".");
}

/** How the build Upgrade (General tab) installs is called in what it says. */
function buildCalled() {
	return state.latest?.chosen ? `the chosen build (${state.latest.chosen.label})` : "the latest firmware";
}

/**
 * Why the published build cannot go to the board over Bluetooth now, or ""
 * when it can: a board with this firmware connected, its images read, and a
 * build for its flash layout that it does not already run.
 */
function bleUpgradeBlocker() {
	if (state.upgradingAll) {
		return "All connected Catos are being upgraded: wait until they are done.";
	}
	if (!smpLinked()) {
		return "Connect to the Cato first.";
	}
	if (!state.latest) {
		return state.latestFailed ? "The latest firmware could not be downloaded." : "Checking for the latest firmware…";
	}
	if (!runningImage()) {
		return "Reading the Cato's firmware…";
	}
	if (boardIsAhead()) {
		return `The Cato's flash layout is newer than ${buildCalled()}'s.`;
	}
	if (!fitsBoard(state.latest.firmware)) {
		return `${buildCalled()} changes the flash layout: it cannot go over Bluetooth.`
			.replace(/^t/, "T");
	}
	if (boardUpToDate()) {
		return state.latest.chosen ? "The Cato already runs the chosen build." : "The Cato has the latest firmware.";
	}
	if (boardIsNewer()) {
		return "The Cato's firmware is newer than the latest release.";
	}
	return "";
}

/** Whether a version ([major, minor, patch]) is the one given or later. */
function atLeast(version, wanted) {
	if (!version) {
		return false;
	}
	for (let i = 0; i < 3; i++) {
		if (version[i] !== wanted[i]) {
			return version[i] > wanted[i];
		}
	}
	return true;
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
		// Firmware 0.9.4 says what changed, so the TV tab need not keep looking.
		tv.setNotices(atLeast(state.firmwareVersion, [0, 9, 4]));

		if (match) {
			slot = parseInt(match[1], 16);
		}
		state.build = build
			? { name: build[1], features: build[2].trim() === "none" ? [] : build[2].trim().split(/\s+/) }
			: { name: "standard", features: ["mic", "tv"], assumed: true };
		historyTab.setBoard(state.build, runningImage()?.version ?? null);
	} catch (err) {
		if (!isMissing(err)) {
			// No answer, or an error: not known, and nothing is held back on a guess.
			return;
		}
		// Firmware from before the command existed.
	}
	state.slot = slot;
	showFirmwareStatus();
	updateControls();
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
		shell.type(data).catch(() => {});
	}
}

term.onData(sendInput);

// Cards and the console drawer; told of all output for the popped-out console.
const layout = initLayout({ term, sendInput, showFree });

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
			["Cato", linked()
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
	away: () => layout.tabsAway(),
	open: (name) => layout.openTab(name),
});

// Which tabs the role chosen in Settings shows, and which it may change.
const roles = initRoles({ withhold: wasOffered() ? [] : ["archive"], order: layout.tabOrder });

function consoleWrite(data) {
	term.write(data);
	layout.output(data);
	// With a helper in, their console shows it too (helper is set up further on).
	helper?.consoleOut(data);
}

// The control cards run shell commands over the same stream as the console.
const shell = new ShellRunner({
	send: (text) => sendConsole(encoder.encode(text)),
	display: consoleWrite,
});

const battery = initBattery();
const face = initFace();
// Developer mode: the Link buffers panel, the button before Bluetooth in the top row.
const buffers = initBuffers({ shell });
const sleepMenu = initSleepMenu({ shell, cato: () => state.cc });
const orientation = initOrientation({
	setForward: (axis) => controls.setForward(axis),
});
// The Game controller tab's picture, from the orientation stream.
const padView = initPadView({ orientation });
// Long explanations behind an (i).
initInfoTips();
initTextClean();
// MyCato open in another tab or window too: said in the top bar.
initPages({ note: $("pages-note") });
initTopMessages({ bar: document.querySelector("body > header"), messages: document.querySelector(".top-messages") });
// Before the lists of devices, which use it (room.js).
const makeRoom = initRoom({ shell, cato: () => state.cc });
const controls = initControls({
	shell,
	makeRoom,
	onForward: (axis) => orientation.showForward(axis),
	onSnooze: (snoozing, takesSteps) => sleepMenu.setSnoozing(snoozing, takesSteps),
	onFactoryReset: forgetDevice,
	confirmReset: (message, forget) => archive.confirmReset(message, forget),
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
			state.boardName = name;
			if (state.cc) {
				nameLink(state.cc, name);
				state.cc.named = true;
				if (!state.cc.remote) {
					catoList.note(state.cc.device.id, { name });
				}
			}
		}
	},
	// The blink pattern shows beside the name: the colours on the Cato's light.
	onPattern: (pattern) => showDevicePattern(pattern, state.cc?.device.id ?? null),
	// The board lists its MyCato keys by the first four bytes of their ids.
	cato: () => state.cc,
	controlKeyId: () => (state.cc?.keyId ? smp.toHex(state.cc.keyId.slice(0, 4)) : null),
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

const files = initFiles({ shell, exclusive, pipeline, busy: () => state.busy || state.upgradingAll });
const mic = initMic({ shell, enqueue });
// The firmware catalog is the repository's releases (.github/workflows/
// firmware.yml), whose files the catalog workflow mirrors onto the "firmware"
// branch: a release download cannot be read by a page on another site, the
// branch can. There, firmware.json describes the newest stable standard
// build, "the latest firmware"; Other versions (history.js) offers the rest.
const REPO = "aulitech/cato2";
const FIRMWARE_DIR = `https://raw.githubusercontent.com/${REPO}/firmware/`;

const tv = initTv({
	shell,
	makeRoom,
	onTvs: (addresses) => controls.setTvs(addresses),
	// The app buttons are kept in a file on the Cato (tvstore.js).
	onKept: () => helper?.tvChanged(),
	onSent: (link) => archive.tvChanged(link),
	cato: () => state.cc,
	last: () => rememberedControl() ?? lastCato(),
	known: () => [rememberedControl(), ...catoList.all().map(({ id }) => id)],
	run: (link, command, options) => runOn(link, command, options),
	pipeline,
	busy: () => state.busy || state.upgradingAll,
});
$("wait-archive").addEventListener("click", () => layout.show("archive", "user"));
// Only where there is such a tab: the role, or the site, may have none.
const offerArchive = () => {
	$("wait-archive").hidden = $("tab-archive").hidden;
};
window.addEventListener("roles-applied", offerArchive);
offerArchive();
const gestures = initGestures({ shell, cato: () => state.cc, controls, makeRoom });
const profiles = initProfiles({ shell, controls, cato: () => state.cc });
const catoSettings = initSettings({ shell, eachPeer: controls.eachPeer, describeAction: controls.describeAction,
				    tvKept: tv.kept, version: self.MYCATO_VERSION });
const start = initStart({ shell, orientation, controls, showTab: (name) => layout.show(name, "user"),
	cato: () => state.cc?.device?.id });
// Cancel, while the Cato shown is waited for (waiting.js): what it was asked is given
// up, and the tabs read again what it has, as some of it may have been done.
onGiveUp(() => {
	const all = Object.values(links.CHANGED).reduce((mask, topic) => mask | topic, 0);

	shell.cancel();
	for (const part of [controls, tv, gestures, profiles, start]) {
		part.changed(all);
	}
});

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
		"== Cato console ==",
		...(lines.length ? lines : ["(empty)"]),
		"",
		"== Upgrade log ==",
		...(upgradeLog.length ? upgradeLog : ["(empty)"]),
		"",
		"== Connections ==",
		...(connectLog.length ? connectLog : ["(none)"]),
		"",
		"== Page errors and warnings ==",
		...(pageLog.length ? pageLog : ["(none)"]),
	].join("\n");
}

// Board commands whose answers describe its configuration.
const DIAGNOSTIC_COMMANDS = ["version", "name", "uptime", "bonds", "hid", "imu", "blink", "mic", "tv", "link buffers"];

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

	// MyCato's own settings, but not the signed-in account's token, nor the TV buttons' pictures.
	const settings = {};

	try {
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);

			if (key.startsWith("cato-") && key !== "cato-account" && key !== "cato-tv-pictures") {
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
const allLinks = () => [state.cc, ...behind.values()].filter(Boolean);
/** One command on a Cato connected, shown or behind, and on no other. */
const runOn = (link, command, options = {}) => (state.cc === link
	? shell.run(command, { ...options, quiet: true, when: () => state.cc === link })
	: runOnLink(link, command, options));
const archive = initArchive({ run: runOn, shown: () => state.cc, links: allLinks, account, tvButtons: tv.store,
	busy: () => state.busy || state.upgradingAll, onOffered: (on) => roles.offer("archive", on) });

initReport({ account, collect: collectDiagnostics, onConfig: (config) => archive.setOffered(Boolean(config.archive)) });

// Helper sessions: someone elsewhere uses this page's Cato, or this page a Cato elsewhere.
// A var, so that consoleWrite(), above, finds it unset (not in its dead zone) before here.
var helper = initHelper({
	shell,
	account,
	controls,
	roles,
	start,
	cato: () => (state.cc && !state.cc.remote ? state.cc : null),
	images: () => state.images,
	startNames: async () => {
		const lines = await shell.run("start", { quiet: true, timeout: 3000 });
		const user = lines.map((line) => /^user "(.*)"$/.exec(line)).find(Boolean);

		return { user: user ? user[1] : "" };
	},
	adopt: (link) => adoptCc(link),
	releaseOwn: () => {
		const { cc } = state;

		state.autoLink = false;
		state.linkWait = false;
		stopReconnecting();
		state.cc = null;
		cc?.close();
		// The Catos behind too: they are connected again by themselves when the session ends.
		for (const link of behind.values()) {
			link.close();
		}
		behind.clear();
		linksChanged();
		updateControls();
	},
	consoleWrite: (text) => consoleWrite(text),
	note: (text) => termNote(text),
	updated: () => updateControls(),
	busy: () => state.busy,
	// What a report holds, for MyCato's diagnostics (helper.js).
	collect: () => collectDiagnostics(),
	// Tune steps a helper begins run in Tune's window, opened.
	showStart: () => start.open(),
	// The TV buttons kept on this page's Cato, for a helper's page (tvstore.js).
	tvButtons: tv.store,
	afterFactoryReset: (link) => forgetDevice(link),
	/** A helper asked for firmware version: "" once its upgrade has begun here, or why not. */
	installFirmware: (version) => {
		if (state.busy) {
			return "Something else is using the connection.";
		}
		if (!state.latest || state.latest.chosen || state.latest.info.version !== version) {
			return `This MyCato would install ${state.latest ? `firmware ${state.latest.info.version}` : "nothing"}, ` +
				`not ${version}.`;
		}
		const blocker = bleUpgradeBlocker();

		if (blocker) {
			return blocker;
		}
		ui.usbPanel.hidden = true;
		upgrade(state.latest.firmware);
		return "";
	},
});

// tools/diagnose drives a diagnostics account's MyCato through this.
window.mycatoDiagnostics = helper.diagnostics;

const historyTab = initHistory({
	repo: REPO,
	mirror: FIRMWARE_DIR,
	loadFirmware: (name, bytes) => smp.loadFirmware(name, bytes),
	chooseBuild,
	installing: () => state.latest?.chosen?.key ?? null,
});

function termNote(text) {
	consoleWrite(`\r\n\x1b[2m-- ${text} --\x1b[0m\r\n`);
}

// ------------------------------------------------------------ GATT queue ---

// Web Bluetooth allows one GATT operation at a time per device: the
// microphone's go through this queue.
let gattQueue = Promise.resolve();

function enqueue(operation) {
	const result = gattQueue.then(operation);

	gattQueue = result.catch(() => {});
	return result;
}

// ----------------------------------------------------------------- links ---
//
// MyCato reaches the board one way: its Admin Link over Bluetooth
// (links.ControlLink), MyCato's own, never paired. It carries the console,
// MCUmgr (upgrades, files, the image list), the orientation stream, the
// battery, the 6D position and the microphone. linksChanged() hands each of
// them the link when it comes, and takes it back when it goes.

/** The board can be talked to. */
function linked() {
	return Boolean(state.cc);
}

/** MCUmgr has a way to the board. */
function smpLinked() {
	return Boolean(state.cc);
}

/** The links there are now, for a report. */
function linkKinds() {
	return state.cc ? ["Control"] : [];
}

function sendConsole(bytes) {
	return state.cc ? state.cc.sendShell(bytes) : Promise.reject(new Error("Not connected"));
}

function sendSmp(packet) {
	return state.cc ? state.cc.sendSmp(packet) : Promise.reject(new Error("Not connected"));
}

// What the console, MCUmgr and the orientation stream go over, as
// linksChanged() last set them, and whether the board was there.
const carriers = { console: null, smp: null, orientation: undefined, sensors: undefined, linked: false };

/**
 * Call whenever the link comes or goes. Hands the console, MCUmgr, the
 * orientation stream and the sensors to it, and says when the board comes or
 * goes.
 */
function linksChanged() {
	const link = state.cc || null;
	const orientationSource = link?.orientation || null;
	// What the battery, 6D and microphone tabs read: the Control link's stand-in for a GATT server.
	const sensors = link ? { server: link.server, orientation: link.orientationService } : null;
	const isLinked = Boolean(link);
	const was = { ...carriers };

	Object.assign(carriers, { console: link, smp: link, linked: isLinked });
	helper?.linkChanged();

	if (link !== was.smp) {
		// What was asked over the old link is not answered over the new.
		const err = new Error(link ? "The connection changed" : "Disconnected");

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
	if (link !== was.console) {
		shell.reset();
	}
	if (orientationSource !== was.orientation || isLinked !== was.linked) {
		carriers.orientation = orientationSource;
		orientation.setSource(orientationSource, isLinked);
		padView.setConnected(isLinked);
	}
	if ((sensors?.server ?? null) !== was.sensors) {
		carriers.sensors = sensors?.server ?? null;
		// Not awaited: each fills in when the board answers.
		battery.setSource(sensors?.server ?? null);
		face.setSource(sensors?.orientation ?? null);
		mic.setSource(sensors?.server ?? null);
	}

	if (!isLinked) {
		if (was.linked) {
			boardGone();
		}
		return;
	}
	state.boardName = link.name || state.boardName;
	if (!was.linked) {
		boardCame();
		return;
	}
	showLinked();
	if (link !== was.console) {
		// Whatever the tabs were asking went with the old link.
		controls.refresh();
	}
	if (link !== was.smp && !state.busy) {
		refreshSlots().catch((err) => log(`Could not read image list: ${err.message}`));
	}
	updateControls();
}

function showLinked() {
	setStatus("connected", "Connected");
	ui.deviceName.textContent = state.boardName || "Unnamed device";
	// Another Cato's pattern must not show beside this one's name: this one's is read soon.
	if (ui.devicePattern.dataset.device !== (state.cc?.device.id ?? "")) {
		showDevicePattern("", null);
	}
}

/** Shows a Cato's blink pattern beside its name, or none for "". */
function showDevicePattern(pattern, deviceId) {
	if (pattern && deviceId && !state.cc?.remote) {
		catoList.note(deviceId, { pattern });
	}
	showPattern(ui.devicePattern, pattern);
	ui.devicePattern.dataset.device = deviceId ?? "";
	ui.devicePattern.hidden = !pattern;
}

/** The board is there, where it was not. */
function boardCame() {
	state.linkWait = false;
	showLinked();
	termNote(`connected to ${state.boardName || "device"}`);
	updateControls();
	// The first command also draws the shell prompt.
	controls.refresh();
	readSlot();
	if (!state.busy) {
		refreshSlots().catch((err) => log(`Could not read image list: ${err.message}`));
	}
}

/** The board is no longer there. */
function boardGone() {
	queueMicrotask(showFirmwareStatus);
	state.slot = null;
	state.build = null;
	state.firmwareVersion = null;
	historyTab.setBoard(null, null);
	diagnostics = null; // a report describes the board connected then
	state.images = []; // the next board connected is read afresh
	if (!state.linkWait) {
		setStatus("disconnected", state.expectDisconnect ? "Rebooting…" : "Disconnected");
	}
	termNote("disconnected");
	updateControls();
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
	tellTimes(); // those that came back meanwhile
	if (state.autoLink) {
		autoLink();
	}
}

/**
 * Takes up a Cato's Control link, to show it: a Cato shown before stays
 * connected, behind (keepBehind()). switching: it was chosen from the Catos'
 * tabs, so the page stays on the tab it is on (null: if selectCato() is after it).
 */
function adoptCc(link, { switching = null } = {}) {
	if (holding() || (state.cc && (state.cc.remote || link.remote || state.cc.device.id === link.device.id))) {
		link.close();
		return false;
	}
	if (state.cc) {
		const before = state.cc;

		state.cc = null;
		linksChanged();
		keepBehind(before);
	}
	if (behind.get(link.device?.id) && behind.get(link.device.id) !== link) {
		// Two connections to one Cato would cut each other off.
		link.close();
		return false;
	}
	behind.delete(link.device?.id);
	state.cc = link;
	state.linkWait = false;
	state.controlBusyUntil = 0;
	heldBy = "";
	unheard = null;
	// A helper's stand-in for the user's Cato (helper.js) is not this browser's to remember.
	if (!link.remote) {
		rememberControl(link.device.id);
		knownDevices.set(link.device.id, link.device);
		keepName(link);
		catoList.note(link.device.id, { paused: false });
		quietCato(link.device.id);
		// A different Cato from the last one: start it on the first tab,
		// unless it was chosen from the Catos' list.
		if (link.device.id !== lastCato()) {
			rememberLastCato(link.device.id);
			if (!(switching ?? switchingTo === link.device.id)) {
				layout.home();
			}
		}
	}
	link.onshell = (bytes) => {
		if (state.cc === link && carriers.console === link) {
			shell.feed(bytes);
		}
	};
	// The board says what changed: each tab reads again what it shows.
	link.onchanged = (mask) => {
		if (state.cc === link) {
			controls.changed(mask);
			tv.changed(mask);
			gestures.changed(mask);
			profiles.changed(mask);
			catoSettings.changed(mask);
			start.changed(mask);
			archive.changed(link, mask);
			helper?.changed(mask);
			if (mask & links.CHANGED.MIC) {
				mic.refreshGain();
			}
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
			if (reason === "taken") {
				sayCato(`${link.takenBy} took over ${called(link.device.id)}. To have it back here, choose it at the top.`,
					"warn", { about: link.device.id });
			}
			linkLost(reason === "taken");
		}
	};
	linksChanged();
	showCatos();
	tellTime(link);
	// The General tab reads it first (controls.refresh()): this is for when that fails.
	setTimeout(() => learnName(link), NAME_AGAIN_MS);
	archive.linked(link);
	return true;
}

// ----------------------------------------------------------------- Catos ---
//
// MyCato stays connected to every Cato it knows and can reach: the one shown
// (state.cc), and the others behind, their Admin Links open and quiet, so that
// choosing one in the Catos' list (catos.js) shows it at once. Those not
// connected are listened for all at once, again and again (watchBehind()),
// and each is connected to as soon as it is heard.

// The Catos connected and not shown: their Admin Links, by the browser's id.
const behind = new Map();
let catoShown = null; // the one shown, as showCatos() last had it
const BEHIND_EVERY_MS = 10000; // after a look that could not listen
const BEHIND_AGAIN_MS = 1000; // after one that listened its whole time
const BEHIND_IDLE_MS = 2000; // with none to look for: nothing is listened for meanwhile
const BEHIND_FIRST_MS = 2000; // after the page opens: the Cato shown is looked for at once
// Another MyCato has a Cato's Admin Link: not tried again before this, by id.
const behindBusyUntil = new Map();
let behindRun = null; // lookBehind() under way
let choosing = null; // selectCato() under way
let switchingTo = null; // the Cato whose tab shows it is being connected to, by selectCato() or connect()
let chosenDevice = null; // { id } of the one chosen in the browser's list, until connect() is done with it
// The Cato whose tab was pressed and that did not answer (sayUnheard()): its tab, pressed
// again, opens the browser's list. Until it is heard, or another tab, + or its mark is pressed.
let unheard = null;

/** A Cato's name, as its tab has it, or other. */
function called(id, other = "the Cato") {
	return catoList.get(id)?.name || other;
}

/**
 * Said right under the top bar with the Catos, where whoever chose one is looking (or
 * under the welcome message's Add a Cato, while that shows in their place:
 * placeNote()): why a Cato did not connect, and what to do. It stays until the
 * next press there or until that Cato connects (quietCato()). A report has it
 * too, and an upgrade's log, as its dialog covers the page.
 *
 * @param about  the browser's id for the Cato, if it is about one: nothing is
 *               said of one that has no tab any more, forgotten or reset meanwhile
 * @param during  () => whether it still holds, if it passes by itself
 */
function sayCato(text, kind = "", { about = null, during = null } = {}) {
	const note = $("cato-message");

	if (about && !catoList.get(about)) {
		noteLine(`Not said, its tab has gone: ${text}`);
		return;
	}
	placeNote();
	said = { about, during };
	note.textContent = text;
	note.className = `message ${kind}`.trim();
	note.hidden = false;
	if (welcome.contains(note)) {
		note.scrollIntoView({ block: "nearest" }); // under the button, a low window may not show it
	}
	noteLine(`Said: ${text}`);
	if (state.busy || state.expectDisconnect) {
		log(text, kind);
	}
}

let said = null; // { about, during } of what is said there now

/** What is said there goes; with an id, that Cato has connected: not if it is about another. */
function quietCato(id = null) {
	if (said && !(id && said.about && said.about !== id)) {
		said = null;
		$("cato-message").hidden = true;
		$("cato-message").textContent = "";
	}
}

/**
 * What the Cato of a link is called. The browser's own name for it, which a
 * link starts with, is the one it had when the browser first saw it, however
 * often it was renamed since: what the Cato itself said last counts.
 */
function nameLink(link, name) {
	link.name = name;
	if (link.server?.device) {
		link.server.device.name = name; // the battery's window
	}
}

/** A Cato just connected goes by what it said last, until it is asked: the browser's name only if it never was. */
function keepName(link) {
	const known = catoList.get(link.device.id)?.name;

	if (known) {
		nameLink(link, known);
	} else {
		catoList.add(link.device.id, { name: link.name || undefined });
	}
}

/**
 * Asks a Cato its name, each time it connects: it may have been renamed
 * elsewhere. Again after a while if it does not answer, or an upgrade of all has the links.
 */
async function learnName(link, tries = NAME_TRIES) {
	const { id } = link.device;

	if (link.named || link.closed || link.remote) {
		return;
	}
	if (tries > 1) {
		clearTimeout(link.nameTimer);
		link.nameTimer = setTimeout(() => learnName(link, state.upgradingAll ? tries : tries - 1), NAME_AGAIN_MS);
	}
	if (state.upgradingAll) {
		return;
	}

	const asked = link.nameAsked = (link.nameAsked ?? 0) + 1;

	try {
		const name = (await runOn(link, "name"))[0]?.trim();

		// Not if it was let go or forgotten meanwhile: that would list it again.
		if (name && !link.closed && (behind.get(id) === link || state.cc === link)) {
			// Renamed again meanwhile: the later question's answer counts.
			link.named = asked === link.nameAsked;
			nameLink(link, name);
			catoList.note(id, { name });
			if (state.cc === link) {
				state.boardName = name;
				ui.deviceName.textContent = name;
				controls.changed(links.CHANGED.NAME); // the General tab's field
			}
		}
	} catch {
		// Its last known name stays meanwhile.
	}
}

const NAME_AGAIN_MS = 5000;
const NAME_TRIES = 6;
const CLOCK_AGAIN_MS = 12 * 60 * 60 * 1000; // set again after this long: the Cato's count drifts
const CLOCK_CHECK_MS = 10 * 60 * 1000;

/**
 * Tells a Cato the date and time (firmware 0.24.1, "clock set"): once on each
 * connection, as it forgets them when it restarts; and again when they are old
 * or this computer's time zone has changed (travel, summer time).
 */
async function tellTime(link) {
	const offset = -new Date().getTimezoneOffset();
	const told = link.clock;

	// Not a helper's page: the Cato's time is its user's, not the helper's.
	if (link.remote || link.closed || told?.never || state.busy || state.upgradingAll ||
	    (told && told.offset === offset && Math.abs(Date.now() - told.at) < CLOCK_AGAIN_MS)) {
		return;
	}
	link.clock = { at: Date.now(), offset }; // at once: asked twice, it is told once
	const command = `clock set ${Math.round(Date.now() / 1000)} ${offset}`;

	try {
		await runOn(link, command);
	} catch (err) {
		// Firmware without a clock is not asked again; anything else is, at the next check.
		link.clock = isMissing(err) ? { never: true } : null;
	}
}

/** Each Cato connected that has not been told the time, or not lately. */
function tellTimes() {
	for (const link of [state.cc, ...behind.values()]) {
		if (link) {
			tellTime(link);
		}
	}
}

setInterval(tellTimes, CLOCK_CHECK_MS);

/** Keeps a Cato's link open, behind, saying nothing to the page. */
function keepBehind(link) {
	const id = link.device.id;

	if (link.closed || link.remote) {
		return;
	}
	if (behind.has(id) && behind.get(id) !== link) {
		link.close();
		return;
	}
	link.onshell = null;
	link.onsmp = null;
	link.onchanged = (mask) => {
		archive.changed(link, mask);
		if (mask & links.CHANGED.NAME) {
			link.named = false; // renamed elsewhere
			learnName(link);
		}
	};
	link.onclose = () => {
		if (behind.get(id) === link) {
			behind.delete(id);
			showCatos();
		}
	};
	behind.set(id, link);
	knownDevices.set(id, link.device);
	keepName(link);
	if (said?.about === id) {
		quietCato();
	}
	showCatos();
	learnName(link).then(() => tellTime(link));
	archive.linked(link);
}

/** The Catos in the top bar: which is shown, and which are connected. */
function showCatos() {
	const shown = state.cc?.remote ? null : state.cc?.device.id ?? rememberedControl();
	const states = new Map([...behind.keys()].map((id) => [id, "connected"]));

	if (switchingTo) {
		states.set(switchingTo, "connecting"); // one more, perhaps, with another shown
	}
	if (shown) {
		const trying = state.linkWait || state.restoring ||
			(switchingTo ? switchingTo === shown : ui.status.dataset.state === "connecting");

		states.set(shown, state.cc ? "connected" : trying ? "connecting" : "off");
	}
	catoList.render(shown, states, !BLUETOOTH || Boolean(helper?.guest));
	showWelcome();
	showStuck(); // one stopped or forgotten is not named any more
	// Another one is shown only because someone chose it; not if the last one is forgotten.
	nowAt({ cato: shown }, shown && shown !== catoShown && catoList.get(catoShown) ? "user" : "");
	catoShown = shown;
}

backTo({
	/**
	 * The browser's Back: a Cato shown before, on its tab, if it is still
	 * connected. None is looked for because of it.
	 *
	 * @param typed  whether something was typed just now, for the one showing: it is sent there first
	 */
	cato(id, tab, typed) {
		const showing = state.cc;
		const choose = () => {
			selectCato(id); // or says why not now
			if (state.cc?.device.id === id || state.disconnecting) {
				layout.show(tab); // now, or with the Cato in a moment (selectOnceLetGo())
			}
		};

		if (!behind.has(id) || behind.get(id).closed) {
			return false;
		}
		if (typed) {
			allSent().then(() => state.cc === showing && choose()); // not if another was chosen meanwhile
		} else {
			choose();
		}
		return true;
	},
});

/** Once the Cato shown has had all it was to be told, and answered; a second at most. */
async function allSent() {
	const end = performance.now() + 1000;
	let queue = null;

	while (queue !== shell.queue && performance.now() < end) {
		queue = shell.queue;
		await Promise.race([queue, sleep(end - performance.now())]);
		await sleep(20); // some settings take more than one command
	}
}

/**
 * With no Cato's tab to press, a welcome message says how to connect the first
 * one, in the place of the page's tabs and of + (index.html): until a Cato is
 * connected, or one of those tabs is opened from the menu, which has them
 * meanwhile. Not in a helper's page, where the Cato is someone else's. Without
 * Bluetooth it can only say what helps.
 */
function showWelcome() {
	const none = !helper?.guest && (!BLUETOOTH || !catoList.all().length);
	const focused = welcome.contains(document.activeElement);
	const general = $("tab-device");

	document.body.classList.toggle("no-catos", none);
	layout.setBare(none);
	placeNote();
	// Upgrade is General's: only if the role in use lets it be used with no Cato.
	$("welcome-upgrade").hidden = $("welcome-older").hidden = !usbOffered() || general.hidden ||
		general.dataset.offline !== "on" || $("panel-device").dataset.access !== "write";
	if (focused && !none) {
		catoList.focus(); // the keyboard's place: its button has gone
	}
}

/** What is said of connecting shows by the button for it: the welcome message's, or right under the top bar, which has the Catos. */
function placeNote() {
	const note = $("cato-message");
	const place = welcome.offsetParent ? $("welcome-said") : $("top-said");

	if (note.parentElement !== place) {
		place.append(note);
	}
}

$("welcome-add").addEventListener("click", () => addCato());
$("welcome-upgrade").addEventListener("click", () => showUpgrade(true));
$("welcome-add").disabled = $("welcome-upgrade").disabled = false; // until here, for lack of the agreement
$("welcome-guide").addEventListener("click", () => showGuide(BLUETOOTH ? "connecting" : undefined));
window.addEventListener("roles-applied", showWelcome);
window.addEventListener("tab-shown", placeNote);

/** Whether the browser tells the page which devices it may use: Chrome only with a flag set, on any system. */
function canList() {
	return BLUETOOTH && typeof navigator.bluetooth.getDevices === "function";
}

/** The browser's device for an id, from its list of devices the page may use. */
async function listedDevice(id) {
	if (!canList()) {
		return null;
	}
	return (await navigator.bluetooth.getDevices().catch(() => [])).find((device) => device.id === id) ?? null;
}

/**
 * Whether this page may find a Cato again by itself. If not, since the page was
 * opened again or the browser dropped the Cato, only the user can bring it back,
 * by choosing it in the browser's own list (chooseAgain()).
 */
function reachable(id) {
	return canList() || knownDevices.has(id);
}

/**
 * Whether waiting for a Cato is in vain: this page has not got it, and the
 * browser, asked for its list if it gives one, has not got it either. A list
 * that can't be had now (Bluetooth off, in the iOS app) says nothing.
 */
async function lostToPage(id) {
	if (!id || knownDevices.has(id)) {
		return false;
	}
	const listed = canList() ? await navigator.bluetooth.getDevices().catch(() => null) : [];

	return Boolean(listed) && !listed.some((device) => device.id === id);
}

/** What is being done to reach a Cato is given up, at once: another was chosen, or Add a Cato pressed. */
function giveUpLooks() {
	state.linkGen++;
	state.linkWait = false;
	state.restoring = false;
	state.controlBusyUntil = 0;
	switchingTo = null;
	cancelLooks();
}

/**
 * The tab of a Cato pressed that this page can't find by itself, or that did
 * not answer (unheard): the browser's list opens, to choose it there, while the
 * press still counts.
 */
function chooseAgain(id) {
	giveUpLooks();
	if (!state.cc) {
		rememberControl(id);
		catoList.note(id, { paused: false });
		setStatus("disconnected", "Disconnected");
	}
	runConnect({ wanted: id });
}

/** Whether no other Cato can be shown now, which is then said, and why. */
function cannotShow() {
	if (state.busy || state.upgradingAll) {
		sayCato("Wait until the upgrade is done to show another Cato.", "warn",
			{ during: () => state.busy || state.upgradingAll });
		return true;
	}
	if (helper?.hosting || helper?.guest) {
		sayCato("Not during a helper session: end it first to show another Cato.", "warn",
			{ during: () => helper?.hosting || helper?.guest });
		return true;
	}
	return false;
}

let nextCato = null; // the tab pressed while another Cato is being let go of

/**
 * A tab pressed while another Cato is being let go of: shown once that is done,
 * in a second or so, as for Add a Cato (addCato()). Of several, the last one pressed.
 */
async function selectOnceLetGo(id) {
	const waiting = nextCato !== null;

	nextCato = id;
	if (waiting) {
		return;
	}
	while (state.disconnecting) {
		await sleep(100);
	}
	const next = nextCato;

	nextCato = null;
	if (catoList.get(next)) {
		selectCato(next); // not one forgotten meanwhile
	}
}

/**
 * A Cato's tab chosen: it is shown, at once if it is connected behind, or
 * once it connects; the one shown before stays connected, behind. Pressed
 * while another Cato is being connected to or reconnected, that is given up
 * at once (giveUpLooks()) and this one is taken. Pressed again once it did not
 * answer, it is looked for in the browser's list instead.
 */
function selectCato(id) {
	if (state.disconnecting) {
		selectOnceLetGo(id);
		return;
	}
	// Not while the browser's list is open, nor for the one shown or being
	// connected to, unless it did not answer and the page is only still trying.
	if ((connectRun && !attempts.chosen) || (state.cc && state.cc.device.id === id) ||
	    (switchingTo === id && (connectRun || unheard !== id))) {
		return;
	}
	if (cannotShow()) {
		return;
	}
	quietCato();
	if (unheard === id || !reachable(id)) {
		chooseAgain(id);
		return;
	}
	unheard = null;
	const previous = [choosing, connectRun];

	giveUpLooks();
	const gen = state.linkGen;

	switchingTo = id;
	const run = (async () => {
		const before = state.cc;

		if (before) {
			state.cc = null;
			linksChanged();
			keepBehind(before);
		}
		rememberControl(id);
		catoList.note(id, { paused: false });
		state.autoLink = true;
		const ready = behind.get(id);

		if (ready && !ready.closed) {
			adoptCc(ready, { switching: true });
			return;
		}
		setStatus("connecting", "Connecting…");
		updateControls();
		// The looks given up end at once; waited for, so that two
		// connections to one Cato are never opened together.
		await Promise.allSettled(previous);
		while (linking || behindRun) {
			await (linking || behindRun).catch(() => {});
		}
		if (gen !== state.linkGen) {
			return; // another tab pressed, or stopped, meanwhile
		}
		const found = await autoLink(true);

		if (gen !== state.linkGen) {
			return;
		}
		if (!found && rememberedControl() === id && state.autoLink && !linked()) {
			if (lookRefused) {
				// The user has said no, or was told why it can't be: its tab asks again.
				stopReconnecting();
			} else if (knownDevices.has(id) || await listedDevice(id)) {
				keepLooking();
			} else if (navigator.userActivation?.isActive ?? true) {
				chooseAgain(id);
			} else {
				outOfReach(id);
			}
		}
	})().catch((err) => {
		sayCato(`Could not show ${called(id)}: ${err.message}`, "error", { about: id });
	}).finally(() => {
		if (choosing === run) {
			choosing = null;
		}
		if (switchingTo === id && gen === state.linkGen) {
			switchingTo = null;
		}
		updateControls();
		showCatos();
	});

	choosing = run;
	showCatos();
}

/** The Cato shown is waited for, until it is heard. */
function keepLooking() {
	state.autoLink = true;
	state.linkWait = true;
	setStatus("connecting", "Reconnecting…");
	waitForLinks();
}

/**
 * The Cato whose tab was pressed does not answer. It is off, asleep or away
 * and connects by itself later; or it was reset, and has another Bluetooth
 * address since: only the browser's list finds it then, which its tab opens next.
 */
function sayUnheard(id) {
	unheard = id;
	sayCato(`${called(id, "The Cato")} isn't answering. Press its white button once to wake it, and keep it close. ` +
		`If that doesn't help, or it was reset, choose it at the top again, then in ${browserName()}'s list.`, "warn",
	{ about: id, during: () => unheard === id && !linked() });
}

/** The Cato shown can't be found again by this page: no more waiting for it, and what to do is said. */
function outOfReach(id) {
	state.linkWait = false;
	state.autoLink = false;
	setStatus("disconnected", "Disconnected");
	sayCato(`${browserName()} can't find ${called(id)} again by itself. Choose it at the top, then in the list ` +
		"that opens.", "warn", { about: id });
	updateControls();
}

/** Connects, behind, each Cato known and not connected that can be reached. */
async function lookBehind() {
	const signal = lookAbort.signal;
	const free = (id) => {
		const cato = catoList.get(id);

		return Boolean(cato) && !cato.paused && id !== rememberedControl() && !behind.has(id) &&
			state.cc?.device.id !== id && chosenDevice?.id !== id && !state.busy && !choosing &&
			!helper?.guest && !helper?.hosting &&
			Date.now() >= (behindBusyUntil.get(id) ?? 0) && Date.now() >= (stuck.get(id)?.until ?? 0);
	};
	const looked = [];

	for (const { id } of catoList.all()) {
		// Given up (cancelLooks()): a Cato was pressed, and is connected to first.
		if (signal.aborted) {
			return 0;
		}
		if (!free(id)) {
			continue;
		}
		const device = await listedDevice(id) ?? knownDevices.get(id);

		if (device && await keystore.get(id)) {
			looked.push({ id, device });
		}
	}

	// Listened for all at once; each connected to as soon as it is heard, one
	// connection at a time, in the order heard.
	let connecting = Promise.resolve();
	const connect = (id, device, heardMs) => {
		connecting = connecting.then(async () => {
			if (signal.aborted || !free(id)) {
				return;
			}
			try {
				const link = await openControl(device, false, { behind: true, heardMs });

				if (free(id)) {
					keepBehind(link);
				} else {
					link.close();
				}
			} catch (err) {
				if (err instanceof links.Refused && err.reason === "busy") {
					behindBusyUntil.set(id, Date.now() + BUSY_BACKOFF_MS);
				} else if (err instanceof links.Refused && err.reason === "unknown" && catoList.get(id)) { // not just forgotten
					catoList.note(id, { paused: true });
					sayUnknown(id);
				}
			}
		});
		return connecting;
	};

	await Promise.all(looked.map(async ({ id, device }) => {
		const listening = performance.now();
		const heard = device.gatt?.connected ? "connected" : await links.hearDevice(device, HEAR_MS, signal);

		hearingWorks ||= heard === "heard";
		if (heard === "aborted" || (heard === "quiet" && hearingWorks)) {
			return;
		}
		await connect(id, device, heard === "heard" ? performance.now() - listening : null);
	}));
	return looked.length;
}

/** Looks for the Catos behind soon after the page opens, then every BEHIND_EVERY_MS. */
async function watchBehind() {
	for (let wait = BEHIND_FIRST_MS; ; ) {
		await sleep(wait);
		wait = BEHIND_IDLE_MS;
		if (BLUETOOTH && !helper?.guest) {
			const started = performance.now();

			behindRun = lookBehind().catch(() => 0).finally(() => {
				behindRun = null;
			});
			const looked = await behindRun;

			// A look that listened is followed by the next straight away, so a
			// Cato that comes back is heard within a few seconds; one that
			// ended at once (the browser cannot listen) waits longer.
			if (looked) {
				wait = performance.now() - started >= LOOK_LISTENED_MS ? BEHIND_AGAIN_MS : BEHIND_EVERY_MS;
			}
		}
	}
}

// The Catos' Admin Links this page has connected to, by id, kept for as long
// as the page is open. Without getDevices() (Chrome on Windows, unless a flag
// is set) they are the only way back to a Cato when it comes back, after an
// upgrade say, short of the Bluetooth button.
const knownDevices = new Map();

/**
 * The Cato shown: remembered, to be found again; or none, and the one shown
 * is not connected again by itself until it is chosen (paused).
 */
function rememberControl(id) {
	try {
		if (id) {
			localStorage.setItem(CONTROL_KEY, id);
		} else {
			const before = localStorage.getItem(CONTROL_KEY);

			if (before) {
				catoList.note(before, { paused: true });
			}
			localStorage.removeItem(CONTROL_KEY);
		}
	} catch {
		// Not remembered, then.
	}
}

function lastCato() {
	try {
		return localStorage.getItem(LAST_CATO_KEY);
	} catch {
		return null;
	}
}

function rememberLastCato(id) {
	try {
		localStorage.setItem(LAST_CATO_KEY, id);
	} catch {
		// Not remembered: the next Cato counts as a different one.
	}
}

function rememberedControl() {
	try {
		return localStorage.getItem(CONTROL_KEY);
	} catch {
		return null;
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

/** Asks the user whether to take a Cato over from another MyCato, unless that one goes (gone) first. */
function confirmTakeover(name, other, gone, still) {
	return ask(`Take over ${name} from ${other}?\n\n` +
		`${other} is connected to ${name}, and only one MyCato can be. Taking over ` +
		"disconnects it there, and tells it who took over, so that it does not take the Cato back by itself.",
	{ action: "Take over", until: gone, still }).then((answer) => answer === true);
}

/**
 * Another MyCato has a Cato, and this browser has no key to take it over with:
 * says to let go of it there. Goes on by itself once it is free (a promise);
 * false if the user gives up. known: the Cato no longer knows this browser.
 */
function waitForOther(name, other, free, known, still) {
	return ask(`First, disconnect ${name} from ${other}\n\n` +
		`Only one MyCato can be connected to a Cato. ${known ? `${name} no longer knows this browser`
			: `This browser is new to ${name}`}, so it can't take over from here.\n\n` +
		`On the other one, press the Bluetooth mark beside ${name} at the top, then Disconnect. Or close MyCato there. ` +
		"This page then goes on by itself.",
	{ action: null, until: free, still }).then((answer) => answer === true);
}

/** What the browser is called, in what is said of it; the iOS app has none. */
function browserName() {
	return NATIVE ? "MyCato"
		: navigator.userAgentData?.brands?.some(({ brand }) => brand === "Microsoft Edge") ? "Edge" : "Chrome";
}

/** Why the browser's own list of Catos did not open, and what to do; "" if the user closed it. */
function listTrouble(err) {
	const browser = browserName();
	const why = err.message || "";

	if (/cancelled/i.test(why)) {
		return "";
	}
	if (/denied the browser permission/i.test(why)) {
		return /android/i.test(navigator.userAgent)
			? `${browser} isn't allowed to look for Bluetooth devices here. In Android's Settings, open Apps, ${browser}, ` +
				"Permissions, and allow Nearby devices (Location on Android 11 and older). Then try again."
			: /mac/i.test(navigator.platform)
				? `${browser} isn't allowed to use Bluetooth on this Mac. In System Settings, open Privacy & Security, ` +
					`Bluetooth, and turn ${browser} on. Then try again.`
				: `${browser} isn't allowed to look for Bluetooth devices here: allow it in the system's settings. Then try again.`;
	}
	if (/adapter not available|low energy not available/i.test(why)) {
		return "Bluetooth is off, or there is none here. Turn it on, then try again.";
	}
	if (/globally disabled|has disabled web bluetooth/i.test(why)) {
		return `Bluetooth is turned off for web pages, in ${browser}'s site settings or by whoever manages this device.`;
	}
	if (/user gesture/i.test(why)) {
		return `${browser} did not open its list of Catos. Try again.`;
	}
	return NATIVE && why ? why // the app says what to do
		: `The list of Catos did not open: ${why.replace(/\.$/, "")}. Try again.`;
}

/** A Cato has lost this browser's key: it was reset, or the key was removed on its Connections tab. */
function sayUnknown(id) {
	sayCato(`${called(id, "The Cato")} no longer knows this browser: choose it at the top to set it up again.`, "warn", { about: id });
}

// The links being opened, to be closed if they are given up: to the Cato shown
// (its tab pressed, or reconnecting by itself), to one behind (lookBehind()),
// and to one chosen in the browser's list (connect()).
const attempts = { shown: null, behind: null, chosen: null };
// Aborted to give up every look for a Cato under way at once (cancelLooks()):
// their listening ends, and the links they are opening close.
let lookAbort = new AbortController();

/**
 * Gives up, at once, every look for a Cato under way: the one for the Cato
 * shown, the one for the Catos behind, and one chosen in the browser's list.
 * They end with nothing found, so a Cato pressed next is connected to without
 * waiting for them.
 */
function cancelLooks() {
	lookAbort.abort();
	lookAbort = new AbortController();
	for (const link of Object.values(attempts)) {
		link?.close(false);
	}
}

// The last connections to a Cato, how long each step took, for a report
// (consoleText()): heard (MyCato listening for it), Bluetooth (the browser
// connecting), channel (finding the Admin Link's), hello and session (the key
// exchange). Measured to see where connecting is slow.
const connectLog = [];
const CONNECT_LOG_SIZE = 40;

function noteLine(text) {
	connectLog.push(`${new Date().toLocaleTimeString()} ${text}`);
	connectLog.splice(0, Math.max(0, connectLog.length - CONNECT_LOG_SIZE));
}

function noteConnect(device, why, heardMs, link, err) {
	const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
	const t = link.timing || {};
	const steps = [
		heardMs !== null && heardMs !== undefined ? `heard ${seconds(heardMs)}` : "not listened for",
		...["waited", "bluetooth", "channel", "hello", "busy", "session"].filter((k) => k in t && (k !== "waited" || t[k] >= 50))
			.map((k) => `${k} ${seconds(t[k])}`),
	];
	const all = (heardMs ?? 0) + (link.openedAt ? performance.now() - link.openedAt : 0);
	const name = catoList.get(device.id)?.name || device.name || "A Cato";
	const end = err ? `failed at ${link.step || "the end"} after ${seconds(all)}: ${err.message}` : `${seconds(all)} in all`;

	noteLine(`${name} (${why}): ${steps.join(", ")}; ${end}` +
		(link.retried ? ` (Bluetooth tried twice: ${link.retried})` : ""));
}

// MyCato's connections to Catos, the shown one's and those behind alike, take
// turns for the radio connection (links.js, open()): a promise of release().
let connectQueue = Promise.resolve();

function connectTurn() {
	let release;
	const mine = new Promise((resolve) => {
		release = resolve;
	});
	const before = connectQueue;

	connectQueue = connectQueue.then(() => mine);
	return before.then(() => release);
}

function noteStuck(device, isStuck) {
	if (isStuck) {
		const times = (stuck.get(device.id)?.times ?? 0) + 1;

		stuck.set(device.id, { times, until: times >= STUCK_TIMES ? Date.now() + STUCK_RETRY_MS : 0 });
	} else if (!stuck.delete(device.id)) {
		return;
	}
	showStuck();
}

function showStuck() {
	const note = $("stuck-note");
	const names = [...stuck].filter(([id, { times }]) => times >= STUCK_TIMES && catoList.get(id) && !catoList.get(id).paused)
		.map(([id]) => catoList.get(id).name || "a Cato");
	const browser = browserName();
	const text = names.length
		? `${browser} is stuck and can't reach ${names.join(" or ")}: quit ${browser} from its menu, then open MyCato again` : "";

	if (note.textContent !== text) {
		note.textContent = text;
	}
	note.hidden = !text;
}

// So many of the keys kept are tried on a Cato the browser has a new id for.
const KEYS_TRIED_MAX = 16;

/**
 * The keys that may be a Cato's although this browser has another id for it
 * now, the likeliest first: that of the tab pressed (wanted), those of Catos of its
 * name, then the others, the newest first. Not those of the Catos whose ids
 * the browser has given since it started: they are other Catos.
 */
async function keysToTry(device, wanted) {
	const given = new Set([...knownDevices.keys(),
		...(canList() ? await navigator.bluetooth.getDevices().catch(() => []) : []).map((one) => one.id)]);
	const name = links.boardNameOf(device);
	const likely = (record) => record.deviceId === wanted ||
		Boolean(name) && called(record.deviceId, record.name) === name;
	const order = (record) => (record.deviceId === wanted ? 0 : likely(record) ? 1 : 2);

	return (await keystore.all()).filter((record) => !given.has(record.deviceId))
		.sort((a, b) => order(a) - order(b) || String(b.created).localeCompare(String(a.created)))
		.slice(0, KEYS_TRIED_MAX)
		.map((record) => ({ record, likely: likely(record) }));
}

/** The browser has another id for a Cato now: what this browser keeps of it goes on under that one. */
function moveCato(from, to) {
	moveReadings(from, to);
	moveBackupMark(from, to);
	moveDriveName(from, to);
	moveUsed(from, to);
	moveRecent(from, to);
	tv.store.move(from, to);
	if (lastCato() === from) {
		rememberLastCato(to);
	}
	if (switchingTo === from) {
		switchingTo = to;
	}
	catoList.move(from, to);
	if (said?.about === from) {
		said.about = to;
	}
	if (rememberedControl() === from) {
		rememberControl(to);
	}
}

// What a Cato is called until it is given a name, and again once it was reset: the digits are its own.
const FIRST_NAME = /^Cato_[0-9A-F]{4}$/;

/**
 * Whether a Cato chosen in the browser's list, after a tab was pressed (wanted), is the one of that
 * tab, though its key is another: it was reset, and has a new id. It has the same name, and this
 * browser had no key for it (isNew) or the one wanted did not answer. Or it is back to its first
 * name: known to be that one's if its key was set up under it, and otherwise taken for it if the
 * one wanted did not answer and this one has no tab of its own.
 */
async function wasReset({ id, name, isNew }, wanted) {
	if (!wanted || wanted === id || !catoList.get(wanted)) {
		return false;
	}
	const before = called(wanted, "");
	const missing = unheard === wanted;

	if (name === before) {
		return isNew || missing;
	}
	if (!isNew || !FIRST_NAME.test(name)) {
		return false;
	}
	const first = [before, (await keystore.get(wanted))?.name].find((one) => FIRST_NAME.test(one));

	return first ? first === name : missing && !catoList.get(id);
}

/**
 * A link just opened to a Cato that this browser may know under another id: the
 * same key is kept under both (links.js, open()), or its tab was pressed
 * (wanted) and it had lost the key, having been reset (wasReset()). Its tab and
 * the rest go on under the id of now, and the key under the old one goes last,
 * so that what is cut short is done at the next connection.
 */
async function sameCato(link, wanted) {
	const { id } = link.device;
	const key = smp.toHex(link.keyId);

	for (const { deviceId, keyId } of await keystore.all()) {
		if (deviceId !== id && smp.toHex(keyId) === key) {
			moveCato(deviceId, id);
			await keystore.remove(deviceId);
		}
	}
	if (await wasReset({ id, name: link.name, isNew: link.isNew }, wanted)) {
		moveCato(wanted, id);
	}
}

/** Why a Cato did not connect, as the browser or the link puts it, and what to try. */
function connectTrouble(err, name) {
	return `${name} did not connect (${err.message.replace(/\.$/, "")}). ` +
		"Press its white button once to wake it, keep it close, and try again.";
}

/**
 * Opens the Control link to a device. Only when asked (enrol) does it set up a
 * key or take over from another MyCato: never when reconnecting by itself. The
 * user is told of a refusal then, unless it was their own doing.
 *
 * @param look    it is a look for the Cato shown, not a Cato chosen in the browser's list
 * @param wanted  the id of the tab pressed, if the browser may have another for the Cato now
 * @param reached  called once the radio connection is up
 */
async function openControl(device, enrol = true, {
	behind: quiet = false, why = "", heardMs = null, look = false, wanted = null, reached = null,
} = {}) {
	const name = () => called(device.id, links.boardNameOf(device) || "the Cato");
	const still = () => !link.closed; // given up meanwhile: nothing to ask about it any more
	const link = new links.ControlLink(device, {
		keys: keystore, confirm: (setup) => confirmSetup({ ...setup, still }), label: controlLabel(), enrol,
		takeover: (other, gone) => confirmTakeover(name(), other, gone, still),
		wait: (other, free, known) => waitForOther(name(), other, free, known, still),
		recall: () => keysToTry(device, wanted), turn: connectTurn, reached,
	});
	const part = quiet ? "behind" : look ? "shown" : "chosen";
	const reason = why || (quiet ? "behind" : enrol ? "pressed" : "reconnecting");

	attempts[part] = link;
	try {
		const opened = await link.open();

		await sameCato(link, wanted).catch((err) => console.warn("The Cato's old id:", err));
		const known = catoList.get(device.id)?.name;

		if (known) {
			nameLink(link, known);
		}
		noteConnect(device, reason, heardMs, link, null);
		noteStuck(device, false);
		battery.follow(link);
		return opened;
	} catch (err) {
		noteConnect(device, reason, heardMs, link, err);
		// Any answer from the Cato itself, a refusal, shows that Chrome reaches it.
		if (err instanceof links.Stuck || err instanceof links.Refused) {
			noteStuck(device, err instanceof links.Stuck);
		}
		if (err instanceof links.Refused && enrol && !err.byUser) {
			const why = {
				"pairing-off": "The Cato is not accepting new browsers: its firmware has pairing switched off. " +
					"Upgrade it over USB (General tab, Upgrade), then choose Add a Cato at the top: firmware 0.8.1 and later always accept them.",
				"full": "The Cato already has 8 MyCato keys. Remove one (Connections tab, with Developer mode on, or \"control keys remove\" " +
					"in the console), then choose Add a Cato at the top.",
				"not-confirmed": "Nothing was set up: 3 minutes went by without the colours or a shake. Try again when you are ready.",
				"not-shaken": "Nothing was kept: the Cato's colours were not entered, nor was it shaken.",
				"dropped": `The connection to ${name()} dropped before this browser was set up. Keep the Cato close, and try again.`,
				"busy": `${err.detail} is connected to ${name()}, so this MyCato was not.`,
				"busy-new": `${err.detail} is still connected to ${name()}. Disconnect it there, then try again here.`,
				"link-small": "This Bluetooth link is too small for the Control channel.",
			}[err.reason] || `${called(device.id, links.boardNameOf(device) || "The Cato")} refused the connection (${err.reason}). Try again.`;

			sayCato(why, ["not-confirmed", "not-shaken", "dropped"].includes(err.reason) ? "warn" : "error");
		}
		throw err;
	} finally {
		if (attempts[part] === link) {
			attempts[part] = null;
		}
	}
}

// Between looks for the Cato while waiting for it: none after a look that
// listened its whole time (HEAR_MS), so it is always being listened for and
// is connected to as soon as it is heard; this long after one that ended at
// once (the browser cannot listen, or the Cato refused).
const LINK_WAIT_EVERY_MS = 2000;
const LOOK_LISTENED_MS = 1000;

/**
 * The link went by itself (switched off, out of range, restarted): the board
 * is waited for, and taken up again when it comes back, unless another
 * MyCato took it over.
 */
function linkLost(taken = false) {
	if (!taken && state.autoLink && !linked()) {
		state.linkWait = true;
		setStatus("connecting", "Reconnecting…");
		waitForLinks();
	}
	linksChanged();
	updateControls();
}

/**
 * Looks for the board while waiting for it: listening all the time where
 * the browser can, else every few seconds.
 */
async function waitForLinks() {
	const mine = waiting = {};
	const on = () => mine === waiting && state.linkWait && !linked();
	let looked = LOOK_LISTENED_MS; // how long the last look took: none yet

	while (on()) {
		if (looked < LOOK_LISTENED_MS) {
			// Not before it may be free, if another MyCato has it.
			const until = Math.max(Date.now() + LINK_WAIT_EVERY_MS, state.controlBusyUntil);

			retryAt = until;
			showReconnect();
			while (on() && Date.now() < until) {
				await sleep(Math.min(LINK_WAIT_EVERY_MS, until - Date.now()));
			}
			if (mine !== waiting) {
				return;
			}
			retryAt = 0;
			showReconnect();
		}
		// Not while an upgrade waits for the board to restart: waitForReboot() looks then.
		if (on() && !state.expectDisconnect) {
			const began = Date.now();
			const id = rememberedControl();

			await autoLink();
			looked = Date.now() - began;
			if (on() && await lostToPage(id) && on() && rememberedControl() === id) {
				outOfReach(id);
			}
		} else if (on()) {
			await sleep(LINK_WAIT_EVERY_MS);
		}
	}
	if (!linked() && !state.linkWait) {
		updateControls();
	}
}

let waiting = null; // the waitForLinks() under way: one begun later ends it

let linking = null; // autoLink() under way

/**
 * Takes up the board's Control link, where this browser has connected to it
 * before and it is there. One look at a time; resolves with whether the
 * board is connected.
 */
function autoLink(any = false) {
	linking ??= findLinks(any).finally(() => {
		linking = null;
	});
	return linking;
}

async function findLinks(any) {
	const gen = state.linkGen;

	if (!state.autoLink || holding()) {
		return linked();
	}
	if (!state.cc && (any || Date.now() >= state.controlBusyUntil)) {
		// Connect pressed (any): the user is there to answer a takeover, or a key check.
		const found = await findControl(any);

		// Not if reconnecting was given up meanwhile (gen), even should a
		// new Connect have begun since.
		if (found && !(gen === state.linkGen && state.autoLink && adoptCc(found))) {
			// Given up for another Cato meanwhile: this one stays connected,
			// behind, unless it was given up by being stopped (paused).
			if (gen !== state.linkGen && !found.closed && found.device.id !== rememberedControl() &&
			    !catoList.get(found.device.id)?.paused) {
				keepBehind(found);
			} else {
				found.close();
			}
		}
	}
	return linked();
}

const BUSY_BACKOFF_MS = 60000;
// How long a look listens for the Cato before it connects (findControl()).
const HEAR_MS = 5000;
// Where the browser can't listen: how long without a radio connection until the Cato
// whose tab was pressed is said not to answer. Connecting may take half a minute to fail.
const ANSWER_MS = 10000;
let hearingWorks = false; // an advertisement has been heard in this page
let hearingSaid = false; // whether listening works, said once in the log

/**
 * The Admin Link this browser connected to last, if the browser still
 * lets the page use it. Asked (Connect pressed): a takeover or a key setup
 * may be put to the user; otherwise never.
 */
// Why the last look for the board found nothing, for the upgrade's log.
let lastLookFailed = "";
// Whether the Cato's answer to it, asked for by the user, was no: not tried again by itself.
let lookRefused = false;
// The other MyCato that has the Cato this page waits for, as the last look for it found.
let heldBy = "";

async function findControl(asked = false) {
	const id = rememberedControl();
	const signal = lookAbort.signal;

	lookRefused = false;
	if (!id || !BLUETOOTH) {
		return foundNothing(BLUETOOTH ? "no Cato remembered in this browser" : "no Bluetooth in this browser");
	}
	// The browser's list first; else the one this page connected to, if it
	// is the same Cato.
	const listing = canList();
	const device = await listedDevice(id) ?? knownDevices.get(id) ?? null;

	// Chrome is stuck on it: left for a while, unless asked for (its tab pressed).
	if (!asked && Date.now() < (stuck.get(id)?.until ?? 0)) {
		return foundNothing("the browser is stuck on it: quit the browser and open it again");
	}
	if (!device || (!asked && !await keystore.get(device.id))) {
		return foundNothing(device ? "no key for the Cato in this browser"
			: listing ? "the browser no longer lists the Cato"
			: "the browser cannot list its Bluetooth devices: choose the Cato, or Add a Cato, at the top");
	}
	let answers = false; // it was heard, or connected to
	const there = () => {
		answers = true;
		unheard = null;
	};
	// Its tab was pressed, and there is no answer: said at once, though this may go on trying.
	// Not if it is known why: Chrome is stuck on it, and its list would not help.
	const missed = () => {
		if (asked && !answers && !signal.aborted && unheard !== id && (stuck.get(id)?.times ?? 0) < STUCK_TIMES) {
			sayUnheard(id);
		}
	};

	// Not connected: heard first, so that Chrome on a Mac finds it again
	// (links.hearDevice()). Unable to listen, it is tried all the same; and
	// quiet too, until listening has once been seen to work in this page,
	// in case a browser listens but never hears.
	let heardMs = null;

	if (!device.gatt?.connected) {
		const listening = performance.now();
		const heard = await links.hearDevice(device, HEAR_MS, signal);

		heardMs = heard === "heard" ? performance.now() - listening : null;

		if (heard === "aborted") {
			return foundNothing("given up");
		}

		if (!hearingSaid && heard !== "quiet") {
			hearingSaid = true;
			noteLine(heard === "heard" ? "Listening for the Cato works in this browser."
				: "This browser cannot listen for the Cato: it connects without.");
		}
		hearingWorks ||= heard === "heard";
		if (heard === "heard") {
			there();
		} else if (heard === "quiet") {
			missed();
			if (hearingWorks) {
				return foundNothing("not heard: the Cato is off, away or still installing");
			}
		}
	}
	const late = setTimeout(missed, ANSWER_MS);

	try {
		return await openControl(device, asked, {
			why: asked ? "asked" : "reconnecting", heardMs, look: true, wanted: id, reached: there,
		});
	} catch (err) {
		const refused = err instanceof links.Refused ? err.reason : "";

		lookRefused = asked && Boolean(refused);
		missed();
		if (!listing && links.GONE_FROM_LIST.test(err.message)) {
			// The browser has dropped it from those it has seen nearby, and a
			// page that can't list or listen never gets it back by itself.
			knownDevices.delete(id);
		}
		if (refused === "unknown") {
			// It no longer knows this browser (a factory reset): its tab sets up a key again.
			stopReconnecting();
			sayUnknown(id);
		}
		if (refused === "busy") {
			// Another MyCato has it: not asked again for a while, so as not to
			// keep taking the board's second Control connection.
			state.controlBusyUntil = Date.now() + BUSY_BACKOFF_MS;
		}
		// Off, away, busy, or no longer knows this browser.
		foundNothing(refused ? `refused (${refused})` : err.message, refused === "busy" && !asked ? err.detail : "");
		if (heldBy && !signal.aborted) {
			sayHeld(id);
		}
		return null;
	} finally {
		clearTimeout(late);
	}
}

/** A look for the Cato shown found nothing: why, and the other MyCato that has it, if that is why. */
function foundNothing(why, other = "") {
	lastLookFailed = why;
	heldBy = other;
	return null;
}

/** Another MyCato has the Cato that this page is waiting for: said once, for as long as it holds. */
function sayHeld(id) {
	const text = `${heldBy} is connected to ${called(id)}. To have it here, choose it at the top.`;

	if ($("cato-message").textContent !== text) {
		sayCato(text, "warn", { about: id, during: () => Boolean(heldBy) });
	}
}

// Settings: this browser's key for the board, thrown away on both sides.
$("setting-forget-cato").addEventListener("click", () => forgetCato((text) => {
	$("settings-note").textContent = text;
}));
/**
 * Forgets a Cato (target: its id; the one shown if none), once the user
 * agrees; done(text, failed) says how it went. A Cato connected behind is shown first, as
 * its key for this browser is removed over its own link; the one shown before
 * is shown again after.
 */
async function forgetCato(done, target = null) {
	if (state.cc?.remote) {
		done("In a helper session the Cato is someone else's: leave the session first.", true);
		return;
	}
	const shown = () => state.cc?.device.id ?? rememberedControl();
	const id = target ?? shown();
	// Not while its link, or the way to it, is in use. One that is not connected
	// has no part in what is under way with another.
	const inUse = () => {
		const used = state.busy || ((choosing || connectRun || state.disconnecting) &&
			(behind.has(id) || switchingTo === id || shown() === id));

		if (used) {
			done("Nothing was forgotten: MyCato was busy. Try again in a moment.", true);
		}
		return used;
	};
	const name = catoList.get(id)?.name || (state.cc && state.cc.device.id === id ? state.boardName : "") || "the Cato";

	if (!id) {
		done("No Cato is shown: choose one at the top first.", true);
		return;
	}
	if (inUse()) {
		return;
	}
	if (!await ask(`Forget ${name} in this browser?\n\nMyCato throws away its key for the Cato, and, if the ` +
		"Cato is connected, the Cato's key for this browser too. Connecting again sets up a new key, by " +
		"entering the colours on the Cato's light or shaking it.", { action: "Forget", danger: true })) {
		return;
	}
	if (inUse()) {
		return;
	}
	quietCato(id);
	// Decided now, not when asked: another Cato may have been shown meanwhile.
	const before = state.cc && !state.cc.remote ? state.cc.device.id : null;

	if (behind.has(id)) {
		selectCato(id);
		await choosing;
	}
	const cc = state.cc && state.cc.device.id === id ? state.cc : null;

	if (cc?.keyId) {
		// The board's half: its key with this id, by its number on the list.
		try {
			const mine = smp.toHex(cc.keyId.slice(0, 4));
			const { keys } = parseControlKeys(await shell.run("control keys", { quiet: true }));
			const key = keys.find((entry) => entry.id === mine);

			if (key) {
				await shell.run(`control keys remove ${key.index}`, { quiet: true });
			}
		} catch {
			// The board keeps it, then; it can be removed on the Connections tab.
		}
	}
	letGoOfAttempt(id);
	await keystore.remove(id);
	if (cc) {
		disconnect();
	} else if (rememberedControl() === id) {
		stopReconnecting();
	}
	behind.get(id)?.close();
	behind.delete(id);
	dropCato(id);
	updateControls();
	done(`${name === "the Cato" ? "Forgotten" : `${name} forgotten`}. Connecting again sets up a new key.`);
	// Back to the Cato shown before, if it is still connected behind.
	if (before && before !== id && behind.has(before)) {
		while (state.disconnecting) {
			await sleep(100);
		}
		selectCato(before);
	}
}

/** A Cato being connected to, behind, as it is forgotten or reset: that is given up. */
function letGoOfAttempt(id) {
	if (attempts.behind?.device.id === id) {
		attempts.behind.close(false);
	}
}

/** A Cato's tab goes, and all this browser keeps of it but its key: also what was said of it, such as to press its tab. */
function dropCato(id) {
	catoList.remove(id);
	knownDevices.delete(id);
	forgetUsed(id);
	forgetRecent(id);
	tv.store.forget(id);
	quietCato(id);
}

/**
 * Connect: the user chooses the Cato in the browser's list, which shows only
 * Catos advertising the Control channel (firmware 0.7.3 and later). Nothing
 * else is ever connected to: a Cato with older firmware is upgraded over USB.
 *
 * @param fresh   the look under way was given up
 * @param wanted  the id of the tab pressed, if that opened the list (chooseAgain())
 * @param before  the run of this given up for it, if any
 */
async function connect({ fresh = false, wanted = null, before = null } = {}) {
	// A look for the board already under way (after a reload) is let finish;
	// one given up (fresh) is not waited for until a Cato is chosen, since
	// the browser's list must open while the press still counts.
	if (linking && !fresh) {
		state.autoLink = true;
		setStatus("connecting", "Connecting…");
		if (await linking) {
			return;
		}
		setStatus("disconnected", "Disconnected");
	}
	const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [links.CC_SERVICE] }] });

	// A Cato already connected: shown, not connected twice.
	if (state.cc?.device.id === device.id) {
		return;
	}
	const mine = { id: device.id };

	chosenDevice = mine;
	try {
		await connectChosen(device, { wanted, before });
	} finally {
		if (chosenDevice === mine) {
			chosenDevice = null;
		}
	}
}

/** The Cato chosen in the browser's list is connected and shown: see connect(). */
async function connectChosen(device, { wanted, before }) {
	// The looks for the Catos behind are given up for it, and begin again after.
	cancelLooks();
	await before?.catch(() => {});
	while (behindRun) {
		await behindRun.catch(() => {});
	}
	if (behind.has(device.id)) {
		// Connected behind: shown, as its tab would.
		giveUpLooks();
		while (linking) {
			await linking.catch(() => {});
		}
		// Reset, and added with + since: one Cato, one tab.
		if (await wasReset({ id: device.id, name: called(device.id, "") }, wanted)) {
			moveCato(wanted, device.id);
			wanted = device.id;
		}
		const ready = behind.get(device.id);

		if (ready && !ready.closed) {
			state.autoLink = true;
			adoptCc(ready, { switching: true });
			return;
		}
	}
	const gen = state.linkGen;

	state.autoLink = true;
	// Its tab, if it has one, shows it: stopped at its mark, and given up for another.
	switchingTo = wanted ?? device.id;
	if (!state.cc && catoList.get(switchingTo)) {
		rememberControl(switchingTo);
	}
	setStatus("connecting", "Connecting…");
	showCatos();
	// The look given up closes its connection first: it is to the same Cato,
	// perhaps, and closing it later would cut off this one.
	while (linking) {
		await linking.catch(() => {});
	}
	try {
		const link = await openControl(device, true, { wanted });

		if (gen !== state.linkGen) {
			link.close(); // up all the same as it was given up
			return;
		}
		if (!adoptCc(link, { switching: Boolean(wanted) })) {
			sayCato("Could not connect: MyCato is busy with the Cato. Try again when it is done.", "error");
		}
	} catch (err) {
		if (gen !== state.linkGen) {
			return; // given up: stopped at its mark, or another Cato pressed
		}
		// Adding a Cato: the one shown is still there.
		if (linked()) {
			showLinked();
		} else {
			setStatus("disconnected", "Disconnected");
		}
		if (!(err instanceof links.Refused)) {
			sayCato(connectTrouble(err, called(device.id, links.boardNameOf(device) || "The Cato")), "error");
		}
	} finally {
		if (gen === state.linkGen) {
			switchingTo = null;
			showCatos();
		}
	}
	if (!linked() && !state.linkWait) {
		state.autoLink = false;
	}
	updateControls();
}

// After a reload: the browser still lets the page use the Cato it connected
// to last (see getDevices), so it is taken up again without asking, or waited
// for if it is not there yet.
async function restoreConnection() {
	watchBehind();
	// The Cato remembered before there was a list of them.
	if (rememberedControl() && !catoList.get(rememberedControl())) {
		catoList.add(rememberedControl());
	}
	showCatos();
	if (BLUETOOTH && !canList() && catoList.all().length) {
		// Nothing to wait for: only the browser's own list gives the page a Cato again.
		const [first, ...others] = catoList.all();

		sayCato(`To connect${others.length ? "" : ` ${first.name || "the Cato"}`}, choose ${others.length ? "a Cato" : "it"} ` +
			`at the top, then in ${browserName()}'s list.`);
		return;
	}
	if (!rememberedControl()) {
		return;
	}
	const gen = state.linkGen;

	state.autoLink = true;
	state.restoring = true;
	setStatus("connecting", "Reconnecting…");
	const found = await autoLink();

	if (gen !== state.linkGen) {
		return; // given up meanwhile (the Bluetooth button pressed)
	}
	state.restoring = false;
	if (found || !state.autoLink || linked()) {
		updateControls();
		return;
	}
	state.linkWait = true;
	updateControls();
	waitForLinks();
}

/** Reconnecting by itself: after a reload, or waiting for the Cato to come back. */
function reconnecting() {
	return !linked() && (state.linkWait || state.restoring);
}

/**
 * The top bar, while reconnecting by itself: "Reconnecting…" while it
 * listens, "Reconnecting in 2s", counting down, while it waits to look again;
 * and "Connecting…" while a Cato's tab pressed is first connected to. Hidden at
 * once when the Cato is back or reconnecting is given up, and while an
 * upgrade waits for the Cato to restart (its dialog says so). Called at each
 * change, and every quarter second while it shows.
 */
function showReconnect() {
	if (said?.during && !said.during()) {
		quietCato();
	}
	// A tab pressed, or a Cato chosen in the browser's list, being connected to: "Connecting…".
	const first = Boolean(switchingTo) && state.cc?.device?.id !== switchingTo && !reconnecting();
	const on = (reconnecting() || first) && !state.expectDisconnect;

	if (!on) {
		clearInterval(reconnectTicker);
		reconnectTicker = null;
		ui.reconnectNote.hidden = true;
		ui.reconnectNote.textContent = "";
		return;
	}
	reconnectTicker ??= setInterval(showReconnect, 250);
	const left = Math.ceil((retryAt - Date.now()) / 1000);
	const text = first ? "Connecting…" : left > 0 ? `Reconnecting in ${left}s` : "Reconnecting…";

	if (ui.reconnectNote.textContent !== text) {
		ui.reconnectNote.textContent = text;
	}
	ui.reconnectNote.hidden = false;
}

/**
 * Gives up reconnecting, at once: the wait ends, a connection being opened
 * is closed, and a look begun before counts for nothing (linkGen).
 */
function stopReconnecting() {
	giveUpLooks();
	unheard = null;
	state.autoLink = false;
	rememberControl(null);
	setStatus("disconnected", "Disconnected");
	updateControls();
}

/**
 * After a factory reset the Cato (link) no longer knows this browser: its key goes,
 * and the page connects to it again only when Connect is pressed.
 */
async function forgetDevice(link = state.cc) {
	// A helper's page: the user's page does this for its own Cato.
	if (link?.remote) {
		return;
	}
	const id = link?.device.id ?? rememberedControl();
	const other = Boolean(link && state.cc && state.cc !== link); // shown in the moment since

	if (other) {
		link.close();
		behind.delete(id);
	} else {
		unlink();
	}
	if (id) {
		letGoOfAttempt(id);
		await keystore.remove(id).catch(() => {});
		dropCato(id);
	}
	if (!other) {
		setStatus("disconnected", "Disconnected");
		ui.deviceName.textContent = "";
		showDevicePattern("", null);
	}
	updateControls();
}

/** Lets go of the link, and takes it up again only when Connect is pressed. */
function unlink() {
	const { cc } = state;

	state.autoLink = false;
	state.linkWait = false;
	rememberControl(null);
	state.cc = null;
	const closing = cc?.close();

	linksChanged();
	return closing;
}

function disconnect() {
	showDisconnecting(unlink());
	setStatus("disconnected", "Disconnected");
	updateControls();
}

// ------------------------------------------------------------------- SMP ---

/** Part of an MCUmgr response, or several, from the Control link. */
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
				earlier.reject(Object.assign(new Error("No response from the Cato"), { lost: true }));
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
function flyAny(seq, packet, timeout = SMP_TIMEOUT_MS) {
	const response = new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			state.flight.delete(seq);
			reject(new Error("No response from the Cato"));
		}, timeout);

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
function fly(seq, packet, timeout) {
	const response = flyAny(seq, packet, timeout).then((payload) => {
		const rc = smp.responseError(payload);

		if (rc) {
			throw new Error(`The Cato refused the request: ${smp.describeError(rc)}`);
		}
		return payload;
	});

	response.catch(() => {});
	return response;
}

/**
 * Runs a transfer that keeps several requests in flight, for the Files tab and
 * the TV buttons, on the Cato shown: link, or it fails once another is.
 * The task is given the largest packet to send, how many requests the board
 * takes at once, and send(), which sends a request without waiting for the
 * ones before it and gives a promise of its response, a refusal included. A
 * request that the board passed over (it answered a later one) is rejected
 * with an error whose "lost" is true.
 * The task runs in the queue of requests, so that no other is sent among its
 * own, and whatever it leaves in flight is dropped when it ends.
 */
async function pipeline(task, link = state.cc) {
	const gone = () => !link || state.cc !== link;
	const why = () => new Error(link && !link.closed ? "Another Cato is shown now. Keep this one shown until it is done" : "Not connected");

	if (gone()) {
		throw why();
	}
	const packetSize = await tuneLink();
	const depth = state.depth;

	const run = async () => {
		if (gone()) {
			throw why();
		}
		assembler.reset();
		try {
			return await task({
				packetSize,
				depth,
				send(op, group, id, payload, version) {
					if (gone()) {
						const refused = Promise.reject(why());

						refused.catch(() => {}); // awaited in its turn, as flyAny()'s
						return refused;
					}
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
				reject(new Error("No response from the Cato"));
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
			throw new Error(`The Cato refused the request: ${smp.describeError(rc)}`);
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
 * Finds, once per connection, the largest SMP packet to send: how large a
 * packet the board takes, and how many it takes at once. The board puts a
 * packet together from several frames, so one request can carry about 2.4 kB
 * and wait for one answer, where a single frame carries a tenth of that. A
 * board that will not say is sent packets of one frame.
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

async function refreshSlots() {
	// In a helper's page, as the user's page read them: MCUmgr does not go over a session.
	const images = state.cc?.remote ? await state.cc.images() : await readSlots();

	state.images = images;
	if (state.build) {
		historyTab.setBoard(state.build, runningImage()?.version ?? null);
	}
	showFirmwareStatus();
	updateControls(); // Upgrade over Bluetooth waits on the board's images
	return images;
}



// ----------------------------------------------- downloads, explained ---
//
// A download that gets no answer at all ("Failed to fetch": no connection,
// or something on the computer blocking it) is tried once more, past the
// service worker (sw.js leaves "direct" requests alone) and the browser's
// cache. Each failure goes in Upgrade's log, in full, and the page's log;
// the latest is also kept in this browser (DOWNLOAD_TROUBLE_KEY), so a report
// or MyCato's diagnostics have it after a reload.

const DOWNLOAD_TRIES = 2;
const DOWNLOAD_RETRY_MS = 1500;
const DOWNLOAD_TROUBLE_KEY = "cato-download-trouble";

/** fetch() for a file to install, tried again as above. Throws, saying what to check, if no try gets an answer. */
async function download(url, what) {
	let last = null;

	for (let attempt = 1; attempt <= DOWNLOAD_TRIES; attempt++) {
		const target = new URL(url, location.href);

		if (attempt > 1) {
			target.searchParams.set("direct", String(Date.now()));
		}
		const started = performance.now();

		try {
			const response = await fetch(target.href, { cache: attempt > 1 ? "no-store" : "no-cache" });

			if (!response.ok) {
				log(`${what}: the server answered ${response.status} ${response.statusText}. ${target.href}`, "error");
			} else if (last) {
				log(`${what}: downloaded at try ${attempt}.`);
			}
			return response;
		} catch (err) {
			last = {
				at: new Date().toISOString(),
				what,
				url: target.href,
				attempt,
				error: `${err.name}: ${err.message}`,
				ms: Math.round(performance.now() - started),
				online: navigator.onLine,
				serviceWorker: navigator.serviceWorker?.controller?.scriptURL ?? null,
				connection: navigator.connection?.effectiveType ?? null,
				visibility: document.visibilityState,
				mycato: self.MYCATO_VERSION,
			};
			// The service worker sees only this site's requests, and not "direct" ones.
			last.throughWorker = Boolean(last.serviceWorker) && target.origin === location.origin && attempt === 1;
			log(`${what}: no answer at try ${attempt} of ${DOWNLOAD_TRIES} (${last.error}, after ${last.ms} ms, ` +
			    `${last.online ? "online" : "offline"}, ${last.throughWorker ? "through the service worker" : "straight to the server"}). ` +
			    last.url, "error");
			console.warn("Download failed", last);
			try {
				localStorage.setItem(DOWNLOAD_TROUBLE_KEY, JSON.stringify(last));
			} catch {
				// storage closed to this page: the logs have it
			}
			if (attempt < DOWNLOAD_TRIES) {
				await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_RETRY_MS));
			}
		}
	}
	throw new Error(`${what} could not be downloaded: ${last.error}` +
		(last.online ? "" : ", and this computer is offline") +
		". Check the internet connection, and anything that blocks downloads (an ad blocker, VPN or " +
		"firewall). Upgrade's log, under the buttons, has the details");
}

async function fetchFirmwareFile(name, base = FIRMWARE_DIR) {
	const response = await download(base + name, name);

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
}

/**
 * Other versions: install this build rather than the published one, or go
 * back to that with null. Not while an upgrade runs.
 */
function chooseBuild(build) {
	if (state.busy || state.upgradingAll) {
		throw new Error("An upgrade is under way: choose a build when it is done.");
	}
	setInstallBuild(build || state.published);
	showFirmwareStatus();
	updateControls();
	// Only ever called from Other versions, after upgradeAll exists.
	upgradeAll.refresh();
}

/** One line on where the board stands against the latest build. */
function showFirmwareStatus() {
	const latest = state.latest;
	const running = runningImage();
	let text;
	let kind = "";
	let badge = "";

	// How to upgrade over USB: by hand into update mode, then its drive.
	const toUsb = usb.DRIVE_SUPPORTED
		? `press Upgrade over USB, plug the Cato into this computer and ${usb.DOUBLE_TAP}.`
		: "open this page in Chrome or Edge on a computer.";

	if (state.usbMode && !state.busy && latest) {
		text = `A Cato in update mode is plugged in (drive ${state.usbMode.drive}). Press Upgrade over USB ` +
			`to install ${buildCalled()} on it.`;
		kind = "update";
		badge = "Cato in update mode";
	} else if (state.legacyDrive && !state.busy && !running) {
		text = `The Cato's everyday drive, ${usb.LEGACY_DRIVE_NAME}, is showing: it is plugged in but not in ` +
			`update mode. To upgrade it, ${usb.DOUBLE_TAP}, then press Upgrade over USB.`;
		kind = "update";
		badge = "Not in update mode";
	} else if (!latest) {
		text = state.latestFailed
			? "The latest firmware could not be downloaded. Check the internet connection and reload."
			: "Checking for the latest firmware…";
	} else if (!BLUETOOTH) {
		text = usb.DRIVE_SUPPORTED
			? "To upgrade the Cato, " + toUsb
			: "This browser has no Bluetooth: open the page in Chrome or Edge to upgrade the Cato.";
	} else if (!running) {
		text = "If the Cato won't connect over Bluetooth, its firmware may be older: " +
			(usb.DRIVE_SUPPORTED ? "press Upgrade over USB." : toUsb);
	} else if (boardUpToDate()) {
		text = latest.chosen ? "The Cato runs the chosen build." : "The Cato has the latest firmware.";
		kind = "ok";
		badge = latest.chosen ? "Installed" : "Up to date";
	} else if (boardIsNewer()) {
		text = `The Cato runs firmware ${(versionOf(running.version) ?? state.firmwareVersion).join(".")}, newer than ` +
			`the latest release (${latest.info.version}). To install another, choose it in Other versions.`;
		kind = "ok";
		badge = "Newer than release";
	} else if (boardIsAhead()) {
		text = `This Cato's flash layout is newer than ${buildCalled()}'s, which was made for ` +
			"an earlier flash layout and cannot be installed on it.";
	} else if (!fitsBoard(latest.firmware)) {
		text = (latest.chosen ? `${buildCalled()} is ready to install`.replace(/^t/, "T")
			: "A newer firmware is available") + ". It changes the Cato's flash layout, so this " +
			"once it has to be installed over USB: " + toUsb +
			" Settings and paired devices are kept." +
			(latest.firmware?.loadAddress === QSPI_SLOT
				? " Files kept on the Cato are erased: download any you want from the Files tab first."
				: "");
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
	// The button's look says the usual ones; the rest show beside it.
	ui.firmwareBadge.classList.toggle("said", kind === "ok" || badge === "Update available");
	$("upgrade-open").dataset.state = kind === "ok" ? "current" : kind === "update" ? "available" : "";
	$("upgrade-open").title = badge;

	if (latest) {
		const built = new Date(latest.info.built);
		const when = Number.isNaN(built.getTime())
			? ""
			: `, built ${built.toLocaleDateString(undefined, { dateStyle: "medium" })}`;

		ui.firmwareLatest.textContent = (latest.chosen
			? `Chosen: ${latest.chosen.label}${when}`
			: `Latest: version ${latest.info.version}${when}`) +
			(running ? ` · On the Cato: version ${running.version}` : "");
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
async function uploadImage(image, stop) {
	const sha = new Uint8Array(await crypto.subtle.digest("SHA-256", image));
	// As large as the board takes: write() splits a packet into as many
	// writes as the link needs, and the board reassembles them.
	const packetSize = await stop.race(tuneLink());
	const depth = state.depth;

	const run = async () => {
		stop.check();
		// Cancelled: what is in flight is not waited for. What the Cato has of the image is of no use to it, nor harm.
		const listening = stop.onCancel(() => dropFlight(new Cancelled()));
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
				stop.check();
				// The first request goes alone: it starts the upload, and
				// its answer says where a partial one resumes.
				while (flight.length < (done === 0 ? 1 : depth) && next < image.length) {
					const seq = nextSeq();
					const chunk = smp.encodeUploadChunk(image, sha, next, seq, packetSize);

					// The first may wait for the slot to be erased (the board says nothing meanwhile).
					const first = done === 0 && next === 0;

					if (first) {
						setProgress(0, "Preparing the Cato's flash…");
					}
					flight.push({ end: chunk.next,
						     response: fly(seq, chunk.packet, first ? SMP_FIRST_UPLOAD_TIMEOUT_MS : undefined) });
					next = chunk.next;
				}

				const { end, response } = flight.shift();
				let { off } = await response;

				if (typeof off !== "number") {
					throw new Error("The Cato sent an unexpected upload response");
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
			listening();
			dropFlight(new Error("Upload stopped"));
		}
	};

	// In the queue of requests, so that no other is sent among these.
	const result = smpQueue.then(run);

	smpQueue = result.catch(() => {});
	return result;
}

/**
 * After the reset: waits for the Control link to go, then for the board to
 * come back on it (autoLink()), the new firmware swapped in.
 */
async function waitForReboot(link) {
	const started = performance.now();
	const deadline = Date.now() + REBOOT_TIMEOUT_MS;
	const at = () => `${((performance.now() - started) / 1000).toFixed(1)} s`;
	const said = new Set(); // each reason once, with when it was first seen

	while (state.cc === link && Date.now() < deadline) {
		await sleep(250);
	}
	log(state.cc === link ? `The link was still up after ${at()}.` : `The link closed after ${at()}.`, "detail");
	setProgress(1, "Installing firmware, please wait…");
	// Back before then only if the user brings it back (the Bluetooth button).
	const firstLook = Date.now() + REBOOT_FIRST_LOOK_MS;

	while (!smpLinked() && Date.now() < firstLook) {
		await sleep(250);
	}
	let still = Date.now() + REBOOT_STILL_MS;

	while (!smpLinked() && Date.now() < deadline) {
		await sleep(1000);
		if (Date.now() >= still && !smpLinked()) {
			still = Date.now() + REBOOT_STILL_MS;
			log(`Still waiting for the Cato, at ${at()}.`);
		}
		lastLookFailed = "";
		// Not waiting on a look that never ends: the deadline still counts.
		await Promise.race([autoLink(), sleep(Math.max(0, deadline - Date.now()))]);
		if (!smpLinked() && lastLookFailed && !said.has(lastLookFailed)) {
			if (!said.size) {
				log("If the Cato does not reconnect by itself, choose it at the top, or Add a Cato: " +
				    "the upgrade then finishes as usual.", "warn");
			}
			said.add(lastLookFailed);
			log(`Reconnecting, at ${at()}: ${lastLookFailed}`, "detail");
		}
	}
	if (!smpLinked()) {
		throw new Error("The Cato did not come back after the reset. Reconnect to check its state.");
	}
	log(`Back after ${at()}.`, "detail");
}

/** The board's own view of each link ("hid"), for the upgrade's log. */
async function logLinks() {
	try {
		// "link info" (firmware 0.9.5) lists them whatever is paired; "hid" before.
		const lines = await shell.run("link info", { quiet: true, timeout: 3000 })
			.catch(() => shell.run("hid", { quiet: true, timeout: 3000 }));
		const links = lines.filter((text) => /^link:/.test(text.trim()));

		for (const line of links) {
			log(`The Cato's ${line.trim()}`, "detail");
		}
		if (!links.length) {
			log("The Cato listed no links (hid).", "detail");
		}
	} catch (err) {
		// The upgrade goes on.
		log(`Could not read the Cato's links: ${err.message}`, "detail");
	}
}

/** Where the upload's time went on the board ("link stats", firmware 0.9.5). */
async function logLinkStats() {
	try {
		const lines = await shell.run("link stats", { quiet: true, timeout: 3000 });

		for (const line of lines.map((text) => text.trim()).filter(Boolean)) {
			log(`Cato: ${line}`, "detail");
		}
	} catch {
		// Earlier firmware: nothing to say.
	}
}

async function upgrade(firmware) {
	ui.log.replaceChildren();
	if (!fitsBoard(firmware)) {
		log("This firmware is built for another flash layout than the Cato has, and cannot " +
		    "be installed over Bluetooth. Upgrade over USB instead.", "error");
		return;
	}
	state.busy = true;
	updateControls();
	ui.upgradeProgress.hidden = false;

	// How long it took, said in the log: the upload, and all of it.
	const started = performance.now();
	const secondsSince = (from) => (performance.now() - from) / 1000;
	const stop = new Stop($("upgrade-cancel"));

	try {
		log(`Uploading version ${firmware.version}…`);
		setProgress(0, "0%");
		await stop.race(logLinks());
		const uploadStarted = performance.now();
		const tx = state.cc?.txStats;
		const txBefore = tx ? { ...tx } : null;

		await uploadImage(firmware.image, stop);
		if (tx) {
			const frames = tx.frames - txBefore.frames;
			const each = (ms) => (frames ? ms / frames : 0).toFixed(1);

			log(`${frames} frames, each ${each(tx.sealMs - txBefore.sealMs)} ms sealing and ` +
			    `${each(tx.writeMs - txBefore.writeMs)} ms for the browser to take the write ` +
			    `(at most ${tx.writeMaxMs.toFixed(0)} ms).`, "detail");
		}
		log(`Sent as requests of ${state.packetSize ?? "?"} bytes, ${state.depth} at a time, ` +
		    `in frames of up to ${state.cc?.frameMax ?? "?"} bytes.`, "detail");
		const uploadSeconds = secondsSince(uploadStarted);

		log(`Upload complete: ${(firmware.image.length / 1024).toFixed(0)} kB in ` +
		    `${uploadSeconds.toFixed(1)} s (${(firmware.image.length / 1024 / Math.max(uploadSeconds, 0.1)).toFixed(1)} kB/s).`, "detail");
		await stop.race(logLinkStats());

		const uploaded = (await stop.race(refreshSlots())).find((image) => image.slot === 1);

		if (!uploaded) {
			throw new Error("The uploaded image does not appear in the standby slot");
		}

		stop.check();
		stop.can(false); // marked, the Cato installs it when it next restarts, whatever happens here
		await request(smp.OP_WRITE, smp.GROUP_IMAGE, smp.IMAGE_STATE,
			      { hash: uploaded.hash, confirm: false });
		log("Image marked for a test boot. Resetting the Cato…");

		const link = state.cc;

		state.expectDisconnect = true;
		await request(smp.OP_WRITE, smp.GROUP_OS, smp.OS_RESET).catch(() => {
			// The board may reset before its reply gets through.
		});

		setProgress(1, "Installing firmware, please wait…");
		await waitForReboot(link);
		state.expectDisconnect = false;

		const running = (await refreshSlots()).find((image) => image.slot === 0);
		const sameImage = running?.hash && smp.toHex(running.hash) === smp.toHex(uploaded.hash);

		if (sameImage && running.confirmed) {
			log(`Done in ${secondsSince(started).toFixed(0)} s, with the restart. ` +
			    `The Cato is running version ${running.version}.`, "ok");
			setProgress(1, "Done");
		} else if (sameImage) {
			log(`Version ${running.version} is running but has not confirmed itself yet. ` +
			    "If it does not, the Cato reverts on its next reset.", "warn");
			setProgress(1, "Running, not confirmed");
		} else {
			throw new Error("The Cato is still on its previous firmware: it did not accept " +
					"the new one. Upgrading over USB will get it there.");
		}
	} catch (err) {
		if (err instanceof Cancelled) {
			log("Cancelled. Nothing was installed: the Cato keeps the firmware it has.");
			setProgress(0, "Cancelled");
		} else {
			log(err.message, "error");
			setProgress(0, "Failed");
		}
	} finally {
		stop.end();
		state.expectDisconnect = false;
		state.busy = false;
		updateControls();
		busyEnded();
	}
}

// ------------------------------------------------------------------- UI ----

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A line in Upgrade's log. kind "detail" is how the transfer went
 * (frames, request sizes, speed, the link's timing): shown only with Developer
 * mode on, and always in a report's upgrade log.
 */
function log(text, kind = "") {
	const line = document.createElement("li");

	line.textContent = text;
	if (kind) {
		line.className = kind === "detail" ? "detail developer-hidden" : kind;
	}
	ui.log.append(line);
	line.scrollIntoView({ block: "nearest" });
}

/**
 * The state of the connection, beside the board's name. Being disconnected
 * is not put in words, nor is trying to reconnect: the Connect button says
 * the one, and an amber dot alone the other.
 */
/**
 * The Bluetooth button, an icon (index.html): its colour (data-state) says
 * what is happening, its label and tip what a press does now.
 */
function showConnectButton() {
	const connected = linked();
	const connecting = !connected && (reconnecting() || ui.status.dataset.state === "connecting");
	const look = state.disconnecting ? "disconnecting"
		: connected ? "connected" : connecting ? "connecting" : "idle";
	// What a press does: a reconnect by itself is given up for the browser's
	// list; a Connect under way (the key check among it) runs to its end.
	const does = look === "connecting" ? (reconnecting() ? "stop" : "wait") : look;

	ui.connect.dataset.state = look;
	ui.connect.setAttribute("aria-pressed", String(connected || connecting));
	ui.connect.setAttribute("aria-label", {
		disconnecting: "Disconnecting",
		connected: "Disconnect",
		stop: "Reconnecting: choose a Cato instead",
		wait: "Connecting",
		idle: "Connect",
	}[does]);
	ui.connect.dataset.tip = {
		disconnecting: "Disconnecting…",
		connected: "Connected: press to disconnect",
		stop: "Reconnecting: press to choose a Cato instead",
		wait: "Connecting…",
		idle: "Connect to a Cato over Bluetooth",
	}[does];
}

const DISCONNECT_SHOWN_MS = 800; // the red pulse, long enough to be seen
const DISCONNECT_WAIT_MS = 3000; // for the link to close, at most
let disconnectShown = 0; // the latest showing: an earlier one does not end it

/** Pulses the Bluetooth button red until the link has closed, and a moment at least. */
function showDisconnecting(closing) {
	const mine = ++disconnectShown;

	state.disconnecting = true;
	showConnectButton();
	Promise.all([
		Promise.race([Promise.resolve(closing).catch(() => {}), sleep(DISCONNECT_WAIT_MS)]),
		sleep(DISCONNECT_SHOWN_MS),
	]).then(() => {
		if (mine === disconnectShown) {
			state.disconnecting = false;
			updateControls();
		}
	});
}

function setStatus(kind, text) {
	const quiet = text === "Disconnected" || text === "Reconnecting…";

	ui.status.dataset.state = kind;
	showConnectButton();
	ui.status.textContent = quiet ? "" : text;
	if (text === "Reconnecting…") {
		ui.status.title = "Trying to reconnect";
		ui.status.setAttribute("aria-label", "Trying to reconnect");
	} else {
		ui.status.title = "";
		ui.status.removeAttribute("aria-label");
	}
	showReconnect();
}

function updateControls() {
	const connected = linked();
	const smpConnected = smpLinked();

	showReconnect();

	// One button, two states: Connect, and Disconnect for as long as there is
	// a connection or one is being won back.
	const on = connected || state.linkWait;

	showConnectButton();
	// Usable while an upgrade waits for the board to restart: where the
	// browser cannot reconnect by itself (Chrome on a Mac), the user can.
	// In a helper's page the Cato is the user's: Leave, on the helper bar, ends it.
	ui.connect.disabled = (state.busy && !state.expectDisconnect) || !BLUETOOTH || Boolean(helper?.guest);
	// Shown only for a board connected now that can take the latest build
	// over Bluetooth and does not have it (bleUpgradeBlocker); disabled while
	// anything is under way.
	const bleBlocker = bleUpgradeBlocker();
	ui.upgradeBle.hidden = Boolean(bleBlocker);
	// In a helper's page the Cato is elsewhere: no USB, and Bluetooth upgrades are asked for.
	const remote = Boolean(state.cc?.remote);

	ui.upgradeUsb.hidden = !usbOffered() || remote;
	ui.upgradeBle.textContent = remote ? `Ask ${helper.peer} to install it` : "Upgrade over Bluetooth";
	// Beside it, with Developer mode on (index.html): the way back.
	ui.revertUsb.hidden = ui.upgradeUsb.hidden;
	ui.revertUsb.disabled = state.busy;
	// The way to upgrade when Bluetooth cannot: no Cato connected (older
	// firmware cannot be), or one in update mode is plugged in.
	ui.upgradeUsb.classList.toggle("primary", !connected || Boolean(state.usbMode));

	ui.upgradeBle.disabled = state.busy || Boolean(bleBlocker);
	// Writing a build for the earlier layout over a board that has moved on
	// leaves it unable to start, until a current build is written by USB.
	// Nor is an older release offered over a Cato that runs a newer build.
	ui.upgradeUsb.disabled = state.busy || state.upgradingAll || !state.latest || boardIsAhead() || boardIsNewer();
	ui.usbDrive.disabled = state.busy;
	// The console has nothing to talk to without a board: it and its button
	// are dimmed (index.html).
	document.body.classList.toggle("no-board", !connected);
	ui.free.disabled = !connected || state.busy;
	// The tabs are for a board that is there: also while an upgrade waits for
	// it to restart, which Upgrade (General tab) is showing the progress of.
	layout.setConnected(connected || state.busy);
	// No shell commands while an upgrade has the link busy.
	controls.setConnected(connected && !state.busy);
	files.setConnected(smpConnected);
	mic.setAvailable(connected, state.busy);
	tv.setAvailable(connected, state.busy);
	gestures.setAvailable(connected, state.busy);
	profiles.setAvailable(connected, state.busy);
	catoSettings.setAvailable(connected, state.busy);
	start.setAvailable(connected, state.busy);
	archive.setAvailable(connected, state.busy);
	buffers.setConnected(connected);
	sleepMenu.setConnected(connected && !state.busy);
	showUpgradeClose();
	showCatos();
}

// A Connect pressed and not yet done, the browser's list among it: one at a
// time, or two connections to the one Cato would cut each other off.
let connectRun = null;

ui.connect.addEventListener("click", async () => {
	// Pulsing: a disconnect, or a Connect under way, runs to its end; a
	// reconnect by itself is given up, and the browser's list opened.
	if (connectRun || state.disconnecting || (ui.connect.dataset.state === "connecting" && !reconnecting())) {
		return;
	}
	if (linked()) {
		disconnect();
		return;
	}
	await runConnect();
});

/**
 * A Cato's Bluetooth mark pressed, on its tab: the user is asked whether to
 * disconnect it, or, not connected, to connect and show it, as its tab would;
 * or to forget it. Being connected to, that is stopped at once, nothing asked.
 */
async function catoLight(id, status) {
	if (status === "connecting") {
		disconnectCato(id);
		return;
	}
	const off = status === "off";

	// The browser's list is open, or something is under way that this would cut short.
	if (off ? (connectRun && !attempts.chosen) || cannotShow()
		: connectRun || choosing || state.disconnecting || state.busy) {
		return;
	}
	const answer = await ask((off
		? `Connect or forget ${called(id)}?\n\nConnect: MyCato looks for the Cato and shows it. `
		: `Disconnect or forget ${called(id)}?\n\nDisconnect: MyCato lets go of the Cato until you choose it again. `) +
			"Forget: MyCato throws away its key for the Cato and takes it off the list; connecting again sets up a new key.",
		{ action: off ? "Connect" : "Disconnect", alternative: "Forget", alternativeDanger: true });

	if (answer === true) {
		// One just let go of is let go first: until then no tab is taken.
		while (off && state.disconnecting) {
			await sleep(100);
		}
		(off ? selectCato : disconnectCato)(id);
	} else if (answer === "alternative") {
		forgetCato((text, failed) => {
			if (failed) {
				sayCato(text, "warn", { about: id });
			}
		}, id);
	}
}

/**
 * Lets go of a Cato, shown or behind, or stops reconnecting to the one shown:
 * it is not connected again by itself until its tab is pressed.
 */
function disconnectCato(id) {
	// Being connected to (its tab pressed, or chosen in the browser's list), or
	// reconnected to: stopped at once, whatever is under way.
	const reaching = switchingTo === id && (!connectRun || attempts.chosen);

	if (!state.busy && (reaching || (!state.cc && rememberedControl() === id && reconnecting() && !connectRun))) {
		quietCato();
		if (state.cc) {
			// Another is shown, and stays.
			giveUpLooks();
			showLinked();
			updateControls();
		} else {
			stopReconnecting();
		}
		catoList.note(id, { paused: true });
		showCatos();
		return;
	}
	if (connectRun || choosing || state.disconnecting || state.busy) {
		return;
	}
	if (state.cc && !state.cc.remote && state.cc.device.id === id) {
		disconnect();
		return;
	}
	const link = behind.get(id);

	if (link) {
		behind.delete(id);
		link.close();
	}
	catoList.note(id, { paused: true });
	showCatos();
}

/**
 * Add a Cato (in the Catos' list, or the welcome message): the browser's list,
 * the Cato shown staying connected, behind. One being connected to is given up
 * at once.
 */
async function addCato() {
	const taken = () => (connectRun && !attempts.chosen) || helper?.guest; // the list open already, say

	if (taken()) {
		return;
	}
	// One just let go of (the last one forgotten, say) is let go first. It takes
	// a second or so: the browser still opens its list for the press.
	while (state.disconnecting) {
		await sleep(100);
		if (taken()) {
			return;
		}
	}
	if (state.busy) {
		sayCato("Wait until the upgrade is done to add a Cato.", "warn", { during: () => state.busy });
		return;
	}
	const pressed = Boolean(connectRun || choosing);

	if (pressed) {
		giveUpLooks();
	}
	runConnect({ fresh: pressed });
}

/**
 * Connect: the browser's list, and the Cato chosen in it connected and shown.
 * wanted: the id of the tab pressed, if that opened it; fresh: what was under way was given up.
 */
async function runConnect({ wanted = null, fresh = false } = {}) {
	const again = reconnecting();

	quietCato();
	if (again) {
		stopReconnecting();
	}
	if (unheard !== wanted) {
		unheard = null;
	}
	const run = connect({ fresh: fresh || again || Boolean(wanted), wanted, before: connectRun });

	connectRun = run;
	try {
		await run;
	} catch (err) {
		// Closing the browser's list is nothing to report.
		const trouble = listTrouble(err);

		if (trouble) {
			sayCato(trouble, "error");
		}
		if (linked()) {
			showLinked();
		} else if (unheard) {
			// Opened by the tab of one that does not answer: waited for as before, and what to do is said again.
			keepLooking();
			if (!trouble) {
				sayUnheard(unheard);
			}
		} else {
			setStatus("disconnected", "Disconnected");
		}
		updateControls();
	} finally {
		if (connectRun === run) {
			connectRun = null;
		}
	}
}

ui.upgradeBle.addEventListener("click", async () => {
	// Things may have changed since the button was last brought up to date.
	if (state.busy || bleUpgradeBlocker()) {
		updateControls();
		return;
	}
	// In a helper's page the user's page installs it, once the user allows it.
	if (state.cc?.remote) {
		if (state.latest.chosen) {
			log("Only the latest firmware can be installed from a helper session.", "warn");
			return;
		}
		const version = state.latest.info.version;

		log(`Asked ${helper.peer} to install firmware ${version}…`);
		ui.upgradeBle.disabled = true;
		const why = await helper.askFirmware(version);

		log(why ? `Not installed: ${why}` : `${helper.peer}'s MyCato is installing firmware ${version}.`, why ? "warn" : "");
		updateControls();
		return;
	}
	ui.usbPanel.hidden = true;
	upgrade(state.latest.firmware);
});

// ------------------------------------------------------ Upgrade over USB ---
//
// The user puts the Cato in update mode by hand: a double-tap of its white
// button. Its bootloader then shows a drive, AULI-UPDAT or XIAO-SENSE, and the
// firmware file is written onto that drive. The first time, the browser asks
// the user to choose the drive; after that the page finds it by itself. No
// other drive is written to: AULI_CATO (a legacy Cato's own drive) means the
// Cato is plugged in but not in update mode, and any other is not a Cato's;
// either way the user is reminded to double-tap.

const DOUBLE_TAP_WAIT_MS = 120000; // for the double-tap, and the drive appearing
const PLUG_WAIT_MS = 120000; // for the USB cable, before MyCato puts the Cato in update mode
const PLUG_RETRY_MS = 2000;
const RESET_GONE_MS = 6000; // for the Control link to go once the Cato restarts
const DRIVE_POLL_MS = 500;
const STARTED_CHECK_MS = 10000; // watching that the new firmware stays up

/** What to do to get the drive, in a sentence or two. */
function doubleTapText() {
	return `Plug the Cato into this computer with a USB cable that carries data, then ${usb.DOUBLE_TAP}. ` +
		`A drive named ${usb.DRIVE_NAMES} appears.`;
}

/** The reminder when the Cato's own drive, AULI_CATO, is there instead. */
function legacyDriveText() {
	return `That is ${usb.LEGACY_DRIVE_NAME}, the Cato's everyday drive: the Cato is plugged in but not in ` +
		`update mode. Now ${usb.DOUBLE_TAP}: ${usb.LEGACY_DRIVE_NAME} goes, and a drive named ` +
		`${usb.DRIVE_NAMES} appears. Then press Choose the drive and pick that one.`;
}

/** The reminder when a drive of another name was chosen. */
function otherDriveText(name) {
	return `${name ? `${name} is` : "That is"} not the Cato's update drive: MyCato writes only to a drive ` +
		`named ${usb.DRIVE_NAMES}. ${doubleTapText()} Then press Choose the drive and pick that one. If ` +
		"none appears, try another cable; if the browser will not let you choose it, USB drives may be " +
		"blocked on this computer: ask your IT department.";
}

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
let sawLegacyDrive = false; // AULI_CATO was seen during this upgrade: a legacy Cato's first

let usbStop = null; // Cancel, for the attempt under way
let usbCancelled = 0; // the last attempt cancelled
let usbEntered = 0; // the last attempt that put the Cato in update mode
const LEAVE_UPDATE_MODE = "Cancelled. The Cato is in update mode, without Bluetooth: press its white button once to leave it.";

function usbBusy(busy) {
	if (busy) {
		usbAttempt++;
		usbStop?.end();
		usbStop = new Stop($("upgrade-cancel"));
		usbStop.onCancel(cancelUsb);
	}
	state.busy = busy;
	updateControls();
	if (!busy) {
		busyEnded();
	}
}

// An upgrade waits, not busy, while the user double-taps the Cato or chooses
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
		usbStop?.end();
		usbBusy(false);
	}
}

/**
 * Cancel, until the firmware is being written. What the attempt waits for finds
 * that it is not the latest any more, and ends. If the Cato is asked into update
 * mode at this very moment, enterUpdateMode() says so once it is known.
 */
function cancelUsb() {
	const attempt = usbAttempt++;

	usbCancelled = attempt;
	usbStop.end();
	ui.usbDrive.hidden = true;
	showUsbResult(usbEntered === attempt ? LEAVE_UPDATE_MODE : "Cancelled. Nothing was installed.");
	usbBusy(false);
}

// What the drive is for, once it appears: set by the press that started it,
// and used by the watch and by Choose the drive.
let usbJob = "upgrade"; // or "revert"

/** Writes the job's file onto the update drive. */
function useDrive(drive) {
	return usbJob === "revert" ? revertOnDrive(drive) : installFromDrive(drive);
}

/**
 * Over Control, has the Cato restart in update mode (its "bootloader"
 * command). Resolves "reset" once its link has gone, "unplugged" if it has no
 * USB power (firmware 0.8.1 and later refuse then: its drive could not appear,
 * and it would wait without Bluetooth), or "failed".
 */
async function askUpdateMode() {
	const link = state.cc;

	if (!link) {
		return "failed";
	}
	try {
		await shell.run("bootloader", { quiet: true, timeout: 3000 });
	} catch (err) {
		if (err instanceof ShellError) {
			return /plugged into USB/i.test(err.message) ? "unplugged" : "failed";
		}
		// No prompt came back: the Cato restarted before it could send one.
	}

	const deadline = Date.now() + RESET_GONE_MS;

	while (state.cc === link && Date.now() < deadline) {
		await sleep(100);
	}
	return state.cc === link ? "failed" : "reset";
}

/**
 * Puts the connected Cato into update mode, waiting for its USB cable if it
 * has none. Busy throughout. Resolves true once it has restarted in update
 * mode; false if it did not (the result says why), or the press was overtaken.
 */
async function enterUpdateMode(attempt) {
	const deadline = Date.now() + PLUG_WAIT_MS;
	let asked = false;

	showUsbResult("Putting the Cato into update mode…");
	for (;;) {
		const outcome = await askUpdateMode();

		if (attempt !== usbAttempt) {
			if (outcome === "reset" && usbCancelled === attempt && usbAttempt === attempt + 1) {
				showUsbResult(LEAVE_UPDATE_MODE);
			}
			return false;
		}
		if (outcome === "reset") {
			usbEntered = attempt;
			setStatus("connecting", "Cato in update mode");
			return true;
		}
		if (outcome === "failed" || !linked()) {
			showUsbResult(`Could not put the Cato into update mode. ${doubleTapText()}`, "error");
			return false;
		}
		if (Date.now() >= deadline) {
			showUsbResult("The Cato is still not plugged into USB. Plug it into this computer with a USB " +
				      `cable that carries data, then press ${usbJob === "revert" ? "Revert to the legacy firmware" : "Upgrade"} ` +
				      "over USB again.", "error");
			return false;
		}
		if (!asked) {
			asked = true;
			showUsbResult("Plug the Cato into this computer with a USB cable that carries data. MyCato " +
				      "carries on by itself once it is plugged in.");
		}
		await sleep(PLUG_RETRY_MS);
		if (attempt !== usbAttempt || !linked()) {
			return false;
		}
	}
}

/**
 * The Cato connected over Control: into update mode, then the job done on its
 * drive as soon as it appears (Choose the drive, the first time on this
 * computer, for the browser to allow it). Resolves false if it was not put
 * into update mode.
 */
async function updateModeThenDrive(drives, attempt) {
	ui.usbDrive.hidden = true;
	if (!await enterUpdateMode(attempt)) {
		return false;
	}
	ui.usbDrive.hidden = false;
	showUsbResult("The Cato has restarted in update mode. " + (drives.length
		? "MyCato carries on by itself when its drive appears."
		: `When a drive named ${usb.DRIVE_NAMES} appears, press Choose the drive and pick it, and allow ` +
		  "access if the browser asks. MyCato remembers it, so next time it carries on by itself."));
	await waitForUpdateDrive(drives, true);
	return true;
}

/**
 * Upgrade over USB pressed: the drive if it is there; else the connected Cato
 * put into update mode; else the double-tap asked for.
 */
async function upgradeOverUsb() {
	if (!usbOffered() || state.busy || state.upgradingAll) {
		updateControls();
		return;
	}
	ui.usbPanel.hidden = false;
	ui.usbDrive.hidden = true;
	ui.log.replaceChildren();
	sawLegacyDrive = false;
	usbJob = "upgrade";
	usbBusy(true);

	const mine = usbAttempt;

	try {
		// First, while the press still counts for the browser's permission.
		const drives = await usableDrives(true);
		const mounted = await usb.mountedDrive(drives);

		if (mine !== usbAttempt) {
			return;
		}
		if (mounted) {
			await installFromDrive(mounted);
			return;
		}
		// Not put into update mode: its message stays, and the double-tap is watched for.
		let entryFailed = false;

		if (linked()) {
			if (await updateModeThenDrive(drives, mine) || mine !== usbAttempt) {
				return;
			}
			entryFailed = true;
		}
		ui.usbDrive.hidden = false;
		if (!entryFailed) {
			showUsbResult(`${doubleTapText()} ` + (drives.length
				? "MyCato carries on by itself when it appears."
				: "Then press Choose the drive and pick it, and allow access if the browser asks."));
		}
		await waitForUpdateDrive(drives);
	} catch (err) {
		if (mine !== usbAttempt) {
			return;
		}
		ui.usbDrive.hidden = false;
		showUsbResult(`Could not upgrade over USB (${err.message}). ${doubleTapText()} Then press ` +
			      "Choose the drive and pick it.", "error");
	} finally {
		usbRelease(mine);
	}
}

/**
 * Watches for a drive chosen before to appear, and installs on it when it
 * does; and for the Cato's own drive (AULI_CATO), which means it was not
 * double-tapped. Not busy meanwhile, so that the drive can be chosen by hand,
 * which ends the watch.
 */
async function waitForUpdateDrive(drives, entered = false) {
	usbBusy(false);

	const attempt = usbAttempt;
	const deadline = Date.now() + DOUBLE_TAP_WAIT_MS;
	let reminded = false;

	while (Date.now() < deadline && attempt === usbAttempt) {
		const drive = await usb.mountedDrive(drives);

		if (attempt !== usbAttempt) {
			return;
		}
		if (drive) {
			usbResume();
			await useDrive(drive);
			return;
		}
		if (!reminded && await usb.legacyOnUsb()) {
			reminded = true;
			sawLegacyDrive = true;
			showUsbResult(legacyDriveText(), "error");
		}
		await sleep(DRIVE_POLL_MS);
	}
	if (entered && attempt === usbAttempt) {
		showUsbResult(`No drive named ${usb.DRIVE_NAMES} appeared. Check that the Cato is plugged into this ` +
			      "computer with a USB cable that carries data, then press Choose the drive. To leave update " +
			      "mode instead, press the Cato's white button once.", "error");
	}
}

/** Choose the drive pressed: the user picks it, and only an update drive is written to. */
async function chooseUpdateDrive() {
	if (state.busy) {
		return;
	}
	usbBusy(true); // a watch for the drive under way ends

	const mine = usbAttempt;

	try {
		let picked;

		try {
			// Straight to the chooser, while the press still counts for the browser.
			picked = await usb.pickCatoDrive();
		} catch (err) {
			showUsbResult(err.name === "AbortError"
				? `No drive was chosen. ${doubleTapText()} Then press Choose the drive and pick it.`
				: err.name === "SecurityError" || err.name === "NotAllowedError"
				? "This browser is not allowed to open USB drives on this computer: ask your IT department."
				: `Could not open the drive (${err.message}). ${doubleTapText()}`, "error");
			return;
		}
		if (picked.kind === "bootloader") {
			await useDrive(picked.drive);
		} else if (picked.kind === "legacy") {
			sawLegacyDrive = true;
			showUsbResult(legacyDriveText(), "error");
		} else {
			showUsbResult(otherDriveText(picked.drive.name), "error");
		}
	} catch (err) {
		if (mine !== usbAttempt) {
			return;
		}
		ui.usbDrive.hidden = false;
		showUsbResult(`Could not ${usbJob === "revert" ? "revert" : "install the firmware"} (${err.message}). ` +
			      "Press Choose the drive to try again.", "error");
	} finally {
		usbRelease(mine);
		checkUsbMode();
	}
}

/**
 * Writes the firmware onto the Cato's update drive, then checks that the Cato
 * started it: one that cannot start its firmware comes straight back as the
 * drive.
 */
async function installFromDrive(drive) {
	ui.usbDrive.hidden = true;
	showUsbResult("Downloading the firmware…");

	// The build this install is of, from here to its end.
	const build = state.latest;
	const mine = usbAttempt;

	usbEntered = mine; // its drive is there
	const bytes = await downloadUsbFirmware(build);

	if (mine !== usbAttempt) {
		return; // cancelled
	}
	usbStop.can(false); // half written, the Cato would have no firmware
	showUsbResult("Installing firmware, please wait. Leave the Cato plugged in.");
	ui.upgradeProgress.hidden = false;
	try {
		const taken = await usb.installOnDrive(drive, build.info.usb, bytes,
			(fraction) => setProgress(fraction, `${Math.round(fraction * 100)} %`));

		if (!taken) {
			ui.usbDrive.hidden = false;
			showUsbResult("The Cato did not take the firmware. Press Choose the drive to try again.", "error");
			return;
		}
		setProgress(1, "Installed");
		showUsbResult("Installed. Checking that the Cato starts the new firmware…");

		if (!await usb.driveStaysGone(drive, STARTED_CHECK_MS)) {
			ui.usbDrive.hidden = false;
			showUsbResult("The Cato went back to update mode instead of starting the new firmware. Press " +
				      "Choose the drive to install it again.", "error");
			return;
		}
		showUsbResult(`Firmware ${build.info.version} is installed and the Cato has started it.` +
			(linked() ? "" : state.linkWait ? " MyCato reconnects to it by itself."
				: " Choose the Cato at the top, or Add a Cato and then the Cato in the list.") +
			(sawLegacyDrive ? " It had the first Cato firmware, so it starts afresh: it is called Cato_ and " +
				"four characters, has default settings, and is paired with nothing. Remove its old name in " +
				"this computer's Bluetooth settings." : ""), "ok");
		sawLegacyDrive = false;
		showFirmwareStatus();
	} finally {
		ui.upgradeProgress.hidden = true;
	}
}

ui.upgradeUsb.addEventListener("click", upgradeOverUsb);
ui.usbDrive.addEventListener("click", chooseUpdateDrive);

// ----------------------------------------------------- Revert over USB ---
//
// The way back to a legacy Cato: recovery.uf2 (built by tools/recovery, served
// with the page) puts back the legacy firmware and its flash layout, and on
// the board's next start wipes its settings, paired devices and files. Only
// with Developer mode on; a Cato connected is put into update mode first.

const RECOVERY_FILE = "recovery.uf2";
const RECOVERY_VERSION = "1.0.1";

/**
 * Writes recovery.uf2 onto the update drive, then checks that the board
 * started it. Throws if it could not be downloaded or written.
 */
async function revertOnDrive(drive) {
	ui.usbDrive.hidden = true;
	showUsbResult(`Downloading the legacy firmware ${RECOVERY_VERSION}…`);

	const mine = usbAttempt;

	usbEntered = mine;
	const response = await download(RECOVERY_FILE, RECOVERY_FILE);

	if (!response.ok) {
		throw new Error(`${RECOVERY_FILE} could not be downloaded (${response.status})`);
	}

	const bytes = new Uint8Array(await response.arrayBuffer());

	if (!usb.isUf2(bytes)) {
		throw new Error(`${RECOVERY_FILE} is not a firmware file`);
	}
	if (mine !== usbAttempt) {
		return; // cancelled
	}
	usbStop.can(false);
	showUsbResult("Reverting. Leave the Cato plugged in.");
	ui.upgradeProgress.hidden = false;
	try {
		const taken = await usb.installOnDrive(drive, RECOVERY_FILE, bytes,
			(fraction) => setProgress(fraction, `${Math.round(fraction * 100)} %`));

		if (!taken) {
			ui.usbDrive.hidden = false;
			showUsbResult("The Cato did not take the file. Press Choose the drive to try again.", "error");
			return;
		}
		setProgress(1, "Written");
		showUsbResult("Written. The Cato is wiping itself, its red LED lit, and restarting…");
		if (!await usb.driveStaysGone(drive, STARTED_CHECK_MS)) {
			ui.usbDrive.hidden = false;
			showUsbResult("The Cato went back to update mode instead of starting the legacy " +
				      "firmware. Press Choose the drive to try again.", "error");
			return;
		}
		// It no longer has the Control channel: nothing to reconnect to.
		await forgetDevice();
		showUsbResult(`Reverted: the Cato runs the legacy Cato firmware ${RECOVERY_VERSION} ` +
			      "with nothing kept from before, and its drive is AULI_CATO again. Remove it " +
			      "in this computer's Bluetooth settings, then pair again.", "ok");
	} finally {
		ui.upgradeProgress.hidden = true;
	}
}

/**
 * Revert over USB pressed: the drive if it is there; else the connected Cato
 * put into update mode; else the drive chosen, the Cato already in update mode.
 */
async function revertOverUsb() {
	if (!usbOffered() || state.busy) {
		updateControls();
		return;
	}
	if (!await ask(`Revert the Cato to the legacy Cato firmware ${RECOVERY_VERSION}?\n\n` +
		       "Everything on it is erased: settings, paired devices and files. It then " +
		       "starts as a legacy Cato on its first day, and can be upgraded again over USB.",
		       { action: "Revert", danger: true })) {
		return;
	}
	// Something else may have started meanwhile.
	if (state.busy) {
		updateControls();
		return;
	}
	ui.usbPanel.hidden = false;
	ui.usbDrive.hidden = true;
	ui.log.replaceChildren();
	// Its progress shows below Other versions, by the Upgrade buttons.
	ui.usbPanel.scrollIntoView({ block: "nearest", behavior: "smooth" });
	usbJob = "revert";
	usbBusy(true);

	const mine = usbAttempt;

	try {
		// The drives first, while the press on Revert still counts for the browser.
		const drives = await usableDrives(true);
		let drive = await usb.mountedDrive(drives);

		if (mine !== usbAttempt) {
			return;
		}
		if (!drive && linked()) {
			await updateModeThenDrive(drives, mine);
			return;
		}
		if (!drive) {
			showUsbResult(`Choose the Cato's drive, named ${usb.DRIVE_NAMES}…`);

			const picked = await usb.pickCatoDrive();

			if (picked.kind !== "bootloader") {
				showUsbResult(picked.kind === "legacy" ? legacyDriveText() : otherDriveText(picked.drive.name),
					      "error");
				return;
			}
			drive = picked.drive;
		}
		await revertOnDrive(drive);
	} catch (err) {
		if (mine !== usbAttempt) {
			return;
		}
		showUsbResult(err.name === "AbortError"
			? "Nothing was chosen: the Cato was not changed."
			: `Could not revert (${err.message}). The Cato was not changed if it is still ` +
			  "in update mode.", "error");
	} finally {
		usbRelease(mine);
	}
}

ui.revertUsb.addEventListener("click", revertOverUsb);

// --------------------------------------- a Cato in update mode, noticed ---
//
// No browser says when a drive is plugged in, so while Upgrade (General tab) is in
// view the drives chosen before are looked at every few seconds: an update
// drive there means a Cato in update mode (Upgrade over USB then installs
// straight away), and AULI_CATO one plugged in but not double-tapped. Also
// when the page loads and when the tab is opened. Nothing is installed
// without a press of Upgrade over USB.

let usbModeCheck = 0; // the latest look: one that ends after a later one began is dropped

async function checkUsbMode() {
	const mine = ++usbModeCheck;
	const drives = await usableDrives(false).catch(() => []);
	const drive = drives.length ? await usb.mountedDrive(drives).catch(() => null) : null;
	const legacy = await usb.legacyOnUsb().catch(() => false);

	if (mine !== usbModeCheck) {
		return;
	}

	const usbMode = drive ? { drive: drive.name } : null;

	if (JSON.stringify(usbMode) === JSON.stringify(state.usbMode) && legacy === state.legacyDrive) {
		return;
	}
	state.usbMode = usbMode;
	state.legacyDrive = legacy;
	showFirmwareStatus();
	updateControls();
}

// Upgrade: a modal dialog, opened by its button on the General tab (once a
// tab of its own). It opens by itself when an upgrade begins (a helper may
// start one), and when a Cato in update mode or plugged in over USB is found.
// While an upgrade runs it stays open, and nothing else can be done.
const upgradeDialog = $("upgrade-dialog");
const upgradeOpen = () => upgradeDialog.open;

function showUpgrade(show) {
	if (show && !upgradeDialog.open) {
		// The top row no longer names the Cato: the dialog does.
		$("upgrade-title").textContent = linked() && state.boardName ? `Upgrade ${state.boardName}` : "Upgrade";
		upgradeDialog.showModal();
	} else if (!show && upgradeDialog.open && !state.busy) {
		upgradeDialog.close();
	}
	showUpgradeClose();
}

/** Its close buttons: off while an upgrade runs. */
function showUpgradeClose() {
	for (const button of [$("upgrade-close"), $("upgrade-done")]) {
		button.disabled = state.busy;
		button.title = state.busy ? "Wait until the upgrade is done" : "Close";
	}
}

$("upgrade-open").addEventListener("click", () => showUpgrade(true));
$("upgrade-close").addEventListener("click", () => showUpgrade(false));
$("upgrade-done").addEventListener("click", () => showUpgrade(false));
// Escape: not while an upgrade runs. Should the browser close it all the same
// (it may, after a second Escape), it opens again at once.
upgradeDialog.addEventListener("cancel", (event) => {
	if (state.busy) {
		event.preventDefault();
	}
});
upgradeDialog.addEventListener("close", () => {
	if (state.busy) {
		upgradeDialog.showModal();
	}
});
// Not when the section itself is hidden: only as an upgrade's progress or USB panel comes into view.
for (const part of [$("upgrade-progress"), $("usb-panel")]) {
	new MutationObserver(() => {
		if (!part.hidden) {
			showUpgrade(true);
		}
	}).observe(part, { attributes: true, attributeFilter: ["hidden"] });
}
new MutationObserver(() => {
	if (/found|update mode/i.test($("firmware-badge").textContent)) {
		showUpgrade(true);
	}
}).observe($("firmware-badge"), { childList: true, characterData: true, subtree: true });

// Each time Upgrade comes into view.
const upgradeShown = () => {
	const open = upgradeOpen();

	if (open && !softwareOpen) {
		checkUsbMode();
	}
	softwareOpen = open;
};

new MutationObserver(upgradeShown).observe(upgradeDialog, { attributes: true, attributeFilter: ["open"] });

// Upgrade all connected Catos at once (upgradeall.js), beside Upgrade's own
// upgrade of the Cato shown. It looks at the Catos each time the dialog opens.
const upgradeAll = initUpgradeAll({
	connected: () => {
		const shown = state.cc && !state.cc.remote ? [{
			id: state.cc.device.id,
			name: catoList.get(state.cc.device.id)?.name || state.boardName || "The Cato shown",
		}] : [];

		return [...shown, ...[...behind].filter(([, link]) => !link.closed).map(([id, link]) => ({
			id, name: catoList.get(id)?.name || link.name || "A Cato",
		}))];
	},
	linkOf: (id) => (state.cc && !state.cc.remote && state.cc.device.id === id ? state.cc : behind.get(id) ?? null),
	shellOf: (id) => (state.cc && !state.cc.remote && state.cc.device.id === id ? shell : null),
	nextSeq,
	radioTurn: connectTurn,
	usbDrives: () => usableDrives(true),
	usbFile: (build) => downloadUsbFirmware(build),
	install: () => (state.latest?.firmware ? state.latest : null),
	blocked: () => (!BLUETOOTH ? "This browser has no Bluetooth."
		: state.busy ? "Wait until the upgrade under way is done."
			: helper?.hosting || helper?.guest || state.cc?.remote ? "Not during a helper session."
				: ""),
	setRunning: (on) => {
		state.upgradingAll = on;
		showFirmwareStatus();
		updateControls();
		if (!on) {
			tellTimes(); // each forgot it as it restarted
		}
	},
	log: (text, kind) => log(text, kind),
	done: (ids) => {
		if (state.cc && ids.includes(state.cc.device.id)) {
			refreshSlots().catch(() => {});
		}
	},
});

new MutationObserver(() => {
	if (upgradeOpen()) {
		upgradeAll.refresh();
	}
}).observe(upgradeDialog, { attributes: true, attributeFilter: ["open"] });

checkUsbMode();

// Not during an upgrade, which watches the drive itself, and one look at a time.
const USB_MODE_POLL_MS = 2000;
let usbModeLooking = false;

setInterval(async () => {
	if (usbModeLooking || state.busy || state.upgradingAll || document.hidden || !usb.DRIVE_SUPPORTED ||
	    !upgradeOpen()) {
		return;
	}
	usbModeLooking = true;
	try {
		await checkUsbMode();
	} finally {
		usbModeLooking = false;
	}
}, USB_MODE_POLL_MS);

ui.clear.addEventListener("click", () => {
	layout.clear();
	term.focus();
});
ui.free.addEventListener("click", showFree);

/** The console's button for it, here or popped out: how much memory is free, in the console. */
function showFree() {
	if (!linked() || state.busy) {
		termNote(state.busy ? "The Cato is busy: try again once that is done" : "The Cato is not connected");
		return;
	}
	shell.run("free").catch((err) => {
		if (!(err instanceof ShellError)) { // what the Cato says shows there anyway
			termNote(err.message);
		}
	});
}

window.addEventListener("beforeunload", (event) => {
	if (state.busy || state.upgradingAll) {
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
} else {
	updateControls();
}
setStatus("disconnected", "Disconnected");
loadLatest();
restoreConnection();
