// SPDX-License-Identifier: MIT
//
// A press by mistake right after another on the same button is none: a hand
// that shakes, a switch that bounces, a head mouse that clicks twice. Measured
// from when the last one that counted was let go. Another button counts at once.

const AGAIN_MS = 250; // still lets someone press an arrow or the volume several times a second
const UNDOES_MS = 600; // longer than a double-click, where a second press undoes the first

/**
 * The presses of a set of buttons: twice.counts(which, at, undoes) says whether
 * one counts; twice.ended(which, at), that the one that counts was let go. at:
 * the event's timeStamp, so that a page that is slow to answer doesn't matter.
 */
export function debouncer() {
	let last = null; // { which, at }

	return {
		counts(which, at, undoes = false) {
			if (last?.which === which && at - last.at < (undoes ? UNDOES_MS : AGAIN_MS)) {
				return false;
			}
			last = { which, at };
			return true;
		},
		ended(which, at) {
			if (last?.which === which) {
				last.at = Math.max(last.at, at);
			}
		},
	};
}
