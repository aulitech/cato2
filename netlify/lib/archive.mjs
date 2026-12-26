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

import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

import { HttpError } from "./common.mjs";

export const SITES = ["main", "preview"]; // as in src/backup.c, in its order
export const NUMBER_MS = 60_000;
export const MESSAGE_MAX = 8192; // bytes; a Cato's is 6 kB at most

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
	return number;
}

/** Uses a number up: throws unless this site gave it, in time, and nobody has used it. */
export async function useNumber(store, number, now = Date.now()) {
	const key = `number/${number}`;
	const found = /^[0-9a-f]{32}$/.test(number) ? await store.get(key) : null;

	// Marked used before it is deleted, and only as it was read: of two at once, one gets it.
	if (!found || found.value.used || now >= found.value.until ||
	    !await store.set(key, { ...found.value, used: true }, { onlyIfMatch: found.etag, expires: found.value.until })) {
		throw new HttpError(409, "The backup took too long. Try again.");
	}
	await store.delete(key).catch(() => {}); // it is used up either way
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
