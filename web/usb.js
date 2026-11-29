// SPDX-License-Identifier: MIT
//
// Finds a board plugged in over USB, restarts it into the UF2 bootloader
// ("USB mode"), where it appears as a drive (XIAO-SENSE, or AULI-UPDAT on some
// legacy Catos), and writes firmware onto that drive. Works without Bluetooth, and for a board that has never
// run this firmware.
//
//   legacy Cato     (the z_cato firmware) takes text commands in HID feature
//                   reports over Bluetooth, one of which restarts it into the
//                   bootloader. Reached with WebHID, which sees Bluetooth HID
//                   devices too. It has to be plugged in as well, for the
//                   bootloader's drive to appear.
//   this firmware   has a USB serial console whose shell has a "bootloader"
//                   command. Reached with Web Serial.
//   the bootloader  a board already in USB mode also has a serial port, with
//                   Seeed's USB IDs, and does not answer on it.

export const HID_SUPPORTED = typeof navigator !== "undefined" && "hid" in navigator;
export const SERIAL_SUPPORTED = typeof navigator !== "undefined" && "serial" in navigator;

export const KIND_CURRENT = "current";
export const KIND_LEGACY = "legacy";
export const KIND_BOOTLOADER = "bootloader";
export const KIND_UNKNOWN = "unknown";

