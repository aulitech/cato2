// SPDX-License-Identifier: MIT
//
// The handles that put the tabs in order, one before each tab's name in the
// Roles tab's form (roles.js). The order is the page's own, the one dragging a
// tab in the row of tabs sets too (layout.js): one for every role, at once.
//
// A handle works in three ways, as dragging is hard work with a head mouse:
//  - dragged up or down, its row goes along;
//  - pressed, its row is picked up, and goes to the row that is pressed next;
//  - the arrow keys up and down move its row by one.

import { ask } from "./dialog.js";

const DRAG_START = 5; // pixels a handle moves before it is a drag, not a press
const SETTLE_MS = 400; // after a row has moved, a second press is not meant for what is under the pointer now
const EDGE = 48; // pixels from the top or bottom of what scrolls, where a drag scrolls it
const EDGE_STEP = 9; // pixels per frame

const GRIP = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
	[3.5, 8, 12.5].map((y) => `<circle cx="5.5" cy="${y}" r="1.35"/><circle cx="10.5" cy="${y}" r="1.35"/>`).join("") + "</svg>";

/** The nearest element around another that scrolls up and down, or the page. */
function scrollerOf(element) {
	for (let node = element.parentElement; node; node = node.parentElement) {
		if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) {
			return node;
		}
	}
	return document.scrollingElement;
}

/**
 * list:   the element that holds the rows
 * rows:   Map of a tab's name to { row, title, cell }: cell is where its handle goes, before what is there
 * order:  layout.js's: { first, get(), set(names), reset(), isDefault(), onChange(run) }
 * state:  where it says what a press does next
 * told:   where it says what moved, for who does not see it
 * reset:  the button that puts the default order back
 */
