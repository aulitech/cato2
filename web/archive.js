// SPDX-License-Identifier: MIT
//
// The Archive tab: online backups of the Catos (docs/archive.md): whether a Cato
// is backed up, Back up now, restoring one, who can find it, and deleting what is
// kept. Finding other Catos, with or without one connected, is archivefind.js.
// The tab, and with it all of this, is there only where
// the site keeps backups, which it says when the page opens (setOffered()); what
// it said last counts until then, and while it cannot be reached.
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
// The TV buttons are in files, which the Cato's message has no room for: this page
// sends them beside it (tvstore.js: forBackup()). It has them only of the Cato shown,
// or of one it has shown before, if they are still the same. Of any other the site
// keeps those of the last backup, until that Cato is shown.
//
// Restoring: the site says what a backup would change (compare), the user agrees,
// and the site gives it as an answer to the Cato's message, which only that
// Cato can open. It goes over in pieces ("backup put"); "backup restore" checks
// all of it and restarts the Cato, which applies it before Bluetooth starts. The TV
// buttons are put in place right before that, and back if the Cato refuses the rest.
// Once the Cato is back, the site compares again: that is what says it worked.
//
// A factory reset gives the Cato a new secret, and so ends access to its backups
// for anyone who is not signed in with an account noted in them. So the
// question before a reset (confirmReset()) says so, and offers to sign in, and to
// back up first or to delete them; and an account that signs in is noted at once.
//
// A backup can also go onto another Cato, a replacement, for someone signed in
// whose account is noted with it (archivefind.js). The original is then marked as
// replaced on the site, and the tab says so when it is next connected: both would
// answer the same devices.
//
// Someone who can find a Cato can also delete its backups without it, for 30 days
// until they are gone for good. The tab says that too when the Cato is connected, with
// a button to bring them back. A Cato that is backed up by itself goes on being so:
// the site says at each connection whether its last backup is the Cato as it is.
//
// Races: one look at a Cato at a time, and one more if it changes meanwhile;
// a command goes only to the Cato it is for (the page may show another by its
// turn); an answer is shown only if its Cato still is; a backup begun before
// a deletion is refused by the site, which knows when each number was given;
// no backup is made by itself from when a restore is asked for until it has been
// checked; a message made for anything else meanwhile makes the Cato refuse the
// answer, with nothing changed; the TV buttons cannot be changed from here meanwhile.

import { CHANGED } from "./links.js";
import { Cancelled, isMissing, ShellError } from "./shell.js";
import { NO_STOP, Stop } from "./stop.js";
import { waitFor } from "./waiting.js";
import { ask } from "./dialog.js";
import { initFind } from "./archivefind.js";
import { dateOf, iconButton, lineOf, lineWith, personLine, personName, post, stamp, when, whoIs } from "./archiveparts.js";

const $ = (id) => document.getElementById(id);
const OFFERED_KEY = "cato-archive-offered"; // "yes" if the site last said that it keeps backups
const STORE_KEY = "cato-archive"; // the last backup made from here, by the browser's id for the Cato: { mark, who, tv }
const LINKED_MS = 5000; // after a Cato connects: what the page shows is read first
const CHANGED_MS = 30000; // after the last change
const CHECK_MS = 10 * 60 * 1000; // for changes the Cato does not report
const SEAL_MS = 20000; // for the Cato to make its message, and for all of it to come over a busy link
const RESTORE_MS = 10000; // for the Cato to take a backup that is put back: a short answer
const SAID_MS = 400; // a wait longer than this is said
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
	["app/bond/", "names of paired devices"],
	["app/info/", "what paired devices say of themselves"], ["app/repeat/", "how fast the TV remote repeats"], ["blink/", "the light"], ["hid/", "pointer and connection settings"],
	["tap/", "taps"], ["gesture/", "gestures and movement"], ["pad/", "the game controller"], ["profile/", "profiles"],
	["imu/", "the motion sensor"], ["mic/", "the microphone"], ["tv/", "the TV and its brand"], ["", "other settings"],
];
const kindOf = (name) => KINDS.find(([start]) => name.startsWith(start))[1];
const listed = (texts) => new Intl.ListFormat("en", { type: "conjunction" }).format(texts);

