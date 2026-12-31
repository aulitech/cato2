// SPDX-License-Identifier: MIT
//
// The Archive tab's Find: the Catos that the account signed in is noted for on the
// site (docs/archive.md), with or without one connected: their backups, who else
// can find them, deleting them, and putting one on the Cato shown.
//
// The site gives the names in all of these backups at once, and they are searched
// here: what is typed is not sent. Nothing is asked before Find is opened: the
// names are other people's, and someone may be looking on.
//
// With only a sign-in, a deletion can be undone for 30 days, by anyone who could find
// that Cato, and an account takes off only itself. More takes the Cato (archive.js).
//
// Races: one request at a time; an answer counts only for the account it was made
// for; the site refuses what has gone meanwhile, and the list is then read again.

import { backTo, nowAt } from "./back.js";
import { ask } from "./dialog.js";
import { Cancelled } from "./shell.js";
import { NO_STOP, Stop } from "./stop.js";
import { waitFor } from "./waiting.js";
import { dateOf, day, field, iconButton, lineOf, lineWith, personLine, post, stamp, whoIs } from "./archiveparts.js";

const $ = (id) => document.getElementById(id);
const STEP = "archive:one"; // one Cato's backups opened from the list: a step the browser's Back goes back from (back.js)
const fold = (text) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase(); // "jose" finds José

/** The newest of these backups with every word looked for in its names, or null. */
export function matching(backups, search) {
	const words = fold(search).split(/\s+/).filter(Boolean);

	return backups.find(({ name, user, helper }) => {
		const names = fold([name, user, helper].join(" "));

		return words.every((word) => names.includes(word));
	}) ?? null;
}

/** A Cato as a line: its names, its last backup and firmware (the template above the list, index.html), and what else there is to say. */
const catoLine = ({ name, user, helper, at, firmware }, notes) => [field(name, "no name"), field(user, "no wearer"),
	field(helper, "no helper"), stamp(at), firmware, ...notes].join(", ");
const called = ({ backups }) => (backups[0].name ? `“${backups[0].name}”` : "the Cato with no name");

/**
 * @param account    the page's sign-in (account.js)
 * @param target     () => { name: of the Cato shown, can: whether it can take a backup:
 *                   "yes", "wait" (something else is under way), "old" (its firmware cannot), or null (none is shown) }
 * @param connected  () => { any: whether one is, shown, all }: what the site calls the Cato shown, or null, and all those connected (a Set)
 * @param restore    (backup, of) puts a backup of the Cato that the site calls of on the Cato shown
 * @param onChanged  (of) something else is now kept of that Cato
 */
