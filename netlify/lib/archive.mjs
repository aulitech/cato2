// SPDX-License-Identifier: MIT
//
// The online archive (docs/archive.md): the site's side of a Cato's message.
//
// The site gives a random number (newNumber()), MyCato has the Cato make its
// message with it ("backup seal", src/backup.c, which has the format), and the
// site opens it (openMessage()). Only the site can, and only a Cato that was
// asked with that number could have made it. MyCato, or a helper's page, just
// carries both.
//
// What it does not prove: that a Cato's ID is true. Anyone can make a message
// with any ID, so a record belongs to an ID and the Cato's secret together:
// a made-up message has a secret of its own, and finds nothing.
//
// Each Cato has one record: its last BACKUPS_MAX backups, and the accounts that
// were signed in when one was made. It is encrypted with a key made from the
// Cato's ID and the site's secret (ARCHIVE_KEY), under a name that gives
// neither, and written whole, only as it was read: of two saves at once, one
// is done again on top of the other.
//
// A factory reset gives a Cato a new secret, and so a new record. The older ones
// are only for an account that is noted in them: "before" in what MyCato is told.
//
// A backup goes back as an answer to a Cato's message (sealAnswer()), which only
// the Cato that made the message can open, and only once ("backup restore").
//
// It can go onto another Cato, a replacement, for an account noted in the
// original's record. For each account there is a small note of each such record
// (noteFor()), with the Cato's ID, which opens the record; it is encrypted with
// the site's secret alone, and gives nothing by itself: the record says who may.
// The replacement keeps its own ID and secret. The original's record is marked
// retired before the answer is given, so that MyCato can say so if it comes back.
//
// The Cato's TV buttons are in files (web/tvstore.js), which its message has no room
// for: MyCato, which shows them anyway, sends them beside it. A record has each list
// and picture once (files), however many of its backups have it, and none that no
// backup has. They go back to MyCato with the answer, for it to put on the Cato.
//
// Those notes are also how someone signed in finds their Catos, with none
// connected ("find"). A sign-in alone proves less than the Cato does, so it can do
// less. It deletes for GONE_MS only: the backups are hidden, and anyone who could
// find them can bring them back. And it takes nobody but itself off the accounts
// that can find a Cato. With the Cato connected, both are done at once, for anyone.
//
// The store is anything with get(key) -> { value, etag } | null, set(key,
// value, { onlyIfNew | onlyIfMatch, expires }) -> boolean (written),
// delete(key), and keys(prefix, max, { expires }) -> [{ key, expires }]: Netlify Blobs on the
// site (netlify/functions/archive.mjs), a Map in tests.

import { createCipheriv, createDecipheriv, createECDH, createHmac, createPrivateKey, hkdfSync, randomBytes } from "node:crypto";

import { cleanText, HttpError } from "./common.mjs";

export const SITES = ["main", "preview"]; // as in src/backup.c, in its order
// Their public keys, as in src/backup.c: a site's secret says which site it is.
const PUBLIC = {
	main: "BNIYd1u8wUj4y4rZbLq7HzTX0JGbEXtqE09IZklNnutS7bYBQ/cH4OlkR0qoHtJehowmzfFs1L68lp8DCx5Uyt8=",
	preview: "BLtJKyckNXC3E0eFwsRWz5whMAQSAQUyhUDAydcE+p8wLkvaEqLTPdxqpvZ9A4qI0ihrubJ+31Ws3rClu7473yI=",
};
export const NUMBER_MS = 60_000;
export const MESSAGE_MAX = 12288; // bytes; a Cato's is 10 kB at most (src/backup.c, SIZE_MAX_B)
export const BACKUPS_MAX = 20;
const ACCOUNTS_MAX = 50;
const TRIES = 6; // to write a record others are writing
const RECORDS_MAX = 100; // of one Cato: one more with each factory reset
const PERSON_MAX = 300; // Catos listed for one account
const CLEAR_MAX = 50; // numbers looked at for clearing out, per new one
export const GONE_MS = 30 * 24 * 3600_000; // to bring back what was deleted with a sign-in alone
const GONE_MAX = 1000; // such deletions looked at for clearing out, per new number
// Of the TV buttons, in bytes, as in web/tvstore.js.
const LIST_MAX = 48 * 1024;
const PICTURE_MAX = 16 * 1024;
const TV_MAX = 256 * 1024; // the list and its pictures
export const BODY_MAX = 384 * 1024; // characters of a request: those in base64, and a message

const INFO = "cato archive v1";
const ANSWER_INFO = "cato restore v1";
const FORMAT = 1;
const PUB = 65;
const TAG = 16;
const HEAD = 2 + PUB;

const bad = (why) => new HttpError(400, `Not a Cato's backup: ${why}`);

/** A number for one message: 32 hex digits, good once, for NUMBER_MS. */
export async function newNumber(store, now = Date.now()) {
	const number = randomBytes(16).toString("hex");

	await store.set(`number/${number}`, { until: now + NUMBER_MS }, { onlyIfNew: true, expires: now + NUMBER_MS });
	// Those never used: a page closed meanwhile.
	for (const { key, expires } of await store.keys("number/", CLEAR_MAX, { expires: true })) {
		if (now >= expires) {
			await store.delete(key);
		}
	}
	return number;
}

