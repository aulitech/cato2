// SPDX-License-Identifier: MIT
//
// The Archive tab: online backups of the Catos (docs/archive.md). So far a
// Cato's own: whether it is backed up, Back up now, and deleting what is kept.
// Restoring, and finding other Catos, are still to come, so the tab, and with
// it all of this, needs Developer mode.
//
// Whether a Cato is backed up is kept on the Cato ("backup on", src/backup.c),
// so every MyCato does the same. Until someone has chosen, the tab offers it,
// with a dot on it. Turned on, a Cato is backed up by itself: LINKED_MS after
// it connects, and CHANGED_MS after the last change it reports, if the mark
// "backup" gives is not that of the last backup made from here.
//
// A backup: the site gives a number, the Cato makes one message with it that
// only the site can read, and this page passes it on. It can neither read nor
// change it. The same message is also what lets this page list and delete the
// Cato's backups: it proves that the Cato is connected here, now. As it holds
// the settings, none is sent before someone turns backup on or presses a
// button: with backup off, its backups are looked up only when asked.
//
// Races: one look at a Cato at a time, and one more if it changes meanwhile;
// a command goes only to the Cato it is for (the page may show another by its
// turn); an answer is shown only if its Cato still is; a backup begun before
// a deletion is refused by the site, which knows when each number was given.

import { CHANGED } from "./links.js";
import { isMissing } from "./shell.js";
import { ask } from "./dialog.js";
import { SITE } from "./native.js";

const $ = (id) => document.getElementById(id);
const API = `${SITE}/api/archive`;
const STORE_KEY = "cato-archive"; // the last backup made from here, by the browser's id for the Cato
const LINKED_MS = 5000; // after a Cato connects: what the page shows is read first
const CHANGED_MS = 30000; // after the last change
const CHECK_MS = 10 * 60 * 1000; // for changes the Cato does not report
const SEAL_MS = 10000; // for the Cato to make its message
const NEEDS = "Online backup needs firmware 0.25.1 or later.";
// Connecting and trying to are not changes to what is stored.
const TOPICS = Object.entries(CHANGED).filter(([name]) => !["DEVICES", "BROKEN", "KEYS", "GESTURE"].includes(name))
	.reduce((mask, [, bit]) => mask | bit, 0);

/** The reply to "backup": { choice: "on" | "off" | "", settings, mark }. */
export function parseBackup(lines) {
	const match = /^backup (on|off|not chosen), (\d+) settings, \d+ bytes, mark ([0-9a-f]{16})$/.exec(lines[0] || "");

	if (!match) {
		throw new Error("Unexpected reply to backup");
	}
	return { choice: match[1] === "not chosen" ? "" : match[1], settings: Number(match[2]), mark: match[3] };
}

/** The reply to "backup seal": the message, in base64, whole. */
export function parseSealed(lines) {
	const end = lines.map((line) => /^sealed (\d+) bytes$/.exec(line)).find(Boolean);
	const message = lines.filter((line) => line.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(line)).join("");
	const bytes = message.length / 4 * 3 - (/=*$/.exec(message)[0].length);

	if (!end || bytes !== Number(end[1])) {
		throw new Error("The Cato's backup did not arrive whole");
	}
	return message;
}

async function post(body) {
	let response;

	try {
		response = await fetch(API, {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
		});
	} catch {
		throw new Error("The site cannot be reached");
	}
	const data = await response.json().catch(() => null);

	if (!response.ok || !data) {
		const err = new Error(data?.error || "Online backup is not available on this site.");

		err.status = response.status;
		throw err;
	}
	return data;
}

function load() {
	try {
		return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
	} catch {
		return {};
	}
}

const when = (at) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * @param run      (link, command, options) => Promise<lines>, on that Cato and no other
 * @param shown    () => the link of the Cato shown, or null
 * @param links    () => the links of all connected Catos
 * @param busy     () => the links are in use (an upgrade, a file)
 * @param account  the page's sign-in (account.js)
 */
