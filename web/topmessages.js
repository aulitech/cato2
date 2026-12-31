// SPDX-License-Identifier: MIT
//
// The top bar's messages (Reconnecting, MyCato open twice) are centred in the
// bar. When they would touch what else is in it, the Cato, the profile or the
// buttons, they are centred between those instead. Only without room there does
// the bar get data-crowded, which puts them in a row of their own under the
// rest (index.html). Measured, not guessed from the window's width: how much
// is in the bar depends on the Cato, on Developer mode and on the text's size
// (decision 89).

const GAP = 12; // px kept clear on each side

export function initTopMessages({ bar, messages }) {
	const others = () => [...bar.children].filter((el) => el !== messages);

	/** Whether the messages, centred in the bar, would touch anything in it. */
	function crowded() {
		const box = messages.getBoundingClientRect();
		const edge = bar.getBoundingClientRect();

		if (box.left < edge.left + GAP || box.right > edge.right - GAP) {
			return true;
		}
		return others().some((el) => {
			const other = el.getBoundingClientRect();

			// Nothing to touch: not shown, or there for screen readers only.
			return other.width > 1 && other.height > 1 &&
				other.left < box.right + GAP && other.right > box.left - GAP &&
				other.top < box.bottom && other.bottom > box.top;
		});
	}

	/** The middle of the room between what is before them in the bar and what is after; null if that is too little. */
	function between() {
		const edge = bar.getBoundingClientRect();
		const seen = others().filter((el) => getComputedStyle(el).position !== "absolute") // not the menu, open over the page
			.map((el) => [el, el.getBoundingClientRect()]).filter(([, box]) => box.width > 1 && box.height > 1);
		const isBefore = (el) => Boolean(el.compareDocumentPosition(messages) & Node.DOCUMENT_POSITION_FOLLOWING);
		const before = seen.filter(([el]) => isBefore(el)).map(([, box]) => box);
		const after = seen.filter(([el]) => !isBefore(el)).map(([, box]) => box);
		const left = Math.max(edge.left, ...before.map((box) => box.right));
		const right = Math.min(edge.right, ...after.map((box) => box.left));
		const inOneRow = Math.max(...seen.map(([, box]) => box.top)) < Math.min(...seen.map(([, box]) => box.bottom));

		return inOneRow && right - left >= messages.getBoundingClientRect().width + 2 * GAP ? (left + right) / 2 - edge.left : null;
	}

	/** Measured as if centred, then put where it fits: all before anything is drawn. */
	function fit() {
		delete bar.dataset.crowded;
		messages.style.left = "";
		if (messages.getBoundingClientRect().width && crowded()) {
			const middle = between();

			if (middle === null) {
				bar.dataset.crowded = "";
			} else {
				messages.style.left = `${middle}px`;
			}
		}
	}

	// A message's own text changing (the countdown, each second) may put it in
	// a row, but not take it out: else the bar would jump up and down.
	new MutationObserver((changes) => {
		if (!("crowded" in bar.dataset) || changes.some((change) => change.type === "attributes")) {
			fit();
		}
	}).observe(messages, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });

	// The window, or what is in the bar: buttons come and go with the Cato.
	const sizes = new ResizeObserver(fit);

	sizes.observe(bar);
	others().forEach((el) => sizes.observe(el));
	fit();
}