/** Uses a number up, and says when it was given: throws unless this site did, in time, and nobody has used it. */
export async function useNumber(store, number, now = Date.now()) {
	const key = `number/${number}`;
	const found = /^[0-9a-f]{32}$/.test(number) ? await store.get(key) : null;

	// Marked used before it is deleted, and only as it was read: of two at once, one gets it.
	if (!found || found.value.used || now >= found.value.until ||
	    !await store.set(key, { ...found.value, used: true }, { onlyIfMatch: found.etag, expires: found.value.until })) {
		throw new HttpError(409, "The backup took too long. Try again.");
	}
	await store.delete(key).catch(() => {}); // it is used up either way
	return found.value.until - NUMBER_MS;
}

/**
 * What a Cato's message says: { id, secret, mark, firmware, build, entries:
 * [{ name, value }], answerKey }, the ID and mark as hex, the secret and values
 * as Buffers. answerKey: for sealAnswer(). privateKey: this site's, 32 bytes.
 */
export function openMessage(message, { number, site, privateKey }) {
	if (message.length < HEAD + TAG || message.length > MESSAGE_MAX) {
		throw bad("wrong length");
	}
	if (message[0] !== FORMAT) {
		throw bad("a newer format than this site knows");
	}
	if (SITES[message[1]] !== site) {
		throw bad("made for another site");
	}
	const pub = message.subarray(2, HEAD);
	const mine = createECDH("prime256v1");
	let shared;

	mine.setPrivateKey(privateKey);
	try {
		shared = mine.computeSecret(pub); // refuses a point not on the curve
	} catch {
		throw bad("no valid key");
	}
	const salt = Buffer.concat([Buffer.from(number, "hex"), pub, mine.getPublicKey()]);
	const key = Buffer.from(hkdfSync("sha256", shared, salt, INFO, 16));
	const decipher = createDecipheriv("aes-128-gcm", key, Buffer.alloc(12), { authTagLength: TAG });
	let text;

	decipher.setAAD(message.subarray(0, HEAD));
	decipher.setAuthTag(message.subarray(-TAG));
	try {
		text = Buffer.concat([decipher.update(message.subarray(HEAD, -TAG)), decipher.final()]);
	} catch {
		throw bad("changed on the way, or made with another number");
	}
	return { ...readContents(text), answerKey: Buffer.from(hkdfSync("sha256", shared, salt, ANSWER_INFO, 16)) };
}

function readContents(text) {
	let at = 0;
	const take = (n) => {
		if (at + n > text.length) {
			throw bad("cut short");
		}
		at += n;
		return text.subarray(at - n, at);
	};
	const word = () => take(take(1)[0]).toString("utf8");

	if (take(1)[0] !== FORMAT) {
		throw bad("a newer format than this site knows");
	}
	const id = take(8).toString("hex");
	const secret = Buffer.from(take(16));
	const mark = Buffer.from(take(8)).reverse().toString("hex"); // as "backup" shows it
	const firmware = word();
	const build = word();
	const entries = [];

	while (at < text.length) {
		const n = take(1)[0];
		const size = take(2).readUInt16LE();

		entries.push({ name: take(n).toString("utf8"), value: Buffer.from(take(size)) });
	}
	return { id, secret, mark, firmware, build, entries };
}

/**
 * The answer to a Cato's message: the contents to put back, in the message's own
 * format, for that Cato alone. Its key is used for this only: a message is
 * opened once (useNumber()), so there is one answer to it at most.
 */
export function sealAnswer(answerKey, { id, secret, mark, firmware, build, entries }) {
	const word = (value) => Buffer.concat([Buffer.from([Buffer.byteLength(value)]), Buffer.from(value)]);
	const contents = Buffer.concat([
		Buffer.from([FORMAT]), Buffer.from(id, "hex"), secret, Buffer.from(mark, "hex").reverse(), word(firmware), word(build),
		...entries.flatMap(({ name, value }) => {
			const head = Buffer.alloc(3);

			head[0] = Buffer.byteLength(name);
			head.writeUInt16LE(value.length, 1);
			return [head, Buffer.from(name), value];
		}),
	]);
	const head = Buffer.from([FORMAT]);
	const cipher = createCipheriv("aes-128-gcm", answerKey, Buffer.alloc(12));

	cipher.setAAD(head);
	return Buffer.concat([head, cipher.update(contents), cipher.final(), cipher.getAuthTag()]);
}

// --------------------------------------------------------- the site's keys ---

/**
 * The site's secret: ARCHIVE_KEY, its P-256 private key (PKCS #8, DER, in
 * base64). { site, privateKey }, or an error if firmware does not know it: a
 * backup made for it could never be opened.
 */