export function initArchive({ run, shown, links, busy, account }) {
	const ui = {
		state: $("archive-state"), offer: $("archive-offer"), on: $("archive-on"), notNow: $("archive-not-now"),
		tools: $("archive-tools"), toggle: $("archive-toggle"), now: $("archive-now"), erase: $("archive-erase"),
		look: $("archive-look"), list: $("archive-list"), message: $("archive-message"),
	};
	const cards = new WeakMap(); // link -> what is known of its Cato's backups
	let available = false;
	let acting = null; // the link of the Cato a button here is at work on

	const enabled = () => document.body.classList.contains("developer");
	const inView = () => !document.hidden && Boolean(ui.state.offsetParent);

	function cardOf(link) {
		if (!cards.has(link)) {
			cards.set(link, { status: null, missing: false, backups: null, timer: null, running: null, again: false, listing: false, failed: false,
				note: "", error: false });
		}
		return cards.get(link);
	}

	/** Remembered of a Cato's last backup from here; null forgets it. */
	function remember(link, mark) {
		const all = load(); // as it is now: another tab of MyCato may have written

		if (mark) {
			all[link.device.id] = mark;
		} else {
			delete all[link.device.id];
		}
		try {
			localStorage.setItem(STORE_KEY, JSON.stringify(all));
		} catch {
			// for this visit it is asked again: the site keeps no backup twice
		}
	}

	function say(link, text, error = false) {
		Object.assign(cardOf(link), { note: text, error });
		render();
	}

	// ----------------------------------------------------------- the page ---

	function render() {
		const link = shown();
		const card = link && !link.remote ? cardOf(link) : null;
		const status = card?.status;
		const last = card?.backups?.[0];
		const ready = available && Boolean(status) && !acting;

		ui.state.textContent = !card ? "" : card.missing ? NEEDS : !status ? "Asking the Cato…"
			: status.choice === "on" ? "On: this Cato is backed up by itself." : "Off: this Cato is not backed up by itself.";
		ui.offer.hidden = !status || status.choice !== "";
		ui.tools.hidden = !status;
		ui.toggle.textContent = status?.choice === "on" ? "Turn off…" : "Turn on";
		ui.toggle.hidden = status?.choice === ""; // Turn on is in the offer
		ui.look.hidden = !status || status.choice === "on" || Boolean(card.backups);
		ui.on.disabled = ui.notNow.disabled = ui.now.disabled = ui.toggle.disabled = ui.look.disabled = !ready;
		ui.erase.disabled = !ready || !last;
		ui.message.textContent = card?.note || "";
		ui.message.classList.toggle("error", Boolean(card?.error));
		ui.list.replaceChildren(...(card?.backups || []).map((backup) => {
			const row = document.createElement("tr");

			for (const text of [when(backup.at), backup.name, backup.user, `${backup.settings} settings`, `firmware ${backup.firmware}`]) {
				row.insertCell().textContent = text;
			}
			return row;
		}));
		if (status && !card.backups?.length) {
			ui.list.insertRow().insertCell().textContent = card.backups ? "None." : status.choice === "on" ? "Not looked up yet." : "Not looked up: online backup is off.";
		}
		$("tab-archive")?.classList.toggle("flagged", Boolean(enabled() && status && status.choice === ""));
	}

	// ----------------------------------------------------------- the work ---

	/** One request that needs the Cato's proof. */
	async function withProof(link, action, more = {}) {
		const { number, site } = await post({ action: "number" });
		const message = parseSealed(await run(link, `backup seal ${site} ${number}`, { timeout: SEAL_MS }));

		return post({ action, number, message, ...more });
	}

	async function readStatus(link) {
		const card = cardOf(link);

		try {
			card.status = parseBackup(await run(link, "backup"));
			card.missing = false;
		} catch (err) {
			card.missing = isMissing(err);
			if (!card.missing) {
				throw err;
			}
		}
		render();
		return card.status;
	}

	async function save(link) {
		const card = cardOf(link);
		const signedIn = await account.fresh().catch(() => account.get());
		const result = await withProof(link, "save", signedIn ? { account: signedIn.token } : {});

		card.backups = result.backups;
		remember(link, result.mark);
		return result;
	}

	const free = (link) => enabled() && !link.closed && !link.remote && !busy();

	/** Looks whether a Cato needs a backup, and makes it: quietly, and again at the next check if it fails. */
	async function look(link) {
		const card = cardOf(link);

		if (!free(link) || card.missing) {
			return;
		}
		if (card.running) {
			card.again = true;
			return;
		}
		card.running = (async () => {
			try {
				const status = await readStatus(link);

				if (status?.choice === "on" && status.mark !== load()[link.device.id] && acting !== link && free(link)) {
					await save(link);
					say(link, "");
				}
			} catch (err) {
				if (!link.closed && card.status?.choice === "on") {
					say(link, `The last backup did not work: ${err.message.replace(/\.$/, "")}. MyCato tries again by itself.`, true);
				}
			}
		})();
		await card.running;
		card.running = null;
		render();
		if (card.again) {
			card.again = false;
			later(link, CHANGED_MS);
		}
	}

	function later(link, ms) {
		const card = cardOf(link);

		clearTimeout(card.timer);
		card.timer = setTimeout(() => look(link), ms);
	}

	/** The backups of a Cato that is backed up, when the tab shows: read once a link, then as they change from here. */
	async function list(link) {
		const card = cardOf(link);

		if (!free(link) || card.status?.choice !== "on" || card.backups || card.listing || card.failed || acting) {
			return;
		}
		card.listing = true;
		try {
			const { backups } = await withProof(link, "list");

			card.backups ??= backups; // not over what a backup made meanwhile said
		} catch (err) {
			card.failed = true; // until the tab is next shown
			say(link, err.message, true);
		} finally {
			card.listing = false;
			render();
		}
	}

	async function show() {
		const link = shown();

		render();
		if (!link || link.remote || !inView() || !free(link)) {
			return;
		}
		try {
			if (!cardOf(link).status && !cardOf(link).missing) {
				await readStatus(link);
			}
			await list(link);
		} catch {
			// Shown as not known: asked again when the tab is next shown.
		}
	}

	/** A button: one at a time, on the Cato shown as it was pressed. */
	async function act(task) {
		const link = shown();

		if (!link || link.remote || acting) {
			return;
		}
		acting = link;
		say(link, "");
		try {
			// A backup being made by itself ends first.
			await cardOf(link).running;
			await task(link, cardOf(link));
		} catch (err) {
			say(link, err.message, true);
		} finally {
			acting = null;
			render();
		}
	}

	async function choose(link, choice) {
		await run(link, `backup ${choice}`);
		await readStatus(link);
	}

	async function turnOn(link) {
		await choose(link, "on");
		say(link, "Backing up…");
		await save(link);
		say(link, "Backed up.");
	}

	async function erase(link, card) {
		// Off first: left on, it would be back at its next change.
		if (card.status?.choice === "on") {
			await choose(link, "off");
		}
		card.backups = (await withProof(link, "erase")).backups;
		remember(link, null);
		say(link, "The online backups are deleted.");
	}

	ui.on.addEventListener("click", () => act(turnOn));
	ui.notNow.addEventListener("click", () => act((link) => choose(link, "off")));
	ui.now.addEventListener("click", () => act(async (link) => {
		say(link, "Backing up…");
		const { saved } = await save(link);

		say(link, saved ? "Backed up." : "Nothing has changed since the last backup.");
	}));
	ui.toggle.addEventListener("click", () => act(async (link, card) => {
		if (card.status.choice !== "on") {
			await turnOn(link);
			return;
		}
		const answer = await ask(`Turn off online backup of ${link.name || "this Cato"}?\n\nChanges you make from now on are not backed up. The backups already made can stay, or be deleted now.`,
			{ action: "Turn off", alternative: "Turn off and delete them" });

		if (answer === "alternative") {
			await erase(link, card);
		} else if (answer) {
			await choose(link, "off");
		}
	}));
	ui.erase.addEventListener("click", () => act(async (link, card) => {
		if (await ask(`Delete the online backups of ${link.name || "this Cato"}?\n\nThey cannot be brought back. The Cato itself keeps its settings. Online backup is turned off.`,
			{ action: "Delete", danger: true })) {
			await erase(link, card);
		}
	}));

	ui.look.addEventListener("click", () => act(async (link, card) => {
		card.backups = (await withProof(link, "list")).backups;
	}));

	const shownAgain = () => {
		const link = shown();

		if (link && !link.remote) {
			cardOf(link).failed = false;
		}
		show();
	};

	window.addEventListener("tab-shown", shownAgain);
	document.addEventListener("visibilitychange", shownAgain);
	window.addEventListener("developer-mode", () => {
		render();
		for (const link of enabled() ? links() : []) {
			later(link, LINKED_MS);
		}
	});
	setInterval(() => {
		for (const link of links()) {
			look(link);
		}
	}, CHECK_MS);

	return {
		/** A Cato has connected, or is shown now. */
		linked(link) {
			if (!link.remote) {
				later(link, LINKED_MS);
			}
			render();
		},
		/** A Cato says what changed on it (a mask of links.CHANGED). */
		changed(link, mask) {
			if (mask & TOPICS && !link.remote) {
				later(link, CHANGED_MS);
			}
		},
		setAvailable(connected, isBusy) {
			available = connected && !isBusy;
			render();
			show();
		},
	};
}