export function describe(kind) {
	return {
		[KIND_CURRENT]: "a board running this firmware",
		[KIND_LEGACY]: "a legacy Cato",
		[KIND_BOOTLOADER]: "a board that is already in USB mode",
		[KIND_UNKNOWN]: "a device that did not answer like a Cato",
	}[kind];
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ----------------------------------------------------------- legacy Cato ---

const LEGACY_FILTERS = [{ vendorId: 0x1915, productId: 0x52dd }];
const LEGACY_REPORT_ID = 6; // its command channel
const LEGACY_REPORT_LENGTH = 244;
const LEGACY_HEADER = 5; // recipient, 0xFF, message type, length (16 bit, little endian)
const LEGACY_PAYLOAD = LEGACY_REPORT_LENGTH - LEGACY_HEADER;
const LEGACY_INIT = "init"; // answers with its version, among other things
const LEGACY_TO_BOOTLOADER = "reboot uf2";
const LEGACY_POLL_MS = 300;
const LEGACY_REPLY_TRIES = 15; // reads of an empty reply before giving up
const LEGACY_REPLY_WAIT_MS = 100;

// The message types of its command channel (z_cato src/util/ota_control.c).
const MSG_FIRST = 0;
const MSG_MID = 1;
const MSG_ACK_NO_REPLY = 2;
const MSG_ACK_REPLY = 3;
const MSG_NACK = 4;
const MSG_EMPTY = 5;

/** The first firmware version of a legacy Cato that takes "reboot uf2" over Bluetooth. */
export const LEGACY_OTA_MAJOR = 1;

/**
 * A legacy Cato command as its feature report: 0x00, 0xFF, the packet type,
 * the length of the text (16 bit, little endian), then the text, padded to
 * the report's fixed length.
 */
export function legacyCommandReport(command) {
	const text = new TextEncoder().encode(command);
	const report = new Uint8Array(LEGACY_REPORT_LENGTH);

	report.set([0x00, 0xff, MSG_FIRST, text.length & 0xff, text.length >> 8]);
	report.set(text, 5);
	return report;
}

/**
 * A legacy Cato's name without the suffix it adds on Bluetooth for the host
 * it is talking to: " (1)", " (2)" or " (3)". "Red (1)" and "Red" are the
 * same Cato, and so are "Red (1)" and "Red (2)".
 */
export function legacyBaseName(name) {
	return String(name || "").replace(/ \([123]\)$/, "");
}

/** Whether two names are those of the same legacy Cato. */
export function sameLegacy(a, b) {
	return legacyBaseName(a) === legacyBaseName(b);
}

/**
 * A legacy Cato is reached over Bluetooth: it is a Bluetooth HID device, and
 * these are the IDs it gives there. (Plugged in, it is a serial port and a
 * disk with other IDs, and takes no commands.)
 */
function isLegacy(device) {
	return LEGACY_FILTERS.some((filter) =>
		device.vendorId === filter.vendorId && device.productId === filter.productId);
}

/** Whether a HID device has the legacy command channel among its reports. */
function hasCommandChannel(device) {
	return (device.collections || []).some(function has(collection) {
		return (collection.featureReports || []).some((report) => report.reportId === LEGACY_REPORT_ID) ||
			(collection.children || []).some(has);
	});
}

/**
 * The legacy Catos connected to this computer that the page has been given
 * access to before, one entry for each: { name, device }. The browser may
 * show one Cato as several HID devices; the one with the command channel
 * stands for it.
 */
export async function knownLegacyCatos() {
	if (!HID_SUPPORTED) {
		return [];
	}

	const catos = new Map();

	for (const device of (await navigator.hid.getDevices()).filter(isLegacy)) {
		const name = legacyBaseName(device.productName) || "Legacy Cato";

		if (!catos.has(name) || (hasCommandChannel(device) && !hasCommandChannel(catos.get(name)))) {
			catos.set(name, device);
		}
	}
	return [...catos].map(([name, device]) => ({ name, device }));
}

/** Whether a legacy Cato of this name is connected and known to the page. */
export async function legacyConnected(name) {
	return (await knownLegacyCatos().catch(() => [])).some((cato) => sameLegacy(cato.name, name));
}

/**
 * Has the user pick a legacy Cato in the browser's list. Needs a click just
 * before. Resolves with { name, device }, or null if none was picked.
 */
export async function chooseLegacyCato() {
	const picked = await navigator.hid.requestDevice({ filters: LEGACY_FILTERS });

	if (!picked.length) {
		return null;
	}

	const device = picked.find(hasCommandChannel) || picked[0];

	return { name: legacyBaseName(device.productName) || "Legacy Cato", device };
}

/**
 * One packet of a legacy Cato's reply, read from its command channel:
 * { type, remaining, payload }. The browser may or may not put the report's
 * ID in front, and both are taken.
 */
function parseLegacyPacket(view) {
	const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
	const at = bytes[0] === LEGACY_REPORT_ID && bytes[2] === 0xff ? 1 : 0;

	if (bytes.length < at + LEGACY_HEADER || bytes[at + 1] !== 0xff) {
		throw new Error("The legacy Cato sent something unexpected");
	}

	const remaining = bytes[at + 3] | (bytes[at + 4] << 8);
	const payload = bytes.subarray(at + LEGACY_HEADER,
				       at + LEGACY_HEADER + Math.min(remaining, LEGACY_PAYLOAD));

	return { type: bytes[at + 2], remaining, payload };
}

/**
 * Sends a command to a legacy Cato over its command channel and gives its
 * reply as text ("" if it has none). The device must be open.
 */
async function legacyRequest(device, command) {
	await device.sendFeatureReport(LEGACY_REPORT_ID, legacyCommandReport(command));

	const decoder = new TextDecoder();
	let text = "";
	let expectReply = false;
	let empty = 0;

	for (;;) {
		const packet = parseLegacyPacket(await device.receiveFeatureReport(LEGACY_REPORT_ID));

		if (packet.type === MSG_EMPTY) {
			// Not ready yet.
			if (++empty > LEGACY_REPLY_TRIES) {
				throw new Error(`No reply to ${command}`);
			}
			await sleep(LEGACY_REPLY_WAIT_MS);
			continue;
		}
		if (packet.type === MSG_NACK) {
			throw new Error(`The legacy Cato refused ${command}: ${decoder.decode(packet.payload)}`);
		}
		if (packet.type === MSG_ACK_NO_REPLY) {
			return text;
		}
		if (packet.type === MSG_ACK_REPLY) {
			expectReply = true;
			continue;
		}
		if ((packet.type === MSG_FIRST || packet.type === MSG_MID) && expectReply) {
			text += decoder.decode(packet.payload, { stream: true });
			if (packet.remaining <= LEGACY_PAYLOAD) {
				return text + decoder.decode();
			}
			continue;
		}
		throw new Error(`Unexpected reply to ${command} (type ${packet.type})`);
	}
}

/**
 * Parses a version, "1.0.0" or "v1.2.3-extra", into { major, minor, patch,
 * text }, or null.
 */
export function parseLegacyVersion(text) {
	const match = /(\d+)\.(\d+)\.(\d+)/.exec(String(text || ""));

	return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]),
			 text: `${match[1]}.${match[2]}.${match[3]}` } : null;
}