export function siteKey(text, known = PUBLIC) {
	let privateKey;

	try {
		const key = createPrivateKey({ key: Buffer.from(text, "base64"), format: "der", type: "pkcs8" });

		privateKey = Buffer.from(key.export({ format: "jwk" }).d, "base64url");
	} catch {
		throw new HttpError(503, "Online backup is not set up on this site.");
	}
	const mine = createECDH("prime256v1");

	mine.setPrivateKey(privateKey);
	const site = SITES.find((name) => known[name] === mine.getPublicKey("base64"));

	if (!site) {
		throw new HttpError(503, "Online backup is not set up on this site: its key is not one that Catos know.");
	}
	return { site, privateKey };
}

/** Whether a site with this ARCHIVE_KEY can keep backups: MyCato shows the Archive tab only then. */
export function archiveReady(text, known = PUBLIC) {
	try {
		return Boolean(siteKey(text, known));
	} catch {
		return false;
	}
}

// -------------------------------------------------------- the TV buttons ---

/** A CRC-32 as the Cato writes it: 8 hexadecimal digits. */
export function crcText(bytes) {
	let crc = ~0;

	for (const byte of bytes) {
		crc ^= byte;
		for (let i = 0; i < 8; i++) {
			crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
	}
	return (~crc >>> 0).toString(16).padStart(8, "0");
}

/** A file in base64, of max bytes at most, if it is what its name says: its bytes. */
function fileOf(crc, data, max) {
	const bytes = typeof data === "string" && data.length <= max * 4 / 3 + 4 && /^[A-Za-z0-9+/]*={0,2}$/.test(data) ? Buffer.from(data, "base64") : null;

	if (!bytes || bytes.length > max || crcText(bytes) !== crc) {
		throw new HttpError(400, "The TV buttons did not arrive whole. Try again.");
	}
	return bytes;
}

/**
 * A Cato's TV buttons as MyCato sends them, { crc, list, pictures: { crc: data } }, as
 * they are kept: { tv: { list: its crc, pictures: [crc] }, files: { crc: data } }. tv is
 * null for a Cato that has none, and undefined if MyCato could not say. It names every
 * picture of the list, also one that was not sent: that may come with another backup.
 */
export function tvOf(sent) {
	if (!sent) {
		return { tv: sent === null ? null : undefined, files: {} };
	}
	const bytes = fileOf(sent.crc, sent.list, LIST_MAX);
	const files = { [sent.crc]: sent.list };
	let size = bytes.length;
	let list = null;

	try {
		list = JSON.parse(bytes.toString("utf8"));
	} catch {
		// not one
	}
	if (!Array.isArray(list?.buttons)) {
		throw new HttpError(400, "Not a list of TV buttons.");
	}
	// Those of the TVs that have their own too (web/tvstore.js).
	const buttons = [list.buttons, ...Object.values(list.tvs ?? {})].filter(Array.isArray).flat();
	const pictures = [...new Set(buttons.map((button) => button?.picture))].filter((crc) => /^[0-9a-f]{8}$/.test(crc));

	for (const crc of pictures.filter((one) => Object.hasOwn(sent.pictures ?? {}, one))) {
		size += fileOf(crc, sent.pictures[crc], PICTURE_MAX).length;
		files[crc] = sent.pictures[crc];
	}
	if (size > TV_MAX) {
		throw new HttpError(400, "That is more than a backup keeps of TV buttons.");
	}
	return { tv: { list: sent.crc, pictures }, files };
}

/** Whether a Cato has the buttons (tvOf()) that a backup has. One from before they were in backups says nothing of them: as if it had none. */
const sameTv = (backup, now) => now === undefined || backup.tv?.list === now?.list;

/** A backup's TV buttons, as MyCato sent them; null for none, undefined if it says nothing of them. */
const tvBack = ({ tv }, files = {}) => tv && { crc: tv.list, list: files[tv.list],
	pictures: Object.fromEntries(tv.pictures.filter((crc) => files[crc]).map((crc) => [crc, files[crc]])) };

/** A record's files are those of its backups, and of those that can be brought back. was: how it was before. */
function withFiles({ files, ...record }, was) {
	const all = { ...was?.files, ...files };
	const used = new Set([...(record.backups || []), ...(record.gone?.backups || [])].flatMap(({ tv }) => (tv ? [tv.list, ...tv.pictures] : [])));
	const kept = Object.entries(all).filter(([crc]) => used.has(crc));

	return { ...record, ...(kept.length && { files: Object.fromEntries(kept) }) };
}

const derived = (privateKey, salt, info) => Buffer.from(hkdfSync("sha256", privateKey, salt, info, 32));

/** A name for something that does not give it away. label: what kind of thing it is. */
const hidden = (privateKey, label, value) => createHmac("sha256", derived(privateKey, "", "cato archive names v1"))
	.update(label).update(value).digest("hex").slice(0, 40);

/** Where a Cato's record is: a name that gives neither its ID nor its secret. */
export function recordName(privateKey, { id, secret }) {
	return `cato/${hidden(privateKey, "id", id)}/${hidden(privateKey, "secret", Buffer.concat([Buffer.from(id, "hex"), secret]))}`;
}

/** What MyCato calls a record ("of"), and an account noted in one ("who"). */
const handle = (privateKey, name) => hidden(privateKey, "of", name);
const handleOf = (privateKey, { provider, login }) => hidden(privateKey, "person", JSON.stringify([provider, login]));

const recordKey = (privateKey, id) => derived(privateKey, Buffer.from(id, "hex"), "cato archive record v1");

function lock(key, name, record) {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);

	cipher.setAAD(Buffer.from(name)); // not to be put in another's place
	const data = Buffer.concat([cipher.update(JSON.stringify(record), "utf8"), cipher.final(), cipher.getAuthTag()]);

	return { v: 1, iv: iv.toString("base64"), data: data.toString("base64") };
}

