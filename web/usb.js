// SPDX-License-Identifier: MIT
//
// Upgrades a Cato over USB, the one thing MyCato does over USB: the Cato is
// put in update mode by hand (a double-tap of its white button), where its
// UF2 bootloader shows a drive named AULI-UPDAT or XIAO-SENSE, and the
// firmware file is written onto that drive. Nothing else on USB is touched:
// not the Cato's console, and not a legacy Cato's own drive (AULI_CATO),
// which only tells the user to double-tap.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// -------------------------------------------------------------- the drive ---
//
// In update mode the Cato is a drive, and a UF2 file written to it is installed.
// The File System Access API lets the page do that writing once the user has
// pointed it at the drive. Drives are remembered by name, so that later
// upgrades need at most a confirmation.

/** What the drive is called, for telling the user what to look for. */
export const DRIVE_NAMES = "AULI-UPDAT or XIAO-SENSE";
export const UPDATE_DRIVES = ["AULI-UPDAT", "XIAO-SENSE"];

/** How to put a Cato in update mode, for what MyCato says. */
export const DOUBLE_TAP = "double-tap the Cato's white button (two quick presses)";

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

/**
 * Whether a chosen folder's name may be an update drive's: AULI-UPDAT or
 * XIAO-SENSE. A drive's top folder on Windows is named by its letter (such as E:),
 * not its label, and is let through to the check of its files.
 */
export function updateDriveName(name) {
	const plain = String(name || "").replace(/[\\/:]+$/, "").toUpperCase().replace(/_/g, "-");

	return UPDATE_DRIVES.includes(plain) || /^[A-Z]?$/.test(plain);
}

/** Whether the folder is a Cato's update drive, mounted right now. */
export async function isBootloaderDrive(drive) {
	if (!updateDriveName(drive.name)) {
		return false;
	}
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

// ------------------------------------------- a legacy Cato's own drive ---
//
// A legacy Cato running its firmware is a drive too, AULI_CATO, holding its
// settings: plugged in but not in update mode. It is told by its files.

export const LEGACY_DRIVE_NAME = "AULI_CATO";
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

/** Whether a legacy Cato's own drive, chosen before, is plugged in now. */
export async function legacyOnUsb() {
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
 * { kind: "bootloader" | "legacy" | "other", drive }: an update drive
 * (AULI-UPDAT or XIAO-SENSE), a legacy Cato's own drive (AULI_CATO: not in
 * update mode), or anything else. The first two are remembered, to be
 * noticed without asking later.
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
