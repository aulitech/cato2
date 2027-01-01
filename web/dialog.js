// SPDX-License-Identifier: MIT
//
// The app's own confirmation dialog, in place of the browser's confirm():
// it looks like the rest of the app, names the action on its button, and
// does not stop the page (and with it the connection) while it is open.

import { infoButton } from "./infotips.js";

const $ = (id) => document.getElementById(id);

/** The paragraphs of texts, one each. */
const paragraphs = (texts) => texts.map((text) => {
	const paragraph = document.createElement("p");

	paragraph.textContent = text;
	return paragraph;
});

/** Puts an (i) at the end of the question; returns the text it shows and hides. */
function behindInfo(more) {
	const info = infoButton();
	const text = document.createElement("div");

	text.id = "ask-more";
	text.className = "info-text";
	text.hidden = true;
	text.append(...paragraphs(more.split("\n\n")));
	info.setAttribute("aria-controls", text.id);
	$("ask-question").after(info);
	return text;
}

/** Several answers, of which one is chosen: the first, until another is. told(option) says which. */
function choicesNode({ title, options }, told) {
	const group = document.createElement("fieldset");
	const legend = document.createElement("legend");

	group.className = "ask-choices";
	legend.textContent = title;
	group.append(legend, ...options.map((option, i) => {
		const row = document.createElement("label");
		const input = document.createElement("input");
		const text = document.createElement("span");
		const label = document.createElement("strong");

		input.type = "radio";
		input.name = "ask-choice";
		input.checked = i === 0;
		input.addEventListener("change", () => told(option));
		label.textContent = option.label;
		text.append(label, option.about);
		row.append(input, text);
		return row;
	}));
	told(options[0]);
	return group;
}

let open = null; // the question open now, if one is: settles once it is answered

/**
 * Asks the user to confirm. The message is a question, optionally followed
 * by a blank line and what the user should know before answering. One at a
 * time: some come up by themselves, such as whether to take a Cato over, and
 * with two open, one press would answer both. The later one waits.
 *
 * @param action  the label of the confirming button, or null for none (only
 *                Cancel: the question waits for until)
 * @param danger  true if the action removes or destroys something: its button is
 *                red, and Cancel has the focus (decision 179)
 * @param link    optional { label, href }: a link beside the buttons, for
 *                something to do first (such as ms-settings:bluetooth)
 * @param alternative  optional label of a second answer, beside the action
 * @param alternativeDanger  true if that one removes or destroys something
 * @param nodes   optional elements shown after the details; one with
 *                autofocus has the focus at first
 * @param choices optional { title, options: [{ value, label, about, action }] }:
 *                one of them is chosen before confirming, the first unless
 *                another is pressed. The confirming button then says its
 *                action, and the answer is its value
 * @param cancel  the label of the button that declines
 * @param until   optional promise: when it settles, the dialog closes by
 *                itself, answering what it resolved to (false if it failed).
 *                Until then only a button or Escape (Android's back gesture)
 *                closes it, not a click beside it
 * @param more    optional text, its paragraphs apart by a blank line: what
 *                helps but need not be read first, behind an (i) at the end
 *                of the question. What an answer costs is never put there:
 *                that belongs in the message (decision 120)
 * @param settle  optional: for so many ms after it opens, no press answers it.
 *                For a question whose button is easily pressed twice: the
 *                second press would land on the question
 * @param still   optional () => boolean, for one that had to wait: whether
 *                it is still to be asked. If not, it is answered with false
 * @returns a promise of true (or the value of the choice) if confirmed,
 *          "alternative" if the second answer was chosen, false if cancelled
 *          or dismissed
 */
export async function ask(message, options = {}) {
	while (open) {
		await open.catch(() => {});
		await new Promise((resolve) => setTimeout(resolve)); // what that answer does comes first
		if (options.still?.() === false) {
			return false;
		}
	}
	return show(message, options);
}

/** Opens the dialog with a question: see ask(). */
function show(message, { action = "OK", danger = false, link = null, alternative = null, alternativeDanger = false, nodes = [],
	choices = null, cancel = "Cancel", until = null, more = "", settle = 0 }) {
	const dialog = $("ask");
	const confirm = $("ask-confirm");

	$("ask-cancel").textContent = cancel;
	const other = $("ask-alternative");
	const extra = $("ask-link");

	other.hidden = !alternative;
	other.textContent = alternative || "";
	other.className = alternativeDanger ? "danger" : "";

	extra.hidden = !link;
	extra.textContent = link?.label || "";
	if (link) {
		extra.href = link.href;
	} else {
		extra.removeAttribute("href");
	}
	const [question, ...details] = message.split("\n\n");
	let chosen = null;

	$("ask-question").textContent = question;
	dialog.querySelector("h2 > .info-button")?.remove(); // the last question's
	confirm.hidden = action === null;
	confirm.textContent = action ?? "";
	$("ask-details").replaceChildren(...paragraphs(details), ...(more ? [behindInfo(more)] : []),
		...(choices ? [choicesNode(choices, (option) => {
			chosen = option;
			confirm.textContent = option.action;
		})] : []), ...nodes);
	confirm.className = danger ? "danger" : "primary";

	const answered = new Promise((resolve) => {
		const openedAt = performance.now();
		let done = false;
		const finish = (value) => {
			if (done) {
				return;
			}
			done = true;
			open = null;
			dialog.removeEventListener("click", answer);
			dialog.removeEventListener("cancel", answer);
			if (dialog.open) {
				dialog.close();
			}
			resolve(value);
		};
		const answer = (event) => {
			if (event.type === "click" && event.timeStamp - openedAt < settle) {
				return;
			}
			// The link does its own thing, and the question stays open; so do
			// the buttons of what is shown in the details (nodes), and the (i).
			if (event.type === "click" && event.target.closest("#ask-link, #ask-details, .info-button")) {
				return;
			}
			if (event.type === "click" && !event.target.closest("button")) {
				const box = dialog.getBoundingClientRect();

				// Only a click outside the box, on the backdrop, is a Cancel. Not
				// even that of a question that waits: a stray tap would end what is
				// under way, such as a key's setup (decision 118).
				if (until || (event.clientX >= box.left && event.clientX <= box.right &&
				    event.clientY >= box.top && event.clientY <= box.bottom)) {
					return;
				}
			}
			finish(event.type === "click" && event.target === confirm ? chosen?.value ?? true
				: event.type === "click" && event.target === other ? "alternative" : false);
		};

		dialog.addEventListener("click", answer);
		// Escape. Not "close": that comes a moment after the dialog closes, and
		// would also close a question asked straight after this one.
		dialog.addEventListener("cancel", answer);
		dialog.showModal();
		// Enter must not confirm something destructive by accident.
		(dialog.querySelector("[autofocus]") ?? (danger || action === null ? $("ask-cancel") : confirm)).focus();
		until?.then(finish, () => finish(false));
	});

	open = answered;
	answered.catch(() => {
		open = null; // it could not be shown
	});
	return answered;
}