function unlock(key, name, { v, iv, data }) {
	const bytes = Buffer.from(data, "base64");

	if (v !== 1) {
		throw new HttpError(500, "This backup is in a newer format than this site knows.");
	}
	const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"), { authTagLength: TAG });

	decipher.setAAD(Buffer.from(name));
	decipher.setAuthTag(bytes.subarray(-TAG));
	return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(0, -TAG)), decipher.final()]).toString("utf8"));
}

// ----------------------------------------------------------- the records ---

/**
 * Changes a Cato's record: change(record or null) gives the new one, or null
 * to leave it. Done again on what another save has written meanwhile.
 */
async function update(store, privateKey, cato, change, name = recordName(privateKey, cato)) {
	const key = recordKey(privateKey, cato.id);

	for (let i = 0; i < TRIES; i++) {
		const found = await store.get(name);
		const was = found && unlock(key, name, found.value);
		const next = change(was);

		if (!next || await store.set(name, lock(key, name, withFiles(next, was)),
			found ? { onlyIfMatch: found.etag } : { onlyIfNew: true })) {
			return;
		}
	}
	throw new HttpError(503, "This Cato's backups are busy. Try again.");
}

const setting = (entries, name) => {
	const found = entries.find((entry) => entry.name === name);

	return found ? cleanText(found.value.toString("utf8"), 64) : "";
};

const isSame = (a, b) => a.provider === b.provider && a.login === b.login;
/** Whether an account is noted in a record, or in what was deleted of one. */
const isIn = (record, user) => Boolean(user) && (record?.accounts || []).some((account) => isSame(account, user));
/** What was deleted of a record with a sign-in alone, while it can be brought back; or null. */
const goneOf = (record, now) => (now < record?.gone?.until ? record.gone : null);
const notThere = () => new HttpError(404, "This backup is no longer there.");

/**
 * The records a Cato's message gives access to: its own, and, for someone signed
 * in, those from before a factory reset that note their account.
 * [{ name, record, before }], its own first; none that is not there.
 */
async function records(store, privateKey, cato, user) {
	const own = recordName(privateKey, cato);
	const older = user ? (await store.keys(own.slice(0, own.lastIndexOf("/") + 1), RECORDS_MAX))
		.map(({ key }) => key).filter((key) => key !== own) : [];
	const all = await Promise.all([own, ...older].map(async (name) => {
		const found = await store.get(name);

		return { name, record: found && unlock(recordKey(privateKey, cato.id), name, found.value), before: name !== own };
	}));

	return all.filter(({ record, before }) => record && (!before || isIn(record, user)));
}

// ------------------------------------------------- the Catos of an account ---

const personKey = (privateKey) => derived(privateKey, "", "cato archive person v1");

/** Where an account's notes are, and the one of a record: names that give neither. */
const personPlace = (privateKey, user, name = "") => `person/${handleOf(privateKey, user)}/${name && handle(privateKey, name)}`;

/** Notes for an account that a record is one of its own. Once there, it stays as it is. */
async function noteFor(store, privateKey, user, { id, name }) {
	const place = personPlace(privateKey, user, name);

	await store.set(place, lock(personKey(privateKey), place, { id, name }), { onlyIfNew: true });
}

/**
 * The record a note of an account's leads to: { of, id, name, record }, or null.
 * The account may not be noted in it any more, nor it have any backups (theirs()).
 */
async function noted(store, privateKey, place) {
	const note = await store.get(place);

	if (!note) {
		return null;
	}
	const { id, name } = unlock(personKey(privateKey), place, note.value);
	const found = await store.get(name);

	return found && { of: handle(privateKey, name), id, name, record: unlock(recordKey(privateKey, id), name, found.value) };
}

const theirs = (record, user) => Boolean(record?.backups?.length) && isIn(record, user);

/** The record that MyCato calls of, if it is one of this account's; or a 404. */
async function called(store, privateKey, user, of) {
	return (typeof of === "string" && /^[0-9a-f]{40}$/.test(of) &&
		await noted(store, privateKey, personPlace(privateKey, user) + of)) || Promise.reject(notThere());
}

/** What MyCato is told of backups: never what a pairing holds, nor the ID. */
const listed = (backups = [], before = false) => backups.map(({ at, seen, firmware, build, name, user, helper, entries }) =>
	({ at, seen, firmware, build, name, user, helper, settings: entries.length, ...(before && { before }) }));

