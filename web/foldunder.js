// SPDX-License-Identifier: MIT
//
// Settings that fold away under a gear, and stay as they were left in this browser (kept under key).

import { GESTURE_ICONS } from "./gestures.js";

export function foldUnder(gear, settings, key) {
	const unfold = (open) => {
		gear.setAttribute("aria-expanded", String(open));
		settings.hidden = !open;
	};

	gear.innerHTML = GESTURE_ICONS.tune;
	gear.addEventListener("click", () => {
		const open = settings.hidden;

		unfold(open);
		try {
			localStorage.setItem(key, String(open));
		} catch {
			// Remembered until reload only.
		}
	});
	try {
		unfold(localStorage.getItem(key) === "true");
	} catch {
		unfold(false);
	}
}
