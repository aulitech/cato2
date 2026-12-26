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
// The store is anything with get(key) -> { value, etag } | null, set(key,
// value, { onlyIfNew | onlyIfMatch, expires }) -> boolean (written),
// delete(key), and keys(prefix, max) -> [{ key, expires }]: Netlify Blobs on the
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
const CLEAR_MAX = 50; // numbers looked at for clearing out, per new one

const INFO = "cato archive v1";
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
	for (const { key, expires } of await store.keys("number/", CLEAR_MAX)) {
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
 * [{ name, value }] }, the ID and mark as hex, the secret and values as
 * Buffers. privateKey: this site's, 32 bytes.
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
	return readContents(text);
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

const derived = (privateKey, salt, info) => Buffer.from(hkdfSync("sha256", privateKey, salt, info, 32));

/** Where a Cato's record is: a name that gives neither its ID nor its secret. */
export function recordName(privateKey, { id, secret }) {
	const key = derived(privateKey, "", "cato archive names v1");
	const part = (label, value) => createHmac("sha256", key).update(label).update(value).digest("hex").slice(0, 40);

	return `cato/${part("id", id)}/${part("secret", Buffer.concat([Buffer.from(id, "hex"), secret]))}`;
}

function lock(privateKey, name, id, record) {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", derived(privateKey, Buffer.from(id, "hex"), "cato archive record v1"), iv);

	cipher.setAAD(Buffer.from(name)); // not to be put in another's place
	const data = Buffer.concat([cipher.update(JSON.stringify(record), "utf8"), cipher.final(), cipher.getAuthTag()]);

	return { v: 1, iv: iv.toString("base64"), data: data.toString("base64") };
}

function unlock(privateKey, name, id, { v, iv, data }) {
	const bytes = Buffer.from(data, "base64");

	if (v !== 1) {
		throw new HttpError(500, "This backup is in a newer format than this site knows.");
	}
	const decipher = createDecipheriv("aes-256-gcm", derived(privateKey, Buffer.from(id, "hex"), "cato archive record v1"),
		Buffer.from(iv, "base64"), { authTagLength: TAG });

	decipher.setAAD(Buffer.from(name));
	decipher.setAuthTag(bytes.subarray(-TAG));
	return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(0, -TAG)), decipher.final()]).toString("utf8"));
}

// ----------------------------------------------------------- the records ---

/**
 * Changes a Cato's record: change(record or null) gives the new one, or null
 * to leave it. Done again on what another save has written meanwhile.
 */
async function update(store, privateKey, cato, change) {
	const name = recordName(privateKey, cato);

	for (let i = 0; i < TRIES; i++) {
		const found = await store.get(name);
		const next = change(found && unlock(privateKey, name, cato.id, found.value));

		if (!next || await store.set(name, lock(privateKey, name, cato.id, next),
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

/** What MyCato is told of a record: never what a pairing holds, nor the ID. */
function shown(record) {
	return {
		backups: (record?.backups || []).map(({ at, seen, firmware, build, name, user, helper, entries }) =>
			({ at, seen, firmware, build, name, user, helper, settings: entries.length })),
	};
}

/** Keeps what a message holds, unless the last backup is the same. given: when its number was. */
async function save(store, privateKey, message, { who, now, given }) {
	let result;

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
		const changed = { backups: next, accounts: accounts.slice(0, ACCOUNTS_MAX) };

		result = { saved: !same, mark: message.mark, ...shown(changed) };
		return changed;
	});
	return result;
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
 *   { action: "erase", number, message }    all of this Cato's deleted, at once
 *
 * account: the page's account token, if signed in; who(token) gives its user.
 * known: the public keys firmware has, another in tests.
 */
export async function archiveAction(body, { store, who, key, known, now = Date.now() }) {
	const { site, privateKey } = siteKey(key, known);

	if (body?.action === "number") {
		return { number: await newNumber(store, now), site };
	}
	if (!["save", "list", "erase"].includes(body?.action)) {
		throw new HttpError(400, "Not something the archive does");
	}
	if (typeof body.message !== "string" || body.message.length > MESSAGE_MAX * 4 / 3 + 4 ||
	    !/^[A-Za-z0-9+/]*={0,2}$/.test(body.message)) {
		throw bad("not base64");
	}
	const given = await useNumber(store, String(body.number), now);
	const message = openMessage(Buffer.from(body.message, "base64"), { number: body.number, site, privateKey });

	if (body.action === "list") {
		const name = recordName(privateKey, message);
		const found = await store.get(name);

		return shown(found && unlock(privateKey, name, message.id, found.value));
	}
	if (body.action === "erase") {
		// Only when is left, so that a save already under way does not bring them back.
		await update(store, privateKey, message, (record) => (record ? { erased: now } : null));
		return { backups: [] };
	}
	let user = null;

	if (body.account) {
		try {
			user = who(body.account);
		} catch {
			// A sign-in no longer good: the backup is made all the same.
		}
	}
	return save(store, privateKey, message, { who: user, now, given });
}
