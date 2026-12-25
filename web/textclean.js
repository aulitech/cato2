// SPDX-License-Identifier: MIT
//
// Text typed or pasted into MyCato, made fit to keep and to send: trimmed, and
// without the characters nobody means to type (decision 96). Every text field
// is cleaned when it is left (initTextClean()), and what is read from one while
// it is still being typed in goes through the same functions.
//
// The site's functions clean what they are sent the same way
// (netlify/lib/common.mjs, cleanText()): they do not rely on the page.

// Control characters but tab and line break, those that change the direction
// of the text around them (used to disguise it), and those of no width that
// carry no meaning. The joiners (U+200C, U+200D) stay: Persian and emoji need them.
const UNWANTED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;

/** At most max UTF-16 units of text, no character cut in half. */
function cut(text, max) {
	if (text.length <= max) {
		return text;
	}
	return [...text].reduce((kept, c) => (kept.full || kept.text.length + c.length > max
		? { text: kept.text, full: true } : { text: kept.text + c, full: false }), { text: "", full: false }).text.trimEnd();
}

/** Text of several lines: line breaks alike, no spaces at a line's end, trimmed. */
export function cleanText(text, max = Infinity) {
	const clean = String(text ?? "").replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(UNWANTED, "")
		.replace(/[ \t\u00a0]+$/gm, "").normalize("NFC").trim();

	return cut(clean.toWellFormed?.() ?? clean, max);
}

/** Text of one line: any run of white space is one space. */
export const cleanLine = (text, max = Infinity) => cut(cleanText(text).replace(/\s+/g, " "), max);

/** Text for the Cato's shell or to type on a device: printable ASCII ("é" is "e"), its inner spaces kept. */
export const cleanAscii = (text, max = Infinity) => cut(cleanText(text).replace(/\s/g, " ")
	.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, "\"").normalize("NFKD").replace(/[^\x20-\x7e]/g, "").trim(), max);

/**
 * What an element's text is once cleaned: with data-clean="ascii" for the
 * Cato's own, "typed" for what is typed on a device as it is, else by its kind.
 */
function cleaned(field) {
	const max = field.maxLength > 0 ? field.maxLength : Infinity;

	return field.dataset.clean === "typed" ? cleanAscii(field.value, max)
		: field.dataset.clean === "ascii" ? cleanLine(cleanAscii(field.value), max)
		: field.tagName === "TEXTAREA" ? cleanText(field.value, max) : cleanLine(field.value, max);
}

/**
 * Cleans every text field when it is left or Enter is pressed in it, those
 * made later too. On the window and capturing: before the field's own
 * listeners, which then see the text cleaned.
 */
export function initTextClean() {
	const clean = (event) => {
		const field = event.target;

		if (!field?.matches?.("textarea, input[type=text], input[type=search], input:not([type])") || field.readOnly) {
			return;
		}
		if (event.type === "keydown" && (event.key !== "Enter" || event.isComposing || field.tagName === "TEXTAREA")) {
			return;
		}
		const value = cleaned(field);

		if (value !== field.value) {
			field.value = value;
		}
	};

	window.addEventListener("change", clean, true);
	window.addEventListener("keydown", clean, true);
}
