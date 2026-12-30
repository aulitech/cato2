// SPDX-License-Identifier: MIT
//
// The devices chosen last in MyCato's lists of devices, for each Cato: every list
// starts on the one used last that is in the profile in use, so a device chosen on
// one tab is the one on the others too. Known by a code (pointerfirst.js), not by
// their Bluetooth addresses.
//
// Kept in this browser, for the next visit. Another window of MyCato has its own
// order until it is loaded again: a list must not change under the pointer
// because of something pressed elsewhere.

import { codeOf } from "./pointerfirst.js";

const STORE_KEY = "cato-recent-devices"; // { the browser's id for a Cato: { a kind of list: [codes, the last used first] } }
const KEPT = 12; // more than can be paired

let recent = null;

function stored() {
	try {
		const kept = JSON.parse(localStorage.getItem(STORE_KEY));

		return kept && typeof kept === "object" && !Array.isArray(kept) ? kept : {};
	} catch {
		return {};
	}
}

/** Changes what is kept of a Cato, here and in the browser: change(kept) => what it is now. */
function keep(cato, change) {
	recent ??= stored();
	const all = stored(); // as it is now: another window may have written

	for (const kept of [recent, all]) {
		const next = change(kept);

		if (next) {
			kept[cato] = next;
		} else {
			delete kept[cato];
		}
	}
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(all));
	} catch {
		// For as long as the page is open, then.
	}
}

const listOf = (kept, kind) => (Array.isArray(kept?.[kind]) ? kept[kind] : []);

/** A device was chosen in a list. kind: "device", or "tv" for the TV tab's: a remote is not a pointer. */
export function noteRecent(cato, address, kind = "device") {
	if (!cato || !address) {
		return;
	}
	const code = codeOf(address);

	if (listOf(recent?.[cato], kind)[0] === code) {
		return;
	}
	keep(cato, (kept) => ({ ...kept[cato], [kind]: [code, ...listOf(kept[cato], kind).filter((one) => one !== code)].slice(0, KEPT) }));
	window.dispatchEvent(new CustomEvent("recent-device", { detail: kind })); // the other lists go to it too
}

/** Of these devices ({ address }), the one used last; undefined if none was. */
export function mostRecent(cato, devices, kind = "device") {
	recent ??= stored();
	for (const code of listOf(recent[cato], kind)) {
		const device = devices.find(({ address }) => codeOf(address) === code);

		if (device) {
			return device;
		}
	}
	return undefined;
}

/** The browser has another id for a Cato now. */
export function moveRecent(from, to) {
	let was;

	keep(from, (kept) => {
		was ??= kept[from];
	});
	if (was) {
		keep(to, (kept) => kept[to] ?? was);
	}
}

/** A Cato was forgotten, or reset. */
export function forgetRecent(cato) {
	keep(cato, () => null);
}
