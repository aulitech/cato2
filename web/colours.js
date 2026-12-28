// SPDX-License-Identifier: MIT
//
// The Cato's blink colours (src/blink.c): one letter each, as the "blink
// pattern" command takes them. A pattern is 1 to 6 of them (firmware 0.19.3;
// 3 to 6 from 0.16.5), shown beside the Cato's name. A key setup is confirmed
// by entering other colours, chosen at random for it alone (confirmSetup()),
// or by a shake.

import { ask } from "./dialog.js";

export const COLOURS = [
	{ key: "r", name: "Red", css: "#e5484d" },
	{ key: "g", name: "Green", css: "#30a46c" },
	{ key: "b", name: "Blue", css: "#3e82f7" },
	{ key: "y", name: "Yellow", css: "#f5d90a" },
	{ key: "c", name: "Cyan", css: "#22c3d6" },
	{ key: "m", name: "Magenta", css: "#d24bd0" },
	{ key: "w", name: "White", css: "#ffffff" },
];
export const PATTERN_MIN = 1;
export const PATTERN_MAX = 6;

const byKey = Object.fromEntries(COLOURS.map((colour) => [colour.key, colour]));

/** The colour of a letter, or undefined if it is none. */
export const colourOf = (key) => byKey[key];

/** Whether a pattern is one the Cato takes. */
export const patternValid = (pattern) => pattern.length >= PATTERN_MIN && pattern.length <= PATTERN_MAX &&
	[...pattern].every((key) => key in byKey);

/** The pattern's colours in words: "red, green, blue". */
export const patternWords = (pattern) => [...pattern]
	.map((key) => byKey[key]?.name.toLowerCase() ?? key).join(", ");

/** A round swatch of a letter's colour. */
export function swatch(key) {
	const dot = document.createElement("span");

	dot.className = "swatch";
	dot.style.setProperty("--swatch", byKey[key]?.css ?? "transparent");
	dot.title = byKey[key]?.name ?? `${key} (not a colour)`;
	return dot;
}

/** Fills element with a pattern's swatches, and names them for screen readers. */
export function showPattern(element, pattern) {
	element.replaceChildren(...[...pattern].map(swatch));
	element.setAttribute("aria-label", pattern ? `Blink pattern: ${patternWords(pattern)}` : "");
}

/** "30 seconds", "2 minutes": how long to wait, in words. */
function waitWords(seconds) {
	const minutes = Math.ceil(seconds / 60);

	return seconds < 60 ? `${seconds} second${seconds === 1 ? "" : "s"}` : `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/**
 * The colours to enter, for confirmSetup(): buttons for each colour, what
 * has been entered, and Check, which calls check(letters) and says what the
 * Cato answered.
 */
function colourEntry(check, count) {
	const box = document.createElement("div");
	const palette = document.createElement("div");
	const entered = document.createElement("div");
	const actions = document.createElement("div");
	const remove = document.createElement("button");
	const submit = document.createElement("button");
	const said = document.createElement("p");
	let letters = "";
	let busy = false;

	box.className = "colour-entry";
	palette.className = "row colour-palette";
	entered.className = "pattern colour-entered";
	entered.setAttribute("role", "img");
	actions.className = "row spread";
	said.className = "message";
	said.setAttribute("role", "status");
	remove.textContent = "Delete last";
	remove.className = "small";
	submit.textContent = "Check";
	submit.className = "primary";

	const draw = () => {
		showPattern(entered, letters);
		if (!letters) {
			entered.setAttribute("aria-label", "No colours entered yet");
		}
		remove.disabled = busy || !letters;
		submit.disabled = busy || letters.length < (count || PATTERN_MIN);
		for (const button of palette.children) {
			button.disabled = busy || letters.length >= (count || PATTERN_MAX);
		}
	};

	for (const colour of COLOURS) {
		const button = document.createElement("button");

		// The first has the focus, not Cancel: Enter pressed by mistake must
		// not end the setup, and it is what to look at first.
		button.autofocus = colour === COLOURS[0];
		button.append(swatch(colour.key));
		button.title = colour.name;
		button.setAttribute("aria-label", colour.name);
		button.addEventListener("click", () => {
			letters += colour.key;
			said.textContent = "";
			draw();
		});
		palette.append(button);
	}
	remove.addEventListener("click", () => {
		letters = letters.slice(0, -1);
		draw();
	});
	submit.addEventListener("click", async () => {
		busy = true;
		said.classList.remove("error");
		said.textContent = "Checking…";
		draw();
		try {
			const answer = await check(letters);

			if (answer.right) {
				said.textContent = "Right. Connecting…";
				return;
			}
			said.classList.add("error");
			said.textContent = answer.tooSoon
				? `Too many wrong tries: wait ${waitWords(answer.waitS)}, or shake the Cato.`
				: answer.waitS
					? `Those are not the colours on the Cato's light. Try again in ${waitWords(answer.waitS)}, or shake the Cato.`
					: "Those are not the colours on the Cato's light. Watch it, and try again.";
			letters = "";
		} catch (err) {
			said.classList.add("error");
			said.textContent = err.message;
		} finally {
			busy = false;
			draw();
		}
	});
	actions.append(remove, submit);
	box.append(palette, entered, actions, said);
	draw();
	return box;
}

/**
 * Asks the user to enter the Cato's colours or shake it, while the key setup
 * waits for either (check is null if its firmware only takes a shake):
 * resolves true once the Cato says it is confirmed, false if the user
 * cancels or time runs out. What to do is said in a line, above the colours;
 * how, and why, is behind the (i) (decision 120).
 */
export function confirmSetup({ done, check, count = 0, replaces = false, still }) {
	// In view with either way of confirming: a key goes.
	const full = replaces
		? "\n\nThe Cato has no room for another MyCato key: the one used least recently will be removed."
		: "";
	const shake = "one way and back, twice, as if shaking your head. If you wear it, shake or nod your head.";
	const kept = "Nothing is kept if you cancel, or if 3 minutes go by.";
	const [message, more] = check ? [
		"Enter the colours on the Cato's light\n\n" +
			`Choose the ${count ? `${count} ` : ""}colours it blinks, in the same order, then press Check. ` +
			`Or shake the Cato. You have 3 minutes.${full}`,
		"The light shows each colour for a second, then stays dark for 2 seconds before the first one again. " +
			"The colours are chosen for this setup alone: they are not the Cato's usual blink pattern.\n\n" +
			`To shake it, turn the Cato quickly ${shake}\n\n` +
			"Once the colours are right, or it has been shaken, the light turns green and MyCato connects. This " +
			`shows that whoever is setting up can see the Cato or has it with them. ${kept}`,
	] : [
		`Shake the Cato to finish setting up\n\nTurn it quickly ${shake} You have 3 minutes.${full}`,
		"Its light flashes white until then. Then it turns green, and MyCato connects. This shows that whoever " +
			`is setting up has the Cato with them. ${kept}`,
	];

	return ask(message, { action: null, nodes: check ? [colourEntry(check, count)] : [], until: done, more, still })
		.then((answer) => answer === true);
}
