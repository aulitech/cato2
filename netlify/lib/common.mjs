// SPDX-License-Identifier: MIT
//
// What MyCato's server functions (netlify/functions) share: replies, the
// signed tokens that carry a signed-in user's GitHub login and verified
// email addresses, and the GitHub and Claude APIs.
//
// Set in the site's environment (Netlify: Site configuration > Environment
// variables); a function whose part is missing answers 503:
//
//   SESSION_SECRET              signs sign-in state and account tokens: 32+
//                               random characters. Changing it signs
//                               everyone out.
//   ACCOUNT_NOT_BEFORE          optional, a date (2026-12-01T00:00:00Z):
//                               sign-ins made before it are no longer
//                               renewed, and their users sign in again
//   GITHUB_OAUTH_CLIENT_ID      a GitHub OAuth App, for Sign in with GitHub
//   GITHUB_OAUTH_CLIENT_SECRET  (callback URL: <site>/api/auth-callback)
//   GOOGLE_OAUTH_CLIENT_ID      a Google OAuth client (web application), for
//   GOOGLE_OAUTH_CLIENT_SECRET  Sign in with Google (redirect URI:
//                               <site>/api/auth-google-callback)
//                               Either sign-in, or both, may be set up.
//   REPORT_REPO                 "owner/name" the reports' issues go to
//   REPORT_FILES_REPO           "owner/name" their files go to (recordings,
//                               logs, screenshots), on its "reports" branch;
//                               REPORT_REPO if not set
//   GITHUB_REPORT_TOKEN         a token that may write contents to
//                               REPORT_FILES_REPO (fine-grained: Contents
//                               read and write) and, with no
//                               GITHUB_ISSUES_TOKEN, issues to REPORT_REPO
//   GITHUB_ISSUES_TOKEN         a token that may write issues to REPORT_REPO
//                               (fine-grained: Issues read and write, and
//                               nothing else), so that a public code
//                               repository's token cannot touch its code
//
//   A reporter's email addresses never go in the issue: they are kept in the
//   report's folder of REPORT_FILES_REPO, and only if that repository is private.
//
//   ANTHROPIC_API_KEY          Claude, which helps write the report
//   CLAUDE_MODEL                optional, default claude-opus-5-5

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Text from outside made fit to keep: trimmed, at most max characters, and
 * without control characters and those that disguise text, as the page cleans
 * its fields (web/textclean.js). Not relied on the page for: anyone can call
 * these functions. "" for what is no text.
 */
export function cleanText(value, max) {
	return typeof value !== "string" ? "" : value.replace(/\r\n?|[\u2028\u2029]/g, "\n")
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, "")
		.trim().slice(0, max).replace(/[\ud800-\udbff]$/, "").toWellFormed();
}

export const env = (name) => process.env[name] || "";

export function json(body, status = 200, headers = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
	});
}

export class HttpError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

/*
 * The iOS app (mobile/) serves its pages from capacitor://localhost and calls
 * this site from there, so the browser engine in it asks first (CORS). Only
 * that origin is let in: no web page can have it. The calls carry the account
 * token in their body, never a cookie, so letting it in gives it nothing a
 * page of this site would not have.
 */
const APP_ORIGINS = new Set(["capacitor://localhost"]);