/** Whether a legacy Cato of this version can be told over Bluetooth to restart into USB mode. */
export function legacyTakesOta(version) {
	return Boolean(version) && version.major >= LEGACY_OTA_MAJOR;
}

/**
 * Asks a legacy Cato its firmware version with "init". Resolves with
 * { major, minor, patch, text }, or null if it does not answer that (as
 * firmware before 1.0.0 does not). The device must be open.
 */
async function legacyVersion(device) {
	let reply;

	try {
		reply = await legacyRequest(device, LEGACY_INIT);
	} catch {
		return null;
	}
	try {
		const version = JSON.parse(reply).version;

		if (version && Number.isInteger(version.major)) {
			return { major: version.major, minor: version.minor | 0, patch: version.patch | 0,
				 text: `${version.major}.${version.minor | 0}.${version.patch | 0}` };
		}
	} catch {
		// Cut short, or not JSON: the version is near the start, as text.
	}

	const match = /"major"\s*:\s*(\d+)\s*,\s*"minor"\s*:\s*(\d+)\s*,\s*"patch"\s*:\s*(\d+)/.exec(reply);

	return match ? parseLegacyVersion(`${match[1]}.${match[2]}.${match[3]}`) : null;
}

/**
 * Tells a legacy Cato, over Bluetooth, to restart into USB mode: "init"
 * first, which also gives its version, then "reboot uf2". Firmware before
 * 1.0.0 does not take these, and is not sent the second: it is upgraded by a
 * double-tap of its reset button. Resolves with { restarting, version }:
 * restarting false means it was not told (too old, or no answer to "init").
 *
 * It restarts a moment later without answering, so that the command went out
 * says little: whether it worked shows in the Cato dropping off (see
 * waitForLegacy).
 */
export async function sendLegacyToUsbMode(device) {
	if (!device.opened) {
		await device.open();
	}

	let version = null;

	try {
		version = await legacyVersion(device);
		if (!legacyTakesOta(version)) {
			return { restarting: false, version };
		}
		try {
			await device.sendFeatureReport(LEGACY_REPORT_ID, legacyCommandReport(LEGACY_TO_BOOTLOADER));
		} catch (err) {
			// Gone before it could acknowledge: that is the command working.
			if (err.name !== "NotAllowedError" && err.name !== "NetworkError") {
				throw err;
			}
		}
		return { restarting: true, version };
	} finally {
		await sleep(300);
		await device.close().catch(() => {});
	}
}

/**
 * Waits for a legacy Cato to be connected (present true) or gone (false).
 * Resolves true if it got there within the timeout.
 */
export async function waitForLegacy(name, present, timeout) {
	const deadline = Date.now() + timeout;

	for (;;) {
		if (await legacyConnected(name) === present) {
			return true;
		}
		if (Date.now() >= deadline) {
			return false;
		}
		await sleep(LEGACY_POLL_MS);
	}
}

// --------------------------------------------- this firmware, bootloader ---

const SEEED_VID = 0x2886; // the UF2 bootloader
const ZEPHYR_VID = 0x2fe3; // this firmware's USB console
const SERIAL_FILTERS = [{ usbVendorId: ZEPHYR_VID }, { usbVendorId: SEEED_VID }];

const CLEAR_LINE = "\x15";

/** Works out what is on a serial port from what it sent back. */
export function classifySerial(text, vendorId) {
	// The shell's prompt: the board's name, or "uart" on earlier firmware.
	if (/:~\$/.test(text)) {
		return KIND_CURRENT;
	}
	if (text.trim() === "" && vendorId === SEEED_VID) {
		return KIND_BOOTLOADER;
	}
	return KIND_UNKNOWN;
}