export function initFind({ account, target, connected, restore, onChanged }) {
	const ui = {
		part: $("archive-find"), start: $("archive-find-start"), open: $("archive-find-open"), about: $("archive-find-about"),
		box: $("archive-find-box"), title: $("archive-find-title"), row: $("archive-find-row"), search: $("archive-search"),
		count: $("archive-find-count"), template: $("archive-find-template"), list: $("archive-find-list"),
		note: $("archive-find-note"), people: $("archive-find-people"), peoplePart: $("archive-find-people-part"),
		peopleNote: $("archive-find-people-note"), message: $("archive-find-message"),
		close: $("archive-find-close"), back: $("archive-find-back"), remove: $("archive-find-delete"),
	};
	let found = null; // what the site said last, and to whom: { catos, deleted, more, who }
	let opened = null; // one of those catos, as the site calls it
	let last = null; // the last one opened, for the browser's Forward
	let busy = false;
	let stop = NO_STOP; // Cancel, of the button at work
	let made = null; // what the lists were last made from

	function say(text, error = false) {
		ui.message.textContent = text;
		ui.message.classList.toggle("error", error);
	}

	function shut() {
		found = opened = null;
		ui.search.value = "";
		say("");
	}

	const theOne = () => found?.catos.find(({ of }) => of === opened) ?? null;

	/** The lines of the list: { text, of, backup, onto: the Cato it can be put on, cato: to be opened, deleted: to be brought back }. */
	function linesOf(one, target, { shown, all }) {
		if (one) {
			return one.backups.map((backup) => ({ text: lineOf(backup), of: one.of, backup, onto: one.of !== shown && target }));
		}
		const matched = (catos) => catos.map((cato) => ({ cato, backup: matching(cato.backups, ui.search.value) })).filter(({ backup }) => backup);

		return [
			...matched(found.catos).map(({ cato, backup }) => ({
				text: catoLine(backup, [...(cato.of === shown ? ["this Cato"] : all.has(cato.of) ? ["connected"] : []),
					...(cato.retired ? [`replaced ${day(cato.retired)}`] : [])]),
				of: cato.of, backup, cato: called(cato), onto: cato.of !== shown && target,
			})),
			...matched(found.deleted).map(({ cato, backup }) =>
				({ text: catoLine(backup, [`deleted, gone for good ${day(cato.until)}`]), of: cato.of, deleted: called(cato) })),
		];
	}

	function lineFor({ text, of, backup, onto, cato, deleted }) {
		if (deleted) {
			return lineWith(text, iconButton("back", "Bring back", `Bring back the backups of ${deleted}`, () => act(() => bringBack(of, deleted))));
		}
		const open = cato && iconButton("open", "Open", `Open ${cato}: its backups, and who can find it`, () => go(of), "at-end");

		if (open) {
			open.dataset.read = ""; // looking changes nothing (roles.js)
		}
		return lineWith(text, onto && iconButton("restore", `Restore onto ${onto}…`,
			`Restore the backup of ${stamp(backup.at)} onto ${onto}…`, () => restore(backup, of), "restores"), open);
	}

	/** Made again only when they differ: a button stays under the pointer. */
	function renderLists(one, lines) {
		const is = JSON.stringify([opened, lines, one?.people, found.catos.length + found.deleted.length]);

		if (is === made) {
			return;
		}
		made = is;
		const indented = lines.some(({ onto, deleted }) => onto || deleted);
		const none = lines.length ? "" : found.catos.length || found.deleted.length ? `None with “${ui.search.value.trim()}” in its names.`
			: "None. A Cato is listed once it was backed up while you were signed in.";

		ui.template.classList.toggle("indented", indented);
		ui.list.classList.toggle("indented", indented); // lines without a button at the start keep its room
		ui.list.classList.toggle("empty", !found.catos.length && !found.deleted.length);
		ui.list.replaceChildren(...(none ? [lineWith(none)] : lines.map(lineFor)));
		ui.list.scrollTop = 0;
		ui.people.replaceChildren(...(one?.people || []).map((person) => lineWith(personLine(person), null,
			person.you && iconButton("takeOff", "Take me off…", `Take yourself off those who can find ${called(one)}…`, () => act(() => leave(one)), "at-end"))));
	}

	/** Opens one of the Catos found, or goes back to them all (null). */
	function go(of) {
		opened = of;
		last = of ?? last;
		say("");
		render();
		ui.title.focus();
		nowAt({}, "user");
	}

	backTo({
		step(what) {
			const of = what === STEP ? last : null;

			if (of === opened || (of !== null && !found?.catos.some((one) => one.of === of))) {
				return false;
			}
			go(of);
			return true;
		},
	});

	function render() {
		const who = whoIs(account.get());

		if (!who || (found && found.who !== who)) {
			shut(); // nobody is signed in now, or someone else
		}
		const { name, can } = target();

		ui.part.hidden = !who;
		ui.start.hidden = Boolean(found);
		ui.box.hidden = !found;
		ui.open.disabled = busy;
		ui.about.textContent = can === null ? "The Catos that were backed up while you were signed in: to see their backups, or delete them."
			: "Another Cato's backups: to put one on this Cato, or delete them.";
		const one = theOne();

		nowAt({ step: one ? STEP : null });
		if (!found) {
			made = null;
			return;
		}
		const here = connected();

		if (!one) {
			opened = null;
		}
		const lines = linesOf(one, (can === "yes" || can === "wait") && name, here);
		const isHere = Boolean(one) && here.all.has(one.of);

		renderLists(one, lines);
		ui.title.textContent = one ? `Backups of ${called(one)}` : "Find a Cato";
		ui.row.hidden = Boolean(one);
		ui.count.textContent = ui.search.value.trim() ? `${lines.length} of ${found.catos.length + found.deleted.length}` : "";
		ui.template.textContent = one ? "Date, Cato, wearer, settings, firmware" : "Cato, wearer, helper, last backup, firmware";
		ui.note.textContent = [
			!lines.length ? "" : can === null ? `To put a backup on a Cato, ${here.any ? "choose that Cato at the top" : "connect that Cato"} first.`
				: can === "old" ? `To put a backup on ${name}, upgrade it to firmware 0.26.0 or later.` : "",
			!isHere ? "" : one.of === here.shown ? "It is the Cato connected: its own backups are above." : "It is connected too: choose it at the top to delete its backups.",
			found.more && !one ? "Only 300 Catos are listed." : "",
		].filter(Boolean).join(" ");
		ui.peoplePart.hidden = !one;
		ui.peopleNote.textContent = one?.people.some(({ you }) => !you) ? "To take someone else off, connect the Cato." : "";
		ui.back.hidden = !one;
		ui.remove.hidden = !one || isHere; // with the Cato there, they are deleted at once, and it is not backed up again
		for (const button of ui.box.querySelectorAll("button")) {
			button.disabled = busy || (button.classList.contains("restores") && can !== "yes");
		}
	}

	// ----------------------------------------------------------- the work ---

	/** Asks the site, which answers with what can be found then. Throws if it was not done. */
	async function request(action, more = {}) {
		const its = stop;
		const user = await its.race(account.fresh().catch(() => account.get()));

		if (!user) {
			throw new Error("Sign in again."); // signed out meanwhile
		}
		try {
			const answer = await post({ action, ...more, account: user.token }, its);

			if (whoIs(account.get()) !== whoIs(user)) {
				throw new Error("The sign-in has changed meanwhile."); // the answer is not for this one
			}
			found = { ...answer, who: whoIs(user) };
		} catch (err) {
			if (err.status === 401) {
				account.expired(); // the tab then offers to sign in
			}
			throw err;
		}
	}

	/** A button: one at a time. */
	async function act(task) {
		if (busy) {
			return;
		}
		busy = true;
		say("");
		render();
		const its = new Stop();
		let work = null;

		stop = its;
		try {
			await waitFor(() => (work = task()), { card: "archive", text: "Waiting for the online backups…", cancel: () => its.cancel() });
		} catch (err) {
			if (err instanceof Cancelled) {
				await work.catch(() => {});
				stop = NO_STOP;
				if (found) {
					await request("find").catch(() => {});
					say("Cancelled. What was already sent may have been done: the list shows how it is now.");
				}
				return;
			}
			stop = NO_STOP;
			const isNew = err.status === 404 && await request("find").then(() => true, () => false);

			say(isNew ? "This has changed meanwhile. The list shows how it is now." : err.message, true);
		} finally {
			stop = NO_STOP;
			busy = false;
			render();
		}
	}

	async function bringBack(of, name) {
		await request("back", { of });
		onChanged(of);
		say(`The backups of ${name} are back.`);
	}

	async function leave(one) {
		const alone = one.people.length === 1 ? `\n\nNobody else can find it. If it is lost or broken, nobody could restore it then. To delete its backups instead, cancel, and press Delete its backups.` : "";

		if (await ask(`Take yourself off those who can find ${called(one)}?\n\nYou can then no longer see, restore or delete its backups without that Cato. A backup made while you are signed in and connected to it adds you again.${alone}`,
			{ action: "Take me off", danger: true })) {
			await request("leave", { of: one.of });
			onChanged(one.of);
			say(`You no longer find ${called(one)}.`);
		}
	}

	async function remove(one) {
		const { length } = one.backups;

		if (await ask(`Delete the backups of ${called(one)}?\n\n${length === 1 ? "Its one backup goes" : `Its ${length} backups go`}, for everyone who can find it. For 30 days, you or they can bring ${length === 1 ? "it" : "them"} back. After that, nobody can.\n\nThe Cato itself keeps its settings. If it is in use with online backup on, it is backed up again when it next connects to MyCato. To stop that, connect it and turn online backup off.`,
			{ action: "Delete", danger: true })) {
			await request("hide", { of: one.of });
			onChanged(one.of);
			const until = found?.deleted.find(({ of }) => of === one.of)?.until;

			say(`Deleted.${until ? ` You can bring ${length === 1 ? "it" : "them"} back until ${dateOf(until)}.` : ""}`);
		}
	}

	ui.open.addEventListener("click", () => act(async () => {
		await request("find");
		render();
		if (found && matchMedia("(hover: hover)").matches) {
			ui.search.focus(); // not where that opens a keyboard over the list
		}
	}));
	ui.search.addEventListener("input", render);
	ui.close.addEventListener("click", () => {
		shut();
		render();
	});
	ui.back.addEventListener("click", () => go(null));
	ui.remove.addEventListener("click", () => act(async () => {
		const one = theOne();

		if (one) {
			await remove(one);
		}
	}));

	return {
		render,
		/** Something else is kept of a Cato now: read again, if the list shows. */
		async refresh() {
			if (!found || busy) {
				return;
			}
			busy = true;
			say(""); // what was said may no longer be so
			await request("find").catch(() => {}); // the next press says what is wrong
			busy = false;
			render();
		},
	};
}