/** Whether what a restore changes (compare() on the site) has a device's pairing among it, in one of these ways. */
const pairingChanged = (changes, ...ways) => changes.some(({ name, how }) => name.startsWith("bt/keys/") && ways.includes(how));

/** What a comparison (compare() on the site) comes to, as sentences: none if nothing that matters differs. another: with another Cato's backup. */
export function changesText({ changes, names, devices, tv = false }, another = false) {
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
		text.push(`${another ? "Paired with" : "Paired again"}: ${who(devices.back)}.`);
	}
	if (devices.gone.length) {
		text.push(`No longer paired: ${who(devices.gone)}. To use one again, forget the Cato on it and pair it.`);
	}
	if (pairingChanged(changes, "changed")) {
		text.push("The pairing of a device goes back to an earlier one.");
	}
	const kinds = [...new Set(changes.map(({ name }) => kindOf(name)).filter(Boolean)), ...(tv ? ["the TV's app buttons"] : [])];

	if (kinds.length) {
		text.push(`Settings that ${another ? "change" : "go back"}: ${listed(kinds)}.`);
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

/** Whether the site said last that it keeps backups: what the page goes by until it says so again. */
export function wasOffered() {
	try {
		return localStorage.getItem(OFFERED_KEY) === "yes";
	} catch {
		return false;
	}
}

function load() {
	try {
		return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
	} catch {
		return {};
	}
}

/** The browser has another id for a Cato now (from, to): what is remembered of its last backup goes with it. */
export function moveBackupMark(from, to) {
	const { [from]: mark, ...all } = load();

	if (!mark) {
		return;
	}
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify({ [to]: mark, ...all }));
	} catch {
		// it is asked again: the site keeps no backup twice
	}
}

/**
 * @param run      (link, command, options) => Promise<lines>, on that Cato and no other
 * @param shown    () => the link of the Cato shown, or null
 * @param links    () => the links of all connected Catos
 * @param busy     () => the links are in use (an upgrade, a file)
 * @param account  the page's sign-in (account.js)
 * @param tvButtons  the TV buttons on the Catos (tvstore.js)
 * @param onOffered  (on) => whether the site keeps backups, and so whether the tab shows
 */