/** An account's name, or a GitHub login: never a Google account's number, or an email address. */
const nameOf = ({ provider, login, name }) => cleanText(name, 64) || (provider === "github" ? login : "");

/** What MyCato is told of who can find a Cato. */
const people = (privateKey, accounts = [], user = null) => accounts.map((account) => ({
	who: handleOf(privateKey, account), name: nameOf(account), provider: account.provider, last: account.last,
	...(user && isSame(account, user) && { you: true }),
}));

/** What MyCato is told of a deletion that can be undone. */
const deletion = ({ at, until, by }, user = null) =>
	({ at, until, by: { name: nameOf(by), provider: by.provider }, ...(user && isSame(by, user) && { you: true }) });

/**
 * What MyCato is told of the Cato that made the message: { backups, kept: the last
 * one is the Cato as it is now, of, people, retired, gone }. tv: its TV buttons (tvOf()).
 */
function shown(all, { privateKey, message, tv, user, now }) {
	const own = all.find(({ before }) => !before);
	const gone = goneOf(own?.record, now);
	const last = own?.record.backups?.[0];

	return {
		backups: all.flatMap(({ record, before }) => listed(record.backups, before)).sort((a, b) => b.at - a.at),
		kept: Boolean(last) && last.mark === message.mark && sameTv(last, tv),
		...(own && { of: handle(privateKey, own.name), people: people(privateKey, own.record.accounts, user) }),
		...(own?.record.retired && { retired: own.record.retired }),
		...(gone && { gone: deletion(gone, user) }),
	};
}

/** The Catos an account can find, the last backed up first, and those of them that were deleted and can be brought back. */
async function find(store, privateKey, user, now) {
	const places = await store.keys(personPlace(privateKey, user), PERSON_MAX + 1);
	const all = (await Promise.all(places.slice(0, PERSON_MAX).map(({ key }) => noted(store, privateKey, key)))).filter(Boolean);
	const newest = (a, b) => b.backups[0].at - a.backups[0].at;

	return {
		catos: all.filter(({ record }) => theirs(record, user)).map(({ of, record }) => ({
			of, ...(record.retired && { retired: record.retired }), backups: listed(record.backups),
			people: people(privateKey, record.accounts, user),
		})).sort(newest),
		deleted: all.filter(({ record }) => isIn(goneOf(record, now), user)).map(({ of, record }) =>
			({ of, ...deletion(record.gone, user), backups: listed(record.gone.backups) })).sort(newest),
		more: places.length > PERSON_MAX,
	};
}

/** Whether version a is newer than b, as src/backup.c has it. */
export function newer(a, b) {
	const [x, y] = [a, b].map((text) => text.split(".").map((part) => parseInt(part, 10) || 0));

	for (let i = 0; i < 3; i++) {
		if ((x[i] || 0) !== (y[i] || 0)) {
			return (x[i] || 0) > (y[i] || 0);
		}
	}
	return false;
}

/** The paired devices among a Cato's settings: Map of address (as in "bt/keys/<address>") -> name, or "". */
function devices(entries) {
	const names = new Map(entries.filter(({ name, value }) => name.startsWith("app/bond/") && value.length > 7)
		.map(({ value }) => [Buffer.from(value.subarray(1, 7)).reverse().toString("hex") + value[0],
			cleanText(value.subarray(7).toString("utf8").split("\0")[0], 64)]));

	return new Map(entries.filter(({ name }) => name.startsWith("bt/keys/"))
		.map(({ name }) => name.split("/")[2]).map((address) => [address, names.get(address) || ""]));
}

/**
 * What putting a backup back would change: { changes: [{ name, how: "added" |
 * "removed" | "changed" }], names: { <setting>: [now, then] }, devices: { back,
 * gone } (their names) }. No values but the names people gave.
 */
export function compare(now, then) {
	const was = new Map(now.map(({ name, value }) => [name, value]));
	const will = new Map(then.map(({ name, value }) => [name, value]));
	const changes = [
		...then.filter(({ name }) => !was.has(name)).map(({ name }) => ({ name, how: "added" })),
		...then.filter(({ name, value }) => was.has(name) && !was.get(name).equals(value)).map(({ name }) => ({ name, how: "changed" })),
		...now.filter(({ name }) => !will.has(name)).map(({ name }) => ({ name, how: "removed" })),
	];
	const [a, b] = [devices(now), devices(then)];

	return {
		changes,
		names: Object.fromEntries(["bt/name", "start/user", "start/helper"]
			.filter((name) => changes.some((change) => change.name === name))
			.map((name) => [name, [setting(now, name), setting(then, name)]])),
		devices: {
			back: [...b].filter(([address]) => !a.has(address)).map(([, name]) => name),
			gone: [...a].filter(([address]) => !b.has(address)).map(([, name]) => name),
		},
	};
}

/**
 * Deletes these accounts' notes of a record. One noted in it again meanwhile, by a
 * save that still found its note there, gets it back.
 */
