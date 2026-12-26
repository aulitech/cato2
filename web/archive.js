// SPDX-License-Identifier: MIT
//
// The Archive tab: online backups of the Catos (docs/archive.md). So far a
// Cato's own: whether it is backed up, Back up now, restoring one to it, and
// deleting what is kept. Until restoring is tried on more than one Cato, the
// tab, and with it all of this, needs Developer mode.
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
// Restoring: the site says what a backup would change (compare), the user agrees,
// and the site gives it as an answer to the Cato's message, which only that
// Cato can open. It goes over in pieces ("backup put"); "backup restore" checks
// all of it and restarts the Cato, which applies it before Bluetooth starts.
// Once the Cato is back, the site compares again: that is what says it worked.
//
// A factory reset gives the Cato a new secret, and so ends access to its backups
// for anyone who is not signed in with an account noted in them. So the
// question before a reset (confirmReset()) says so, and offers to sign in, or to
// back up first; and an account that signs in is noted at once.
//
// Races: one look at a Cato at a time, and one more if it changes meanwhile;
// a command goes only to the Cato it is for (the page may show another by its
// turn); an answer is shown only if its Cato still is; a backup begun before
// a deletion is refused by the site, which knows when each number was given;
// no backup is made by itself from when a restore is asked for until it has been
// checked; a message made for anything else meanwhile makes the Cato refuse the
// answer, with nothing changed.

import { CHANGED } from "./links.js";
import { isMissing, ShellError } from "./shell.js";
import { ask } from "./dialog.js";
import { SITE } from "./native.js";

const $ = (id) => document.getElementById(id);
const API = `${SITE}/api/archive`;
const STORE_KEY = "cato-archive"; // the last backup made from here, by the browser's id for the Cato: { mark, who }
const LINKED_MS = 5000; // after a Cato connects: what the page shows is read first
const CHANGED_MS = 30000; // after the last change
const CHECK_MS = 10 * 60 * 1000; // for changes the Cato does not report
const SEAL_MS = 10000; // for the Cato to make its message
const PIECE = 48; // bytes of a backup in one command: 64 characters
const BACK_MS = 120_000; // for a Cato to come back from restoring: it restarts twice
const SETTLE_MS = 4000; // after it is back, before it is compared: its devices reconnect too
const NEEDS = "Online backup needs firmware 0.25.1 or later.";
// Connecting and trying to are not changes to what is stored.
const TOPICS = Object.entries(CHANGED).filter(([name]) => !["DEVICES", "BROKEN", "KEYS", "GESTURE"].includes(name))
	.reduce((mask, [, bit]) => mask | bit, 0);

/** What a setting is called on the page, by how its name begins. The rest of "bt/" is each connection's own. */
const KINDS = [
	["bt/name", ""], ["start/user", ""], ["start/helper", ""], ["bt/keys/", ""], // told by name
	["bt/", null], ["start/", null],
	["app/bond/", "names of paired devices"], ["blink/", "the light"], ["hid/", "pointer and connection settings"],
	["tap/", "taps"], ["gesture/", "gestures"], ["pad/", "the game controller"], ["imu/", "the motion sensor"],
	["mic/", "the microphone"], ["tv/", "the TV remote"], ["", "other settings"],
];
const kindOf = (name) => KINDS.find(([start]) => name.startsWith(start))[1];
const listed = (texts) => new Intl.ListFormat("en", { type: "conjunction" }).format(texts);

/** What a comparison (compare() on the site) comes to, as sentences: none if nothing that matters differs. */
export function changesText({ changes, names, devices }) {
	const text = [];
	const quote = (name) => (name ? `“${name}”` : "none");

	for (const [name, label] of [["bt/name", "The Cato's name"], ["start/user", "The wearer's name"], ["start/helper", "The helper's name"]]) {
		if (names[name]) {
			text.push(`${label}: from ${quote(names[name][0])} to ${quote(names[name][1])}.`);
		}
	}
	const who = (all) => {
		const known = all.filter(Boolean);
		const rest = all.length - known.length;

		return listed([...known, ...(rest ? [rest === 1 ? "one without a name" : `${rest} without a name`] : [])]);
	};

	if (devices.back.length) {
		text.push(`Paired again: ${who(devices.back)}.`);
	}
	if (devices.gone.length) {
		text.push(`No longer paired: ${who(devices.gone)}. To use one again, forget the Cato on it and pair it.`);
	}
	if (changes.some(({ name, how }) => name.startsWith("bt/keys/") && how === "changed")) {
		text.push("The pairing of a device goes back to an earlier one.");
	}
	const kinds = [...new Set(changes.map(({ name }) => kindOf(name)).filter(Boolean))];

	if (kinds.length) {
		text.push(`Settings that go back: ${listed(kinds)}.`);
	}
	return text;
}

