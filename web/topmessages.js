// SPDX-License-Identifier: MIT
//
// The top bar's messages (Reconnecting, MyCato open twice) are centred in the
// bar. Only when they would touch what else is in it, the logo, the name or
// the buttons, does the bar get data-crowded, which puts them in a row of
// their own under the rest (index.html). Measured, not guessed from the
// window's width: how much is in the bar depends on the Cato, on Developer
// mode and on the text's size (decision 89).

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

	/** Measured as if centred, then put where it fits: all before anything is drawn. */
	function fit() {
		delete bar.dataset.crowded;
		if (messages.getBoundingClientRect().width && crowded()) {
			bar.dataset.crowded = "";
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
