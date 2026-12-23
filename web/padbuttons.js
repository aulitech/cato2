// SPDX-License-Identifier: MIT
//
// The game controller's buttons (firmware 0.21.1, src/pad.c): for each paired
// device, which tap or gesture presses each of its 16 buttons while its game
// controller is on. A device without its own has the standard ones.

import { GESTURES, triggersOf } from "./gestures.js";

/** The buttons, numbered as the firmware and the usual gamepad layout number them. */
export const PAD_BUTTON_NAMES = [
	"Face, bottom", "Face, right", "Face, left", "Face, top",
	"Left bumper", "Right bumper", "Left trigger", "Right trigger",
	"Back", "Start", "Left stick, pressed", "Right stick, pressed",
	"Pad up", "Pad down", "Pad left", "Pad right",
];

/** What can press a button, as "pad button" takes it: [group, [[id, label]]]. */
export const PAD_TRIGGERS = [
	["Taps", [["taps-1", "1 tap"], ["taps-2", "2 taps"], ["taps-3", "3 taps"], ["taps-4", "4 taps"]]],
	...GESTURES.map((gesture) => [gesture.name, triggersOf(gesture).map(({ id, label }) =>
		[id, gesture.ways ? `${gesture.name}: ${label.toLowerCase()}` : gesture.name])]),
];

const LABELS = new Map([["none", "Nothing"], ...PAD_TRIGGERS.flatMap(([, list]) => list)]);

/** A trigger in words: "2 taps", "Head tilt: left", "Nothing". */
export function padTriggerLabel(id) {
	return LABELS.get(id) || id;
}

/**
 * "pad": each paired device's buttons,
 * "1  80:A9:97:09:B1:31 (public)  standard  1=taps-1  2=taps-2 ...  16=double-flick-right".
 * @returns {{ index: number, address: string, standard: boolean, buttons: string[] }[]}
 *          buttons[0] is button 1's trigger
 */
export function parsePad(lines) {
	return lines.map((line) => /^(\d+)\s+(\S+(?: \(\w+\))?)\s+(own|standard)\s+(.*)$/.exec(line.trim()))
		.filter(Boolean)
		.map(([, index, address, kind, rest]) => {
			const buttons = new Array(16).fill("none");

			for (const [, n, trigger] of rest.matchAll(/(\d+)=(\S+)/g)) {
				if (n >= 1 && n <= 16) {
					buttons[n - 1] = trigger;
				}
			}
			return { index: Number(index), address, standard: kind === "standard", buttons };
		});
}