export function initArchive({ run, shown, links, busy, account, tvButtons, onOffered }) {
	const ui = {
		state: $("archive-state"), offer: $("archive-offer"), on: $("archive-on"), notNow: $("archive-not-now"),
		tools: $("archive-tools"), toggle: $("archive-toggle"), now: $("archive-now"), erase: $("archive-erase"),
		look: $("archive-look"), undo: $("archive-undo"), restoreNote: $("archive-restore-note"),
		template: $("archive-template"), list: $("archive-list"), message: $("archive-message"), signIn: $("archive-sign-in"),
		people: $("archive-people"), peoplePart: $("archive-people-part"), peopleTemplate: $("archive-people-template"), peopleNote: $("archive-people-note"),
		retired: $("archive-retired"), retiredText: $("archive-retired-text"), keep: $("archive-keep"), reset: $("archive-reset"),
		gone: $("archive-gone"), goneText: $("archive-gone-text"), back: $("archive-back"), drop: $("archive-drop"),
	};
	const cards = new WeakMap(); // link -> what is known of its Cato's backups
	const restoring = new Map(); // the browser's id for a Cato -> { undo, at, timer }: until it is back, and checked
	let shownList = null; // what the list was last made from
	let shownPeople = null; // and the one of who can find the Cato
	let available = false;
	let acting = null; // the link of the Cato a button here is at work on
	let work = null; // that work, or the last there was: a promise
	let stop = NO_STOP; // its Cancel

	const waiting = new Set(); // asked at each sign-in or sign-out; false: no longer needed

	let offered = wasOffered(); // the site keeps backups
	const inView = () => !document.hidden && Boolean(ui.state.offsetParent);

	function cardOf(link) {
		if (!cards.has(link)) {
			cards.set(link, { status: null, missing: false, backups: null, unkept: false, timer: null, running: null, again: false, listing: false, failed: false,
				saveError: null, note: "", error: false });
		}
		return cards.get(link);
	}

	/** Whether the site has what the Cato holds now, and, signed in, whether the account is noted with it. tv: its TV buttons, undefined if not known here. */
	function isKept(link, mark, tv) {
		const was = load()[link.device.id];
		const user = whoIs(account.get());

		// Before web app 0.33.3, the mark alone.
		return Boolean(was) && (was.mark ?? was) === mark && (!user || was.who === user) && (tv === undefined || was.tv === (tv?.crc ?? null));
	}

	/** Remembered of a Cato's last backup from here; null forgets it. */
	function remember(link, mark, who = null, tv = undefined) {
		const all = load(); // as it is now: another tab of MyCato may have written

		if (mark) {
			all[link.device.id] = { mark, who, tv: tv === undefined ? all[link.device.id]?.tv : tv?.crc ?? null };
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
		const ready = isReady(link);

		ui.state.textContent = !link ? (restoring.size ? "The Cato is restarting." : links().length ? "Choose a Cato at the top to see its backups." : "No Cato is connected.") : !card ? ""
			: card.missing ? NEEDS : !status ? "Asking the Cato…"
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
		ui.keep.disabled = ui.reset.disabled = ui.back.disabled = ui.drop.disabled = !ready;
		ui.retired.hidden = !status || !card.retired;
		ui.retiredText.textContent = card?.retired ? `A backup of this Cato was put on another one on ${when(card.retired)}. Used near the same devices, they take connections from each other. If the other one replaces this one, reset this one to factory defaults.` : "";
		ui.gone.hidden = !status || !card.gone;
		ui.goneText.textContent = card?.gone ? `This Cato's online backups were deleted on ${when(card.gone.at)} by ${card.gone.you ? "you" : personName(card.gone.by)}, without the Cato. They can be brought back until ${dateOf(card.gone.until)}.` : "";
		ui.message.hidden = !card;
		ui.message.textContent = card?.note || "";
		ui.message.classList.toggle("error", Boolean(card?.error));
		renderList(status, card?.backups, ready);
		renderPeople(status && card.backups?.length ? card.people : null, ready);
		finder.render();
		const signIn = !account.get() && (Boolean(status) || !link);
		const why = link ? "You are not signed in. After a factory reset, or if this Cato is lost or broken, only someone who was signed in when it was backed up can restore it. Signed in, you can also find other Catos' backups."
			: "To find the Catos that were backed up while you were signed in, sign in.";

		// Which sign-ins there are is known a moment after the page opens.
		if (signIn && ui.signIn.dataset.made !== `${account.offered()} ${why}`) {
			ui.signIn.dataset.made = `${account.offered()} ${why}`;
			ui.signIn.replaceChildren(signInNode(why));
		}
		ui.signIn.hidden = !signIn;
		$("tab-archive")?.classList.toggle("flagged",
			Boolean(offered && status && (status.choice === "" || card.retired || (card.gone && !card.gone.you))));
	}

	/** Whether a button can be pressed for a Cato now. */
	const isReady = (link) => available && Boolean(link && !link.remote && cardOf(link).status) && !acting && !restoring.has(link.device.id);

	/** What the site said is kept of a Cato: also who can find it, what the site calls it, whether it was replaced, and what can be brought back. to: the account that asked. */
	function told(card, { backups, people = [], of = null, retired = null, gone = null, to = null }) {
		Object.assign(card, { backups, people, of, retired, gone, to });
	}

	/** Whether the account signed in now can find the Cato without it, and so restore it after a factory reset. */
	const isNoted = ({ people, to }) => Boolean(to) && to === whoIs(account.get()) && people.some(({ you }) => you);

	/** Who can find the Cato without having it: null where that is not known. Made again only when it differs. */
	function renderPeople(people, ready) {
		const is = JSON.stringify(people);

		ui.peoplePart.hidden = !people;
		if (is !== shownPeople) {
			shownPeople = is;
			ui.people.hidden = ui.peopleTemplate.hidden = !people?.length;
			ui.people.replaceChildren(...(people || []).map((person) => lineWith(personLine(person), null,
				iconButton("takeOff", "Take off…", `Take ${person.you ? "yourself" : personName(person)} off those who can find this Cato…`,
					() => act((link) => takeOff(link, person)), "at-end"))));
			ui.peopleNote.textContent = !people?.length ? "Nobody. If this Cato is lost or broken, nobody can restore it."
				: people.length === 1 && people[0].you ? "Only you. A helper who connects to this Cato once, signed in, could restore it too." : "";
		}
		for (const button of ui.people.querySelectorAll("button")) {
			button.disabled = !ready;
		}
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
			ui.list.replaceChildren(...(status && backups || []).map((backup) => lineWith(lineOf(backup),
				canRestore && iconButton("restore", "Restore this backup…", `Restore the backup of ${stamp(backup.at)}…`,
					() => act((link, its) => restore(link, its, backup))),
				iconButton("delete", "Delete this backup…", `Delete the backup of ${stamp(backup.at)}…`,
					() => act((link, its) => remove(link, its, backup)), "danger at-end"))));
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

	/** The Cato's message, whole. Once more if it is not: firmware before 0.33.1 loses the end of it while its link is busy. */
	async function sealed(link, command, its) {
		for (let left = 1; ; left--) {
			try {
				return parseSealed(await its.race(run(link, command, { timeout: SEAL_MS })));
			} catch (err) {
				if (err instanceof Cancelled || err instanceof ShellError || link.closed) {
					throw err;
				}
				if (!left) {
					throw new Error("The Cato's backup did not arrive whole. With firmware before 0.33.1, a busy connection can cut it short");
				}
			}
		}
	}

	/** One request that needs the Cato's proof. Signed in, it is about backups from before a factory reset too. */
	async function withProof(link, action, more = {}, user = undefined) {
		const its = acting === link ? stop : NO_STOP; // not of what is done by itself
		const signedIn = user === undefined ? await its.race(account.fresh().catch(() => account.get())) : user;
		const { number, site } = await post({ action: "number" }, its);
		const message = await sealed(link, `backup seal ${site} ${number}`, its);

		return { ...await post({ action, number, message, ...more, ...(signedIn && { account: signedIn.token }) }, its), to: whoIs(signedIn) };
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

	/** Backs a Cato up. tv: its TV buttons, if they were read just now. */
	async function save(link, tv = undefined) {
		const card = cardOf(link);
		const user = await account.fresh().catch(() => account.get());
		const its = tv ?? await tvButtons.forBackup(link);
		const result = await withProof(link, "save", { tv: its }, user);

		told(card, result);
		card.unkept = false;
		remember(link, result.mark, whoIs(user), its);
		return result;
	}

	const free = (link) => offered && !link.closed && !link.remote && !busy() && !restoring.has(link.device.id);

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
		const may = () => card.status?.choice === "on" && acting !== link && free(link);
		const saveIfDue = async () => {
			const tv = may() ? await tvButtons.forBackup(link) : undefined;

			if (may() && (card.unkept || !isKept(link, card.status.mark, tv))) {
				await save(link, tv);
				if (card.note === card.saveError) {
					say(link, ""); // it works now; what else is said, such as "Restored.", stays
				}
			}
		};

		card.running = (async () => {
			try {
				await readStatus(link);
				await saveIfDue();
				if (await list(link, true)) { // once a link: it may have been replaced by another Cato meanwhile
					await saveIfDue(); // or its backups deleted, from elsewhere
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

	/**
	 * The backups of a Cato that is backed up, when the tab shows: read once a link,
	 * then as they change from here. True: its last backup is not the Cato as it is.
	 */
	async function list(link, quiet = false) {
		const card = cardOf(link);

		if (!free(link) || card.status?.choice !== "on" || card.backups || card.listing || card.failed || acting) {
			return false;
		}
		card.listing = true;
		try {
			const result = await withProof(link, "list", { tv: await tvButtons.markOn(link) });

			if (!card.backups) { // not over what a backup made meanwhile said
				told(card, result);
				card.unkept = !result.kept;
				return card.unkept;
			}
		} catch (err) {
			card.failed = true; // until the tab is next shown
			if (!quiet) {
				say(link, err.message, true);
			}
		} finally {
			card.listing = false;
			render();
		}
		return false;
	}

	/** Something else is kept of a Cato now, done without it: if it is connected here too, its tab says so. */
	function lookAgain(of) {
		for (const link of links().filter((one) => cards.get(one)?.of === of)) {
			cardOf(link).backups = null;
			later(link, 0);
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
			if (await list(link)) {
				later(link, 0);
			}
		} catch {
			// Shown as not known: asked again when the tab is next shown.
		}
	}

	/** Does something with a Cato's backups: nothing else is done with any meanwhile, nor is one made by itself. */
	function workOn(link, task, its = NO_STOP) {
		acting = link;
		stop = its;
		render();
		work = (async () => {
			try {
				// A backup being made by itself ends first.
				await stop.race(cardOf(link).running ?? Promise.resolve());
				return await task(link, cardOf(link));
			} finally {
				if (stop.given) {
					cardOf(link).backups = null; // what was sent may have been done: read again
				}
				acting = null;
				stop = NO_STOP;
				render();
			}
		})();
		return work;
	}

	/** A button: one at a time, on the Cato shown as it was pressed. */
	async function act(task) {
		const link = shown();

		if (!link || link.remote || acting) {
			return;
		}
		say(link, "");
		const its = new Stop();

		try {
			// The Cato and the site are waited for: Cancel is as for the short waits (waiting.js),
			// until the Cato is to restart with what was sent (restartAs()).
			await waitFor((wait) => {
				its.can = (may) => {
					its.may = may;
					if (!may) {
						wait.over?.();
					}
				};
				return workOn(link, task, its);
			}, { card: "archive", text: "Waiting for the online backups…", cancel: () => its.cancel() });
		} catch (err) {
			if (!(err instanceof Cancelled)) {
				say(link, err.message, true);
				return;
			}
			await sayCancelled(link);
		}
	}

	/** After Cancel: what was sent may have been done, so the tab says so, and shows how it is. */
	async function sayCancelled(link) {
		say(link, "Cancelling…");
		await work.catch(() => {}); // what was under way ends first
		cardOf(link).failed = false;
		say(link, "Cancelled. What was already sent may have been done: this shows how it is now.");
		await list(link, true);
	}

	async function choose(link, choice) {
		await run(link, `backup ${choice}`);
		await readStatus(link);
	}

	async function turnOn(link) {
		await choose(link, "on");
		say(link, "Backing up…");
		try {
			await save(link);
		} catch (err) {
			if (err instanceof Cancelled) {
				await choose(link, "off"); // it would be backed up by itself all the same
			}
			throw err;
		}
		say(link, "Backed up.");
	}

	async function erase(link, card) {
		// Off first: left on, it would be back at its next change.
		if (card.status?.choice === "on") {
			await choose(link, "off");
		}
		told(card, await withProof(link, "erase"));
		remember(link, null);
		say(link, "The online backups are deleted.");
		finder.refresh();
	}

	async function remove(link, card, backup) {
		if (await ask(`Delete the backup of ${when(backup.at)}?\n\nIt cannot be brought back. The Cato keeps its settings, and the other backups stay.`,
			{ action: "Delete", danger: true })) {
			told(card, await withProof(link, "delete", { at: backup.at }));
			say(link, "The backup is deleted.");
			finder.refresh();
		}
	}

	/** Takes someone off those who can find a Cato without having it: with the Cato, anyone may be. */
	async function takeOff(link, person) {
		const [who, they, them] = person.you ? ["yourself", "you", "you"] : [personName(person), "they", "them"];

		if (await ask(`Take ${who} off those who can find this Cato?\n\nWithout the Cato, ${they} can then no longer see its backups, put them on another one, or delete them. A backup made while ${they} are signed in and connected to it adds ${them} again.`,
			{ action: "Take off", danger: true })) {
			told(cardOf(link), await withProof(link, "remove", { who: person.who }));
			say(link, `${person.you ? "You are" : `${personName(person)} is`} taken off.`);
			finder.refresh();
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
	 * What can become of a Cato's online backups at its reset, to choose from. Null:
	 * nothing is, as there are none, or nobody could reach them afterwards.
	 */
	function resetChoices(status, card, user) {
		const known = card.backups !== null;
		const some = known ? card.backups.length > 0 : status.choice !== "";
		const last = card.backups?.find(({ before }) => !before);
		const backUp = user && { value: "backup", label: "Back it up now", action: "Back up and reset",
			about: `You can then restore it after the reset, signed in as ${user.name || user.login}: connect it again, and press Look for online backups in the Archive tab.` };
		const leave = !some ? { label: "Make no backup", about: "Its settings cannot be brought back then.", action: "Reset without a backup" }
			: { label: "Leave them as they are", action: "Reset", about: !user ? "You are not signed in, so you could not restore them after the reset."
				: last && isNoted(card) ? `After the reset you can still restore the last one, of ${when(last.at)}.`
					: "After the reset you can restore only those made while you were signed in." };
		const remove = some && { value: "delete", label: known ? "Delete them" : "Delete them, if there are any", action: "Delete them and reset",
			about: "If someone else will have this Cato. Nobody can bring them back." };
		const options = [backUp, { value: "leave", ...leave }, remove].filter(Boolean);

		return options.length > 1 ? { title: some ? "Its online backups" : "Online backup", options } : null;
	}

	/**
	 * Asks before the Cato shown is reset, with what is to become of its online
	 * backups, and does that first: one more is made, or all are deleted. True: reset
	 * it now; "wait": and a backup can be restored, until when no device is to be
	 * turned away. forget: what to do on its paired devices, unless it is restored: its
	 * pairings come back with it, and a device that has forgotten the Cato would
	 * not know it.
	 */
	async function confirmReset(message, forget) {
		const link = shown();
		const plain = { action: "Reset", danger: true };
		// The question can be open for long: if the Cato is no longer there, that is said.
		const isHere = async (deleted = "") => {
			if (shown() === link) {
				return true;
			}
			const [why, next] = links().includes(link) ? ["Another Cato is shown now.", "Choose this one at the top"] : ["It has disconnected meanwhile.", "Connect it again"];

			await ask(`The Cato was not reset\n\n${why}${deleted} ${next} to reset it.`, { cancel: "Close", action: null });
			return false;
		};
		const sure = async (text, options = plain) => Boolean(await ask(text, options)) && isHere();
		let status = null;

		if (link && !link.remote && offered) {
			// What is being done with its backups ends first: what is asked depends on it.
			const reading = (async () => {
				await work?.catch(() => {});
				await cardOf(link).running;
				if (!cardOf(link).backups) {
					await look(link); // just connected: also whether it was replaced
				}
				return { status: await readStatus(link).catch(() => null) };
			})();
			const read = await Promise.race([reading, new Promise((resolve) => setTimeout(resolve, SAID_MS))])
				?? await ask("Looking at its online backups…\n\nMyCato then asks what to do with them. Nothing is reset before that.", { action: null, until: reading });

			if (!read) {
				return false;
			}
			status = read.status;
		}
		if (status && cardOf(link).retired) {
			// Its devices are the other Cato's now: one that forgot it would lose that one.
			return sure(`${message}\n\nIts paired devices work with the Cato that has its backup: leave the Cato in their Bluetooth settings. Its online backups stay.`);
		}
		if (!status) {
			return sure(`${message}\n\n${forget}`);
		}
		const card = cardOf(link);
		let lost;
		let answer;

		do { // again once someone has signed in, as there is more to choose from then
			const user = account.get();

			// In nobody's account, nobody could restore them after the reset, or delete them.
			lost = !user && card.backups?.length > 0 && !card.people.length;
			const choices = lost ? null : resetChoices(status, card, user);
			const why = lost ? "Its online backups are in nobody's account, so nobody could restore them after the reset. They are deleted with it."
				: !user && !choices ? "Online backup is off for this Cato: after the reset, its settings cannot be brought back." : "";

			answer = await ask([message, `${forget}${choices ? " If you will restore a backup, leave it there: the pairings come back too." : ""}`, why].filter(Boolean).join("\n\n"), {
				...plain, choices, action: lost ? "Delete them and reset" : "Reset without a backup",
				...(!user && { until: signedInNow(), nodes: [signInNode(!account.offered().length ? "Signing in is not set up on this copy of MyCato."
					: choices || lost ? "Sign in first to keep them within reach: you can then back it up under your account before the reset."
						: "To be able to restore them, sign in first: you can then back it up before the reset.")] }),
			});
		} while (answer === "signed in");
		if (answer === true && lost) {
			answer = "delete";
		}
		if (answer !== "backup" && answer !== "delete") {
			const waits = answer === "leave" && Boolean(card.backups?.some(({ before }) => !before)) && isNoted(card);

			return Boolean(answer) && await isHere() && (waits ? "wait" : true);
		}
		const deletes = answer === "delete";
		const its = new Stop();
		const doing = workOn(link, async () => {
			await (deletes ? erase(link, card) : save(link));
			if (!deletes && !isNoted(card)) {
				throw new Error("You are no longer signed in, so you could not restore it. Sign in again.");
			}
			return "done";
		}, its).catch((err) => err);
		const done = await ask(deletes ? "Deleting its online backups…\n\nThe Cato is reset once they are deleted. Cancel, and it is not reset."
			: "Backing up…\n\nThe Cato is reset once its backup is made. Cancel, and it is not reset.", { action: null, until: doing });

		if (!done) {
			its.cancel();
			sayCancelled(link).catch(() => {}); // on the tab: the reset's window is closed
			return false;
		}
		if (done instanceof Error) {
			if (deletes) {
				say(link, `The online backups could not be deleted: ${done.message}`, true);
			}
			return sure(deletes ? `Its online backups could not be deleted. Reset the Cato all the same?\n\n${done.message}\n\nAfter the reset, only someone who was signed in when they were made can delete them.`
				: `The backup could not be made. Reset the Cato all the same?\n\n${done.message}`,
			{ action: deletes ? "Reset without deleting them" : "Reset without a backup", danger: true });
		}
		return done === "done" && await isHere(deletes ? " Its online backups are deleted." : "") && (deletes ? true : "wait");
	}

	// ------------------------------------------------------------ restoring ---

	/** A command after which the Cato restarts: resolves once it said so, or is gone. */
	async function restartWith(link, command, said) {
		try {
			await run(link, command, { timeout: RESTORE_MS });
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
				said.tv.rollback();
			}
		}, BACK_MS) });
	}

	/**
	 * Restarts the Cato with other settings, and the TV buttons that go with them: both,
	 * or neither. swap() gets those ready (putBack() or undoPut() of tvstore.js), and
	 * send() the settings.
	 */
	async function restartAs(link, command, said, swap, send = async () => {}) {
		let tv = null;

		try {
			tv = await swap();
			await send();
			stop.check();
			stop.can(false);
			await tv.commit();
			await restartWith(link, command, { ...said, tv });
		} catch (err) {
			await tv?.rollback();
			// Files go only to the Cato shown.
			throw link.closed || shown() === link ? err
				: new Error("Another Cato was shown, so nothing was changed on this one. Try again, and keep it shown until it restarts.");
		}
	}

	/** of: the other Cato the backup is of, as the site calls it; undefined for this one's own. */
	async function restore(link, card, backup, of = undefined) {
		const { at } = backup;
		const its = backup.name ? `“${backup.name}”` : "the other Cato";

		say(link, "Comparing…");
		const what = await withProof(link, "compare", { at, of, tv: await tvButtons.markOn(link) });

		say(link, "");
		if (what.own) {
			of = undefined; // found, but it is this very Cato's
		}
		if (what.newer) {
			throw new Error(`Upgrade the Cato first: this backup is from firmware ${what.newer}.`);
		}
		const changes = changesText(what, Boolean(of));

		if (!changes.length) {
			say(link, "This Cato is already as it was in this backup.");
			return;
		}
		const both = "both answer the same devices, and take connections from each other";
		const replaces = of && `This Cato then takes the place of ${its}, with its pairings. Switch ${its} off first, and reset it to factory defaults before it is used again: until then, ${both}.`;
		const replaced = what.retired && (of ? `A backup of ${its} was already put on another Cato, on ${when(what.retired)}. Use only one of them.`
			: `A backup of this Cato was put on another one on ${when(what.retired)}. Reset that one first: otherwise ${both}.`);

		if (!await ask([of ? `Put the backup of ${its} from ${when(at)} on this Cato, ${link.name || "which has no name"}?`
			: `Restore ${link.name || "this Cato"} as it was on ${when(at)}?`, replaces, replaced, ...changes,
		"The Cato restarts, and its devices disconnect for up to a minute. You can undo it afterwards."].filter(Boolean).join("\n\n"),
		{ action: of ? "Restore onto this Cato" : "Restore" })) {
			return;
		}
		say(link, "Sending the backup to the Cato…");
		const { mark } = await readStatus(link);
		const { answer, tv } = await withProof(link, "restore", { at, of });
		const bytes = atob(answer);

		await restartAs(link, "backup restore", { undo: false, at, of, its, paired: pairingChanged(what.changes, "added", "changed") }, () => tvButtons.putBack(link, tv, `${at} ${mark}`), async () => {
			for (let from = 0; from < bytes.length; from += PIECE) {
				stop.check();
				await run(link, `backup put ${from} ${btoa(bytes.slice(from, from + PIECE))}`);
			}
		});
		say(link, "Restoring: the Cato is restarting…");
	}

	async function undo(link) {
		if (await ask(`Undo the last restore of ${link.name || "this Cato"}?\n\nEverything goes back to how it was just before the restore. Changes made since then are lost. The Cato restarts, and its devices disconnect for up to a minute. This cannot be undone.`,
			{ action: "Undo the restore", danger: true })) {
			await restartAs(link, "backup undo", { undo: true }, () => tvButtons.undoPut(link));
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
				if (!status?.undo) {
					await tvButtons.undone(link);
				}
				say(link, status?.undo ? "It was not undone. Try again." : "Undone: the Cato is as it was before the restore.", Boolean(status?.undo));
			} else {
				const left = changesText(await withProof(link, "compare", { at: job.at, of: job.of, tv: await tvButtons.markOn(link) }));

				// A device that was turned away while its pairing was gone may have stopped trying: a Mac does, at once.
				const next = job.of ? ` This Cato has taken the place of ${job.its}: reset that one to factory defaults before it is used again.`
					: job.paired ? " If a device doesn't connect again by itself, choose the Cato in its Bluetooth settings." : "";

				say(link, left.length ? `Not all of it was restored. ${left.join(" ").replace("Settings that go back", "Still different")}` : `Restored.${next}`, left.length > 0);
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
		finder.refresh(); // one of those may be replaced now
		if (job.of) {
			lookAgain(job.of); // the one replaced: both answer the same devices now
		}
	}

	const finder = initFind({
		account,
		target() {
			const link = shown();
			const card = link && !link.remote ? cardOf(link) : null;

			return { name: link?.name || "the Cato connected",
				can: !card ? null : card.missing || card.status?.undo === null ? "old" : isReady(link) ? "yes" : "wait" };
		},
		connected() {
			const called = (link) => (link && cards.get(link)?.of) || null;

			return { any: links().length > 0, shown: called(shown()), all: new Set(links().map(called).filter(Boolean)) };
		},
		restore: (backup, of) => act((link, card) => restore(link, card, backup, of)),
		onChanged: lookAgain,
	});

	ui.undo.addEventListener("click", () => act(undo));
	ui.keep.addEventListener("click", () => act(async (link, card) => {
		told(card, await withProof(link, "keep"));
		say(link, "MyCato no longer says so. Undo the restore on the other Cato, or reset that one.");
		finder.refresh();
	}));
	ui.back.addEventListener("click", () => act(async (link, card) => {
		told(card, await withProof(link, "back"));
		say(link, "The deleted backups are back.");
		finder.refresh();
	}));
	ui.drop.addEventListener("click", () => act(async (link, card) => {
		if (await ask("Delete them for good now?\n\nNobody can bring them back then. Backups made since stay, and the Cato keeps its settings.", { action: "Delete for good", danger: true })) {
			told(card, await withProof(link, "drop"));
			say(link, "They are deleted for good.");
			finder.refresh();
		}
	}));
	// The question is the General tab's (confirmReset()).
	ui.reset.addEventListener("click", () => $("factory-reset").click());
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
			{ action: "Turn off", alternative: "Turn off and delete them", alternativeDanger: true });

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
		told(card, await withProof(link, "list"));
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
		for (const link of user && offered ? links() : []) {
			later(link, LINKED_MS);
		}
	});

	window.addEventListener("tab-shown", shownAgain);
	document.addEventListener("visibilitychange", shownAgain);
	/** The site says whether it keeps backups. */
	function setOffered(on) {
		if (on === offered) {
			return;
		}
		offered = on;
		try {
			if (on) {
				localStorage.setItem(OFFERED_KEY, "yes");
			} else {
				localStorage.removeItem(OFFERED_KEY);
			}
		} catch {
			// asked again when the page next opens
		}
		onOffered(on);
		render();
		for (const link of on ? links() : []) {
			later(link, LINKED_MS);
		}
	}

	setInterval(() => {
		for (const link of links()) {
			look(link);
		}
	}, CHECK_MS);

	return {
		confirmReset,
		setOffered,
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
		/** Its TV buttons were changed from here: of files, a Cato says nothing. */
		tvChanged(link) {
			later(link, CHANGED_MS);
		},
		setAvailable(connected, isBusy) {
			available = connected && !isBusy;
			render();
			show();
		},
	};
}