async function forgetBy(store, privateKey, { id, name }, accounts) {
	if (!accounts.length) {
		return;
	}
	await Promise.all(accounts.map((account) => store.delete(personPlace(privateKey, account, name))));
	const found = await store.get(name);
	const record = found && unlock(recordKey(privateKey, id), name, found.value);

	await Promise.all(accounts.filter((account) => isIn(record, account) || isIn(record?.gone, account))
		.map((account) => noteFor(store, privateKey, account, { id, name })));
}

/**
 * What is left of a record without backups: when they were deleted, so that a save
 * already under way does not bring them back, and that the Cato was replaced.
 */
const erased = (record, at) => ({ erased: Math.max(at, record.erased || 0), ...(record.retired && { retired: record.retired }) });

/**
 * A record without its backup made at, or without any, those that could be brought
 * back included. Without any, nobody's account is left, nor the accounts' notes of it.
 */
async function emptied(store, privateKey, cato, name, now, at = null) {
	let off;

	await update(store, privateKey, cato, (record) => {
		const left = at === null ? [] : (record?.backups || []).filter((backup) => backup.at !== at);
		const gone = at === null ? null : goneOf(record, now);

		off = [];
		if (!record || (at !== null && left.length === (record.backups || []).length)) {
			return null;
		}
		if (left.length) {
			return { ...record, backups: left };
		}
		off = [...(record.accounts || []), ...(record.gone?.accounts || [])].filter((account) => !isIn(gone, account));
		return { ...erased(record, now), ...(gone && { gone, secret: record.secret }) };
	}, name);
	await forgetBy(store, privateKey, { id: cato.id, name }, off);
}

/** Two lists of backups as one, and two of accounts. */
const joined = (a = [], b = []) => [...a, ...b.filter(({ at }) => !a.some((backup) => backup.at === at))]
	.sort((x, y) => y.at - x.at).slice(0, BACKUPS_MAX);
const joinedAccounts = (a = [], b = []) => [...a, ...b.filter((account) => !a.some((other) => isSame(account, other)))]
	.sort((x, y) => y.last - x.last).slice(0, ACCOUNTS_MAX);

/** Deletes for good what could be brought back, if due(it): with the Cato at once, else when its time is up. */
async function drop(store, privateKey, { id, name }, due = () => true) {
	let off;

	await update(store, privateKey, { id }, (record) => {
		off = [];
		if (!record?.gone || !due(record.gone)) {
			return null;
		}
		const { gone, ...rest } = record;

		off = gone.accounts.filter((account) => !isIn(rest, account));
		return rest.backups?.length ? rest : erased(rest, gone.at);
	}, name);
	await forgetBy(store, privateKey, { id, name }, off);
}

/**
 * Deletes a Cato's backups for someone who is only signed in: they are hidden, from
 * everyone, until they are brought back, or for good after GONE_MS. The Cato's own
 * choice stays as it is: if it is in use and backed up, that starts afresh beside them.
 */
async function hide(store, { site, privateKey }, user, { id, name }, now) {
	const until = now + GONE_MS;
	const place = `gone/${site}/${until}/${handle(privateKey, name)}`;

	await drop(store, privateKey, { id, name }, (gone) => now >= gone.until); // of an earlier one, not cleared out yet
	// First, so that nothing is hidden that would not be cleared out.
	await store.set(place, lock(personKey(privateKey), place, { id, name }), { onlyIfNew: true });
	await update(store, privateKey, { id }, (record) => {
		if (!theirs(record, user)) {
			throw notThere();
		}
		return { ...record, backups: [], accounts: [], gone: {
			at: now, until, by: { provider: user.provider, login: user.login, name: user.name || "" },
			backups: joined(record.backups, record.gone?.backups),
			accounts: joinedAccounts(record.accounts, record.gone?.accounts),
		} };
	}, name);
}

/** Brings back what was deleted so: with the Cato, or for an account (user) that could find it then. */
async function bringBack(store, privateKey, { id, name }, now, user = null) {
	await update(store, privateKey, { id }, (record) => {
		const gone = goneOf(record, now);

		if (!gone || (user && !isIn(gone, user))) {
			throw notThere();
		}
		const { gone: _, ...rest } = record;

		return { ...rest, backups: joined(rest.backups, gone.backups), accounts: joinedAccounts(rest.accounts, gone.accounts) };
	}, name);
}

/** Takes an account (isOne(account)) off those that can find a Cato, or could bring its backups back. */
async function takeOff(store, privateKey, { id, name }, isOne) {
	let off;

	await update(store, privateKey, { id }, (record) => {
		const others = (accounts = []) => accounts.filter((account) => !isOne(account));

		off = [...(record?.accounts || []), ...(record?.gone?.accounts || [])].filter(isOne);
		return off.length ? { ...record, accounts: others(record.accounts),
			...(record.gone && { gone: { ...record.gone, accounts: others(record.gone.accounts) } }) } : null;
	}, name);
	await forgetBy(store, privateKey, { id, name }, off);
}

