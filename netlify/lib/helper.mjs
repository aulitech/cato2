// SPDX-License-Identifier: MIT
//
// Helper sessions (web/helper.js): what the site keeps while two browsers
// find each other. The user's MyCato makes an invitation with its half of a
// WebRTC connection (the offer); the helper, signed in, reads it and leaves
// the other half (the answer) with their name, which the site takes from
// their signed account token; the user's MyCato reads that back, and lets the
// helper in or not. From then on the two browsers talk directly: nothing of
// the Cato passes through here.
//
// An invitation works once, for INVITE_TTL_MS, and only the first answer is
// taken (a conditional write). It is deleted once the user lets the helper in
// or cancels it, and kept a little once declined, for the helper to hear so;
// never longer than INVITE_TTL_MS.
//
// Diagnostics: a user's MyCato in Developer mode, with Let MyCato's
// diagnostics in, keeps an invitation of its own out while its Cato is
// connected (diag: true, DIAG_TTL_MS). Only the accounts the site names
// (HELPER_DIAGNOSTICS_ACCOUNTS: verified email addresses) may list those
// ("diagnose") or answer them, and an answer from one is marked so, for the
// user's MyCato to let it in without asking; such a session only reads,
// unless the user gives control.
//
// The store is anything with get(key) -> { value, etag } | null,
// set(key, value, { onlyIfNew | onlyIfMatch, expires, diag }) -> boolean
// (written), delete(key), and keys() -> [{ key, expires, diag }] for the
// clearing out and the diagnostics list: Netlify Blobs on the site
// (netlify/functions/helper.mjs), a Map in tests.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "./common.mjs";

export const INVITE_TTL_MS = 10 * 60 * 1000;
// A diagnostics invitation: made again by the user's MyCato as it ends.
export const DIAG_TTL_MS = 30 * 60 * 1000;
const DIAG_LIST_MAX = 20;
// A declined invitation is kept a little, for the helper to hear it was.
const DECLINED_TTL_MS = 2 * 60 * 1000;
// 32 letters and digits, none that look alike: 10 of them, 50 bits.
const CODE_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 10;
const SDP_MAX = 20000;
const NAME_MAX = 64;
const CLEAR_MAX = 50; // invitations looked at for clearing out, per new one

// Without a relay: STUN finds each browser's address, and the two connect directly or not at all.
export const STUN_ONLY = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];

const digest = (text) => createHash("sha256").update(text).digest();

function newCode() {
	return [...randomBytes(CODE_LENGTH)].map((byte) => CODE_ALPHABET[byte & 31]).join("");
}