export function initTabOrder({ list, rows, order, state, told, reset }) {
	const handles = new Map(); // tab -> its handle
	let picked = null; // the tab picked up with a press
	let drag = null; // { tab, id, x, y, on, frame }: a handle held down
	let movedAt = -Infinity;

	const shown = () => [...list.children].map((row) => row.dataset.tab);

	/** Puts the rows as the tabs are. Not under a drag: that ends with an order of its own. */
	function draw() {
		if (drag?.on) {
			return;
		}
		const names = order.get().filter((name) => rows.has(name));

		if (names.join() !== shown().join()) {
			const focused = list.contains(document.activeElement) ? document.activeElement : null;

			list.append(...names.map((name) => rows.get(name).row));
			focused?.focus({ preventScroll: true }); // taking a row out of the page takes the keyboard's place with it
		}
		reset.disabled = order.isDefault(); // which hides it, and keeps its room
	}

	function mark() {
		list.classList.toggle("placing", Boolean(picked));
		for (const [name, handle] of handles) {
			const { row, title } = rows.get(name);

			row.classList.toggle("picked", name === picked);
			handle.setAttribute("aria-pressed", String(name === picked));
			handle.setAttribute("aria-label", picked && name !== picked
				? `Put ${rows.get(picked).title} here, in the place of ${title}` : `Move ${title}`);
		}
	}

	function pick(name) {
		picked = name;
		mark();
		state.textContent = name ? `Now press the row where ${rows.get(name).title} goes, or its handle again to leave it.` : "";
	}

	function tell(name) {
		const names = shown();

		told.textContent = `${rows.get(name).title} is now tab ${names.indexOf(name) + 1} of ${names.length}.`;
	}

	/** Moves a tab to a place among the rows as they are now, never before the first one. */
	function place(name, to) {
		const names = shown();
		const from = names.indexOf(name);
		const lowest = names[0] === order.first ? 1 : 0;
		const at = Math.max(lowest, Math.min(names.length - 1, to));

		if (from < 0 || from === at) {
			return;
		}
		names.splice(from, 1);
		names.splice(at, 0, name);
		movedAt = performance.now();
		order.set(names);
		draw();
		tell(name);
	}

	// ------------------------------------------------------------- drag ---

	/**
	 * The row dragged goes to the place the pointer is at: of the column it is in, or nearest to (a wide tab has two),
	 * the last row that starts above it, or the first. Never the first tab's.
	 */
	function follow() {
		const names = shown();
		const lowest = names[0] === order.first ? 1 : 0;
		const boxes = names.map((name) => rows.get(name).row.getBoundingClientRect());
		const away = (box) => Math.max(box.left - drag.x, drag.x - box.right, 0);
		const near = Math.min(...boxes.map(away));
		const column = boxes.filter((box) => away(box) === near);
		const above = column.filter((box) => box.top <= drag.y);
		const under = above[above.length - 1] ?? column[0];
		const at = Math.max(lowest, boxes.indexOf(under));
		const from = names.indexOf(drag.tab);

		if (at !== from) {
			rows.get(names[at]).row[at > from ? "after" : "before"](rows.get(drag.tab).row);
		}
	}

	/** Near the top or bottom of what scrolls, a drag scrolls it. */
	function roll() {
		if (!drag?.on || !list.checkVisibility()) {
			return;
		}
		const page = drag.scroller === document.scrollingElement;
		const box = page ? { top: 0, bottom: window.innerHeight } : drag.scroller.getBoundingClientRect();
		const by = drag.y < box.top + EDGE ? -EDGE_STEP : drag.y > box.bottom - EDGE ? EDGE_STEP : 0;

		if (by) {
			drag.scroller.scrollBy(0, by);
			follow();
		}
		drag.frame = requestAnimationFrame(roll);
	}

	function onMove(event) {
		if (event.pointerId !== drag.id) {
			return;
		}
		if (!drag.on) {
			if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_START) {
				return;
			}
			pick(null);
			drag.on = true;
			drag.before = shown().join();
			drag.scroller = scrollerOf(list);
			rows.get(drag.tab).row.classList.add("dragging");
			drag.frame = requestAnimationFrame(roll);
		}
		drag.x = event.clientX;
		drag.y = event.clientY;
		if (list.checkVisibility()) {
			follow();
		} else {
			endDrag(false); // another role, or a helper's page that ended: the tab is gone
		}
	}

	/** keep: false puts the rows back as they were. */
	function endDrag(keep) {
		const { tab, on, before, frame } = drag;

		window.removeEventListener("pointermove", onMove);
		window.removeEventListener("pointerup", onUp);
		window.removeEventListener("pointercancel", onCancel);
		cancelAnimationFrame(frame);
		drag = null;
		if (!on) {
			return;
		}
		rows.get(tab).row.classList.remove("dragging");
		movedAt = performance.now(); // the click that follows a drag is none
		if (keep && !handles.get(tab).inert && shown().join() !== before) {
			order.set(shown());
			tell(tab);
		}
		draw();
	}

	function onUp(event) {
		if (event.pointerId === drag.id) {
			endDrag(true);
		}
	}

	function onCancel(event) {
		if (event.pointerId === drag.id) {
			endDrag(false);
		}
	}

	// ------------------------------------------------------------ press ---

	/** A press on a handle, or with a tab picked up anywhere on a row but its settings. */
	function press(event) {
		const row = event.target.closest(".role-row");
		const name = row?.dataset.tab;
		const handle = handles.get(name);
		const onHandle = Boolean(event.target.closest(".row-handle"));

		if (!row || (!onHandle && (!picked || event.target.closest("select, input")))) {
			return;
		}
		event.preventDefault(); // a name is its setting's label
		if (performance.now() - movedAt < SETTLE_MS || handles.get(picked ?? name)?.inert) {
			return;
		}
		if (!picked) {
			pick(name);
		} else if (name === picked) {
			pick(null);
		} else if (handle || name === order.first) {
			const moving = picked;

			pick(null);
			place(moving, shown().indexOf(name));
		}
	}

	list.addEventListener("click", press);
	list.addEventListener("keydown", (event) => {
		const name = event.target.closest(".row-handle") && event.target.closest(".role-row").dataset.tab;
		const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];

		if (!name || !by || drag?.on) {
			return;
		}
		event.preventDefault();
		pick(null);
		place(name, shown().indexOf(name) + by);
		handles.get(name).scrollIntoView({ block: "nearest" });
	});
	document.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !(picked || drag?.on)) {
			return;
		}
		event.preventDefault();
		if (drag?.on) {
			endDrag(false);
		}
		pick(null);
	});
	// Another tab, or a press somewhere else in the page: what was picked up stays where it is.
	window.addEventListener("tab-shown", () => picked && pick(null));
	document.addEventListener("pointerdown", (event) => {
		if (picked && !list.contains(event.target)) {
			pick(null);
		}
	}, true);

	for (const [name, { row, title, cell }] of rows) {
		row.dataset.tab = name;
		if (name === order.first) {
			const still = Object.assign(document.createElement("span"), { className: "row-handle-none", title: `${title} is always the first tab` });

			cell.prepend(still);
			continue;
		}
		const handle = Object.assign(document.createElement("button"), {
			type: "button", className: "row-handle", innerHTML: GRIP, title: "Drag to move this tab, or press it and then its new place",
		});

		handle.addEventListener("pointerdown", (event) => {
			if (event.button !== 0 || drag) {
				return;
			}
			drag = { tab: name, id: event.pointerId, x: event.clientX, y: event.clientY, on: false };
			// On the window: moving the row in the page would end a capture the handle held.
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onCancel);
		});
		handles.set(name, handle);
		cell.prepend(handle);
	}

	reset.addEventListener("click", async () => {
		pick(null);
		if (await ask("Put the tabs back in the order they came in?", { action: "Default order" }) && !reset.inert) {
			order.reset();
			draw();
		}
	});

	order.onChange(draw); // a tab dragged in the row of tabs, or in another window
	mark();
	draw();
}
