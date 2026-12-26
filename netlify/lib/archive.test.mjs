// SPDX-License-Identifier: MIT
//
// node --test netlify/lib/

import assert from "node:assert/strict";
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes } from "node:crypto";
import test from "node:test";

import { archiveAction, BACKUPS_MAX, MESSAGE_MAX, newNumber, NUMBER_MS, openMessage, recordName, siteKey, useNumber } from "./archive.mjs";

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
		async set(key, value, { onlyIfNew, onlyIfMatch, expires }) {
			await null;
			if ((onlyIfNew && held.has(key)) || (onlyIfMatch && held.get(key)?.etag !== onlyIfMatch)) {
				return false;
			}
			held.set(key, { value: structuredClone(value), etag: String(++etag), expires });
			return true;
		},
		async delete(key) {
			held.delete(key);
		},
		async keys(prefix, max) {
			return [...held].filter(([key]) => key.startsWith(prefix)).slice(0, max)
				.map(([key, { expires }]) => ({ key, expires }));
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

// ----------------------------------------------------------- the records ---

const PUB = site.getPublicKey();
const KEY = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: privateKey.toString("base64url"),
	x: PUB.subarray(1, 33).toString("base64url"), y: PUB.subarray(33).toString("base64url") } })
	.export({ format: "der", type: "pkcs8" }).toString("base64");
const KNOWN = { main: PUB.toString("base64"), preview: "" };

/** What a Cato holds, as its message has it: its settings, and a mark of them. */
function contents({ id = "0102030405060708", secret = 7, settings = {} } = {}) {
	const entries = Object.entries({ "bt/name": "Kitchen", "bt/keys/aabb": "PAIRINGKEY", ...settings });
	const mark = Buffer.from(hkdfSync("sha256", JSON.stringify(entries), "", "", 8));

	return Buffer.concat([
		Buffer.from([1]), Buffer.from(id, "hex"), Buffer.alloc(16, secret), mark, text("0.25.1"), text("standard"),
		...entries.flatMap(([name, value]) => [Buffer.from([name.length, value.length & 255, value.length >> 8]),
			Buffer.from(name), Buffer.from(value)]),
	]);
}

/** MyCato, for a site of its own. */
function page() {
	const store = memoryStore();
	const who = (token) => {
		if (token !== "good") {
			throw new Error("expired");
		}
		return { provider: "github", login: "sam", name: "Sam" };
	};
	const ask = (body, now) => archiveAction(body, { store, who, key: KEY, known: KNOWN, now });

	return {
		store,
		ask,
		async proof(cato, now) {
			const { number } = await ask({ action: "number" }, now);

			return { number, message: made({ number, contents: contents(cato) }).toString("base64") };
		},
		async send(action, cato, now = 1000, more = {}) {
			return ask({ action, ...await this.proof(cato, now), ...more }, now);
		},
	};
}

test("a backup is kept, and the same one again is not kept twice", async () => {
	const p = page();
	const first = await p.send("save", {}, 1000);

	assert.equal(first.saved, true);
	assert.deepEqual(first.backups, [{ at: 1000, seen: 1000, firmware: "0.25.1", build: "standard", name: "Kitchen",
		user: "", helper: "", settings: 2 }]);
	const again = await p.send("save", {}, 2000);

	assert.equal(again.saved, false);
	assert.equal(again.backups.length, 1);
	assert.deepEqual([again.backups[0].at, again.backups[0].seen], [1000, 2000]);
	const changed = await p.send("save", { settings: { "start/user": "Ann" } }, 3000);

	assert.equal(changed.saved, true);
	assert.deepEqual(changed.backups.map(({ at, user }) => [at, user]), [[3000, "Ann"], [1000, ""]]);
});

test("the last twenty are kept, newest first", async () => {
	const p = page();

	for (let i = 1; i <= BACKUPS_MAX + 3; i++) {
		await p.send("save", { settings: { n: String(i) } }, i * 1000);
	}
	const { backups } = await p.send("list");

	assert.equal(backups.length, BACKUPS_MAX);
	assert.equal(backups[0].at, (BACKUPS_MAX + 3) * 1000);
	assert.equal(backups.at(-1).at, 4000);
});

test("only a Cato with the same ID and secret gets them", async () => {
	const p = page();

	await p.send("save");
	assert.equal((await p.send("list")).backups.length, 1);
	assert.equal((await p.send("list", { secret: 8 })).backups.length, 0); // a factory reset, or made up
	assert.equal((await p.send("list", { id: "0102030405060709" })).backups.length, 0);
});

