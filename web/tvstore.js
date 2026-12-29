// SPDX-License-Identifier: MIT
//
// The TV buttons of a Cato: the app buttons of the TV tab (tvshortcuts.js). They
// are kept on the Cato, so that every browser shows the same ones (decision 122),
// in files (src/files.c, transfer.js):
//
//   tv-buttons.json  { v, brand, buttons: [{ id, name, steps, logo, picture }], tvs }
//   tv-<crc32>.jpg   a button's picture, named by its own CRC-32: what is under
//                    a name never changes, and moving a button sends no picture.
//                    One for all the TVs whose buttons show it (logos())
//   tv-undo.json     { v, tag, list }: the first file as it was before an online
//                    backup was restored (tag: which one, onto what), or null if
//                    there was none
//
// tvs: { <key>: buttons }, those of each TV that has its own (decision 162), by the
// CRC-32 of its address (keyOf()). buttons: those of any other TV, and with none
// chosen. A TV gets its own at the first change made for it while there are several;
// the only one goes by the common ones, which another then starts with. A list
// without any is v 1, as every MyCato since 0.35.2 reads it; one with some is v 2,
// which those before 0.39.5 show the common ones of, and do not change.
//
// brand: that of a TV for which none was chosen. Since firmware 0.28.1 each paired
// device has its own, a setting of the Cato's (decision 139, tv.js); before that
// this was the only one, and the TV tab changes it on such a Cato still.
//
// This browser keeps a copy of what each Cato has (COPIES_KEY, PICTURES_KEY). So
// they show at once, and when the Cato connects only the list's checksum is asked.
//
// A change shows at once, is kept in the copy, and goes to the Cato a moment after
// the last one: the pictures first, then the list, in one step, so that it never
// names a picture that is not there. If the connection ends before that, it goes
// when that Cato is back; unless its buttons were changed elsewhere meanwhile:
// then those count. Nothing is changed before the Cato's own list has been read
// on this connection.
//
// Until web app 0.35.2 the buttons were kept in the browser, the same ones for
// every Cato (EARLIER). Each Cato this browser knew then (or the first to come, if
// it knew none) gets them, if it has none yet and they are not just the default
// ones. If it has its own, those stay, and the tab offers this browser's instead,
// once (offer()). Any other Cato without buttons starts with the default ones.
//
// In a helper's page they are the user's: that page reads and changes them for it
// (helper.js), as files do not go over a session.
//
// An online backup has them too (archive.js): forBackup(), and putBack() and
// undoPut() for a restore and its undoing. The Cato restarts right after those:
// nothing else changes them until then. A factory reset erases them on the Cato
// (src/reset.c), and forget() here.

import { goodImage } from "./applogos.js";
import { isMissing, ShellError } from "./shell.js";
import { cleanLine } from "./textclean.js";
import { crcText, parseCrc, parseList, roomFor, transfers } from "./transfer.js";

const LIST = "tv-buttons.json";
const UNDO = "tv-undo.json";
const PICTURE = /^tv-([0-9a-f]{8})\.jpg$/;
const pictureFile = (crc) => `tv-${crc}.jpg`;
const FORMAT = 2;
const NONE = "none"; // for a list's checksum, where the Cato has none

export const NAME_MAX = 40;
export const STEPS_MAX = 40;
export const TEXT_MAX = 60;
export const BUTTONS_MAX = 60;
export const WAIT_MIN_S = 0.1;
export const WAIT_MAX_S = 30;
// In bytes, as in netlify/lib/archive.mjs: what an online backup takes.
const LIST_MAX = 48 * 1024;
const PICTURE_MAX = 16 * 1024; // as made here, 3 kB, and 4 at most
const ALL_MAX = 256 * 1024; // the list and its pictures: enough for BUTTONS_MAX
const PICTURE_PX = 96; // shown 40 wide

const COPIES_KEY = "cato-tv"; // the browser's id for a Cato -> its copy
const PICTURES_KEY = "cato-tv-pictures"; // CRC-32 -> a picture's bytes, in base64
const COPIES_MAX = 20;
const FIRST = "*"; // in COPIES_KEY, for the first Cato to come
const EARLIER = { list: "cato-tv-shortcuts", apps: "cato-tv-apps", brand: "cato-tv-brand" };
const ANY_BRAND = "android"; // where none was chosen

const NEWER = "These buttons were made with a newer MyCato. To change them, update this one.";
const TOO_MANY = "That is more than the Cato keeps for TV buttons. Delete some first.";
const RESTORING = "A backup is being restored. Change the TV buttons after that.";

const SEND_MS = 700; // after the last change
const AGAIN_MS = 3000; // after something went wrong, or while the link is in use
const TRIES = 4;

// ------------------------------------------------------------ the buttons ---

/** Searches for an app by name, then opens the first thing found. */
const searchFor = (name) => [
	{ kind: "button", button: "home" },
	{ kind: "wait", seconds: 2 },
	{ kind: "button", button: "search" },
	{ kind: "wait", seconds: 2 },
	{ kind: "text", text: name },
	{ kind: "wait", seconds: 1 },
	{ kind: "key", key: "enter" },
	{ kind: "wait", seconds: 3 },
	{ kind: "button", button: "ok" },
];