async function probe(port) {
	const encoder = new TextEncoder();
	const decoder = new TextDecoder();
	const writer = port.writable.getWriter();
	const reader = port.readable.getReader();
	let text = "";

	const pump = (async () => {
		try {
			for (;;) {
				const { value, done } = await reader.read();

				if (done) {
					break;
				}
				text += decoder.decode(value, { stream: true });
			}
		} catch {
			// The board reset, or the read was cancelled: either ends it.
		}
	})();

	try {
		// Enter draws the shell's prompt.
		await writer.write(encoder.encode(`${CLEAR_LINE}\r`));
		await sleep(700);

		const kind = classifySerial(text, port.getInfo().usbVendorId);

		if (kind === KIND_CURRENT) {
			await writer.write(encoder.encode(`${CLEAR_LINE}bootloader\r`));
			await sleep(300);
		}
		return kind;
	} finally {
		await reader.cancel().catch(() => {});
		await pump;
		reader.releaseLock();
		writer.releaseLock();
	}
}

async function restartPort(port) {
	await port.open({ baudRate: 115200 });
	try {
		return await probe(port);
	} finally {
		// Gone already if the board reset.
		await port.close().catch(() => {});
	}
}

/**
 * Asks the user to pick the board's serial port, works out what it is, and
 * restarts it into USB mode if it is not there already. Resolves with the
 * kind found; rejects with a NotFoundError if nothing was picked.
 */
export async function restartSerialIntoUsbMode() {
	return restartPort(await navigator.serial.requestPort({ filters: SERIAL_FILTERS }));
}

/**
 * Whether a serial port is a board in USB mode: the UF2 bootloader shows a
 * serial port beside its drive, with Seeed's vendor ID (checked on a board
 * whose drive is AULI-UPDAT: 2886:0045, a serial port and the drive).
 */
export function isBootloaderPort(port) {
	return port.getInfo().usbVendorId === SEEED_VID;
}

/** The boards in USB mode plugged in now whose serial port the page may see. */
export async function knownBootloaderPorts() {
	if (!SERIAL_SUPPORTED) {
		return [];
	}
	return (await navigator.serial.getPorts()).filter(isBootloaderPort);
}

/**
 * Restarts a board into USB mode without asking anything, which works for one
 * the page has been given access to before. Resolves with the kind found, or
 * null if no such board is plugged in.
 */
export async function restartKnownIntoUsbMode() {
	if (!SERIAL_SUPPORTED) {
		return null;
	}

	const ports = (await navigator.serial.getPorts()).filter((port) =>
		SERIAL_FILTERS.some((filter) => filter.usbVendorId === port.getInfo().usbVendorId));

	for (const port of ports) {
		try {
			const kind = await restartPort(port);

			if (kind !== KIND_UNKNOWN) {
				return kind;
			}
		} catch {
			// In use elsewhere, or unplugged: try the next.
		}
	}
	return null;
}

// -------------------------------------------------------------- the drive ---
//
// In USB mode the board is a drive, and a UF2 file written to it is installed.
// The File System Access API lets the page do that writing once the user has
// pointed it at the drive. Drives are remembered by name, so that later
// upgrades need at most a confirmation.

/** What the drive is called, for telling the user what to look for. */
export const DRIVE_NAMES = "XIAO-SENSE or AULI-UPDAT";

export const DRIVE_SUPPORTED = typeof window !== "undefined" && "showDirectoryPicker" in window;

const DRIVE_MARKER = "INFO_UF2.TXT"; // every UF2 bootloader's drive has it
const UF2_BLOCK = 512;
const UF2_MAGIC = 0x0a324655; // "UF2\n"
const WRITE_CHUNK = 64 * UF2_BLOCK;
const POLL_MS = 500;

const DB_NAME = "cato-usb";
const DB_VERSION = 2;
const DB_STORE = "handles"; // the boards' UF2 drives, chosen for upgrades
const LEGACY_STORE = "legacy-drives"; // legacy Catos' own drives (AULI_CATO), chosen with pickCatoDrive()

