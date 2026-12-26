// SPDX-License-Identifier: MIT
//
// node --test netlify/lib/

import assert from "node:assert/strict";
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import test from "node:test";

import { MESSAGE_MAX, newNumber, NUMBER_MS, openMessage, useNumber } from "./archive.mjs";

const site = createECDH("prime256v1");

site.generateKeys();
const privateKey = site.getPrivateKey();
const NUMBER = "00112233445566778899aabbccddeeff";
const text = (value) => Buffer.concat([Buffer.from([value.length]), Buffer.from(value)]);

/** A message as src/backup.c makes it. */
function made({ number = NUMBER, siteIndex = 0, contents, to = site.getPublicKey() } = {}) {
	const cato = createECDH("prime256v1");
	const pub = cato.generateKeys();
	const head = Buffer.concat([Buffer.from([1, siteIndex]), pub]);
	const salt = Buffer.concat([Buffer.from(number, "hex"), pub, to]);
	const key = Buffer.from(hkdfSync("sha256", cato.computeSecret(to), salt, "cato archive v1", 16));
	const cipher = createCipheriv("aes-128-gcm", key, Buffer.alloc(12));
	const plain = contents ?? Buffer.concat([
		Buffer.from([1]), Buffer.from("0102030405060708", "hex"), Buffer.alloc(16, 7),
		Buffer.from("d3c2b1907a5e0c1f", "hex"), text("0.25.1"), text("standard"),
		Buffer.from([10, 3, 0]), Buffer.from("start/user"), Buffer.from("Sam"),
		Buffer.from([5, 0, 1]), Buffer.from("tap/x"), Buffer.alloc(256, 9),
	]);

	cipher.setAAD(head);
	return Buffer.concat([head, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

const open = (message, options) => openMessage(message, { number: NUMBER, site: "main", privateKey, ...options });

function memoryStore() {
	const held = new Map();
	let etag = 0;

	return {
		held,
		async get(key) {
			return held.has(key) ? structuredClone(held.get(key)) : null;
		},
		async set(key, value, { onlyIfNew, onlyIfMatch }) {
			if ((onlyIfNew && held.has(key)) || (onlyIfMatch && held.get(key)?.etag !== onlyIfMatch)) {
				return false;
			}
			held.set(key, { value, etag: String(++etag) });
			return true;
		},
		async delete(key) {
			held.delete(key);
		},
	};
}

test("a Cato's message opens", () => {
	const got = open(made());

	assert.equal(got.id, "0102030405060708");
	assert.deepEqual(got.secret, Buffer.alloc(16, 7));
	assert.equal(got.mark, "1f0c5e7a90b1c2d3");
	assert.equal(got.firmware, "0.25.1");
	assert.equal(got.build, "standard");
	assert.deepEqual(got.entries.map(({ name, value }) => [name, value.length]), [["start/user", 3], ["tap/x", 256]]);
	assert.equal(got.entries[0].value.toString(), "Sam");
});

test("a change to any part of it is refused", () => {
	const message = made();

	for (let i = 0; i < message.length; i++) {
		const changed = Buffer.from(message);

		changed[i] ^= 1;
		assert.throws(() => open(changed), /Not a Cato's backup/, `byte ${i}`);
	}
});

test("another number, another site's key, or another site is refused", () => {
	assert.throws(() => open(made({ number: "ff".repeat(16) })), /another number/);
	assert.throws(() => open(made(), { privateKey: randomBytes(32) }), /another number/);
	assert.throws(() => open(made({ siteIndex: 1 })), /another site/);
	assert.throws(() => open(made({ siteIndex: 9 })), /another site/);
});

test("too short, too long, or cut short inside is refused", () => {
	assert.throws(() => open(Buffer.alloc(0)), /length/);
	assert.throws(() => open(Buffer.alloc(82, 1)), /length/);
	assert.throws(() => open(Buffer.alloc(MESSAGE_MAX + 1, 1)), /length/);
	assert.throws(() => open(made({ contents: Buffer.from([1, 2, 3]) })), /cut short/);
	assert.throws(() => open(made({ contents: Buffer.from([2]) })), /newer format/);
});

test("a number works once, in time, and only if this site gave it", async () => {
	const store = memoryStore();
	const number = await newNumber(store, 1000);

	assert.match(number, /^[0-9a-f]{32}$/);
	await useNumber(store, number, 1000 + NUMBER_MS - 1);
	await assert.rejects(useNumber(store, number, 1001), /too long/);
	const late = await newNumber(store, 1000);

	await assert.rejects(useNumber(store, late, 1000 + NUMBER_MS), /too long/);
	await assert.rejects(useNumber(store, NUMBER, 1000), /too long/);
	await assert.rejects(useNumber(store, "../../other", 1000), /too long/);
});

test("of two that use a number at once, one gets it", async () => {
	const store = memoryStore();
	const number = await newNumber(store);
	const results = await Promise.allSettled([1, 2, 3].map(() => useNumber(store, number)));

	assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
});
