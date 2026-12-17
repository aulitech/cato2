// SPDX-License-Identifier: MIT
//
// Name fields that save themselves when left (General tab: the wearer's name,
// the helper's, the Cato's), each with a small reset button that puts back
// the value it had when the tab was last shown, and saves that.
//
// What the field had then is taken at its first save after the tab is shown:
// the Cato's own value at that moment, since only a save changes it from here.
// Saves of one field run one after another, never two at once.

/** Text made fit for the Cato's name: printable ASCII but quotes and backslashes, single spaces, at most max. */
export function cleanCatoName(text, max) {
	return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "") // é to e
		.replace(/\s+/g, " ") // tabs and line breaks too, before they go as unprintable
		.replace(/[^\x20-\x7e]|["\\]/g, "")
		.replace(/ +/g, " ").trim().slice(0, max).trim();
}

/** Text made fit for a person's name: no control characters, quotes or backslashes, single spaces, at most max characters and bytes UTF-8 bytes. */
export function cleanPersonName(text, max, bytes) {
	let clean = [...text.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f-\u009f"\\]/g, "").replace(/ +/g, " ").trim()]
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
 * @param save   async (value) => saves it, saying how that went; throws why not
 * @returns { update() }: call when the field is enabled or disabled
 */
export function autoSave({ input, reset, tab, saved, clean, save }) {
	let entry; // the value when the tab was shown, once a save has been made since
	let queue = Promise.resolve();

	function update() {
		reset.disabled = input.disabled || entry === undefined || clean(input.value) === entry;
	}

	function commit(text) {
		queue = queue.then(async () => {
			const value = clean(text);
			const before = saved();

			input.value = value;
			if (value !== before) {
				entry ??= before;
				try {
					await save(value);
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
			input.blur(); // leaving it saves it ("change")
		}
	});
	// A press on the reset button does not take the focus from the field
	// first, which would save what was typed only to put it back.
	reset.addEventListener("mousedown", (event) => event.preventDefault());
	reset.addEventListener("click", () => {
		if (entry !== undefined && !input.disabled) {
			commit(entry);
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