/** The reply to "backup": { choice: "on" | "off" | "", settings, mark, undo: true | false | null (firmware that cannot restore) }. */
export function parseBackup(lines) {
	const match = /^backup (on|off|not chosen), (\d+) settings, \d+ bytes, mark ([0-9a-f]{16})$/.exec(lines[0] || "");

	if (!match) {
		throw new Error("Unexpected reply to backup");
	}
	return { choice: match[1] === "not chosen" ? "" : match[1], settings: Number(match[2]), mark: match[3],
		undo: /^undo (ready|none)$/.test(lines[1] || "") ? lines[1] === "undo ready" : null };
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

// A clock turned back.
const RESTORE_ICON = '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" ' +
	'stroke-linejoin="round" aria-hidden="true"><path d="M3 9a6 6 0 1 0 1.9-4.4L3 6.4M3 3v3.4h3.4M9 5.8V9l2.3 1.4"/></svg>';
const DELETE_ICON = '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
	'stroke-linejoin="round" aria-hidden="true"><path d="M3.5 4.8h11M7 4.8V3h4v1.8M4.8 4.8l.7 10.2h7l.7-10.2M7.7 7.5v5M10.3 7.5v5"/></svg>';
/** As when(), with no comma in it: "Dec 26 2026 9:37 AM". */
const day = (at) => when(at).replace(/,/g, "");
const field = (name, none) => (!name ? none : name.includes(",") ? `“${name}”` : name);
/** A backup as a line: date, Cato, wearer, settings, firmware (the template in index.html). */
const lineOf = ({ at, name, user, settings, firmware, before }) => [day(at), field(name, "no name"), field(user, "no wearer"),
	settings, firmware, ...(before ? ["from before a factory reset"] : [])].join(", ");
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
		look: $("archive-look"), undo: $("archive-undo"), restoreNote: $("archive-restore-note"),
		template: $("archive-template"), list: $("archive-list"), message: $("archive-message"), signIn: $("archive-sign-in"),
	};
	const cards = new WeakMap(); // link -> what is known of its Cato's backups
	const restoring = new Map(); // the browser's id for a Cato -> { undo, at, timer }: until it is back, and checked
	let shownList = null; // what the list was last made from
	let available = false;
	let acting = null; // the link of the Cato a button here is at work on

	const waiting = new Set(); // asked at each sign-in or sign-out; false: no longer needed

	const enabled = () => document.body.classList.contains("developer");
	const inView = () => !document.hidden && Boolean(ui.state.offsetParent);

	function cardOf(link) {
		if (!cards.has(link)) {
			cards.set(link, { status: null, missing: false, backups: null, timer: null, running: null, again: false, listing: false, failed: false, saveError: null,
				note: "", error: false });
		}
		return cards.get(link);
	}

	const whoIs = (user) => (user ? `${user.provider}:${user.login}` : null);

	/** Whether the site has what the Cato holds now, and, signed in, whether the account is noted with it. */
	function isKept(link, mark) {
		const was = load()[link.device.id];
		const user = whoIs(account.get());

		// Before web app 0.33.3, the mark alone.
		return Boolean(was) && (was.mark ?? was) === mark && (!user || was.who === user);
	}

	/** Remembered of a Cato's last backup from here; null forgets it. */
	function remember(link, mark, who = null) {
		const all = load(); // as it is now: another tab of MyCato may have written

		if (mark) {
			all[link.device.id] = { mark, who };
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
		const ready = available && Boolean(status) && !acting && !restoring.has(link.device.id);

		ui.state.textContent = !card ? "" : card.missing ? NEEDS : !status ? "Asking the Cato…"
			: status.choice === "on" ? "On: this Cato is backed up by itself." : "Off: this Cato is not backed up by itself.";
		ui.offer.hidden = !status || status.choice !== "";
		ui.tools.hidden = !status;
		ui.toggle.ariaPressed = String(status?.choice === "on");
		ui.toggle.dataset.tip = status?.choice === "on" ? "Turn off automatic backup…" : "Turn on automatic backup";
		ui.look.hidden = !status || status.choice === "on" || Boolean(card.backups);
		ui.undo.hidden = !status?.undo;
		ui.restoreNote.hidden = !status || status.undo !== null;
		ui.on.disabled = ui.notNow.disabled = ui.now.disabled = ui.toggle.disabled = ui.look.disabled = ui.undo.disabled = !ready;
		ui.erase.disabled = !ready || !last;
		ui.message.textContent = card?.note || "";
		ui.message.classList.toggle("error", Boolean(card?.error));
		renderList(status, card?.backups, ready);
		const signIn = Boolean(status) && !account.get();

		if (signIn && ui.signIn.dataset.offered !== account.offered().join()) {
			ui.signIn.dataset.offered = account.offered().join(); // known a moment after the page opens
			ui.signIn.replaceChildren(signInNode("You are not signed in. After a factory reset, this Cato's online backups can only be restored by someone who was signed in when they were made."));
		}
		ui.signIn.hidden = !signIn;
		$("tab-archive")?.classList.toggle("flagged", Boolean(enabled() && status && status.choice === ""));
	}

	/** A line for each backup, as the template above them says. Made again only when it differs: a button stays under the pointer. */
	function renderList(status, backups, ready) {
		const canRestore = typeof status?.undo === "boolean";
		const none = !status || backups?.length ? "" : backups ? "None."
			: status.choice === "on" ? "Not looked up yet." : "Not looked up: online backup is off.";
		const is = JSON.stringify([canRestore, none, status && backups]);

		if (is !== shownList) {
			shownList = is;
			const { scrollTop } = ui.list;

			ui.template.classList.toggle("indented", canRestore && Boolean(backups?.length));
			ui.list.replaceChildren(...(status && backups || []).map((backup) => {
				const line = document.createElement("li");
				const text = document.createElement("span");

				const button = (icon, verb, task) => {
					const made = document.createElement("button");

					made.className = "icon-button";
					made.innerHTML = icon;
					made.dataset.tip = `${verb} this backup…`;
					made.ariaLabel = `${verb} the backup of ${day(backup.at)}…`;
					made.addEventListener("click", () => act((to, its) => task(to, its, backup)));
					line.append(made);
					return made;
				};

				text.textContent = lineOf(backup);
				if (canRestore) {
					button(RESTORE_ICON, "Restore", restore);
				}
				line.append(text);
				button(DELETE_ICON, "Delete", remove).classList.add("danger");
				return line;
			}));
			if (none) {
				ui.list.append(Object.assign(document.createElement("li"), { textContent: none }));
			}
			ui.list.classList.toggle("empty", !backups?.length);
			ui.list.scrollTop = scrollTop;
		}
		for (const button of ui.list.querySelectorAll("button")) {
			button.disabled = !ready;
		}
	}

	// ----------------------------------------------------------- the work ---

	/** One request that needs the Cato's proof. Signed in, it is about backups from before a factory reset too. */
	async function withProof(link, action, more = {}, user = undefined) {
		const signedIn = user === undefined ? await account.fresh().catch(() => account.get()) : user;
		const { number, site } = await post({ action: "number" });
		const message = parseSealed(await run(link, `backup seal ${site} ${number}`, { timeout: SEAL_MS }));

		return post({ action, number, message, ...more, ...(signedIn && { account: signedIn.token }) });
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
		const user = await account.fresh().catch(() => account.get());
		const result = await withProof(link, "save", {}, user);

		card.backups = result.backups;
		remember(link, result.mark, whoIs(user));
		return result;
	}

	const free = (link) => enabled() && !link.closed && !link.remote && !busy() && !restoring.has(link.device.id);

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

				if (status?.choice === "on" && !isKept(link, status.mark) && acting !== link && free(link)) {
					await save(link);
					if (card.note === card.saveError) {
						say(link, ""); // it works now; what else is said, such as "Restored.", stays
					}
				}
			} catch (err) {
				if (!link.closed && card.status?.choice === "on") {
					card.saveError = `The last backup did not work: ${err.message.replace(/\.$/, "")}. MyCato tries again by itself.`;
					say(link, card.saveError, true);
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

	async function remove(link, card, backup) {
		if (await ask(`Delete the backup of ${when(backup.at)}?\n\nIt cannot be brought back. The Cato keeps its settings, and the other backups stay.`,
			{ action: "Delete", danger: true })) {
			card.backups = (await withProof(link, "delete", { at: backup.at })).backups;
			say(link, "The backup is deleted.");
		}
	}

	// ------------------------------------------------- before a factory reset ---

	/** Text, the sign-ins this site has, and what went wrong with the last try. */
	function signInNode(text) {
		const node = document.createElement("div");
		const says = document.createElement("p");
		const buttons = document.createElement("div");
		const failed = document.createElement("p");

		says.textContent = text;
		buttons.className = "archive-sign-in-buttons";
		failed.className = "note";
		failed.setAttribute("role", "status");
		for (const provider of account.offered()) {
			const button = document.createElement("button");

			button.type = "button";
			button.textContent = `Sign in with ${account.providers[provider].name}`;
			button.addEventListener("click", () => {
				account.signIn(provider);
				failed.textContent = $("account-note").textContent; // a blocked window
			});
			buttons.append(button);
		}
		waiting.add(() => {
			failed.textContent = $("account-note").textContent;
			return node.isConnected;
		});
		node.append(says, buttons, failed);
		return node;
	}

	/** Resolves with "signed in" once someone is. */
	const signedInNow = () => new Promise((resolve) => {
		waiting.add(() => !account.get() || resolve("signed in"));
	});

	/**
	 * Asks before the Cato shown is reset, with what becomes of its online
	 * backups, and makes one first if that is chosen. True: reset it now. forget:
	 * what to do on its paired devices, unless it is restored: its pairings come
	 * back with it, and a device that has forgotten the Cato would not know it.
	 */
	async function confirmReset(message, forget) {
		const link = shown();
		const plain = { action: "Reset", danger: true };
		let status = null;

		if (link && !link.remote && !acting) {
			await cardOf(link).running;
			status = await readStatus(link).catch(() => null);
		}
		// Not told of what is not there yet: outside Developer mode, only if it is on.
		if (!status || (!enabled() && status.choice !== "on")) {
			return Boolean(await ask(`${message}\n\n${forget}`, plain)) && shown() === link;
		}
		for (;;) {
			if (account.get()) {
				break;
			}
			const answer = await ask(`${message}\n\n${forget}\n\nIts online backups: you are not signed in, so you could not restore them after the reset.`, {
				...plain, action: "Reset without them", until: signedInNow(),
				nodes: [signInNode(account.offered().length
					? "Sign in first to keep them within reach: you can then back it up under your account before the reset."
					: "Signing in is not set up on this copy of MyCato.")],
			});

			if (answer !== "signed in") {
				return Boolean(answer) && shown() === link;
			}
		}
		const user = account.get();
		const answer = await ask(`${message}\n\nIts online backups: back it up now, and you can restore it after the reset, signed in as ${user.name || user.login}: connect it again, then press Look for online backups in the Archive tab.\n\nIf you will restore it, leave the Cato in the Bluetooth settings of its devices: their pairings come back too. If not: ${forget[0].toLowerCase()}${forget.slice(1)}`,
			{ action: "Back up and reset", alternative: "Reset only", danger: true });

		if (answer !== true) {
			return answer === "alternative" && shown() === link;
		}
		acting = link; // no backup by itself meanwhile
		render();
		try {
			const made = await ask("Backing up…\n\nThe Cato is reset once its backup is made. Cancel, and it is not reset.",
				{ action: null, until: save(link).then(() => "made", (err) => err) });

			if (made instanceof Error) {
				return Boolean(await ask(`The backup could not be made. Reset the Cato all the same?\n\n${made.message}`,
					{ action: "Reset without a backup", danger: true })) && shown() === link;
			}
			return made === "made" && shown() === link;
		} finally {
			acting = null;
			render();
		}
	}

	// ------------------------------------------------------------ restoring ---

	/** A command after which the Cato restarts: resolves once it said so, or is gone. */
	async function restartWith(link, command, said) {
		try {
			await run(link, command, { timeout: SEAL_MS });
		} catch (err) {
			// Refused: it says why. Otherwise no prompt came back, as it has restarted.
			if (err instanceof ShellError) {
				throw err;
			}
		}
		const id = link.device.id;

		restoring.set(id, { ...said, timer: setTimeout(() => {
			restoring.delete(id);
			const now = links().find((other) => other.device.id === id);

			if (now) {
				say(now, "The Cato has not restarted. Try again.", true);
			}
		}, BACK_MS) });
	}

	async function restore(link, card, backup) {
		const { at } = backup;

		say(link, "Comparing…");
		const what = await withProof(link, "compare", { at });

		say(link, "");
		if (what.newer) {
			throw new Error(`Upgrade the Cato first: this backup is from firmware ${what.newer}.`);
		}
		const changes = changesText(what);

		if (!changes.length) {
			say(link, "This Cato is already as it was in this backup.");
			return;
		}
		if (!await ask([`Restore ${link.name || "this Cato"} as it was on ${when(at)}?`, ...changes,
			"The Cato restarts, and its devices disconnect for up to a minute. You can undo it afterwards."].join("\n\n"),
		{ action: "Restore" })) {
			return;
		}
		say(link, "Sending the backup to the Cato…");
		const { answer } = await withProof(link, "restore", { at });
		const bytes = atob(answer);

		for (let from = 0; from < bytes.length; from += PIECE) {
			await run(link, `backup put ${from} ${btoa(bytes.slice(from, from + PIECE))}`);
		}
		await restartWith(link, "backup restore", { undo: false, at });
		say(link, "Restoring: the Cato is restarting…");
	}

	async function undo(link) {
		if (await ask(`Undo the last restore of ${link.name || "this Cato"}?\n\nEverything goes back to how it was just before the restore. Changes made since then are lost. The Cato restarts, and its devices disconnect for up to a minute. This cannot be undone.`,
			{ action: "Undo the restore" })) {
			await restartWith(link, "backup undo", { undo: true });
			say(link, "Undoing: the Cato is restarting…");
		}
	}

	/** A Cato is back that was restoring: did it work? */
	async function checkRestored(link) {
		const id = link.device.id;
		const job = restoring.get(id);

		say(link, "The Cato is back. Checking…");
		try {
			const status = await readStatus(link);

			if (job.undo) {
				say(link, status?.undo ? "It was not undone. Try again." : "Undone: the Cato is as it was before the restore.", Boolean(status?.undo));
			} else {
				const left = changesText(await withProof(link, "compare", { at: job.at }));

				say(link, left.length ? `Not all of it was restored. ${left.join(" ").replace("Settings that go back", "Still different")}` : "Restored.", left.length > 0);
			}
		} catch (err) {
			if (link.closed) {
				return; // gone again: checked when it is back, until the time is up
			}
			say(link, `The Cato is back, but could not be checked: ${err.message}`, true);
		}
		if (restoring.get(id) === job) {
			clearTimeout(job.timer);
			restoring.delete(id);
		}
		cardOf(link).backups = null; // those before a factory reset may be its own now
		render();
		show();
		later(link, CHANGED_MS);
	}

	ui.undo.addEventListener("click", () => act(undo));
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
		if (await ask(`Delete all online backups of ${link.name || "this Cato"}?\n\nThey cannot be brought back. The Cato itself keeps its settings. Online backup is turned off.`,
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

	account.onChange((user) => {
		for (const task of waiting) {
			if (!task(user)) {
				waiting.delete(task);
			}
		}
		render();
		// Noted with the backups there are: after a factory reset, it is what gives access to them.
		for (const link of user && enabled() ? links() : []) {
			later(link, LINKED_MS);
		}
	});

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
		confirmReset,
		/** A Cato has connected, or is shown now. */
		linked(link) {
			if (!link.remote && restoring.has(link.device.id)) {
				// Once a link: shown and hidden again meanwhile, it is the same one.
				if (!cardOf(link).checking) {
					cardOf(link).checking = true;
					setTimeout(() => checkRestored(link), SETTLE_MS);
				}
			} else if (!link.remote) {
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