/** Runs a handler, turning an HttpError (or anything else) into a JSON reply. */
export function handle(fn) {
	return async (req, context) => {
		const origin = req.headers.get("origin");
		const cors = APP_ORIGINS.has(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : null;

		if (req.method === "OPTIONS" && cors) {
			return new Response(null, { status: 204, headers: { ...cors,
				"Access-Control-Allow-Methods": "GET, POST",
				"Access-Control-Allow-Headers": "Content-Type",
				"Access-Control-Max-Age": "600" } });
		}
		let response;

		try {
			response = await fn(req, context);
		} catch (err) {
			if (err instanceof HttpError) {
				response = json({ error: err.message }, err.status);
			} else {
				console.error(err);
				response = json({ error: "Something went wrong on the server." }, 500);
			}
		}
		if (!cors) {
			return response;
		}
		const headers = new Headers(response.headers);

		for (const [name, value] of Object.entries(cors)) {
			headers.set(name, value);
		}
		return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
	};
}

export function need(...names) {
	const missing = names.filter((name) => !env(name));

	if (missing.length) {
		throw new HttpError(503, `Reporting is not set up on this site (${missing.join(", ")} missing).`);
	}
}

/** The request's JSON body, refused past maxBytes. */
export async function readJson(req, maxBytes) {
	if (req.method !== "POST") {
		throw new HttpError(405, "POST only");
	}
	const text = await req.text();

	if (text.length > maxBytes) {
		throw new HttpError(413, "Too large");
	}
	try {
		return JSON.parse(text);
	} catch {
		throw new HttpError(400, "Not JSON");
	}
}

// --------------------------------------------------------------- tokens ---

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");

function mac(text) {
	return createHmac("sha256", env("SESSION_SECRET")).update(text).digest();
}

/** A token: the payload, readable by anyone, and a signature only this site can make. */
export function sign(payload, ttlSeconds) {
	const now = Math.floor(Date.now() / 1000);
	const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds }));

	return `${body}.${b64url(mac(body))}`;
}

/**
 * The payload of a token this site signed and that has not expired, or null.
 * allowExpired takes an expired one too: for renewing a sign-in.
 */
export function verify(token, { allowExpired = false } = {}) {
	if (typeof token !== "string" || token.length > 8192 || !env("SESSION_SECRET")) {
		return null;
	}
	const [body, signature, extra] = token.split(".");

	if (!body || !signature || extra !== undefined) {
		return null;
	}
	const expected = mac(body);
	const given = Buffer.from(signature, "base64url");

	if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
		return null;
	}
	try {
		const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));

		return allowExpired || payload.exp > Date.now() / 1000 ? payload : null;
	} catch {
		return null;
	}
}

/** An account token's payload if it is one, and its sign-in is not from before ACCOUNT_NOT_BEFORE. */
function accountPayload(payload) {
	if (!payload || payload.kind !== "account" || !/^[A-Za-z0-9-]{1,64}$/.test(payload.login || "")) {
		return null;
	}
	const notBefore = Date.parse(env("ACCOUNT_NOT_BEFORE")) / 1000;

	// When the user signed in; a token from before that was recorded, when it was made.
	return notBefore && (payload.auth ?? payload.iat) < notBefore ? null : payload;
}

/**
 * The signed-in user a request's token names: { provider, login, name,
 * emails }. login is the GitHub login, or "g-<id>" for a Google account.
 */
export function account(token) {
	need("SESSION_SECRET");
	const payload = accountPayload(verify(token));

	if (!payload) {
		throw new HttpError(401, "Sign in again (Settings › Account).");
	}
	return { provider: "github", ...payload };
}

/**
 * The sign-in a token holds, to renew: signed by this site, of any age, and
 * not from before ACCOUNT_NOT_BEFORE; or null. A sign-in is kept until the
 * user signs out, so an old token is as good as a new one here.
 */
export function renewable(token) {
	need("SESSION_SECRET");
	return accountPayload(verify(token, { allowExpired: true }));
}

/**
 * How long one account token lasts. The page renews it while it is used
 * (auth-refresh), so the sign-in itself lasts until the user signs out.
 */
export const ACCOUNT_TTL = 30 * 24 * 3600;

/**
 * The account token for a user just signed in (auth: now), or renewed (auth:
 * when they signed in): only verified addresses go in it.
 */
export function accountToken({ provider, login, name, emails, auth }) {
	return sign({ kind: "account", provider, login, name: name || "", emails,
		      auth: auth ?? Math.floor(Date.now() / 1000) }, ACCOUNT_TTL);
}

/** Which sign-ins this site has set up. */
export function providers() {
	const secret = Boolean(env("SESSION_SECRET"));

	return {
		github: secret && Boolean(env("GITHUB_OAUTH_CLIENT_ID") && env("GITHUB_OAUTH_CLIENT_SECRET")),
		google: secret && Boolean(env("GOOGLE_OAUTH_CLIENT_ID") && env("GOOGLE_OAUTH_CLIENT_SECRET")),
	};
}

/**
 * The page a sign-in window ends on: it hands the answer (an account token,
 * or an error) to MyCato pages of this site only, and closes.
 */