/** Clears out what was hidden GONE_MS ago. With each new number, as nothing on the site runs by itself; nor does it ever stop one. */
async function clearGone(store, { site, privateKey }, now) {
	const places = await store.keys(`gone/${site}/`, GONE_MAX).catch(() => []);

	await Promise.all(places.map(({ key }) => key).filter((place) => now >= Number(place.split("/")[2])).slice(0, CLEAR_MAX)
		.map(async (place) => {
			try {
				const found = await store.get(place);

				if (found) {
					await drop(store, privateKey, unlock(personKey(privateKey), place, found.value), (gone) => now >= gone.until);
				}
				await store.delete(place);
			} catch (err) {
				console.error("not cleared out", err.message);
			}
		}));
}

/** Keeps what a message holds, and the TV buttons (tvOf()), unless the last backup is the same. given: when its number was. */
async function save(store, privateKey, message, { tv, files, who, now, given }) {
	let saved;

	await update(store, privateKey, message, (record) => {
		// Deleted since the page began: it must not come back.
		if (record?.erased >= given) {
			throw new HttpError(409, "This Cato's online backups were deleted meanwhile.");
		}
		const backups = record?.backups || [];
		const accounts = record?.accounts || [];
		const last = backups[0];
		const same = last?.mark === message.mark && sameTv(last, tv);
		const { firmware, build } = message;
		// Each has a time of its own, later than the one before: that is how one is told from another.
		const at = Math.max(now, ...[...backups, ...(record?.gone?.backups || [])].map((backup) => backup.at + 1));
		// Not known where MyCato is now: those of the last backup, until it is.
		const its = tv === undefined ? last?.tv : tv;
		const next = same ? [{ ...last, seen: now, firmware, build, tv: its }, ...backups.slice(1)] : [{
			at, seen: now, mark: message.mark, firmware, build,
			name: setting(message.entries, "bt/name"),
			user: setting(message.entries, "start/user"),
			helper: setting(message.entries, "start/helper"),
			entries: message.entries.map(({ name, value }) => [name, value.toString("base64")]),
			tv: its,
		}, ...backups].slice(0, BACKUPS_MAX);

		if (who) {
			const mine = accounts.findIndex(({ provider, login }) => provider === who.provider && login === who.login);
			const first = mine >= 0 ? accounts.splice(mine, 1)[0].first : now;

			accounts.unshift({ provider: who.provider, login: who.login, name: who.name || "", first, last: now });
		}
		saved = !same;
		// The secret, to be given back with a backup from before a factory reset. The rest stays:
		// also when the others were deleted, for a save that began before that and is slower.
		return { ...record, backups: next, accounts: accounts.slice(0, ACCOUNTS_MAX), secret: message.secret.toString("hex"),
			files: { ...record?.files, ...files } };
	});
	if (who) {
		await noteFor(store, privateKey, who, { id: message.id, name: recordName(privateKey, message) });
	}
	return saved;
}

const ALONE = ["find", "hide", "back", "leave"]; // with a sign-in and no Cato
const PROVED = ["save", "list", "delete", "erase", "back", "drop", "remove", "keep", "compare", "restore"]; // with a Cato's message

/**
 * One request of MyCato's: { action, account: the page's token, if signed in, ... }.
 *
 * "number" gives { number, site } for "backup seal".
 *
 * With the message that made, and its number, about the Cato that made it. All
 * but the last two are answered with what is kept of that Cato then (shown()):
 *
 *   save         its backup is kept, unless it is the same as the last: { saved, mark } too
 *   list         nothing changes: the message is only the proof, and is not kept
 *   delete, at   the backup made then is deleted
 *   erase        all of them are, at once
 *   back         those deleted with a sign-in alone are brought back
 *   drop         ...or are deleted for good
 *   remove, who  that account (people's who) can no longer find the Cato
 *   keep         it is no longer marked as replaced
 *   compare, at  what putting back the backup made then would change (compare()),
 *                with { newer: its firmware, if newer than the Cato's, or null,
 *                retired: when one of these was last put onto another Cato, or null }
 *   restore, at  { answer }: that backup, for "backup put" and "backup restore"
 *
 * With a sign-in alone, answered with the Catos that the account can find (find()):
 *
 *   find         nothing changes
 *   hide, of     that one's backups are deleted, but can be brought back for GONE_MS
 *   back, of     ...and are
 *   leave, of    the account can no longer find it
 *
 * With of too, compare and restore are about a backup of that Cato, to go onto
 * the one that made the message. If they are the same one, compare says { own }.
 *
 * With a message, tv says which TV buttons the Cato has: { crc }, or null for none.
 * With save it is all of them (tvOf()), and restore gives back the backup's in the
 * same form. compare says { tv: true } if they would change.
 *
 * who(token) gives an account token's user. known: the public keys firmware
 * has, another in tests.
 */