const DEFAULT_APPS = [
	["YouTube", [{ kind: "control", usage: "0x077" }]],
	["Netflix", [{ kind: "control", usage: "0x078" }]],
	["Disney+", [{ kind: "control", usage: "0x079" }]],
	["HBO Max", searchFor("HBO Max")],
	["Hulu", searchFor("Hulu")],
	["Prime Video", searchFor("Prime Video")],
	["Apple TV", searchFor("Apple TV")],
	["Peacock", searchFor("Peacock")],
	["Paramount+", searchFor("Paramount")],
];

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const defaultApps = () => DEFAULT_APPS.map(([name, steps], i) => ({
	id: `app${i}${newId()}`, name, steps: structuredClone(steps),
}));
/** One of the default app buttons (defaultApps gives them ids "app<n>…"). */
export const isDefault = (one) => /^app\d/.test(String(one.id));

/** A consumer control as "tv tap" takes it: a name, or a number up to 0x3ff. */
function usageProblem(usage) {
	if (/^[a-z][a-z0-9]*$/i.test(usage || "")) {
		return "";
	}
	const n = /^0x[0-9a-f]{1,3}$/i.test(usage || "") ? parseInt(usage, 16) : /^\d{1,4}$/.test(usage || "") ? Number(usage) : -1;

	return n >= 0 && n <= 0x3ff ? "" : "A media key: a name such as volup, or a number up to 0x3ff, such as 0x078.";
}

