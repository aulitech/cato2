// SPDX-License-Identifier: MIT
//
// The app's own confirmation dialog, in place of the browser's confirm():
// it looks like the rest of the app, names the action on its button, and
// does not stop the page (and with it the connection) while it is open.

const $ = (id) => document.getElementById(id);

/**
 * Asks the user to confirm. The message is a question, optionally followed
 * by a blank line and what the user should know before answering.
 *
 * @param action  the label of the confirming button, or null for none (only
 *                Cancel: the question waits for until)
 * @param danger  true if the action destroys something
 * @param link    optional { label, href }: a link beside the buttons, for
 *                something to do first (such as ms-settings:bluetooth)
 * @param alternative  optional label of a second answer, beside the action
 * @param nodes   optional elements shown after the details
 * @param cancel  the label of the button that declines
 * @param until   optional promise: when it settles, the dialog closes by
 *                itself, answering what it resolved to (false if it failed)
 * @returns a promise of true if confirmed, "alternative" if the second
 *          answer was chosen, false if cancelled or dismissed
 */
export function ask(message, { action = "OK", danger = false, link = null, alternative = null, nodes = [],
	cancel = "Cancel", until = null } = {}) {
	const dialog = $("ask");
	const confirm = $("ask-confirm");

	$("ask-cancel").textContent = cancel;
	const other = $("ask-alternative");
	const extra = $("ask-link");

	other.hidden = !alternative;
	other.textContent = alternative || "";

	extra.hidden = !link;
	extra.textContent = link?.label || "";
	if (link) {
		extra.href = link.href;
	} else {
		extra.removeAttribute("href");
	}
	const [question, ...details] = message.split("\n\n");

	$("ask-question").textContent = question;
	$("ask-details").replaceChildren(...details.map((text) => {
		const paragraph = document.createElement("p");

		paragraph.textContent = text;
		return paragraph;
	}), ...nodes);
	confirm.hidden = action === null;
	confirm.textContent = action ?? "";
	confirm.className = danger ? "danger" : "primary";

	return new Promise((resolve) => {
		let done = false;
		const finish = (value) => {
			if (done) {
				return;
			}
			done = true;
			dialog.removeEventListener("click", answer);
			dialog.removeEventListener("cancel", answer);
			if (dialog.open) {
				dialog.close();
			}
			resolve(value);
		};
		const answer = (event) => {
			// The link does its own thing, and the question stays open; so do
			// the buttons of what is shown in the details (nodes).
			if (event.type === "click" && event.target.closest("#ask-link, #ask-details")) {
				return;
			}
			if (event.type === "click" && !event.target.closest("button")) {
				const box = dialog.getBoundingClientRect();

				// Only a click outside the box, on the backdrop, is a Cancel.
				if (event.clientX >= box.left && event.clientX <= box.right &&
				    event.clientY >= box.top && event.clientY <= box.bottom) {
					return;
				}
			}
			finish(event.type === "click" && event.target === confirm ? true
				: event.type === "click" && event.target === other ? "alternative" : false);
		};

		dialog.addEventListener("click", answer);
		// Escape. Not "close": that comes a moment after the dialog closes, and
		// would also close a question asked straight after this one.
		dialog.addEventListener("cancel", answer);
		dialog.showModal();
		// Enter must not confirm something destructive by accident.
		(danger || action === null ? $("ask-cancel") : confirm).focus();
		until?.then(finish, () => finish(false));
	});
}