function withStore(mode, action, storeName = DB_STORE) {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(DB_NAME, DB_VERSION);

		open.onupgradeneeded = () => {
			for (const name of [DB_STORE, LEGACY_STORE]) {
				if (!open.result.objectStoreNames.contains(name)) {
					open.result.createObjectStore(name);
				}
			}
		};
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			let transaction;
			let request;

			try {
				transaction = db.transaction(storeName, mode);
				request = action(transaction.objectStore(storeName));
			} catch (err) {
				db.close();
				reject(err);
				return;
			}

			transaction.oncomplete = () => {
				db.close();
				resolve(request.result);
			};
			transaction.onerror = () => {
				db.close();
				reject(transaction.error);
			};
		};
	});
}

/** The drives chosen on earlier visits. */
export async function rememberedDrives() {
	if (!DRIVE_SUPPORTED) {
		return [];
	}
	try {
		return (await withStore("readonly", (store) => store.getAll())) || [];
	} catch {
		return [];
	}
}

/** Forgets every remembered drive, legacy Catos' included. */
export function forgetDrives() {
	return Promise.all([
		withStore("readwrite", (store) => store.clear()).catch(() => {}),
		withStore("readwrite", (store) => store.clear(), LEGACY_STORE).catch(() => {}),
	]);
}