export async function archiveAction(body, { store, who, key, known, now = Date.now() }) {
	const keys = siteKey(key, known);
	const { site, privateKey } = keys;
	const { action, of } = body || {};

	if (action === "number") {
		const [number] = await Promise.all([newNumber(store, now), clearGone(store, keys, now)]);

		return { number, site };
	}
	const alone = ALONE.includes(action) && body.message === undefined;

	if (!alone && !PROVED.includes(action)) {
		throw new HttpError(400, "MyCato has changed since this page was opened. Load it again.");
	}
	let user = null;

	if (body.account) {
		try {
			user = who(body.account);
		} catch {
			// A sign-in no longer good: the same as signed out.
		}
	}
	if (alone) {
		if (!user) {
			throw new HttpError(401, "Sign in to find a Cato.");
		}
		if (action !== "find") {
			const its = await called(store, privateKey, user, of);

			await (action === "hide" ? hide(store, keys, user, its, now)
				: action === "back" ? bringBack(store, privateKey, its, now, user)
				: takeOff(store, privateKey, its, (account) => isSame(account, user)));
		}
		return find(store, privateKey, user, now);
	}
	if (typeof body.message !== "string" || body.message.length > MESSAGE_MAX * 4 / 3 + 4 ||
	    !/^[A-Za-z0-9+/]*={0,2}$/.test(body.message)) {
		throw bad("not base64");
	}
	const given = await useNumber(store, String(body.number), now);
	const message = openMessage(Buffer.from(body.message, "base64"), { number: body.number, site, privateKey });
	const { tv, files } = action === "save" ? tvOf(body.tv) : { tv: body.tv && { list: body.tv.crc } };

	if (action === "compare" || action === "restore") {
		return putBack(store, privateKey, message, { action, at: body.at, of, tv, user, now });
	}
	const own = { id: message.id, name: recordName(privateKey, message) };
	let done = {};

	if (action === "save") {
		done = { saved: await save(store, privateKey, message, { tv, files, who: user, now, given }), mark: message.mark };
	} else if (action === "list") {
		// Kept before there were notes.
		await Promise.all((await records(store, privateKey, message, user)).filter(({ record }) => isIn(record, user))
			.map(({ name }) => noteFor(store, privateKey, user, { id: message.id, name })));
	} else if (action === "delete" || action === "erase") {
		const all = (await records(store, privateKey, message, user))
			.filter(({ record }) => action === "erase" || record.backups?.some(({ at }) => at === body.at));

		if (action === "delete" && !all.length) {
			throw notThere();
		}
		for (const { name } of all) {
			await emptied(store, privateKey, message, name, now, action === "erase" ? null : body.at);
		}
	} else if (action === "back") {
		await bringBack(store, privateKey, own, now);
	} else if (action === "drop") {
		await drop(store, privateKey, own);
	} else if (action === "remove") {
		await takeOff(store, privateKey, own, (account) => handleOf(privateKey, account) === body.who);
	} else { // keep
		await update(store, privateKey, message, (record) => {
			const { retired, ...rest } = record || {};

			return retired ? rest : null;
		});
	}
	return { ...done, ...shown(await records(store, privateKey, message, user), { privateKey, message, tv, user, now }) };
}

/** compare and restore: the backup made at, of the Cato that made the message or of another its user can find (of). */
async function putBack(store, privateKey, message, { action, at, of, tv, user, now }) {
	if (of !== undefined && !user) {
		throw new HttpError(401, "Sign in to restore a backup of another Cato.");
	}
	const its = of === undefined ? null : await called(store, privateKey, user, of);
	const other = Boolean(its) && its.id !== message.id;
	const all = !its ? await records(store, privateKey, message, user) : theirs(its.record, user) ? [its] : [];
	const from = all.find(({ record }) => record.backups?.some((backup) => backup.at === at));

	if (!from) {
		throw notThere();
	}
	const backup = from.record.backups.find((one) => one.at === at);
	const entries = backup.entries.map(([name, value]) => ({ name, value: Buffer.from(value, "base64") }));
	const tooNew = newer(backup.firmware, message.firmware) ? backup.firmware : null;

	if (action === "compare") {
		return { ...compare(message.entries, entries), newer: tooNew, retired: from.record.retired ?? null,
			...(backup.tv !== undefined && (tv === undefined || !sameTv(backup, tv)) && { tv: true }), ...(its && !other && { own: true }) };
	}
	if (tooNew) {
		throw new HttpError(409, `Upgrade the Cato first: this backup is from firmware ${tooNew}.`);
	}
	// First, so that there is no replacement whose original does not know. Put back
	// on the original itself, it is in use again: MyCato has said what that means.
	await update(store, privateKey, its || message, (record) => {
		const { retired, ...rest } = record || {};

		// Deleted meanwhile, or the account was taken off.
		if (!rest.backups?.some((one) => one.at === at) || ((its || from.before) && !isIn(rest, user))) {
			throw notThere();
		}
		return other ? { ...rest, retired: now } : retired ? rest : null;
	}, from.name);
	// Another Cato keeps its own secret, as it does its ID: its backups stay its own.
	const secret = !other && from.record.secret ? Buffer.from(from.record.secret, "hex") : message.secret;

	return { answer: sealAnswer(message.answerKey, { ...backup, id: message.id, secret, entries }).toString("base64"),
		tv: tvBack(backup, from.record.files) };
}