// What "Type text" can type: each character is one "tv tap key" (src/hid.c,
// a US layout). Quotes and backslashes would confuse the console's parsing.
const TYPABLE = /^[A-Za-z0-9 .,:;!?&()+\-/=@#$%*_]*$/;

/** What is wrong with a step, or "". */
export function stepProblem(step) {
	switch (step?.kind) {
	case "button":
		return /^[a-z]{1,20}$/.test(step.button || "") ? "" : "Choose a remote button.";
	case "text":
		if (typeof step.text !== "string" || !step.text) {
			return "Type the text to send, such as the show's name.";
		}
		if (step.text.length > TEXT_MAX) {
			return `Text of at most ${TEXT_MAX} characters.`;
		}
		return TYPABLE.test(step.text) ? ""
			: "Letters, digits, spaces and . , : ; ! ? & ( ) + - / = @ # $ % * _ only.";
	case "key":
		return /^[^\s"'\\]{1,40}$/.test(step.key || "") ? "" : "One key, such as enter, esc, f5 or ctrl+c.";
	case "control":
		return usageProblem(step.usage);
	case "wait":
		return step.seconds >= WAIT_MIN_S && step.seconds <= WAIT_MAX_S ? ""
			: `A wait of ${WAIT_MIN_S} to ${WAIT_MAX_S} seconds.`;
	default:
		return "Unknown step.";
	}
}

const FIELDS = { button: "button", text: "text", key: "key", control: "usage", wait: "seconds" };

/** Buttons from a file or an earlier MyCato, with nothing in them but what a button has: they come from outside this page. */
function cleanButtons(list) {
	const ids = new Set();

	return (Array.isArray(list) ? list : []).flatMap((one) => {
		const name = cleanLine(typeof one?.name === "string" ? one.name : "", NAME_MAX);
		const steps = (Array.isArray(one?.steps) ? one.steps : []).filter((step) => !stepProblem(step)).slice(0, STEPS_MAX)
			.map((step) => ({ kind: step.kind, [FIELDS[step.kind]]: step[FIELDS[step.kind]] }));

		if (!name || !steps.length) {
			return [];
		}
		const id = /^[\w-]{1,40}$/.test(one.id) && !ids.has(one.id) ? one.id : newId();

		ids.add(id);
		return [{
			id, name, steps,
			...(typeof one.logo === "string" && { logo: one.logo.slice(0, 40) }),
			...(/^[0-9a-f]{8}$/.test(one.picture) && { picture: one.picture }),
			...(goodImage(one.image) && { image: one.image }),
		}];
	}).slice(0, BUTTONS_MAX);
}

/** What buttons do and look like, whatever their ids: to tell whether two sets are the same. */
const alike = (buttons) => JSON.stringify(buttons.map(({ name, steps, logo, picture, image }) =>
	[name, steps.map((step) => [step.kind, step[FIELDS[step.kind]]]), logo ?? null, Boolean(picture || image)]));

const encoder = new TextEncoder();
const encode = (list) => encoder.encode(JSON.stringify(list));

/** Every button of a list, whatever TV it is for. */
const every = (list) => [...(list?.buttons ?? []), ...Object.values(list?.tvs ?? {}).flat()];

/** A list as it is kept. tvs: { key: buttons }, left out if there are none. */
const listOf = ({ brand, buttons, tvs = {} }) => (Object.keys(tvs).length ? { v: 2, brand, buttons, tvs } : { v: 1, brand, buttons });

/** What a TV's buttons are kept under: not its address, which would then be in a file and its backups. */
const keyOf = (address) => crcText(encoder.encode(address));

/** The Cato's file, read: { v, brand, buttons, tvs }, or null if it is not one. */
function decode(bytes) {
	let list = null;

	try {
		list = JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		// not one
	}
	if (!Number.isInteger(list?.v) || !Array.isArray(list.buttons)) {
		return null;
	}
	const tvs = Object.fromEntries(Object.entries(list.tvs && typeof list.tvs === "object" ? list.tvs : {})
		.filter(([key, buttons]) => /^[0-9a-f]{8}$/.test(key) && Array.isArray(buttons)).map(([key, buttons]) => [key, cleanButtons(buttons)]));

	return { ...listOf({ brand: typeof list.brand === "string" ? list.brand.slice(0, 20) : ANY_BRAND, buttons: cleanButtons(list.buttons), tvs }),
		...(list.v > FORMAT && { v: list.v }) };
}

/** What trying again would not change. */
class Final extends Error {}

// ----------------------------------------------------------- the pictures ---

const bytesOf = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

function base64Of(bytes) {
	let text = "";

	for (let i = 0; i < bytes.length; i += 8192) {
		text += String.fromCharCode(...bytes.subarray(i, i + 8192));
	}
	return btoa(text);
}

const isJpeg = (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/** Whether a data URL is of the kind that is kept, but for the picture's size on the screen. */
const isKept = (image) => goodImage(image) && image.startsWith("data:image/jpeg;base64,") && image.length <= PICTURE_MAX * 4 / 3;

/** A picture as it is kept: square, small and a JPEG (a data URL). "" if it cannot be read. */
async function smallPicture(image) {
	try {
		const picture = new Image();
		const canvas = document.createElement("canvas");
		const to = canvas.getContext("2d");

		picture.src = image;
		await picture.decode();
		const { naturalWidth: w, naturalHeight: h } = picture;
		const side = Math.min(w, h); // its middle, as the button shows it

		if (w === PICTURE_PX && h === PICTURE_PX && isKept(image)) {
			return image; // made here before
		}

		canvas.width = canvas.height = PICTURE_PX;
		to.fillStyle = "#fff";
		to.fillRect(0, 0, PICTURE_PX, PICTURE_PX);
		to.imageSmoothingQuality = "high";
		to.drawImage(picture, (w - side) / 2, (h - side) / 2, side, side, 0, 0, PICTURE_PX, PICTURE_PX);
		const small = canvas.toDataURL("image/jpeg", 0.75);

		return isKept(small) ? small : "";
	} catch {
		return "";
	}
}

// -------------------------------------------------------------- the store ---

function load(key) {
	try {
		const kept = JSON.parse(localStorage.getItem(key));

		return kept && typeof kept === "object" && !Array.isArray(kept) ? kept : {};
	} catch {
		return {};
	}
}

/** Whether this browser has something under key; null if it does not say. */
function localStorageHas(key) {
	try {
		return localStorage.getItem(key) !== null;
	} catch {
		return null;
	}
}

/** Whether it was kept. If not, it is there for this visit only: the Cato has it. */
function keepIn(key, value) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
		return true;
	} catch {
		return false;
	}
}

/**
 * @param cato      () => the link of the Cato shown, or null
 * @param tv        () => { address, sure }: the TV its remote is for (null: none; undefined: not known), and
 *                  whether the Cato has said so
 * @param several   () => whether it has more than one TV, or may have
 * @param paired    () => the addresses of its paired devices, or [] while they are not known
 * @param last      () => the browser's id for the Cato shown last, or null
 * @param known     () => the browser's ids for the Catos it knows
 * @param run       (link, command, options) => Promise<lines>: on that Cato
 * @param pipeline  (task, link) => a transfer, to or from that Cato: app.js
 * @param busy      () => whether something else has the link
 * @param onChange  () => the buttons, or whether they can be changed, may differ now
 * @param onSent    (link) => a change has reached that Cato
 * @param say       (text, isError) => about them, on the TV tab
 */
export function initTvStore({ cato, tv, several, paired, last, known, run, pipeline, busy, onChange, onSent, say }) {
	// id -> { crc: of the Cato's list, or NONE, list, changed: not on the Cato yet, offer, at, tv: the key of its last TV },
	// or { earlier: true } for a Cato that what this browser had before is still to go to.
	let copies = load(COPIES_KEY);
	let pictures = load(PICTURES_KEY);
	let lasting = true; // this browser keeps what it is given
	const jobs = new WeakMap(); // link -> what is under way with its Cato
	// In a helper's page, the user's, of one TV: { link, tv, list, logos, base: which list of theirs it was, changed: not on their page yet }.
	let guest = null;

	function jobOf(link) {
		if (!jobs.has(link)) {
			jobs.set(link, { running: null, again: false, timer: null, tries: 0, failed: false, read: false, held: "", sought: new Set() });
		}
		return jobs.get(link);
	}

	const here = (link) => cato() === link && !link.closed;
	const idNow = () => cato()?.device.id ?? last();
	const copyOf = (id) => (copies[id]?.list ? copies[id] : null);
	/** The key of the TV whose buttons show: the last one there was, until the Cato has said. Null: no TV. */
	function tvNow() {
		const { address } = tv();

		return address === undefined ? copies[idNow()]?.tv ?? null : address && keyOf(address);
	}
	const buttonsIn = (list, key) => list.tvs?.[key] ?? list.buttons;
	const isNewer = (copy) => copy?.list.v > FORMAT;
	/** Whether what this browser had before is for this Cato. */
	const awaits = (id) => Boolean((copies[id] ?? copies[FIRST])?.earlier);

	/** Changes what this browser has of a Cato's buttons; null forgets it. As it is now: another tab may have written. */
	function keep(id, copy) {
		if (lasting) {
			copies = load(COPIES_KEY);
		}
		if (copy) {
			// Its TV too: the Cato may have said which before there was a copy to note it in.
			copies[id] = { ...copy, tv: cato()?.device.id === id && tv().sure ? tvNow() : copies[id]?.tv ?? copy.tv, at: Date.now() };
			delete copies[FIRST]; // it came
		} else {
			delete copies[id];
		}
		// Those of Catos not seen for longest go, but for what is not on them yet.
		for (const [old] of Object.entries(copies).filter(([, { changed, earlier: waits }]) => !changed && !waits)
			.sort(([, a], [, b]) => b.at - a.at).slice(COPIES_MAX)) {
			delete copies[old];
		}
		const used = new Set(Object.values(copies).flatMap(({ list }) => every(list).map(({ picture }) => picture)));

		pictures = Object.fromEntries(Object.entries({ ...load(PICTURES_KEY), ...pictures }).filter(([crc]) => used.has(crc)));
		keepIn(PICTURES_KEY, pictures);
		lasting = keepIn(COPIES_KEY, copies);
		// What this browser had before is on every Cato it was for, or was not wanted there.
		if (lasting && !Object.values(copies).some((one) => one.earlier || one.changed || one.offer)) {
			for (const key of Object.values(EARLIER)) {
				localStorage.removeItem(key);
			}
		}
	}

	/** A button as it is kept: its picture by name. */
	function toKeep({ image, ...one }) {
		if (!image) {
			return one; // its picture, if it has one, is not here yet
		}
		const base64 = image.slice(image.indexOf(",") + 1);
		const crc = crcText(bytesOf(base64));

		pictures[crc] = base64;
		return { ...one, picture: crc };
	}

	/** ...and as it shows. */
	const toShow = (one) => ({ ...one, ...(one.picture && pictures[one.picture] && { image: `data:image/jpeg;base64,${pictures[one.picture]}` }) });

	// ------------------------------------------------ this browser's, before ---

	/** What this browser had before the Catos kept them, with the pictures as they were. own: not just the default ones. */
	const earlier = (() => {
		let list = [];
		let brand = "";
		let hadApps = false;

		try {
			list = cleanButtons(JSON.parse(localStorage.getItem(EARLIER.list)));
			brand = localStorage.getItem(EARLIER.brand) || "";
			hadApps = Boolean(localStorage.getItem(EARLIER.apps));
		} catch {
			// none
		}
		const buttons = hadApps ? list : [...defaultApps(), ...list];

		return { brand: brand || ANY_BRAND, buttons, own: alike(buttons) !== alike(defaultApps()) };
	})();

	// The first time this version runs: they are for the Catos known now, or for the first to come.
	if (localStorageHas(COPIES_KEY) === false) {
		if (earlier.own || earlier.brand !== ANY_BRAND) {
			const ids = known().filter(Boolean);

			copies = Object.fromEntries((ids.length ? ids : [FIRST]).map((id) => [id, { earlier: true }]));
		}
		lasting = keepIn(COPIES_KEY, copies);
	}

	/** Those, with their pictures as they are kept now. */
	const earlierSmall = () => Promise.all(earlier.buttons.map(async ({ image, ...one }) => {
		const small = image ? await smallPicture(image) : "";

		return { ...one, ...(small && { image: small }) };
	}));

	// ------------------------------------------------------------- the Cato ---

	/** The Cato's list: { size, crc }, crc NONE if it has none. */
	async function lookAt(link) {
		try {
			return parseCrc(await run(link, `files crc ${LIST}`));
		} catch (err) {
			if (err instanceof ShellError && /^No file /.test(err.message)) {
				return { size: 0, crc: NONE };
			}
			throw isMissing(err) ? new Final("This Cato's firmware keeps no files, and so no TV buttons.") : err;
		}
	}

	const filesOf = (link) => transfers({
		run: (command) => run(link, command),
		pipeline: (task) => pipeline(task, link),
		connected: () => here(link),
	});

	/** Brings the Cato and this browser's copy in line: what was changed here goes there, or what is there comes here. */
	async function once(link) {
		const { id } = link.device;
		const there = await lookAt(link);
		const mine = copyOf(id);

		if (mine?.changed && (mine.crc === there.crc || there.crc === NONE)) {
			canChange(link);
			await send(link, id, there.crc);
		} else {
			if (there.crc === NONE) {
				if (mine?.crc !== NONE) { // the first time, or removed from the Cato since
					await start(link, id);
				}
			} else if (mine?.crc !== there.crc || mine.changed) {
				await take(link, id, there.size);
			}
			canChange(link);
		}
		await fetchPictures(link, id);
	}

	/** The copy is the Cato's, with nothing on it but what was changed here: it can be changed, whatever comes of sending it. */
	function canChange(link) {
		jobOf(link).read = true;
		onChange();
	}

	/** The Cato has none: this browser's from before go there, or the default ones show, and go there once changed. */
	async function start(link, id) {
		const own = awaits(id);
		const buttons = own ? await earlierSmall() : defaultApps();

		keep(id, { crc: NONE, list: listOf({ brand: own ? earlier.brand : ANY_BRAND, buttons: buttons.map(toKeep) }), changed: own });
		jobOf(link).again ||= own;
	}

	/** Reads the Cato's list. */
	async function take(link, id, size) {
		const bytes = size <= LIST_MAX ? await filesOf(link).fetch(LIST) : new Uint8Array();

		if (!bytes) {
			throw new Error("They kept changing while they were read.");
		}
		const list = decode(bytes);
		const changed = copyOf(id)?.changed;
		const copy = {
			list: list ?? listOf({ brand: ANY_BRAND, buttons: defaultApps() }),
			crc: crcText(bytes), changed: false,
			...(list && awaits(id) && earlier.own && alike(earlier.buttons) !== alike(list.buttons) && { offer: true }),
		};

		if (isNewer(copy)) {
			copy.crc = ""; // read again each time: a newer MyCato here will find more in it
		}
		keep(id, copy);
		if (!list) {
			say("The TV buttons on the Cato could not be read, so these are the default ones. Change them, and they replace those on the Cato.", true);
		} else if (isNewer(copy)) {
			say(NEWER);
		} else if (changed) {
			say("These buttons were changed on another computer or phone, so your last change here, which had not reached the Cato, is gone.");
		}
	}

	/** The pictures its buttons have that this browser does not, one by one: each shows as it arrives. */
	async function fetchPictures(link, id) {
		const { sought } = jobOf(link);
		const those = (list) => (list ? [...buttonsIn(list, tvNow()), ...every(list)] : []); // the ones that show first
		const missing = () => new Set(those(copyOf(id)?.list).map(({ picture }) => picture)
			.filter((crc) => crc && !pictures[crc] && !sought.has(crc)));

		if (!missing().size) {
			return;
		}
		const sizes = new Map(parseList(await run(link, "files")).files.map(({ name, size }) => [name, size]));

		// Until a change is made here: that goes first, and then the rest are fetched.
		for (let [crc] = missing(); crc && !jobOf(link).again; [crc] = missing()) {
			const bytes = sizes.get(pictureFile(crc)) <= PICTURE_MAX ? await filesOf(link).fetch(pictureFile(crc)) : null;

			sought.add(crc); // once on a connection: without it, its button shows a logo, or its name
			if (bytes && isJpeg(bytes) && crcText(bytes) === crc && copyOf(id)) {
				pictures[crc] = base64Of(bytes);
				keep(id, copyOf(id));
				onChange();
			}
		}
	}

	/** Sends the Cato what was changed here. there: its list's checksum, a moment ago. */
	async function send(link, id, there) {
		const { list } = copyOf(id);
		const bytes = encode(list);

		if (bytes.length > LIST_MAX) { // this browser's from before
			throw new Final(TOO_MANY);
		}
		const files = filesOf(link);
		const { files: has, free } = parseList(await run(link, "files"));
		const names = new Set(has.map(({ name }) => name));
		const wanted = (buttons) => new Set(buttons.map(({ picture }) => picture).filter(Boolean).map(pictureFile));
		const missing = [...wanted(every(list))].filter((name) => !names.has(name))
			.map((name) => [name, pictures[PICTURE.exec(name)[1]]]).filter(([, base64]) => base64)
			.map(([name, base64]) => [name, bytesOf(base64)]);

		if (roomFor([bytes, ...missing.map(([, picture]) => picture)].map(({ length }) => length)) > free) {
			throw new Final("The Cato has no room for your last change: delete files there (Files tab, with Developer mode on).");
		}
		for (const [name, picture] of missing) {
			await files.store(name, picture);
		}
		if ((await lookAt(link)).crc !== there) {
			jobOf(link).again = true; // changed there meanwhile: looked at again, and that counts
			return;
		}
		await files.store(LIST, bytes);
		const now = copyOf(id);

		if (!now) {
			return; // forgotten meanwhile
		}
		const changed = JSON.stringify(now.list) !== JSON.stringify(list); // meanwhile, here

		keep(id, { ...now, crc: crcText(bytes), changed });
		onSent(link);
		const used = new Set([...wanted(every(list)), ...wanted(every(now.list))]);
		let unused = [...names].filter((name) => PICTURE.test(name) && !used.has(name));

		if (unused.length && names.has(UNDO)) {
			const undo = wanted(every(decode(encoder.encode((await readUndo(link))?.list ?? ""))));

			unused = unused.filter((name) => !undo.has(name));
		}
		for (const name of unused) {
			await run(link, `files rm ${name}`).catch(() => {}); // next time, then
		}
	}

	/** Brings the Cato shown and this browser's copy in line. One at a time; asked meanwhile, it is done once more. */
	function sync(link = cato()) {
		if (!link || link.closed) {
			return Promise.resolve();
		}
		const job = jobOf(link);

		clearTimeout(job.timer);
		if (job.held) {
			return Promise.resolve();
		}
		if (job.running) {
			job.again = true;
			return job.running;
		}
		if (busy()) {
			job.timer = setTimeout(() => sync(link), AGAIN_MS);
			return Promise.resolve();
		}
		if (!job.read && here(link)) {
			say(""); // it was about another connection
		}
		job.running = (async () => {
			try {
				do {
					job.again = false;
					await (link.remote ? askUser(link) : once(link));
				} while (job.again && here(link));
				if (job.failed) {
					say(""); // it works now
				}
				job.tries = 0;
				job.failed = false;
			} catch (err) {
				// Gone, or another Cato is shown: done when it is back.
				if (here(link)) {
					const over = err instanceof Final || ++job.tries >= TRIES;

					if (over) {
						job.failed = true;
						job.tries = 0;
						say(err instanceof Final ? err.message : `${job.read ? "Your last change is not on the Cato yet"
							: "The Cato's TV buttons could not be read"}: ${err.message}`, true);
					} else {
						job.timer = setTimeout(() => sync(link), AGAIN_MS);
					}
				}
			}
			job.running = null;
			onChange();
		})();
		return job.running;
	}

	/** Nothing of this goes to a Cato from now on, nor is anything changed (why not), until release(): what is under way ends first. */
	async function hold(link, why) {
		const job = jobOf(link);

		job.held = why;
		job.again = false;
		clearTimeout(job.timer);
		await job.running;
		clearTimeout(job.timer);
		job.read = false;
		onChange();
	}

	/** ...and on again. If the Cato has gone meanwhile, as it should, there is nothing to do. */
	function release(link) {
		jobOf(link).held = "";
		sync(link);
	}

	// ----------------------------------------------------- online backups ---

	/** The list as it was before a restore: { tag, list: its text, or null }; null if there is none. */
	async function readUndo(link) {
		const bytes = await filesOf(link).fetch(UNDO).catch((err) => {
			if (err instanceof ShellError) {
				return null; // no such file
			}
			throw err;
		});

		try {
			const { tag, list } = JSON.parse(new TextDecoder().decode(bytes));

			return { tag, list: typeof list === "string" ? list : null };
		} catch {
			return null;
		}
	}

	/** The Cato's list as it is: its bytes, or null if it has none. */
	async function readList(link) {
		const { crc, size } = await lookAt(link);

		if (crc === NONE) {
			return null;
		}
		const bytes = size <= LIST_MAX ? await filesOf(link).fetch(LIST) : null;

		if (!bytes) {
			throw new Error("The TV buttons on the Cato could not be read.");
		}
		return bytes;
	}

	/** Puts a list on the Cato in one step, or takes it off (null). */
	const putList = (link, bytes) => (bytes ? filesOf(link).store(LIST, bytes)
		: run(link, `files rm ${LIST}`).catch((err) => {
			if (!/^No file /.test(err.message)) {
				throw err;
			}
		}));

	/**
	 * For a list that goes with settings, for which the Cato restarts right after:
	 * commit() puts it there, and rollback() what was there before, if the Cato
	 * has refused them. Without one, they stay as they are.
	 */
	function exchange(link, before, bytes) {
		let done = false;

		return {
			async commit() {
				if (bytes !== undefined) {
					done = true;
					await putList(link, bytes);
				}
			},
			async rollback() {
				if (done && !link.closed) {
					await putList(link, before).catch(() => {});
				}
				release(link);
			},
		};
	}

	/** What was changed here and is not on the Cato yet goes there now, before a restore or its undoing: not after it. */
	const flush = (link) => (copyOf(link.device.id)?.changed ? sync(link) : Promise.resolve());

	/** A picture on the Cato shown, in base64, or null if it is not there, or is not what its name says. */
	async function readPicture(link, crc) {
		try {
			const bytes = await filesOf(link).fetch(pictureFile(crc));

			return bytes && bytes.length <= PICTURE_MAX && crcText(bytes) === crc ? base64Of(bytes) : null;
		} catch (err) {
			if (err instanceof ShellError) {
				return null;
			}
			throw err;
		}
	}

	// ------------------------------------------------------ a helper's page ---

	/** The user's buttons, from their page, once what was changed here is there. One request at a time: sync(). */
	async function askUser(link) {
		const sent = guest?.link === link && guest.changed ? guest : null;
		let now = null;
		let why = "";

		if (sent) {
			// Without the pictures the user's page has: a message of a session is small.
			const buttons = sent.list.buttons.map(({ image, ...one }) => (!image || sent.has.has(one.picture) ? one : { ...one, image }));

			now = await link.tvButtons({ base: sent.base, brand: sent.list.brand, buttons, all: sent.all }, sent.tv).catch((err) => {
				why = err.message;
			});
		}
		const key = sent ? sent.tv : tvNow();

		now ??= await link.tvButtons(null, key); // or as they are
		const list = fromPage(now);
		const logos = (Array.isArray(now.logos) ? now.logos : []).filter((one) => goodImage(one?.image)).slice(0, BUTTONS_MAX)
			.map(({ name, image }) => ({ name: cleanLine(typeof name === "string" ? name : "", NAME_MAX), image }));
		const has = new Set(list.buttons.map(({ picture }) => picture).filter(Boolean));

		if (!why && guest !== sent && guest?.link === link && guest.changed) { // changed again meanwhile: that goes next
			guest = { ...guest, base: now.base, has, logos };
			jobOf(link).again = true;
		} else {
			guest = { link, tv: key, list, logos, base: now.base, has, changed: false };
		}
		if (guest.tv !== tvNow()) {
			jobOf(link).again = true; // the remote is for another TV by now
		}
		if (why) {
			say(why, true);
		}
		canChange(link);
	}

	/** Buttons from the other page of a session, pictures and all. */
	function fromPage({ brand, buttons }) {
		return listOf({ brand: typeof brand === "string" ? brand.slice(0, 20) : ANY_BRAND, buttons: cleanButtons(buttons) });
	}

	// ------------------------------------------------------------- the tabs ---

	document.addEventListener("visibilitychange", () => {
		if (document.hidden && copyOf(idNow())?.changed) {
			sync(); // the page may be closed: at once
		}
	});
	// Another tab of this browser has read or changed some.
	window.addEventListener("storage", ({ key }) => {
		if (lasting && (key === COPIES_KEY || key === PICTURES_KEY || key === null)) {
			copies = load(COPIES_KEY);
			pictures = { ...pictures, ...load(PICTURES_KEY) };
			onChange();
		}
	});

	/** The list shown now, or null while it is not known. */
	function listNow() {
		const link = cato();

		if (link?.remote) {
			return guest?.link === link && guest.tv === tvNow() ? guest.list : null;
		}
		// This browser's from before, with no Cato, or one that cannot say what it has.
		return copyOf(idNow())?.list ?? (link && !jobOf(link).failed ? null : { brand: earlier.brand, buttons: earlier.buttons });
	}

	/** Why the buttons cannot be changed now, or "": the Cato's own have been read on this connection. */
	function problem() {
		const link = cato();

		return !link ? "The Cato is not connected." : jobOf(link).held ? jobOf(link).held
			: isNewer(copyOf(link.device.id)) ? NEWER
			: !jobOf(link).read ? "The Cato's TV buttons have not been read yet. Try again in a moment." : "";
	}

	/** ...and why those of the TV shown cannot. */
	const tvProblem = () => problem() || (!tv().sure ? "The Cato has not said yet which TV its remote is for. Try again in a moment."
		: !listNow() ? "This TV's buttons have not been read yet. Try again in a moment." : "");

	/** What a list takes on a Cato, in bytes: by itself, and with its pictures. */
	function sizeOf(list) {
		const own = encode(list).length;

		return { own, all: [...new Set(every(list).map(({ picture }) => picture))]
			.reduce((sum, crc) => sum + (pictures[crc]?.length ?? 0) * 3 / 4, own) };
	}

	/**
	 * Changes the buttons of the TV shown, or the brand: "", or why that cannot be done. all: also those of the
	 * TVs that have none of their own. key: another TV than the one shown, for a helper's page.
	 */
	function change({ brand, buttons, all: forAll = false, key }) {
		const link = cato();
		const why = buttons && key === undefined ? tvProblem() : problem();

		if (why) {
			return why;
		}
		if (buttons?.length > BUTTONS_MAX) {
			return TOO_MANY;
		}
		if (link.remote) {
			guest = { ...guest, changed: true, all: forAll || Boolean(guest.changed && guest.all), list: { ...guest.list, ...(brand && { brand }), ...(buttons && { buttons }) } };
			onChange();
			sync(link);
			return "";
		}
		const { id } = link.device;
		const { offer, ...copy } = copyOf(id);
		// As another browser has it once it has read it: it can then tell that it has the same.
		const its = buttons && cleanButtons(buttons.map(toKeep));
		const mine = key === undefined ? tvNow() : key;
		const tvs = { ...copy.list.tvs };
		const common = forAll || !mine || (!tvs[mine] && !several());

		if (its && common) {
			delete tvs[mine];
		} else if (its) {
			tvs[mine] = its;
		}
		const made = () => listOf({ brand: brand ?? copy.list.brand, buttons: its && common ? its : copy.list.buttons, tvs });
		const tooMuch = ({ own, all }) => own > LIST_MAX || all > ALL_MAX;
		let list = made();

		// Those of a TV that is not paired any more are kept for when it is again, while there is room.
		if (tooMuch(sizeOf(list)) && paired().length) {
			const there = new Set([mine, ...paired().map(keyOf)]);

			for (const old of Object.keys(tvs).filter((one) => !there.has(one))) {
				delete tvs[old];
			}
			list = made();
		}
		const { own, all } = sizeOf(list);

		// This browser's from before may be more than that: taking some away is always possible.
		if (tooMuch({ own, all }) && all >= sizeOf(copy.list).all) {
			return TOO_MANY;
		}
		keep(id, { ...copy, list, changed: true });
		clearTimeout(jobOf(link).timer);
		jobOf(link).timer = setTimeout(() => sync(link), SEND_MS);
		onChange();
		return "";
	}

	/** Which list is shown: another once anything in it is changed. */
	const base = () => crcText(encode(listNow()));

	return {
		/** The buttons to show, those of the TV the remote is for, or null while they are not known. */
		buttons() {
			const list = listNow();

			return list && buttonsIn(list, tvNow()).map(toShow);
		},
		/** The pictures there are on the Cato, whatever TV's buttons they are on: [{ name, image }], each once. */
		logos() {
			const list = listNow();
			const all = new Map();

			for (const { name, image } of [...every(list).map(toShow), ...(cato()?.remote && list ? guest.logos : [])]) {
				if (goodImage(image) && !all.has(image)) {
					all.set(image, { name, image });
				}
			}
			return [...all.values()];
		},
		/** The Cato has said which TV its remote is for, or that is being changed. */
		turned() {
			const link = cato();

			if (link?.remote) {
				if (guest?.link === link && guest.tv !== tvNow()) {
					sync(link);
				}
			} else if (link && tv().sure && copyOf(link.device.id) && (copies[link.device.id].tv ?? null) !== tvNow()) {
				if (lasting) {
					copies = load(COPIES_KEY); // as it is now: another tab may have written
				}
				if (copies[link.device.id]) {
					copies[link.device.id].tv = tvNow(); // to show them at once next time
					lasting = keepIn(COPIES_KEY, copies);
				}
			}
		},
		brand: () => listNow()?.brand ?? earlier.brand,
		/** Which Cato and TV they are of: another, or none, after a question was open for a while. */
		of: () => `${idNow()} ${tvNow()}`,
		/** Whether the brand can be changed... */
		can: () => !problem(),
		/** ...and the buttons shown. */
		canButtons: () => !tvProblem(),
		change,
		sync,
		/** Whether something changed here is not on the Cato shown yet. */
		waiting: () => Boolean(copyOf(idNow())?.changed),
		/** A picture found on the web, as the Cato keeps it, or "". One already so stays as it is. */
		small: smallPicture,
		/** Whether this browser had others before, to be offered: the Cato's own show. */
		offer: () => Boolean(cato() && !cato().remote && copyOf(idNow())?.offer),
		/** Those instead of the Cato's own, or not: "", or why that cannot be done. */
		async answerOffer(use) {
			const { id } = cato().device;
			const buttons = use ? await earlierSmall() : null;

			if (idNow() !== id || !copyOf(id)) {
				return "";
			}
			if (use) {
				return change({ buttons, all: true });
			}
			const { offer, ...copy } = copyOf(id);

			keep(id, copy);
			onChange();
			return "";
		},
		/** This browser no longer knows a Cato. */
		forget(id) {
			keep(id, null);
			onChange();
		},
		/** The browser has another id for a Cato now. */
		move(from, to) {
			if (copies[from] && from !== to) {
				const copy = !copyOf(to) || copies[from].at > copies[to].at ? copies[from] : copies[to];

				keep(to, copy);
				keep(from, null);
				onChange();
			}
		},
		/** Another once what a helper's page shows is out of date: the list, or a picture that has come since. */
		mark: () => (listNow() ? `${base()} ${every(listNow()).filter(({ picture }) => pictures[picture]).length}` : ""),
		/**
		 * For a helper's page: this page's Cato's buttons, pictures and all, and the mark()
		 * of that; changed first, if next says how ({ base, brand, buttons }) and may() has
		 * nothing against it ("", or why not). key: of which TV, by keyOf(); a page from before
		 * they had their own says none, and gets those that show here.
		 */
		async forHelper(next, may, key) {
			const link = cato();
			const its = key === null || /^[0-9a-f]{8}$/.test(key) ? key : tvNow();
			const { brand, buttons } = fromPage(next ?? {});
			// First, as it takes a moment.
			const small = await Promise.all(buttons.map(async ({ image, ...one }) => ({ ...one, ...(image && { image: await smallPicture(image) }) })));

			if (link && !link.remote && !jobOf(link).read) {
				await sync(link);
			}
			const why = !link || link.remote || cato() !== link ? "The Cato is not connected." : !next ? jobOf(link).read ? "" : problem()
				: next.base !== base() ? "The TV buttons were changed meanwhile, so your change was not made. Here they are now."
				: may() || change({ brand, buttons: small, all: next.all === true, key: its });

			if (why) {
				throw new Error(why);
			}
			const shows = buttonsIn(listNow(), its).map(toShow);
			const on = new Set(shows.map(({ image }) => image));

			return { base: base(), brand: this.brand(), buttons: shows, logos: this.logos().filter(({ image }) => !on.has(image)), mark: this.mark() };
		},
		/** Which list a Cato has: { crc }, null if it has none, undefined if that cannot be said now. */
		async markOn(link) {
			const crc = link.remote || jobOf(link).held ? null : (await lookAt(link).catch(() => null))?.crc;

			return !crc ? undefined : crc === NONE ? null : { crc };
		},
		/**
		 * What a backup keeps of a Cato's buttons: { crc, list, pictures: { crc: data } },
		 * the list and the pictures in base64; null if it has none. Undefined if this
		 * browser cannot say now: files come only from the Cato shown, and it has a copy
		 * of the others', which may be old.
		 */
		async forBackup(link) {
			try {
				if (!link.remote && here(link)) {
					await sync(link); // what was changed here goes there first, and the pictures come here
				}
				const mark = await this.markOn(link);

				if (!mark) {
					return mark;
				}
				const copy = copyOf(link.device.id);
				let bytes = copy ? encode(copy.list) : new Uint8Array();

				if (crcText(bytes) !== mark.crc) { // of another version of MyCato
					bytes = here(link) ? await readList(link) : null;
				}
				const list = bytes && decode(bytes);

				if (!list) {
					return undefined;
				}
				const found = {};
				let size = bytes.length;

				for (const crc of new Set(every(list).map(({ picture }) => picture).filter(Boolean))) {
					const data = pictures[crc] ?? await readPicture(link, crc);

					if (data && (size += data.length * 3 / 4) <= ALL_MAX) {
						found[crc] = data;
					}
				}
				return { crc: crcText(bytes), list: base64Of(bytes), pictures: found };
			} catch {
				return undefined; // gone, or in use: another time
			}
		},
		/**
		 * Puts a backup's buttons (as forBackup() gave them) on the Cato shown, at
		 * commit(): until then only what does no harm. Undefined: a backup from before
		 * they were in one, which leaves them as they are. Those there are kept there
		 * for undoPut(). tag: the same for another try at the same restore.
		 */
		async putBack(link, tv, tag) {
			await flush(link);
			await hold(link, RESTORING);
			try {
				const files = filesOf(link);
				const before = await readList(link);
				const { files: has, free } = parseList(await run(link, "files"));
				const names = new Set(has.map(({ name }) => name));

				if (tv === undefined) {
					if (names.has(UNDO)) { // of an earlier restore
						await run(link, `files rm ${UNDO}`);
					}
					return exchange(link);
				}
				const bytes = tv && bytesOf(tv.list);
				const missing = Object.entries(tv?.pictures ?? {}).map(([crc, data]) => [pictureFile(crc), bytesOf(data)])
					.filter(([name, picture]) => name === pictureFile(crcText(picture)) && !names.has(name));

				if (tv && crcText(bytes) !== tv.crc) {
					throw new Error("The TV buttons of this backup did not arrive whole. Try again.");
				}
				const undo = encoder.encode(JSON.stringify({ v: FORMAT, tag, list: before && new TextDecoder().decode(before) }));

				if (roomFor([bytes ?? [], undo, ...missing.map(([, picture]) => picture)].map(({ length }) => length)) > free) {
					throw new Error("The Cato has no room for the TV buttons of this backup: delete files there (Files tab, with Developer mode on).");
				}
				for (const [name, picture] of missing) {
					await files.store(name, picture);
				}
				// There already, from a try that was cut short: what was there before that one is still kept.
				const again = names.has(UNDO) && (before ? crcText(before) : NONE) === (tv?.crc ?? NONE) && (await readUndo(link))?.tag === tag;

				if (!again) {
					await files.store(UNDO, undo);
				}
				return exchange(link, before, bytes);
			} catch (err) {
				release(link);
				throw err;
			}
		},
		/** Puts back what was there before the last restore, at commit(). */
		async undoPut(link) {
			await flush(link);
			await hold(link, RESTORING);
			try {
				const undo = await readUndo(link);

				return undo ? exchange(link, await readList(link), undo.list === null ? null : encoder.encode(undo.list)) : exchange(link);
			} catch (err) {
				release(link);
				throw err;
			}
		},
		/** The Cato is back, with that restore undone: nothing is left to undo. */
		undone: (link) => run(link, `files rm ${UNDO}`).catch(() => {}),
	};
}
