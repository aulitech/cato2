// SPDX-License-Identifier: MIT
//
// Name fields that save themselves when left (General tab: the wearer's name,
// the helper's, the Cato's), each with a small reset button that puts back
// the value it had when the tab was last shown, and saves that.
//
// The button shows only when there is something to put back: the field holds
// something else, saved or still being typed. What was there belongs to one
// Cato: with another one shown, it is forgotten.
//
// What the field had then is taken at its first save after the tab is shown:
// the Cato's own value at that moment, since only a save changes it from here.
// Saves of one field run one after another, never two at once.

import { cleanAscii, cleanLine } from "./textclean.js";

/** Text made fit for the Cato's name: printable ASCII but quotes and backslashes, single spaces, at most max. */
export function cleanCatoName(text, max) {
	return cleanAscii(text).replace(/["\\]/g, "").replace(/ +/g, " ").trim().slice(0, max).trim();
}

/** Text made fit for a person's name: no control characters, quotes or backslashes, single spaces, at most max characters and bytes UTF-8 bytes. */
export function cleanPersonName(text, max, bytes) {
	let clean = [...cleanLine(cleanLine(text).replace(/["\\]/g, ""))]
		.slice(0, max);

	while (new TextEncoder().encode(clean.join("")).length > bytes) {
		clean.pop();
	}
	return clean.join("").trim();
}

/**
 * @param input  the text field
 * @param reset  its reset button
 * @param tab    the tab it is on (layout.js's "tab-shown")
 * @param saved  () => the value the Cato has now
 * @param clean  (text) => the text as it can be saved
 * @param save   async (value, same) => saves it, saying how that went; throws why not.
 *               same() is false once another Cato is shown: it is not sent then
 * @param cato   () => the id of the Cato shown, or undefined for none
 * @returns { update() }: call when the Cato's value has been put in the field
 */
export function autoSave({ input, reset, tab, saved, clean, save, cato }) {
	let entry; // the value when the tab was shown, once a save has been made since
	let owner; // the Cato it was, by id
	let queue = Promise.resolve();

	/** What the button puts back; the Cato's own value while nothing has been saved. */
	function original() {
		const id = cato();

		if (id !== undefined && id !== owner) {
			owner = id;
			entry = undefined;
		}
		return entry ?? saved();
	}

	function update() {
		// Disabled, it is not shown (index.html, .field-reset); its room stays.
		reset.disabled = input.disabled || clean(input.value) === original();
	}

	function commit(text) {
		const at = cato();
		const same = () => cato() === at;

		queue = queue.then(async () => {
			if (!same()) {
				return; // the field is another Cato's by now
			}
			original(); // forgets another Cato's
			const value = clean(text);
			const before = saved();

			input.value = value;
			if (value !== before) {
				entry ??= before;
				try {
					await save(value, same);
				} catch {
					// save() has said why: the field shows the Cato's value again.
					input.value = saved();
				}
			}
			update();
		});
		return queue;
	}

	input.addEventListener("change", () => commit(input.value));
	input.addEventListener("input", update);
	input.addEventListener("keydown", (event) => {
		if (event.key === "Enter") {
			// Not passed on: it would press a button of what saving asks.
			event.preventDefault();
			input.blur(); // leaving it saves it ("change")
		}
	});
	// A press on the reset button does not take the focus from the field
	// first, which would save what was typed only to put it back.
	reset.addEventListener("mousedown", (event) => event.preventDefault());
	reset.addEventListener("click", () => {
		if (!input.disabled) {
			if (document.activeElement === reset) {
				input.focus(); // the button goes away
			}
			commit(original());
		}
	});
	window.addEventListener("tab-shown", ({ detail }) => {
		if (detail === tab) {
			entry = undefined;
			update();
		}
	});
	new MutationObserver(update).observe(input, { attributes: true, attributeFilter: ["disabled"] });
	update();
	return { update };
}
