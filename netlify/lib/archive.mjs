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
export const MESSAGE_MAX = 8192; // bytes; a Cato's is 6 kB at most
export const BACKUPS_MAX = 20;
const ACCOUNTS_MAX = 50;
const TRIES = 6; // to write a record others are writing
const RECORDS_MAX = 100; // of one Cato: one more with each factory reset
const PERSON_MAX = 300; // Catos listed for one account
const CLEAR_MAX = 50; // numbers looked at for clearing out, per new one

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

const derived = (privateKey, salt, info) => Buffer.from(hkdfSync("sha256", privateKey, salt, info, 32));

/** Where a Cato's record is: a name that gives neither its ID nor its secret. */
export function recordName(privateKey, { id, secret }) {
	const key = derived(privateKey, "", "cato archive names v1");
	const part = (label, value) => createHmac("sha256", key).update(label).update(value).digest("hex").slice(0, 40);

	return `cato/${part("id", id)}/${part("secret", Buffer.concat([Buffer.from(id, "hex"), secret]))}`;
}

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
		const next = change(found && unlock(key, name, found.value));

		if (!next || await store.set(name, lock(key, name, next),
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

const isIn = (record, user) => Boolean(user) && (record?.accounts || [])
	.some(({ provider, login }) => provider === user.provider && login === user.login);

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
function personPlace(privateKey, { provider, login }, name = "") {
	const key = derived(privateKey, "", "cato archive names v1");
	const part = (label, value) => createHmac("sha256", key).update(label).update(value).digest("hex").slice(0, 40);

	return `person/${part("person", JSON.stringify([provider, login]))}/${name && part("of", name)}`;
}

/** Notes for an account that a record is one of its own. Once there, it stays as it is. */
async function noteFor(store, privateKey, user, { id, name }) {
	const place = personPlace(privateKey, user, name);

	await store.set(place, lock(personKey(privateKey), place, { id, name }), { onlyIfNew: true });
}

/**
 * The record a note of this account's leads to: { id, name, record }, or null
 * if there is none, or the account is not in it (any more).
 */
async function noted(store, privateKey, user, place) {
	const note = await store.get(place);

	if (!note) {
		return null;
	}
	const { id, name } = unlock(personKey(privateKey), place, note.value);
	const found = await store.get(name);
	const record = found && unlock(recordKey(privateKey, id), name, found.value);

	return record?.backups?.length && isIn(record, user) ? { id, name, record } : null;
}

/** What MyCato is told of them: never what a pairing holds, nor the ID. */
function shown(all) {
	const retired = all.find(({ record, before }) => !before && record.retired)?.record.retired;

	return {
		...(retired && { retired }),
		backups: all.flatMap(({ record, before }) => (record.backups || []).map(
			({ at, seen, firmware, build, name, user, helper, entries }) =>
				({ at, seen, firmware, build, name, user, helper, settings: entries.length, ...(before && { before }) })))
			.sort((a, b) => b.at - a.at),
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
 * A record without its backup made at, or without any. Without any, only when is
 * left, so that a save already under way does not bring them back, and that the
 * Cato was replaced: nobody's account, nor the accounts' notes of it.
 */
async function emptied(store, privateKey, cato, name, now, at = null) {
	let gone;

	await update(store, privateKey, cato, (record) => {
		const left = at === null ? [] : (record?.backups || []).filter((backup) => backup.at !== at);

		gone = [];
		if (!record || (at !== null && record.erased)) {
			return null;
		}
		if (left.length) {
			return { ...record, backups: left };
		}
		gone = record.accounts || [];
		return { erased: now, ...(record.retired && { retired: record.retired }) };
	}, name);
	await Promise.all(gone.map((account) => store.delete(personPlace(privateKey, account, name))));
}

/** Keeps what a message holds, unless the last backup is the same. given: when its number was. */
async function save(store, privateKey, message, { who, now, given }) {
	let saved;

	await update(store, privateKey, message, (record) => {
		// Deleted since the page began: it must not come back.
		if (record?.erased >= given) {
			throw new HttpError(409, "This Cato's online backups were deleted meanwhile.");
		}
		const backups = record?.backups || [];
		const accounts = record?.accounts || [];
		const last = backups[0];
		const same = last?.mark === message.mark;
		const { firmware, build } = message;
		const next = same ? [{ ...last, seen: now, firmware, build }, ...backups.slice(1)] : [{
			at: now, seen: now, mark: message.mark, firmware, build,
			name: setting(message.entries, "bt/name"),
			user: setting(message.entries, "start/user"),
			helper: setting(message.entries, "start/helper"),
			entries: message.entries.map(({ name, value }) => [name, value.toString("base64")]),
		}, ...backups].slice(0, BACKUPS_MAX);

		if (who) {
			const mine = accounts.findIndex(({ provider, login }) => provider === who.provider && login === who.login);
			const first = mine >= 0 ? accounts.splice(mine, 1)[0].first : now;

			accounts.unshift({ provider: who.provider, login: who.login, name: who.name || "", first, last: now });
		}
		saved = !same;
		// The secret, to be given back with a backup from before a factory reset.
		return { ...(record?.retired && { retired: record.retired }), backups: next, accounts: accounts.slice(0, ACCOUNTS_MAX),
			secret: message.secret.toString("hex") };
	});
	if (who) {
		await noteFor(store, privateKey, who, { id: message.id, name: recordName(privateKey, message) });
	}
	return { saved, mark: message.mark, ...shown(await records(store, privateKey, message, who)) };
}

/**
 * One request of MyCato's:
 *
 *   { action: "number" }                    { number, site } for "backup seal"
 *   { action: "save", number, message }     the backup kept, unless it is the
 *                                           same as the last: { saved, mark,
 *                                           backups }
 *   { action: "list", number, message }     { backups }: the message is only
 *                                           the proof, and is not kept
 *   { action: "erase", number, message }    all of those deleted, at once
 *   { action: "delete", number, message,    the backup made then deleted:
 *     at }                                  { backups }, those left
 *   { action: "compare", number, message,   what putting back the backup made
 *     at }                                  then would change (compare()), and
 *                                           { newer: its firmware, if newer
 *                                           than the Cato's, or null }
 *   { action: "restore", number, message,   { answer }: that backup, for "backup
 *     at }                                  put" and "backup restore"
 *   { action: "others", number, message }   { catos: [{ of, retired, backups }],
 *                                           more }: the other Catos the account
 *                                           is noted for, the last backed up first
 *   { action: "keep", number, message }     no longer marked as replaced: { backups }
 *
 * With of (from "others"), compare and restore are about a backup of that other
 * Cato, to go onto the one that made the message. compare says { retired } too:
 * when a backup of the original was last put onto another Cato. "list" and
 * "save" say it of the Cato itself.
 *
 * account: the page's account token, if signed in; who(token) gives its user.
 * known: the public keys firmware has, another in tests.
 */
export async function archiveAction(body, { store, who, key, known, now = Date.now() }) {
	const { site, privateKey } = siteKey(key, known);

	if (body?.action === "number") {
		return { number: await newNumber(store, now), site };
	}
	if (!["save", "list", "erase", "delete", "compare", "restore", "others", "keep"].includes(body?.action)) {
		throw new HttpError(400, "Not something the archive does");
	}
	if (typeof body.message !== "string" || body.message.length > MESSAGE_MAX * 4 / 3 + 4 ||
	    !/^[A-Za-z0-9+/]*={0,2}$/.test(body.message)) {
		throw bad("not base64");
	}
	const given = await useNumber(store, String(body.number), now);
	const message = openMessage(Buffer.from(body.message, "base64"), { number: body.number, site, privateKey });

	let user = null;

	if (body.account) {
		try {
			user = who(body.account);
		} catch {
			// A sign-in no longer good: the same as signed out.
		}
	}
	if (body.action === "list") {
		const all = await records(store, privateKey, message, user);

		// Kept before there were notes, or its note was lost to a deletion at the same moment.
		await Promise.all(all.filter(({ record }) => isIn(record, user))
			.map(({ name }) => noteFor(store, privateKey, user, { id: message.id, name })));
		return shown(all);
	}
	if (!user && (body.action === "others" || body.of !== undefined)) {
		throw new HttpError(401, "Sign in to restore a backup of another Cato.");
	}
	if (body.action === "others") {
		const places = await store.keys(personPlace(privateKey, user), PERSON_MAX + 1);
		const all = await Promise.all(places.slice(0, PERSON_MAX).map(async ({ key }) =>
			({ of: key.slice(key.lastIndexOf("/") + 1), ...await noted(store, privateKey, user, key) })));

		return {
			catos: all.filter(({ record, id }) => record && id !== message.id)
				.map(({ of, record }) => ({ of, ...shown([{ record }]) }))
				.sort((a, b) => b.backups[0].at - a.backups[0].at),
			more: places.length > PERSON_MAX,
		};
	}
	if (body.action === "keep") {
		await update(store, privateKey, message, (record) => {
			const { retired, ...rest } = record || {};

			return retired ? rest : null;
		});
		return shown(await records(store, privateKey, message, user));
	}
	if (body.action === "erase") {
		for (const { name } of await records(store, privateKey, message, user)) {
			await emptied(store, privateKey, message, name, now);
		}
		return { backups: [] };
	}
	if (["delete", "compare", "restore"].includes(body.action)) {
		const other = body.of !== undefined && body.action !== "delete";
		const all = !other ? await records(store, privateKey, message, user)
			: /^[0-9a-f]{40}$/.test(body.of) ? [await noted(store, privateKey, user, personPlace(privateKey, user) + body.of)].filter(Boolean) : [];
		const from = all.find(({ record }) => record.backups?.some(({ at }) => at === body.at));

		if (!from) {
			throw new HttpError(404, "This backup is no longer there.");
		}
		if (body.action === "delete") {
			await emptied(store, privateKey, message, from.name, now, body.at);
			return shown(await records(store, privateKey, message, user));
		}
		const backup = from.record.backups.find(({ at }) => at === body.at);
		const entries = backup.entries.map(([name, value]) => ({ name, value: Buffer.from(value, "base64") }));
		const tooNew = newer(backup.firmware, message.firmware) ? backup.firmware : null;

		if (body.action === "compare") {
			return { ...compare(message.entries, entries), newer: tooNew, retired: from.record.retired ?? null };
		}
		if (tooNew) {
			throw new HttpError(409, `Upgrade the Cato first: this backup is from firmware ${tooNew}.`);
		}
		// First, so that there is no replacement whose original does not know. Put back
		// on the original itself, it is in use again: MyCato has said what that means.
		await update(store, privateKey, other ? from : message, (record) => {
			const { retired, ...rest } = record || {};

			if (!rest.backups?.some(({ at }) => at === body.at)) {
				throw new HttpError(404, "This backup is no longer there.");
			}
			return other ? { ...rest, retired: now } : retired ? rest : null;
		}, from.name);
		// Another Cato keeps its own secret, as it does its ID: its backups stay its own.
		const secret = !other && from.record.secret ? Buffer.from(from.record.secret, "hex") : message.secret;

		return { answer: sealAnswer(message.answerKey, { ...backup, id: message.id, secret, entries }).toString("base64") };
	}
	return save(store, privateKey, message, { who: user, now, given });
}