test("what is stored gives no ID, name, setting or pairing's key", async () => {
	const p = page();

	await p.send("save", {}, 1000, { account: "good" });
	const [[name, { value }]] = [...p.store.held].filter(([key]) => key.startsWith("cato/"));
	const kept = name + JSON.stringify(value) + Buffer.from(value.data, "base64").toString("latin1");

	for (const secret of ["0102030405060708", "Kitchen", "PAIRINGKEY", "bt/keys", "sam", "Sam", Buffer.alloc(16, 7).toString("latin1")]) {
		assert.ok(!kept.includes(secret), secret);
	}
	assert.ok(!JSON.stringify(await p.send("list")).includes("PAIRING"));
});

test("a record put in another Cato's place is refused", async () => {
	const p = page();

	await p.send("save", { secret: 1 });
	await p.send("save", { secret: 2 });
	const id = "0102030405060708";
	const [a, b] = [1, 2].map((n) => recordName(privateKey, { id, secret: Buffer.alloc(16, n) }));

	p.store.held.set(a, p.store.held.get(b));
	await assert.rejects(p.send("list", { secret: 1 }));
});

test("of two saves at once, both are kept", async () => {
	const p = page();
	const saves = await Promise.all([1, 2, 3].map((n) => p.send("save", { settings: { n: String(n) } })));

	assert.ok(saves.every(({ saved }) => saved));
	assert.equal((await p.send("list")).backups.length, 3);
});

test("deleted is deleted: a save begun before does not bring it back, a later one starts afresh", async () => {
	const p = page();

	await p.send("save", {}, 1000);
	const late = await p.proof({}, 2000);

	assert.deepEqual((await p.send("erase", {}, 3000)).backups, []);
	await assert.rejects(p.ask({ action: "save", ...late }, 4000), /deleted meanwhile/);
	assert.equal((await p.send("list", {}, 5000)).backups.length, 0);
	assert.equal((await p.send("save", {}, 6000)).backups.length, 1);
	await p.send("erase", { secret: 9 }, 7000); // one with none: nothing is made
	assert.equal([...p.store.held.keys()].filter((key) => key.startsWith("cato/")).length, 1);
});

test("who was signed in is noted; a sign-in no longer good stops nothing", async () => {
	const p = page();
	const accounts = async () => {
		const id = "0102030405060708";
		const name = recordName(privateKey, { id, secret: Buffer.alloc(16, 7) });
		const { iv, data } = (await p.store.get(name)).value;
		const bytes = Buffer.from(data, "base64");
		const { createDecipheriv } = await import("node:crypto");
		const key = Buffer.from(hkdfSync("sha256", privateKey, Buffer.from(id, "hex"), "cato archive record v1", 32));
		const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));

		decipher.setAAD(Buffer.from(name));
		return JSON.parse(decipher.update(bytes.subarray(0, -16)).toString()).accounts;
	};

	await p.send("save", {}, 1000, { account: "old" });
	assert.deepEqual(await accounts(), []);
	await p.send("save", {}, 2000, { account: "good" });
	await p.send("save", {}, 3000, { account: "good" });
	assert.deepEqual(await accounts(), [{ provider: "github", login: "sam", name: "Sam", first: 2000, last: 3000 }]);
});

test("a message is used once, and only for what the archive does", async () => {
	const p = page();
	const proof = await p.proof();

	await p.ask({ action: "list", ...proof }, 1000);
	await assert.rejects(p.ask({ action: "save", ...proof }, 1000), /too long/);
	await assert.rejects(p.ask({ action: "open", ...proof }, 1000), /Not something/);
	await assert.rejects(p.ask({ action: "save", number: NUMBER, message: "%%" }, 1000), /base64/);
	await assert.rejects(p.ask({ action: "save", number: NUMBER, message: 5 }, 1000), /base64/);
	await assert.rejects(p.ask(null, 1000), /Not something/);
});

test("numbers never used are cleared out", async () => {
	const p = page();

	await p.ask({ action: "number" }, 1000);
	await p.ask({ action: "number" }, 1000 + NUMBER_MS);
	assert.equal(p.store.held.size, 1);
});

test("a site without a key, or with one firmware does not know, says so", () => {
	assert.throws(() => siteKey(""), /not set up/);
	assert.throws(() => siteKey("bm90IGEga2V5"), /not set up/);
	assert.throws(() => siteKey(KEY), /not one that Catos know/);
	assert.equal(siteKey(KEY, KNOWN).site, "main");
});