/** A code as typed or pasted: its letters and digits, or "" if it cannot be one. */
export function cleanCode(code) {
	const clean = String(code ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

	return clean.length === CODE_LENGTH && [...clean].every((c) => CODE_ALPHABET.includes(c)) ? clean : "";
}

function text(value, max, what) {
	const clean = String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();

	if (clean.length > max) {
		throw new HttpError(400, `${what} is too long.`);
	}
	return clean;
}

function description(value, type) {
	if (!value || value.type !== type || typeof value.sdp !== "string" || !value.sdp ||
	    value.sdp.length > SDP_MAX) {
		throw new HttpError(400, `Not a WebRTC ${type}.`);
	}
	return { type, sdp: value.sdp };
}

const GONE = "This invitation has ended, or there never was one. Ask for a new link.";

async function find(store, code, now) {
	const clean = cleanCode(code);
	const found = clean ? await store.get(clean) : null;

	if (!found || found.value.expires <= now) {
		throw new HttpError(404, GONE);
	}
	return { code: clean, ...found };
}

function ownerOnly(record, secret) {
	const given = digest(String(secret ?? ""));

	if (!timingSafeEqual(given, Buffer.from(record.secret, "base64url"))) {
		throw new HttpError(403, "Only the MyCato that made this invitation can do that.");
	}
}

/** The helper as the user sees them: from the account token, never from what the helper says. */
function helperOf(who) {
	const email = (who.emails || []).find((entry) => entry.primary)?.email || who.emails?.[0]?.email || "";

	return {
		name: who.name || (who.provider === "github" ? who.login : "") || email || "Someone",
		login: who.provider === "github" ? who.login : "",
		email,
		provider: who.provider,
	};
}

/** Whether the signed-in account is one of the site's diagnostics accounts. */
function diagnostician(who, accounts) {
	const wanted = new Set(accounts.map((email) => email.trim().toLowerCase()).filter(Boolean));

	return (who.emails || []).some((entry) => wanted.has(String(entry.email || "").toLowerCase()));
}

/** Throws away invitations that have ended: a few at a time, as new ones are made. */
async function clearOut(store, now) {
	try {
		for (const { key, expires } of (await store.keys()).slice(0, CLEAR_MAX)) {
			if (!(expires > now)) {
				await store.delete(key);
			}
		}
	} catch (err) {
		console.error("helper: clearing out", err);
	}
}

/**
 * One call: body.action, then what it needs.
 *
 *   invite  { offer, cato, user, diag }  the user's: -> { code, secret, expires }
 *   look    { code, token }              the helper's: -> { offer, cato, user, expires }
 *   answer  { code, token, answer }      the helper's: -> { ok }; 409 once answered
 *   wait    { code, secret }             the user's: -> { answer, helper } | { waiting }
 *   allow   { code, secret }             the user's, having let the helper in: -> { ok }
 *   decline { code, secret }             the user's: -> { ok }
 *   cancel  { code, secret }             the user's: -> { ok }
 *   status  { code, token }              the helper's: -> { state: "waiting" | "seen" | "declined" }
 *   ice     { token }                    either's, signed in: -> { iceServers, relay }
 *   diagnose { token }                   a diagnostics account's: -> { waiting: [{ code, cato, user, expires }] }
 *
 * who(token) is the signed-in account, or throws 401. relay() gives
 * short-lived ICE servers with a TURN relay, or null where none is set up.
 * diagnostics: the email addresses of the diagnostics accounts.
 */
export async function helperAction(body, { store, who, relay = async () => null, diagnostics = [],
	now = Date.now() }) {
	switch (body?.action) {
	case "ice": {
		// Signed in only: anyone holding relay credentials can send through it, at the site's cost.
		who(body.token);
		const iceServers = await relay();

		return iceServers ? { iceServers, relay: true } : { iceServers: STUN_ONLY, relay: false };
	}
	case "invite": {
		const offer = description(body.offer, "offer");
		const secret = randomBytes(24).toString("base64url");
		const diag = body.diag === true;
		const record = {
			offer,
			cato: text(body.cato, NAME_MAX, "The Cato's name"),
			user: text(body.user, NAME_MAX, "The user's name"),
			diag,
			expires: now + (diag ? DIAG_TTL_MS : INVITE_TTL_MS),
			secret: digest(secret).toString("base64url"),
			answer: null,
			helper: null,
			seen: false,
			declined: false,
		};

		await clearOut(store, now);
		for (let tries = 0; tries < 5; tries++) {
			const code = newCode();

			if (await store.set(code, record, { onlyIfNew: true, expires: record.expires, diag })) {
				return { code, secret, expires: record.expires };
			}
		}
		throw new HttpError(503, "Could not make an invitation: try again.");
	}
	case "look": {
		const account = who(body.token);
		const helper = helperOf(account);
		const { value } = await find(store, body.code, now);

		if (value.diag && !diagnostician(account, diagnostics)) {
			throw new HttpError(403, "This invitation is for MyCato's diagnostics only.");
		}
		if (value.answer) {
			throw new HttpError(409, "Someone has already answered this invitation. Ask for a new link.");
		}
		return { offer: value.offer, cato: value.cato, user: value.user, expires: value.expires, you: helper.name };
	}
	case "answer": {
		const account = who(body.token);
		const answer = description(body.answer, "answer");
		const { code, value, etag } = await find(store, body.code, now);

		if (value.diag && !diagnostician(account, diagnostics)) {
			throw new HttpError(403, "This invitation is for MyCato's diagnostics only.");
		}
		// The user's MyCato lets a diagnostics account in without asking: only on its own invitation.
		const helper = { ...helperOf(account), diag: value.diag === true };

		if (value.answer ||
		    !await store.set(code, { ...value, answer, helper },
			    { onlyIfMatch: etag, expires: value.expires, diag: value.diag === true })) {
			throw new HttpError(409, "Someone has already answered this invitation. Ask for a new link.");
		}
		return { ok: true };
	}
	case "wait": {
		const { code, value, etag } = await find(store, body.code, now);

		ownerOnly(value, body.secret);
		if (!value.answer) {
			return { waiting: true, expires: value.expires };
		}
		if (!value.seen) {
			// For the helper's status: the user has it, and is deciding.
			await store.set(code, { ...value, seen: true },
				{ onlyIfMatch: etag, expires: value.expires, diag: value.diag === true });
		}
		return { answer: value.answer, helper: value.helper };
	}
	case "allow":
	case "decline":
	case "cancel": {
		const { code, value } = await find(store, body.code, now);

		ownerOnly(value, body.secret);
		if (body.action === "decline" && value.answer) {
			const expires = Math.min(value.expires, now + DECLINED_TTL_MS);

			await store.set(code, { ...value, offer: null, answer: null, declined: true, expires },
				{ expires, diag: value.diag === true });
		} else {
			await store.delete(code);
		}
		return { ok: true };
	}
	case "status": {
		who(body.token);
		const found = await store.get(cleanCode(body.code));

		// Gone: let in (allow deletes it), cancelled, or ended.
		if (!found || found.value.expires <= now) {
			return { state: "gone" };
		}
		return { state: found.value.declined ? "declined" : found.value.seen ? "seen" : "waiting" };
	}
	case "diagnose": {
		if (!diagnostician(who(body.token), diagnostics)) {
			throw new HttpError(403, "Only MyCato's diagnostics accounts can list the Catos waiting for them.");
		}
		const waiting = [];

		for (const { key, expires, diag } of await store.keys()) {
			if (!diag || !(expires > now) || waiting.length >= DIAG_LIST_MAX) {
				continue;
			}
			const found = await store.get(key);
			const value = found?.value;

			if (value?.diag && value.expires > now && value.offer && !value.answer) {
				waiting.push({ code: key, cato: value.cato, user: value.user, expires: value.expires });
			}
		}
		// The newest first: a Cato's MyCato renews its invitation, so its latest is its own.
		waiting.sort((a, b) => b.expires - a.expires);
		return { waiting };
	}
	default:
		throw new HttpError(400, "Unknown action.");
	}
}
