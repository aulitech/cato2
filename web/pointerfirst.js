// SPDX-License-Identifier: MIT
//
// The pointer's first use with a paired device: the Cato is tuned before
// (start.js), so that the pointer does not start with settings made for nobody.
// Nobody who has used it is kept from it: not if it is on, was on before in
// this browser, or has settings of its own.
//
// Which steps of Tune are done, the Cato keeps for itself, not for each
// paired device. One paired later takes over another's settings (controls.js).

const STORE_KEY = "cato-pointer-used"; // { the browser's id for a Cato: [a code for each device its pointer was on for] }

// As a Cato starts (defaults, src/hid.c). Not the side that faces the screen: Tune
// sets that a step before the rest, and the orientation viewer can.
const FACTORY = { speedX: 20, speedY: 20, accel: 60, deadzone: 2, smooth: 5, floor: 0, ceiling: 0, auto: true };
const FACTORY_JOYSTICK = { speed: 60, deadzone: 5, accel: 10, range: 15 };

/** Whether a device's pointer settings (parseHid()'s pointer) are its own: from Tune, synced or changed by hand. */
export function isTuned(pointer) {
	const differs = (now, factory) => Object.entries(factory).some(([key, value]) => now[key] !== undefined && now[key] !== value);

	return differs(pointer, FACTORY) || Boolean(pointer.joystick && differs(pointer.joystick, FACTORY_JOYSTICK));
}

/** The step of Tune that the pointer needs: a joystick goes by where the screen is, not by how fast the head turns. */
export function stepNeeded(pointer) {
	return pointer.joystick?.on ? "screen" : "pointer";
}

/** A short code for a paired device: its Bluetooth address itself is not kept. */
export function codeOf(address) {
	let hash = 0x811c9dc5;

	for (const char of address) {
		hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}

let used = {};

function read() {
	try {
		const kept = JSON.parse(localStorage.getItem(STORE_KEY));

		if (kept && typeof kept === "object" && !Array.isArray(kept)) {
			used = kept;
		}
	} catch {
		// As last known in this page.
	}
	return used;
}

function write() {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(used));
	} catch {
		// Known for as long as the page is open, then.
	}
}

const codes = (cato) => (Array.isArray(used[cato]) ? used[cato] : []);

/** Whether the pointer was on for a device before, as this browser saw it. */
export function wasUsed(cato, address) {
	read();
	return codes(cato).includes(codeOf(address));
}

/** The pointer is on for a device. */
export function noteUsed(cato, address) {
	if (!wasUsed(cato, address)) {
		used[cato] = [...codes(cato), codeOf(address)];
		write();
	}
}

/** The browser has another id for a Cato now. */
export function moveUsed(from, to) {
	read();
	if (used[from]) {
		used[to] = [...new Set([...codes(to), ...codes(from)])];
		delete used[from];
		write();
	}
}

/** A Cato was forgotten, or reset. */
export function forgetUsed(cato) {
	read();
	if (used[cato]) {
		delete used[cato];
		write();
	}
}
