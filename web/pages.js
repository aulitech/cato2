// SPDX-License-Identifier: MIT
//
// MyCato open more than once in this browser: said in the top bar. Two pages
// share the browser's one Bluetooth connection to each Cato, so they can stop
// each other opening its Admin Link (decision 80).
//
// Each page holds a Web Lock of its own for as long as it is open; the
// browser lets go of it when the page closes, reloads or crashes, so the
// others are counted from the locks held, with no page having to say it is
// still there (a hidden tab's timers are slowed to once a minute). A page
// opening or closing tells the others on a BroadcastChannel, so they look
// again at once; they also look every few seconds while they show. Only pages
// from the same site are seen: cng.auli.tech and preview.cng.auli.tech are
// two sites.

const PREFIX = "mycato-page:";
const CHANNEL = "mycato-pages";
const EVERY_MS = 3000;

/** @param note  the top bar's element that says so */
export function initPages({ note }) {
	if (!navigator.locks?.query || !navigator.locks?.request) {
		return;
	}
	const me = PREFIX + (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
	const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL) : null;
	let shown = 0;

	// Held until the page goes: the promise never settles.
	navigator.locks.request(me, () => new Promise(() => {})).catch(() => {});

	async function check() {
		let held = [];

		try {
			({ held = [] } = await navigator.locks.query());
		} catch {
			return;
		}
		const others = new Set(held.map((lock) => lock.name)
			.filter((name) => name?.startsWith(PREFIX) && name !== me)).size;

		if (others === shown) {
			return;
		}
		shown = others;
		note.hidden = others === 0;
		note.textContent = others === 0 ? ""
			: others === 1 ? "MyCato is open twice: close one" : `MyCato is open ${others + 1} times: close the others`;
		note.title = others === 0 ? ""
			: "MyCato is also open in another tab or window of this browser. Two can stop each other " +
				"connecting to a Cato: close all but one.";
	}

	// Another page opened or closed: its lock is taken or let go a moment later.
	const soon = () => {
		setTimeout(check, 300);
		setTimeout(check, 1500);
	};

	channel?.addEventListener("message", soon);
	channel?.postMessage("opened");
	addEventListener("pagehide", () => channel?.postMessage("closed"));
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden) {
			check();
		}
	});
	setInterval(() => {
		if (!document.hidden) {
			check();
		}
	}, EVERY_MS);
	soon();
}