export function signInPage(origin, message, ok) {
	const script = `
		const message = ${JSON.stringify(message).replace(/</g, "\\u003c")};
		// Straight to the page that opened this window; and, for when the trip
		// through the sign-in provider cut that link, to any MyCato page of this site.
		if (window.opener) {
			window.opener.postMessage(message, ${JSON.stringify(origin)});
		}
		if ("BroadcastChannel" in window) {
			new BroadcastChannel("cato-account").postMessage(message);
		}
		setTimeout(() => window.close(), ${ok ? 300 : 4000});`;
	const text = ok ? "Signed in. This window closes by itself." : `Not signed in: ${message.error}`;

	// The AULI tile (web/icons) reads on the light page and on a dark tab bar.
	return new Response(`<!doctype html><meta charset="utf-8"><title>MyCato sign-in</title>
<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">
<body style="font:15px system-ui,sans-serif;padding:24px"><img src="/icons/favicon.svg" alt="AULI" width="40" height="40" style="display:block;margin-bottom:16px">${text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c])}
<script>${script}</script>`, {
		status: ok ? 200 : 400,
		headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
			   "Content-Security-Policy": "default-src 'none'; img-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'" },
	});
}

/**
 * The end of a sign-in started by the iOS app (?app=1): Apple's sign-in
 * sheet hands a mycato: address back to the app that opened it, and to no
 * other. A token goes only on a tap: a web page could start the sign-in
 * itself, outside the app, and the address would then go to whichever app
 * claims mycato:, so the user sees who is signed in and chooses to go on.
 */
export function appSignInPage(message, ok) {
	const target = `mycato://signin#${new URLSearchParams(message.account ? { account: message.account } : { error: message.error })}`;

	if (!ok) {
		return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
	}
	const who = message.who.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

	return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MyCato sign-in</title>
<body style="font:17px system-ui,sans-serif;padding:24px;max-width:32em;margin:auto">
<img src="/icons/favicon.svg" alt="AULI" width="48" height="48" style="display:block;margin-bottom:16px">
<p>Signed in as <strong>${who}</strong>.</p>
<p><a href="${target.replace(/&/g, "&amp;")}" style="display:inline-block;padding:14px 28px;border-radius:10px;background:#1f9d55;color:#fff;font-weight:600;text-decoration:none">Back to MyCato</a></p>
<p style="color:#666;font-size:14px">Only if you started signing in from the MyCato app. If not, close this page.</p>`, {
		status: 200,
		headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
			   "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" },
	});
}

export const nonce = () => randomBytes(12).toString("base64url");

// --------------------------------------------------------------- GitHub ---

export async function github(path, { method = "GET", body, token = env("GITHUB_REPORT_TOKEN") } = {}) {
	const response = await fetch(`https://api.github.com/${path}`, {
		method,
		headers: {
			Accept: "application/vnd.github+json",
			Authorization: `Bearer ${token}`,
			"X-GitHub-Api-Version": "2022-11-28",
			"User-Agent": "MyCato-report",
			...(body ? { "Content-Type": "application/json" } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	const text = await response.text();
	let data = null;

	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		data = text;
	}
	return { ok: response.ok, status: response.status, data };
}

// The branch of REPORT_REPO that holds reports' files.
export const BRANCH = "reports";

/** Where the reports' issues go. */
export function reportRepo() {
	const repo = env("REPORT_REPO");

	if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
		throw new HttpError(503, "Reporting is not set up on this site (REPORT_REPO).");
	}
	return repo;
}

/** Where the reports' files go: REPORT_FILES_REPO, or the issues' repository. */
export function filesRepo() {
	const repo = env("REPORT_FILES_REPO");

	if (!repo) {
		return reportRepo();
	}
	if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
		throw new HttpError(503, "Reporting is not set up on this site (REPORT_FILES_REPO).");
	}
	return repo;
}

/** The token that makes issues: one for issues alone, or the one for everything. */
export const issuesToken = () => env("GITHUB_ISSUES_TOKEN") || env("GITHUB_REPORT_TOKEN");

/** Whether a repository is private; unknown (unreadable) counts as private. */
export async function isPrivateRepo(repo, token) {
	return (await github(`repos/${repo}`, { token })).data?.private !== false;
}

/** The folder of a report's files: reports/<login>/<report id>/. */
export const reportFolder = (login, id) => `reports/${login.toLowerCase()}/${id}/`;