/** Whether a UF2 file is well formed: whole blocks, each with the magic number. */
export function isUf2(bytes) {
	if (bytes.length === 0 || bytes.length % UF2_BLOCK !== 0) {
		return false;
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

	for (let offset = 0; offset < bytes.length; offset += UF2_BLOCK) {
		if (view.getUint32(offset, true) !== UF2_MAGIC) {
			return false;
		}
	}
	return true;
}

/** Whether the folder is a board's drive, mounted right now. */
export async function isBootloaderDrive(drive) {
	try {
		const file = await (await drive.getFileHandle(DRIVE_MARKER)).getFile();

		return /UF2/i.test(await file.text());
	} catch {
		return false;
	}
}

/**
 * Whether the page may write to a remembered drive. With ask, the browser
 * asks the user if it has to, which only works straight after a click.
 */
export async function mayWriteDrive(drive, ask = false) {
	const options = { mode: "readwrite" };

	try {
		if ((await drive.queryPermission(options)) === "granted") {
			return true;
		}
		return ask && (await drive.requestPermission(options)) === "granted";
	} catch {
		return false;
	}
}

/**
 * Asks the user to choose the board's drive and remembers it. Rejects with an
 * AbortError if nothing was chosen and a NotFoundError if what was chosen is
 * not a board's drive.
 */
export async function chooseDrive() {
	const drive = await window.showDirectoryPicker({ id: "cato-drive", mode: "readwrite" });

	if (!(await isBootloaderDrive(drive))) {
		throw new DOMException("Not the board's drive", "NotFoundError");
	}
	await withStore("readwrite", (store) => store.put(drive, drive.name)).catch(() => {});
	return drive;
}

// ------------------------------------------- a legacy Cato's own drive ---
//
// A legacy Cato running its firmware is a drive too, AULI_CATO, holding its
// settings: plugged in but not in USB mode. It is told by its files, and
// also by its serial port (vendor ID 0205), if the browser was ever allowed it.

export const LEGACY_DRIVE_NAME = "AULI_CATO";
const LEGACY_USB_VID = 0x0205;
const LEGACY_DRIVE_MARKERS = ["current_config.json", "boot_out.txt"];
// Chosen in this visit: looked at even where the browser will not store them.
const pickedLegacyDrives = new Set();

/** Whether the folder is a legacy Cato's own drive, mounted right now. */
export async function isLegacyDrive(drive) {
	for (const name of LEGACY_DRIVE_MARKERS) {
		try {
			await drive.getFileHandle(name);
			return true;
		} catch {
			// not this one, or not mounted
		}
	}
	return false;
}

/** Whether a legacy Cato running its firmware is plugged in, as far as the page may see. */
export async function legacyOnUsb() {
	if (SERIAL_SUPPORTED) {
		try {
			const ports = await navigator.serial.getPorts();

			if (ports.some((port) => port.getInfo().usbVendorId === LEGACY_USB_VID)) {
				return true;
			}
		} catch {
			// no serial access: the drives may still tell
		}
	}
	if (!DRIVE_SUPPORTED) {
		return false;
	}

	let drives = [];

	try {
		drives = (await withStore("readonly", (store) => store.getAll(), LEGACY_STORE)) || [];
	} catch {
		// not stored: those chosen in this visit still count
	}
	for (const drive of [...pickedLegacyDrives, ...drives]) {
		try {
			if ((await drive.queryPermission({ mode: "read" })) === "granted" && await isLegacyDrive(drive)) {
				return true;
			}
		} catch {
			// gone, or no longer allowed
		}
	}
	return false;
}

/**
 * Asks the user to choose the Cato's drive and says which it is:
 * { kind: "bootloader" | "legacy" | "other", drive }. A board's drive and a
 * legacy Cato's own one are remembered, to be noticed without asking later.
 * Rejects with an AbortError if nothing was chosen, and with a SecurityError
 * or NotAllowedError if the browser may not open drives at all.
 */
export async function pickCatoDrive() {
	const drive = await window.showDirectoryPicker({ id: "cato-drive", mode: "readwrite" });

	if (await isBootloaderDrive(drive)) {
		await withStore("readwrite", (store) => store.put(drive, drive.name)).catch(() => {});
		return { kind: "bootloader", drive };
	}
	if (await isLegacyDrive(drive)) {
		pickedLegacyDrives.add(drive);
		await withStore("readwrite", (store) => store.put(drive, drive.name), LEGACY_STORE).catch(() => {});
		return { kind: "legacy", drive };
	}
	return { kind: "other", drive };
}

/** The first of the drives that is mounted right now, or null. */
export async function mountedDrive(drives) {
	for (const drive of drives) {
		if (await isBootloaderDrive(drive)) {
			return drive;
		}
	}
	return null;
}

/** Waits for one of the drives to be mounted and resolves with it, or null. */
export async function waitForDrive(drives, timeout) {
	const deadline = Date.now() + timeout;

	for (;;) {
		const drive = await mountedDrive(drives);

		if (drive || Date.now() >= deadline) {
			return drive;
		}
		await sleep(POLL_MS);
	}
}

async function waitForDriveGone(drive, timeout) {
	const deadline = Date.now() + timeout;

	while (await isBootloaderDrive(drive)) {
		if (Date.now() >= deadline) {
			return false;
		}
		await sleep(POLL_MS);
	}
	return true;
}

/**
 * Watches that the drive stays away for a time. A board that has taken a file
 * and cannot start what is in it comes back as the drive. Resolves false if
 * it did.
 */
export async function driveStaysGone(drive, time) {
	const deadline = Date.now() + time;

	while (Date.now() < deadline) {
		if (await isBootloaderDrive(drive)) {
			return false;
		}
		await sleep(POLL_MS);
	}
	return true;
}

/**
 * Writes a UF2 file onto the drive. The board installs it and restarts as
 * soon as it has the last block, taking the drive away, so the tail end of
 * the write commonly fails: what counts is that the drive is gone afterwards.
 * Resolves true if the board took the file.
 */
export async function installOnDrive(drive, name, bytes, onProgress = () => {}) {
	try {
		const file = await drive.getFileHandle(name, { create: true });
		const writable = await file.createWritable();

		for (let offset = 0; offset < bytes.length; offset += WRITE_CHUNK) {
			await writable.write(bytes.subarray(offset, offset + WRITE_CHUNK));
			onProgress(Math.min(offset + WRITE_CHUNK, bytes.length) / bytes.length);
		}
		await writable.close();
	} catch (err) {
		if (await isBootloaderDrive(drive)) {
			throw err;
		}
	}
	return waitForDriveGone(drive, 15000);
}
