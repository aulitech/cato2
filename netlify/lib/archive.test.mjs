// SPDX-License-Identifier: MIT
//
// node --test netlify/lib/archive.test.mjs

import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes } from "node:crypto";
import test from "node:test";

import { crc32 } from "node:zlib";

import { archiveAction, archiveReady, BACKUPS_MAX, BODY_MAX, compare, crcText, GONE_MS, MESSAGE_MAX, newer, newNumber, NUMBER_MS, openMessage, recordName, siteKey, tvOf, useNumber } from "./archive.mjs";

const site = createECDH("prime256v1");

site.generateKeys();
const privateKey = Buffer.concat([Buffer.alloc(32), site.getPrivateKey()]).subarray(-32); // a 0 at its start is left out
const NUMBER = "00112233445566778899aabbccddeeff";
const text = (value) => Buffer.concat([Buffer.from([value.length]), Buffer.from(value)]);

/** A message as src/backup.c makes it. keep: gets the key of the answer to it. */
function made({ number = NUMBER, siteIndex = 0, contents, to = site.getPublicKey(), keep = {} } = {}) {
	const cato = createECDH("prime256v1");
	const pub = cato.generateKeys();
	const head = Buffer.concat([Buffer.from([1, siteIndex]), pub]);
	const salt = Buffer.concat([Buffer.from(number, "hex"), pub, to]);
	const key = Buffer.from(hkdfSync("sha256", cato.computeSecret(to), salt, "cato archive v1", 16));
	const cipher = createCipheriv("aes-128-gcm", key, Buffer.alloc(12));

	keep.key = Buffer.from(hkdfSync("sha256", cato.computeSecret(to), salt, "cato restore v1", 16));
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

test("as much as a Cato can send is taken: ten devices, each with all settings", () => {
	const size = 10240; // SIZE_MAX_B in src/backup.c
	const start = Buffer.concat([Buffer.from([1]), Buffer.alloc(8, 1), Buffer.alloc(16, 7), Buffer.alloc(8, 3), text("0.29.1"), text("standard")]);
	const parts = [start];

	for (let left = size - start.length, i = 0; left > 0; i++) {
		const name = `gesture/peer/${String(i).padStart(2, "0")}`;
		const value = Math.min(220, left - 3 - name.length);

		// The last one takes what is left, unless that is too little for one.
		const length = left - 3 - name.length - value < 40 ? left - 3 - name.length : value;

		parts.push(Buffer.from([name.length, length & 0xff, length >> 8]), Buffer.from(name), Buffer.alloc(length, i));
		left -= 3 + name.length + length;
	}
	const contents = Buffer.concat(parts);

	assert.equal(contents.length, size);
	assert.equal(open(made({ contents })).entries.length, (parts.length - 1) / 3);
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
function contents({ id = "0102030405060708", secret = 7, settings = {}, firmware = "0.25.1" } = {}) {
	const entries = Object.entries({ "bt/name": "Kitchen", "bt/keys/aabb": "PAIRINGKEY", ...settings });
	const mark = Buffer.from(hkdfSync("sha256", JSON.stringify(entries), "", "", 8));

	return Buffer.concat([
		Buffer.from([1]), Buffer.from(id, "hex"), Buffer.alloc(16, secret), mark, text(firmware), text("standard"),
		...entries.flatMap(([name, value]) => [Buffer.from([name.length, value.length & 255, value.length >> 8]),
			Buffer.from(name), Buffer.from(value)]),
	]);
}

/**
 * What is stored, as someone with a copy of it could read it. Look in it for words that
 * random text does not have by chance: long ones, or short ones with what is round them.
 */
const readable = ({ held }) => [...held].map(([key, { value }]) =>
	`${key} ${JSON.stringify(value)} ${Buffer.from(value.data || "", "base64").toString("latin1")}`).join("\n");

/** MyCato, for a site of its own. */
function page() {
	const store = memoryStore();
	const who = (token) => {
		const login = { good: "sam", other: "pat", third: "kim" }[token];

		if (!login) {
			throw new Error("expired");
		}
		return { provider: "github", login, name: login[0].toUpperCase() + login.slice(1) };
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
		/** With a sign-in alone. */
		alone: (action, account, now = 3000, more = {}) => ask({ action, account, ...more }, now),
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
	const kept = readable(p.store);

	assert.match(kept, /^cato\/[0-9a-f]{40}\/[0-9a-f]{40} /m);
	for (const secret of ["0102030405060708", "Kitchen", "PAIRINGKEY", "bt/keys", '"sam"', '"Sam"', Buffer.alloc(16, 7).toString("latin1")]) {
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
	await assert.rejects(p.ask({ action: "open", ...proof }, 1000), /Load it again/);
	await assert.rejects(p.ask({ action: "find", ...proof }, 1000), /Load it again/);
	await assert.rejects(p.ask({ action: "save", number: NUMBER, message: "%%" }, 1000), /base64/);
	await assert.rejects(p.ask({ action: "save", number: NUMBER, message: 5 }, 1000), /base64/);
	await assert.rejects(p.ask(null, 1000), /Load it again/);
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

test("MyCato is told whether the site keeps backups", () => {
	assert.equal(archiveReady(KEY, KNOWN), true);
	assert.equal(archiveReady(KEY), false); // not a key that firmware has
	for (const none of [undefined, "", "not a key"]) {
		assert.equal(archiveReady(none, KNOWN), false);
	}
});

// ----------------------------------------------------- putting one back ---

/** The answer opened as src/backup.c does, or an error. */
function opened(answer, key) {
	const bytes = Buffer.from(answer, "base64");
	const decipher = createDecipheriv("aes-128-gcm", key, Buffer.alloc(12));

	decipher.setAAD(bytes.subarray(0, 1));
	decipher.setAuthTag(bytes.subarray(-16));
	return Buffer.concat([decipher.update(bytes.subarray(1, -16)), decipher.final()]);
}

/** The backup made at `at`, given back to a Cato. */
async function restored(p, cato, at, more = {}) {
	const { number } = await p.ask({ action: "number" }, 5000);
	const keep = {};
	const message = made({ number, contents: contents(cato), keep }).toString("base64");

	return opened((await p.ask({ action: "restore", number, message, at, ...more }, 5000)).answer, keep.key);
}

test("a backup goes back as it came, for the Cato that asked and no other", async () => {
	const p = page();

	await p.send("save", {}, 1000);
	await p.send("save", { settings: { "start/user": "Ann" } }, 2000);
	assert.deepEqual(await restored(p, { settings: { "start/user": "Bo" } }, 1000), contents());
	assert.deepEqual(await restored(p, {}, 2000), contents({ settings: { "start/user": "Ann" } }));
	const { answer } = await p.send("restore", {}, 5000, { at: 1000 });

	assert.throws(() => opened(answer, randomBytes(16)));
	await assert.rejects(p.send("restore", {}, 5000, { at: 1001 }), /no longer there/);
	await assert.rejects(p.send("restore", {}, 5000), /no longer there/);
	await assert.rejects(p.send("restore", { secret: 8 }, 5000, { at: 1000 }), /no longer there/);
});

test("backups from before a factory reset: only for an account noted in them", async () => {
	const p = page();

	await p.send("save", { secret: 1 }, 1000, { account: "good" });
	await p.send("save", { secret: 2 }, 2000);
	const list = async (account) => (await p.send("list", { secret: 2 }, 3000, { account })).backups.map(({ at, before }) => [at, before]);

	assert.deepEqual(await list(), [[2000, undefined]]);
	assert.deepEqual(await list("old"), [[2000, undefined]]);
	assert.deepEqual(await list("other"), [[2000, undefined]]);
	assert.deepEqual(await list("good"), [[2000, undefined], [1000, true]]);
	await assert.rejects(p.send("compare", { secret: 2 }, 3000, { at: 1000 }), /no longer there/);
	// It gives the Cato the secret it had then: those backups are its own again.
	assert.deepEqual(await restored(p, { secret: 2 }, 1000, { account: "good" }), contents({ secret: 1 }));
	assert.deepEqual((await p.send("save", { secret: 2 }, 4000, { account: "good" })).backups.length, 2);
	// Deleting: what is listed.
	await p.send("erase", { secret: 2 }, 5000);
	assert.deepEqual(await list("good"), [[1000, true]]);
	await p.send("erase", { secret: 2 }, 6000, { account: "good" });
	assert.deepEqual(await list("good"), []);
	assert.equal((await p.send("list", { secret: 1 }, 7000)).backups.length, 0);
});

const OTHER = { id: "1112131415161718", secret: 9, settings: { "bt/name": "Spare" } };

test("someone signed in finds the Catos their account is noted for, with none connected", async () => {
	const p = page();

	await p.send("save", { settings: { "start/user": "Ann", "start/helper": "Bo" } }, 1000, { account: "good" });
	await p.send("save", { settings: { "start/user": "Ann" } }, 2000);
	await p.send("save", OTHER, 1500, { account: "good" });
	await p.send("save", { id: "2122232425262728", secret: 3 }, 1600, { account: "other" });
	for (const none of [undefined, "", "old"]) {
		await assert.rejects(p.alone("find", none), /Sign in/);
	}
	const found = await p.alone("find", "good");

	assert.deepEqual([found.deleted, found.more], [[], false]);
	assert.deepEqual(found.catos.map(({ backups }) => backups.map(({ at, name, user, helper, settings, firmware }) => [at, name, user, helper, settings, firmware])),
		[[[2000, "Kitchen", "Ann", "", 3, "0.25.1"], [1000, "Kitchen", "Ann", "Bo", 4, "0.25.1"]], [[1500, "Spare", "", "", 2, "0.25.1"]]]);
	assert.deepEqual(found.catos[0].people.map(({ who, ...rest }) => [who.length, rest]),
		[[40, { name: "Sam", provider: "github", last: 1000, you: true }]]);
	assert.doesNotMatch(JSON.stringify(found), /01020304|11121314|PAIRING|"sam"/);
	assert.equal((await p.alone("find", "other")).catos.length, 1);
	// What MyCato calls it is the same for all, and as the Cato's own page is told.
	assert.equal((await p.send("list", {}, 4000)).of, found.catos[0].of);
});

test("another Cato's backup: only for an account noted in it, and the Cato stays itself", async () => {
	const p = page();

	await p.send("save", {}, 1000, { account: "good" });
	await p.send("save", { settings: { "start/user": "Ann" } }, 2000);
	await p.send("save", OTHER, 2500, { account: "good" });
	const { of } = (await p.alone("find", "good")).catos[1];

	for (const [account, error] of [[undefined, /Sign in/], ["old", /Sign in/], ["other", /no longer there/]]) {
		for (const action of ["compare", "restore"]) {
			await assert.rejects(p.send(action, OTHER, 3000, { of, at: 1000, account }), error);
		}
	}
	for (const bad of ["", "../x", "0".repeat(40), null, {}, [of], [of, of]]) {
		await assert.rejects(p.send("restore", OTHER, 3000, { of: bad, at: 1000, account: "good" }), /no longer there/);
		await assert.rejects(p.alone("hide", "good", 3000, { of: bad }), /no longer there/);
	}
	const what = await p.send("compare", OTHER, 3000, { of, at: 1000, account: "good" });

	assert.deepEqual([what.names["bt/name"], what.retired, what.own], [["Spare", "Kitchen"], null, undefined]);
	// Its own ID and secret, with the other's settings and pairings.
	assert.deepEqual(await restored(p, OTHER, 1000, { of, account: "good" }), contents({ id: OTHER.id, secret: 9 }));
	assert.equal((await p.send("list", OTHER, 6000)).backups.length, 1);
	await assert.rejects(p.send("restore", OTHER, 6000, { of, at: 1001, account: "good" }), /no longer there/);
	// "delete" is about the Cato that asks, whatever else is said.
	await assert.rejects(p.send("delete", OTHER, 6000, { of, at: 1000, account: "good" }), /no longer there/);
});

test("the original is told that it was replaced, until it is used again", async () => {
	const p = page();

	await p.send("save", {}, 1000, { account: "good" });
	const [{ of }] = (await p.alone("find", "good")).catos;
	const retired = async () => (await p.send("list", {}, 6000)).retired;

	await assert.rejects(p.send("restore", { ...OTHER, firmware: "0.24.0" }, 4000, { of, at: 1000, account: "good" }), /Upgrade/);
	assert.equal(await retired(), undefined);
	await restored(p, OTHER, 1000, { of, account: "good" }); // at 5000
	assert.equal(await retired(), 5000);
	assert.equal((await p.send("list", OTHER, 6000, { account: "good" })).retired, undefined);
	assert.equal((await p.alone("find", "good", 6000)).catos[0].retired, 5000);
	assert.equal((await p.send("compare", OTHER, 6000, { of, at: 1000, account: "good" })).retired, 5000);
	assert.equal((await p.send("save", { settings: { "tap/x": "1" } }, 7000)).retired, 5000);
	// Another Cato, or the original after a factory reset, cannot say so for it.
	await p.send("keep", OTHER, 7000, { account: "good" });
	await p.send("keep", { secret: 8 }, 7000, { account: "good" });
	assert.equal(await retired(), 5000);
	assert.equal((await p.send("keep", {}, 7000)).retired, undefined);
	assert.equal(await retired(), undefined);
	// Put back on the original: in use again. Deleted: still told.
	await restored(p, OTHER, 1000, { of, account: "good" });
	await restored(p, {}, 1000);
	assert.equal(await retired(), undefined);
	await restored(p, OTHER, 1000, { of, account: "good" });
	assert.equal((await p.send("erase", {}, 8000)).backups.length, 0);
	assert.equal(await retired(), 5000);
});

test("an account's notes: gone with the backups, back with the next, and they give nothing away", async () => {
	const p = page();
	const notes = () => [...p.store.held.keys()].filter((key) => key.startsWith("person/"));
	const found = async (account) => (await p.alone("find", account)).catos.length;

	await p.send("save", {}, 1000, { account: "good" });
	await p.send("save", { settings: { "tap/x": "1" } }, 1500, { account: "other" });
	await p.send("save", {}, 2000, { account: "good" });
	assert.equal(notes().length, 2);
	assert.doesNotMatch(readable(p.store), /["/]sam["/]|["/]github["/]|0102030405060708|Kitchen/i);
	const [mine, theirs] = notes();

	// One account's note in another's place.
	p.store.held.set(theirs, p.store.held.get(mine));
	await assert.rejects(found("other"));
	await p.send("erase", {}, 4000);
	assert.deepEqual([notes(), await found("good")], [[], 0]);
	await p.send("save", {}, 5000, { account: "good" });
	assert.equal(await found("good"), 1);
	// Kept before there were notes: seen when it is next listed, by that account.
	p.store.held.delete(notes()[0]);
	await p.send("list", {}, 6000, { account: "other" });
	assert.deepEqual(notes(), []);
	await p.send("list", {}, 6000, { account: "good" });
	assert.equal(await found("good"), 1);
	await p.send("delete", {}, 7000, { at: 5000 });
	assert.deepEqual(notes(), []);
});

test("put onto another Cato while the original is saved, or deleted", async () => {
	const p = page();

	await p.send("save", {}, 1000, { account: "good" });
	const [{ of }] = (await p.alone("find", "good")).catos;
	const more = { of, at: 1000, account: "good" };

	await Promise.all([p.send("restore", OTHER, 4000, more), p.send("save", { settings: { "tap/x": "1" } }, 4000)]);
	const { retired, backups } = await p.send("list", {}, 5000);

	assert.deepEqual([retired, backups.length], [4000, 2]);
	const [, erased] = await Promise.allSettled([p.send("restore", OTHER, 6000, more), p.send("erase", {}, 6000)]);

	assert.equal(erased.status, "fulfilled");
	assert.equal((await p.send("list", {}, 7000)).backups.length, 0);
	await assert.rejects(p.send("restore", OTHER, 7000, more), /no longer there/);
});

test("a Cato's own backup, found by its user, goes back to it as its own", async () => {
	const p = page();

	await p.send("save", {}, 1000, { account: "good" });
	await p.send("save", { secret: 8, settings: { "bt/name": "Later" } }, 2000, { account: "good" }); // after a factory reset
	const { catos } = await p.alone("find", "good");

	assert.deepEqual(catos.map(({ backups }) => backups.map(({ name }) => name)), [["Later"], ["Kitchen"]]);
	for (const [cato, { of }, at, secret] of [[{ secret: 8 }, catos[0], 2000, 8], [{ secret: 8 }, catos[1], 1000, 7]]) {
		assert.equal((await p.send("compare", cato, 3000, { of, at, account: "good" })).own, true);
		assert.equal((await restored(p, cato, at, { of, account: "good" })).subarray(9, 25)[0], secret);
	}
	assert.deepEqual((await p.alone("find", "good")).catos.map(({ retired }) => retired), [undefined, undefined]);
});

// ----------------------------------------- deleted with a sign-in alone ---

const DAY = 24 * 3600_000;

/** Two accounts noted with one Cato's two backups: { p, of }. */
async function shared() {
	const p = page();

	await p.send("save", {}, 1000, { account: "good" });
	await p.send("save", { settings: { "start/user": "Ann" } }, 2000, { account: "other" });
	return { p, of: (await p.alone("find", "good")).catos[0].of };
}

test("deleted with a sign-in alone: gone for all, and back within 30 days for anyone who could find it", async () => {
	const { p, of } = await shared();
	const sees = async (account, now) => {
		const { catos, deleted } = await p.alone("find", account, now);

		return [catos.map(({ backups }) => backups.length), deleted.map(({ backups }) => backups.length)];
	};
	const { deleted, catos } = await p.alone("hide", "good", 5000, { of });

	assert.deepEqual([catos.length, deleted.map(({ of: its, at, until, by, you, backups }) => [its, at, until, by, you, backups.map((b) => b.at)])],
		[0, [[of, 5000, 5000 + GONE_MS, { name: "Sam", provider: "github" }, true, [2000, 1000]]]]);
	assert.equal(GONE_MS, 30 * DAY);
	assert.deepEqual(await sees("other", 6000), [[], [2]]);
	for (const at of [1000, 2000]) {
		await assert.rejects(p.send("restore", OTHER, 6000, { of, at, account: "good" }), /no longer there/);
	}
	await assert.rejects(p.alone("hide", "good", 6000, { of }), /no longer there/);
	// Not for an account that could not find it, nor one signed out.
	await p.send("save", { id: "2122232425262728", secret: 3 }, 1600, { account: "third" });
	await assert.rejects(p.alone("back", "third", 6000, { of }), /no longer there/);
	await assert.rejects(p.alone("back", undefined, 6000, { of }), /Sign in/);
	await p.alone("back", "other", 4999 + GONE_MS, { of });
	assert.deepEqual([await sees("good", 7000), await sees("other", 7000)], [[[2], []], [[2], []]]);
	assert.equal((await restored(p, OTHER, 1000, { of, account: "good" })).subarray(1, 9).toString("hex"), OTHER.id);
	await assert.rejects(p.alone("back", "good", 7000, { of }), /no longer there/);
	// Too late: nothing is left of it, nor of who could find it.
	await p.alone("hide", "other", 10_000, { of });
	assert.deepEqual(await sees("good", 9_999 + GONE_MS), [[], [2]]);
	assert.deepEqual(await sees("good", 10_000 + GONE_MS), [[], []]);
	await assert.rejects(p.alone("back", "good", 10_000 + GONE_MS, { of }), /no longer there/);
	const left = async (now) => {
		await p.ask({ action: "number" }, now);
		return [...p.store.held.keys()].map((key) => key.split("/")[0]).filter((kind) => kind !== "number").sort();
	};

	// Two Catos, three accounts' notes, and the second deletion, to be cleared out when its time is up.
	assert.deepEqual(await left(9_999 + GONE_MS), ["cato", "cato", "gone", "person", "person", "person"]);
	assert.deepEqual(await left(10_000 + GONE_MS), ["cato", "cato", "person"]);
	assert.deepEqual((await p.send("list", {}, 10_000 + GONE_MS)).backups, []);
});

test("the Cato, still in use, starts afresh, is told, and can bring them back or not", async () => {
	const { p, of } = await shared();

	await p.alone("hide", "other", 5000, { of });
	const list = await p.send("list", {}, 6000, { account: "good" });

	assert.deepEqual([list.backups, list.people, list.kept, list.gone], [[], [], false,
		{ at: 5000, until: 5000 + GONE_MS, by: { name: "Pat", provider: "github" } }]);
	assert.equal((await p.send("list", {}, 6000, { account: "other" })).gone.you, true);
	assert.equal((await p.send("list", { secret: 8 }, 6000)).gone, undefined); // another, or after a factory reset
	const again = await p.send("save", { settings: { "tap/x": "1" } }, 7000, { account: "good" });

	assert.deepEqual([again.backups.map(({ at }) => at), again.kept, again.gone.at], [[7000], true, 5000]);
	const both = await p.alone("find", "good", 8000);

	assert.deepEqual([both.catos.map(({ backups }) => backups.length), both.deleted.map(({ backups }) => backups.length)], [[1], [2]]);
	assert.deepEqual((await p.alone("find", "other", 8000)).catos, []);
	// The only one made since deleted: the others can still come back, for the same accounts.
	assert.deepEqual((await p.send("delete", {}, 9000, { at: 7000 })).gone.at, 5000);
	assert.equal((await p.alone("find", "good", 9000)).deleted.length, 1);
	await p.send("save", { settings: { "tap/x": "2" } }, 9500);
	const back = await p.send("back", {}, 10_000, { account: "good" });

	assert.deepEqual([back.backups.map(({ at }) => at), back.people.map(({ name }) => name), back.gone], [[9500, 2000, 1000], ["Pat", "Sam"], undefined]);
	await assert.rejects(p.send("back", {}, 10_000), /no longer there/);
	// With the Cato, for good at once.
	await p.alone("hide", "good", 11_000, { of });
	await p.send("save", {}, 12_000);
	const dropped = await p.send("drop", {}, 13_000, { account: "good" });

	assert.deepEqual([dropped.backups.map(({ at }) => at), dropped.gone], [[12_000], undefined]);
	assert.deepEqual((await p.alone("find", "good", 14_000)).deleted, []);
	assert.equal([...p.store.held.keys()].filter((key) => key.startsWith("person/")).length, 0);
});

test("all deleted with the Cato: those that could come back too", async () => {
	const { p, of } = await shared();

	await p.alone("hide", "good", 5000, { of });
	await p.send("save", {}, 6000, { account: "good" });
	const left = await p.send("erase", {}, 7000);

	assert.deepEqual([left.backups, left.gone, left.people], [[], undefined, []]);
	await assert.rejects(p.alone("back", "other", 8000, { of }), /no longer there/);
	assert.equal([...p.store.held.keys()].filter((key) => key.startsWith("person/")).length, 0);
});

test("deleted twice: all of it can come back until the later one's time", async () => {
	const { p, of } = await shared();

	await p.alone("hide", "good", 5000, { of });
	await p.send("save", { settings: { "tap/x": "1" } }, 6000, { account: "good" });
	const { deleted } = await p.alone("hide", "good", 5000 + 10 * DAY, { of });

	assert.deepEqual(deleted.map(({ backups, until }) => [backups.map(({ at }) => at), until]), [[[6000, 2000, 1000], 5000 + 40 * DAY]]);
	await p.ask({ action: "number" }, 5000 + 31 * DAY); // the first one's time: nothing yet
	assert.deepEqual((await p.alone("back", "other", 5000 + 32 * DAY, { of })).catos[0].backups.map(({ at }) => at), [6000, 2000, 1000]);
	// An earlier one whose time was up, not cleared out: not brought back by a later one.
	await p.alone("hide", "good", 5000 + 50 * DAY, { of });
	await p.send("save", {}, 5000 + 51 * DAY, { account: "good" });
	p.store.held.delete([...p.store.held.keys()].find((key) => key.startsWith("gone/")));
	assert.deepEqual((await p.alone("hide", "good", 5000 + 81 * DAY, { of })).deleted[0].backups.map(({ at }) => at), [5000 + 51 * DAY]);
	assert.equal((await p.alone("find", "other", 5000 + 81 * DAY)).deleted.length, 0);
});

test("what cannot be cleared out stops nothing", async () => {
	const { p, of } = await shared();

	await p.alone("hide", "good", 5000, { of });
	const [place] = [...p.store.held.keys()].filter((key) => key.startsWith("gone/"));
	const { data } = p.store.held.get(place).value;

	p.store.held.get(place).value.data = data.slice(4) + data.slice(0, 4);
	assert.match((await p.ask({ action: "number" }, 5000 + GONE_MS)).number, /^[0-9a-f]{32}$/);
	assert.match(place, /^gone\/main\/\d+\/[0-9a-f]{40}$/);
	assert.doesNotMatch(readable(p.store), /["/]sam["/]|0102030405060708|Kitchen/i);
	p.store.keys = () => Promise.reject(new Error("the store is away"));
	await assert.rejects(newNumber(p.store), /away/); // that one does need it
});

// --------------------------------------------------- who can find a Cato ---

test("with the Cato, anyone is taken off; with a sign-in alone, only oneself", async () => {
	const { p, of } = await shared();
	const names = (list) => list.map(({ name, you }) => (you ? `${name}, you` : name));
	const { people } = await p.send("list", {}, 3000, { account: "good" });

	assert.deepEqual(names(people), ["Pat", "Sam, you"]);
	assert.deepEqual(names((await p.send("list", {}, 3000)).people), ["Pat", "Sam"]);
	const [pat] = people;

	// Neither another Cato, nor a made-up name, nor a sign-in alone takes them off.
	await p.send("remove", { secret: 8 }, 3000, { who: pat.who, account: "good" });
	for (const who of [undefined, null, "", "0".repeat(40), { who: pat.who }]) {
		assert.equal((await p.send("remove", {}, 3000, { who })).people.length, 2);
	}
	await assert.rejects(p.alone("remove", "good", 3000, { of, who: pat.who }), /base64/);
	assert.deepEqual(names((await p.send("remove", {}, 4000, { who: pat.who, account: "good" })).people), ["Sam, you"]);
	assert.deepEqual((await p.alone("find", "other")).catos, []);
	for (const [action, more] of [["restore", { at: 1000 }], ["compare", { at: 1000 }]]) {
		await assert.rejects(p.send(action, OTHER, 5000, { of, account: "other", ...more }), /no longer there/);
	}
	await assert.rejects(p.alone("hide", "other", 5000, { of }), /no longer there/);
	assert.equal((await p.alone("find", "good")).catos.length, 1);
	assert.deepEqual((await p.alone("leave", "good", 6000, { of })).catos, []);
	assert.deepEqual((await p.send("list", {}, 6000)).backups.length, 2); // they stay, for the Cato itself
	assert.equal([...p.store.held.keys()].filter((key) => key.startsWith("person/")).length, 0);
	// Connected again while signed in: noted again.
	await p.send("save", {}, 7000, { account: "other" });
	assert.equal((await p.alone("find", "other", 8000)).catos.length, 1);
});

test("taken off: also from what could be brought back", async () => {
	const { p, of } = await shared();
	const { people } = await p.send("list", {}, 3000);

	await p.alone("hide", "good", 4000, { of });
	await p.send("remove", {}, 5000, { who: people.find(({ name }) => name === "Pat").who });
	await assert.rejects(p.alone("back", "other", 6000, { of }), /no longer there/);
	assert.deepEqual((await p.alone("find", "other", 6000)).deleted, []);
	assert.equal((await p.alone("find", "good", 6000)).deleted.length, 1);
	await p.alone("leave", "good", 7000, { of });
	assert.deepEqual((await p.send("back", {}, 8000)).people, []);
});

test("at the same moment: deleted and saved, taken off and restored, brought back and saved", async () => {
	for (const saveFirst of [true, false]) {
		const { p, of } = await shared();
		const jobs = [() => p.send("save", { settings: { "tap/x": "1" } }, 5000), () => p.alone("hide", "good", 5000, { of })];

		await Promise.all((saveFirst ? jobs : jobs.reverse()).map((job) => job()));
		await Promise.all([p.send("save", { settings: { "tap/x": "2" } }, 6000), p.alone("back", "good", 6000, { of })]);
		assert.deepEqual((await p.send("list", {}, 7000)).backups.map(({ at }) => at), [6000, 5000, 2000, 1000]);
	}
	const { p, of } = await shared();
	const { people } = await p.send("list", {}, 3000);
	const [, restore] = await Promise.allSettled([p.send("remove", {}, 5000, { who: people[1].who }),
		p.send("restore", OTHER, 5000, { of, at: 1000, account: "good" })]);
	const { retired, people: left } = await p.send("list", {}, 6000);

	// Given out before, or refused: never given out without the original knowing.
	assert.equal(retired, restore.status === "fulfilled" ? 5000 : undefined);
	assert.deepEqual(left.map(({ name }) => name), ["Pat"]);
	const both = await Promise.allSettled([1, 2].map(() => p.alone("hide", "other", 8000, { of })));

	assert.ok(both.some(({ status }) => status === "fulfilled"));
	assert.equal((await p.alone("find", "other", 9000)).deleted[0].backups.length, 2);
});

test("a save begun before a deletion is refused, whatever was saved or deleted since", async () => {
	const p = page();
	const early = await p.proof({}, 1000);
	const later = await p.proof({ settings: { "tap/x": "later" } }, 3000);

	await p.send("save", { settings: { "tap/x": "0" } }, 1000);
	await p.send("erase", {}, 2000);
	await p.ask({ action: "save", ...later }, 3500);
	await assert.rejects(p.ask({ action: "save", ...early }, 4000), /deleted meanwhile/);
	// Of two deletions, the one that began first may be done last.
	const between = await p.proof({}, 5000);

	await p.send("erase", {}, 6000);
	await p.send("erase", {}, 4500);
	await assert.rejects(p.ask({ action: "save", ...between }, 6500), /deleted meanwhile/);
	assert.deepEqual((await p.send("list", {}, 7000)).backups, []);
});

test("taken off, and noted again by a save at that moment: the account still finds the Cato", async () => {
	const { p, of } = await shared();
	const [who] = (await p.send("list", {}, 3000)).people.filter(({ name }) => name === "Sam").map((person) => person.who);
	const { delete: remove } = p.store;

	p.store.delete = async (key) => {
		if (key.startsWith("person/")) {
			p.store.delete = remove;
			await p.send("save", { settings: { "tap/x": "new" } }, 5000, { account: "good" }); // finds its note still there
		}
		return remove(key);
	};
	assert.deepEqual((await p.send("remove", {}, 5000, { who })).people.map(({ name }) => name), ["Sam", "Pat"]);
	assert.deepEqual((await p.alone("find", "good", 6000)).catos.map((cato) => cato.of), [of]);
});

test("no two backups of a Cato have the same date: it is what tells one from another", async () => {
	const { p, of } = await shared();
	const save = (x) => p.send("save", { settings: { "tap/x": x } }, 5000);

	await Promise.all(["1", "2"].map(save));
	assert.deepEqual((await p.send("list", {}, 6000)).backups.map(({ at }) => at), [5001, 5000, 2000, 1000]);
	await p.alone("hide", "good", 6000, { of });
	await save("3");
	await p.send("back", {}, 7000);
	assert.deepEqual((await p.send("list", {}, 7000)).backups.map(({ at }) => at), [5002, 5001, 5000, 2000, 1000]);
});

test("the site says whether the last backup is the Cato as it is", async () => {
	const p = page();

	assert.equal((await p.send("list")).kept, false);
	assert.equal((await p.send("save")).kept, true);
	assert.equal((await p.send("list")).kept, true);
	assert.equal((await p.send("list", { settings: { "tap/x": "1" } })).kept, false);
	await p.send("save", { settings: { "tap/x": "1" } }, 2000);
	assert.equal((await p.send("list")).kept, false); // it is there, but not the last
	assert.equal((await p.send("delete", {}, 3000, { at: 2000 })).kept, true);
});

test("one backup deleted: the others stay, and a save at the same moment is kept", async () => {
	const p = page();

	for (const n of [1, 2, 3]) {
		await p.send("save", { settings: { n: String(n) } }, n * 1000);
	}
	const [left] = await Promise.all([p.send("delete", {}, 4000, { at: 2000 }), p.send("save", { settings: { n: "4" } }, 4000)]);

	assert.ok(!left.backups.some(({ at }) => at === 2000));
	assert.deepEqual((await p.send("list", {}, 5000)).backups.map(({ at }) => at), [4000, 3000, 1000]);
	await assert.rejects(p.send("delete", {}, 5000, { at: 2000 }), /no longer there/);
	await assert.rejects(p.send("delete", { secret: 8 }, 5000, { at: 1000 }), /no longer there/);
	for (const at of [4000, 3000, 1000]) {
		await p.send("delete", {}, 6000, { at });
	}
	assert.deepEqual((await p.send("list", {}, 7000)).backups, []);
	assert.equal((await p.send("save", {}, 8000)).backups.length, 1);
});

test("not onto older firmware", async () => {
	const p = page();

	await p.send("save", { firmware: "0.26.0" }, 1000);
	assert.equal((await p.send("compare", { firmware: "0.25.9" }, 2000, { at: 1000 })).newer, "0.26.0");
	assert.equal((await p.send("compare", { firmware: "0.26.0" }, 2000, { at: 1000 })).newer, null);
	await assert.rejects(p.send("restore", { firmware: "0.25.9" }, 2000, { at: 1000 }), /Upgrade the Cato first/);
	assert.ok(newer("0.10.0", "0.9.9") && newer("1.0.0", "0.99.99") && !newer("0.9.9", "0.10.0") && !newer("1.2.3", "1.2.3"));
});

test("what would change is told without a value, but for the names people gave", () => {
	const entry = (name, value) => ({ name, value: Buffer.from(value) });
	const bond = (first, name) => Buffer.concat([Buffer.from([1, 6, 5, 4, 3, 2, first]), Buffer.from(name + "\0\0")]);
	const got = compare(
		[entry("bt/name", "Kitchen"), entry("same", "x"), entry("tap/x", "SECRETA"), entry("bt/keys/bb02030405061", "K1"), entry("app/bond/0", bond(0xbb, "TV"))],
		[entry("bt/name", "Bedroom"), entry("same", "x"), entry("tap/x", "SECRETB"), entry("bt/keys/aa02030405061", "K2"), entry("app/bond/0", bond(0xaa, "Mac")), entry("bt/keys/cc02030405060", "K3")],
	);

	assert.deepEqual(got.changes, [
		{ name: "bt/keys/aa02030405061", how: "added" }, { name: "bt/keys/cc02030405060", how: "added" },
		{ name: "bt/name", how: "changed" }, { name: "tap/x", how: "changed" }, { name: "app/bond/0", how: "changed" },
		{ name: "bt/keys/bb02030405061", how: "removed" },
	]);
	assert.deepEqual(got.names, { "bt/name": ["Kitchen", "Bedroom"] });
	assert.deepEqual(got.devices, { back: ["Mac", ""], gone: ["TV"] });
	assert.ok(!JSON.stringify(got).includes("SECRET") && !/K[123]/.test(JSON.stringify(got)));
});

// ------------------------------------------------------- the TV buttons ---

const PICTURES = Object.fromEntries(["red", "green", "blue"].map((name) => {
	const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(`PICTURE-${name}`)]);

	return [name, { crc: crcText(bytes), data: bytes.toString("base64") }];
}));

/** A Cato's TV buttons as MyCato sends them. buttons: name -> its picture (of PICTURES), or null. without: pictures not sent. */
function tvButtons(buttons, { without = [] } = {}) {
	const list = Buffer.from(JSON.stringify({ v: 1, brand: "sony", buttons: Object.entries(buttons).map(([name, picture]) =>
		({ id: name, name, steps: [], ...(picture && { picture: PICTURES[picture].crc }) })) }));

	return { crc: crcText(list), list: list.toString("base64"), pictures: Object.fromEntries(Object.values(buttons)
		.filter((one) => one && !without.includes(one)).map((one) => [PICTURES[one].crc, PICTURES[one].data])) };
}

/** A Cato's record, read as the site does. */
function recordOf(p, { id = "0102030405060708", secret = 7 } = {}) {
	const name = recordName(privateKey, { id, secret: Buffer.alloc(16, secret) });
	const { iv, data } = p.store.held.get(name).value;
	const bytes = Buffer.from(data, "base64");
	const decipher = createDecipheriv("aes-256-gcm", Buffer.from(hkdfSync("sha256", privateKey, Buffer.from(id, "hex"), "cato archive record v1", 32)),
		Buffer.from(iv, "base64"));

	decipher.setAAD(Buffer.from(name));
	return JSON.parse(decipher.update(bytes.subarray(0, -16)).toString());
}

const filesIn = (p, cato) => Object.keys(recordOf(p, cato).files ?? {}).sort();
const crcs = (...sent) => [...new Set(sent.flatMap(({ crc, pictures }) => [crc, ...Object.keys(pictures)]))].sort();
const mine = { account: "good" };
/** All that MyCato is given to put back a backup. */
const reply = (p, cato, at, more = {}) => p.send("restore", cato, 5000, { at, ...more });

test("a checksum is the one the Cato writes", () => {
	for (const bytes of [Buffer.alloc(0), Buffer.from("123456789"), randomBytes(5000)]) {
		assert.equal(crcText(bytes), crc32(bytes).toString(16).padStart(8, "0"));
	}
	assert.equal(crcText(Buffer.from("123456789")), "cbf43926");
});

test("TV buttons are kept with a backup, and come back as they were", async () => {
	const p = page();
	const tv = tvButtons({ Films: "red", News: null, Radio: "red" });

	assert.equal((await p.send("save", {}, 1000, { tv })).saved, true);
	assert.deepEqual((await reply(p, {}, 1000)).tv, tv);
	assert.ok(!readable(p.store).includes("PICTURE-red"));
	assert.ok(!JSON.stringify(await p.send("list")).includes(tv.crc));
});

test("a change of the TV buttons alone is a new backup, and without a change it is not", async () => {
	const p = page();
	const [a, b] = [tvButtons({ Films: "red" }), tvButtons({ Films: "red", News: "green" })];

	await p.send("save", {}, 1000, { tv: a });
	assert.equal((await p.send("save", {}, 2000, { tv: a })).saved, false);
	const { saved, backups } = await p.send("save", {}, 3000, { tv: b });

	assert.deepEqual([saved, backups.length], [true, 2]);
	assert.equal((await p.send("save", {}, 4000, { tv: null })).saved, true); // taken off
	assert.deepEqual((await reply(p, {}, 1000)).tv, a);
	assert.deepEqual((await reply(p, {}, 3000)).tv, b);
	assert.equal((await reply(p, {}, 4000)).tv, null);
});

test("each list and picture is kept once, for as long as a backup has it", async () => {
	const p = page();
	const [a, b] = [tvButtons({ Films: "red", News: "green" }), tvButtons({ Films: "red", Radio: "blue" })];

	await p.send("save", {}, 1000, { tv: a });
	await p.send("save", { settings: { n: "1" } }, 2000, { tv: a });
	assert.deepEqual(filesIn(p), crcs(a));
	await p.send("save", { settings: { n: "2" } }, 3000, { tv: b });
	assert.deepEqual(filesIn(p), crcs(a, b));
	await p.send("delete", {}, 4000, { at: 1000 });
	assert.deepEqual(filesIn(p), crcs(a, b));
	await p.send("delete", {}, 5000, { at: 2000 });
	assert.deepEqual(filesIn(p), crcs(b));
	for (let i = 0; i < BACKUPS_MAX; i++) {
		await p.send("save", { settings: { m: String(i) } }, 6000 + i * 1000, { tv: null });
	}
	assert.deepEqual(filesIn(p), []);
});

test("not known where MyCato is: the last backup's stay, and that is no change", async () => {
	const p = page();
	const tv = tvButtons({ Films: "red" });

	await p.send("save", {}, 1000, { tv });
	assert.equal((await p.send("save", {}, 2000)).saved, false);
	assert.equal((await p.send("save", { settings: { n: "1" } }, 3000)).saved, true);
	assert.deepEqual((await reply(p, {}, 3000)).tv, tv);
	assert.deepEqual((await reply(p, {}, 1000)).tv, tv);
});

test("a backup from before they were in one: a Cato that has none is as it was, and a restore says nothing of them", async () => {
	const p = page();

	await p.send("save", {}, 1000);
	assert.equal((await reply(p, {}, 1000)).tv, undefined);
	assert.equal(JSON.stringify(await reply(p, {}, 1000)).includes('"tv"'), false);
	assert.equal((await p.send("compare", {}, 1500, { at: 1000, tv: { crc: "12345678" } })).tv, undefined);
	assert.equal((await p.send("list", {}, 1500, { tv: null })).kept, true);
	assert.equal((await p.send("list", {}, 1500, { tv: { crc: "12345678" } })).kept, false);
	assert.equal((await p.send("save", {}, 2000, { tv: null })).saved, false);
	assert.equal((await reply(p, {}, 1000)).tv, null); // seen since: it had none
	assert.equal((await p.send("save", {}, 3000, { tv: tvButtons({ Films: null }) })).saved, true);
});

test("the site says whether the last backup has the TV buttons there are, and what a restore would do to them", async () => {
	const p = page();
	const [a, b] = [tvButtons({ Films: "red" }), tvButtons({ News: null })];
	const kept = async (tv, now = 5000) => (await p.send("list", {}, now, { tv })).kept;
	const changes = async (at, tv) => (await p.send("compare", {}, 5000, { at, tv })).tv;

	await p.send("save", {}, 1000, { tv: a });
	assert.deepEqual([await kept({ crc: a.crc }), await kept({ crc: b.crc }), await kept(null), await kept(undefined)], [true, false, false, true]);
	await p.send("save", {}, 2000, { tv: null });
	assert.deepEqual([await kept({ crc: a.crc }), await kept(null)], [false, true]);
	assert.deepEqual([await changes(1000, { crc: a.crc }), await changes(1000, { crc: b.crc }), await changes(1000, null), await changes(1000, undefined)],
		[undefined, true, true, true]);
	assert.deepEqual([await changes(2000, null), await changes(2000, { crc: a.crc })], [undefined, true]);
});

test("they go onto a replacement, whose own backups stay its own", async () => {
	const p = page();
	const tv = tvButtons({ Films: "red" });
	const other = { id: "0a0b0c0d0e0f0102", secret: 3 };

	await p.send("save", {}, 1000, { tv, ...mine });
	const [{ of }] = (await p.alone("find", "good")).catos;

	assert.equal((await p.send("compare", other, 2000, { at: 1000, of, tv: null, ...mine })).tv, true);
	assert.deepEqual((await reply(p, other, 1000, { of, ...mine })).tv, tv);
	await p.send("save", other, 6000, { tv, ...mine });
	assert.deepEqual(filesIn(p, other), crcs(tv));
	await p.send("erase", {}, 7000);
	assert.deepEqual(filesIn(p, other), crcs(tv));
	assert.equal(recordOf(p).files, undefined);
});

test("deleted with a sign-in alone, they come back with the backups, and go for good with them", async () => {
	const p = page();
	const [a, b] = [tvButtons({ Films: "red" }), tvButtons({ News: "green" })];
	const hide = async (now) => p.alone("hide", "good", now, { of: (await p.alone("find", "good", now)).catos[0].of });

	await p.send("save", {}, 1000, { tv: a, ...mine });
	await hide(2000);
	assert.deepEqual(filesIn(p), crcs(a));
	await p.send("save", {}, 3000, { tv: b });
	assert.deepEqual(filesIn(p), crcs(a, b)); // it goes on beside them
	await p.send("delete", {}, 4000, { at: 3000 });
	assert.deepEqual(filesIn(p), crcs(a)); // the only one: what could come back stays
	await p.send("back", {}, 5000);
	assert.deepEqual((await reply(p, {}, 1000)).tv, a);
	await hide(6000);
	await p.send("save", {}, 7000, { tv: b });
	await p.send("drop", {}, 8000);
	assert.deepEqual(filesIn(p), crcs(b));
	await p.send("save", {}, 9000, { tv: b, ...mine });
	await hide(10_000);
	await p.ask({ action: "number" }, 10_000 + GONE_MS);
	assert.equal(recordOf(p).files, undefined);
});

test("of two saves at once with other TV buttons, both have theirs", async () => {
	const p = page();
	const all = ["red", "green", "blue"].map((name) => tvButtons({ [name]: name }));
	const saves = await Promise.all(all.map((tv, i) => p.send("save", { settings: { n: String(i) } }, 1000, { tv })));

	assert.ok(saves.every(({ saved }) => saved));
	assert.deepEqual(filesIn(p), crcs(...all));
	assert.deepEqual((await Promise.all((await p.send("list")).backups.map(({ at }) => reply(p, {}, at)))).map(({ tv }) => tv.crc).sort(),
		all.map(({ crc }) => crc).sort());
});

test("a picture that could not be read comes with a later backup, to those before it too", async () => {
	const p = page();
	const [part, whole] = [tvButtons({ Films: "red", News: "green" }, { without: ["green"] }), tvButtons({ Films: "red", News: "green" })];

	await p.send("save", {}, 1000, { tv: part });
	assert.deepEqual((await reply(p, {}, 1000)).tv, part);
	assert.equal((await p.send("save", {}, 2000, { tv: whole })).saved, false);
	assert.deepEqual((await reply(p, {}, 1000)).tv, whole);
	await p.send("save", { settings: { n: "1" } }, 3000, { tv: part }); // ...and one is not lost again
	assert.deepEqual((await reply(p, {}, 3000)).tv, whole);
});

test("what is not whole, not buttons, or too much is refused, and nothing is kept", async () => {
	const p = page();
	const tv = tvButtons({ Films: "red" });
	const file = (bytes) => ({ crc: crcText(bytes), list: bytes.toString("base64") });
	const large = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), randomBytes(n - 3)]);
	const withPictures = (all) => {
		const list = Buffer.from(JSON.stringify({ v: 1, buttons: all.map((bytes) => ({ picture: crcText(bytes) })) }));

		return { ...file(list), pictures: Object.fromEntries(all.map((bytes) => [crcText(bytes), bytes.toString("base64")])) };
	};

	for (const [sent, why] of [
		[{ ...tv, crc: "00000000" }, /whole/], [{ ...tv, list: `${tv.list.slice(0, -4)}AAAA` }, /whole/], [{ ...tv, list: "%%" }, /whole/],
		[{ ...tv, list: undefined }, /whole/], [{ ...tv, pictures: { [PICTURES.red.crc]: PICTURES.blue.data } }, /whole/], [5, /whole/],
		[{ ...tv, pictures: { [PICTURES.red.crc]: 7 } }, /whole/], [file(Buffer.from("no list")), /Not a list/], [file(Buffer.from("null")), /Not a list/],
		[file(Buffer.from('{"buttons":5}')), /Not a list/], [file(Buffer.alloc(48 * 1024 + 1, 32)), /whole/],
		[withPictures([large(16 * 1024 + 1)]), /whole/], [withPictures(Array.from({ length: 16 }, () => large(16 * 1024))), /more than/],
	]) {
		await assert.rejects(p.send("save", {}, 1000, { tv: sent }), why);
	}
	assert.deepEqual((await p.send("list")).backups, []);
	const most = withPictures(Array.from({ length: 15 }, () => large(16 * 1024)));

	assert.equal((await p.send("save", {}, 1000, { tv: most })).saved, true);
	assert.ok(JSON.stringify({ action: "save", number: NUMBER, message: "A".repeat(MESSAGE_MAX * 4 / 3 + 4), account: "x".repeat(2000), tv: most }).length < BODY_MAX);
	// Pictures that no button has are not kept, whatever they are called.
	assert.deepEqual(Object.keys(tvOf({ ...tv, pictures: { ...tv.pictures, ["__proto__x"]: "AA==", [PICTURES.blue.crc]: PICTURES.blue.data } }).files).sort(), crcs(tv));
	// Those of the TVs that have buttons of their own are (web/tvstore.js, v 2).
	const list = Buffer.from(JSON.stringify({ v: 2, buttons: [{ picture: PICTURES.red.crc }], tvs: { "0a0b0c0d": [{ picture: PICTURES.blue.crc }], "01020304": 5 } }));
	const several = { ...file(list), pictures: { [PICTURES.red.crc]: PICTURES.red.data, [PICTURES.blue.crc]: PICTURES.blue.data } };

	assert.deepEqual(Object.keys(tvOf(several).files).sort(), crcs(several));
});