/** The reports branch of repo, made (on its own, with no history) the first time. */
export async function ensureBranch(repo) {
	const found = await github(`repos/${repo}/git/ref/heads/${BRANCH}`);

	if (found.ok) {
		return;
	}
	const readme = { path: "README.md", mode: "100644", type: "blob",
			 content: "# Reports\n\nFiles attached to reports sent from MyCato's Help tab: one folder per report.\n" };
	let tree = await github(`repos/${repo}/git/trees`, { method: "POST", body: { tree: [readme] } });

	// A repository just made has no commit at all, and GitHub builds no tree
	// in one ("Git Repository is empty"): give it one first, on its default branch.
	if (tree.status === 409) {
		await github(`repos/${repo}/contents/README.md`, {
			method: "PUT",
			body: { message: "Reports from MyCato", content: Buffer.from(readme.content).toString("base64") },
		});
		tree = await github(`repos/${repo}/git/trees`, { method: "POST", body: { tree: [readme] } });
	}
	const commit = tree.ok && await github(`repos/${repo}/git/commits`, {
		method: "POST", body: { message: "Reports from MyCato", tree: tree.data.sha, parents: [] },
	});
	const ref = commit?.ok && await github(`repos/${repo}/git/refs`, {
		method: "POST", body: { ref: `refs/heads/${BRANCH}`, sha: commit.data.sha },
	});

	// Made meanwhile by another upload: as good.
	if (!ref?.ok && !(ref?.status === 422)) {
		throw new HttpError(502, "The reports could not be stored on GitHub.");
	}
}

/**
 * Stores one file (base64) on the reports branch of repo; true if it is there.
 * Other reports may be stored at the same moment: GitHub then refuses one of
 * the commits, which is simply made again.
 */
export async function putFile(repo, path, content, message) {
	let stored;

	for (let attempt = 0; attempt < 4; attempt++) {
		stored = await github(`repos/${repo}/contents/${path}`, {
			method: "PUT", body: { message, content, branch: BRANCH },
		});
		if (stored.ok || (stored.status !== 409 && stored.status !== 422)) {
			break;
		}
		// Already there: an earlier try that went through, though its answer was lost.
		if (stored.status === 422 && (await github(`repos/${repo}/contents/${path}?ref=${BRANCH}`)).ok) {
			return true;
		}
		await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
	}
	if (!stored.ok) {
		console.error("store", path, stored.status, JSON.stringify(stored.data));
	}
	return stored.ok;
}

// --------------------------------------------------------------- Claude ---

export const claudeModel = () => env("CLAUDE_MODEL") || "claude-opus-5-5";

const ANTHROPIC = "https://api.anthropic.com";

async function messages(base, request) {
	const response = await fetch(`${base.replace(/\/+$/, "")}/v1/messages`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"x-api-key": env("ANTHROPIC_API_KEY"),
			"anthropic-version": "2023-06-01",
		},
		body: JSON.stringify({ model: claudeModel(), ...request }),
	});

	return { response, data: await response.json().catch(() => null) };
}

/**
 * One Messages API call; the parsed reply. Straight to Anthropic, with the
 * site's own key. Netlify's AI Gateway, where it is on, gives functions a key
 * of its own and the address it works at (ANTHROPIC_BASE_URL): a key that
 * Anthropic refuses is tried there, so that either key works.
 */
export async function claude(request) {
	const gateway = env("ANTHROPIC_BASE_URL");
	let { response, data } = await messages(ANTHROPIC, request);

	if (response.status === 401 && gateway && gateway.replace(/\/+$/, "") !== ANTHROPIC) {
		({ response, data } = await messages(gateway, request));
	}
	if (!response.ok) {
		// Anthropic's own reason (it never holds the key), in the log and the reply.
		const reason = `${response.status} ${data?.error?.type || ""} ${data?.error?.message || ""}`.trim();

		console.log(`Claude refused: ${reason}${gateway ? " (an AI Gateway address is set)" : ""}`);
		throw new HttpError(502, response.status === 429 || response.status === 529
			? "Claude is busy just now. Try again in a minute."
			: `Claude could not be reached (${reason.slice(0, 200)}).`);
	}
	return data;
}
