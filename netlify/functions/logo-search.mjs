// SPDX-License-Identifier: MIT
//
// GET /api/logo-search?q=<app name>[&country=<2 letters>]: the top 3 app
// icons for a name, in the App Store of that country (the browser's; the US's
// by default), from
// Apple's App Store search (the iTunes Search API, no key needed), for the
// TV tab's app button editor to offer as logos (Find on the web).
//
// Each icon comes back as a small PNG data URL (128 px), fetched here, so
// MyCato keeps it with the button and never loads anything from Apple
// itself: Apple sees only this server, not the user. Nothing is kept here.
// The icons are their apps' owners': shown only on the user's own button, to
// say which app it opens.

import { handle, HttpError, json } from "../lib/common.mjs";

const RESULTS = 3;
const ICON_PX = 128;
const ICON_MAX = 40_000; // bytes: a 128 px app icon is ~5 kB
const TIMEOUT_MS = 6000;
const SEARCH = "https://itunes.apple.com/search";
const ICON_HOST = /^https:\/\/is\d+-ssl\.mzstatic\.com\//;

/** An icon's URL at ICON_PX, as PNG: the artwork URLs end in "<w>x<h>bb.<ext>". */
const sized = (url) => url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, `/${ICON_PX}x${ICON_PX}bb.png`);

async function icon(url) {
	if (!ICON_HOST.test(url)) {
		return null;
	}
	const response = await fetch(sized(url), { signal: AbortSignal.timeout(TIMEOUT_MS) });
	const type = response.headers.get("content-type") || "";

	if (!response.ok || !/^image\/(png|jpeg)$/.test(type)) {
		return null;
	}
	const bytes = Buffer.from(await response.arrayBuffer());

	return bytes.length && bytes.length <= ICON_MAX ? `data:${type};base64,${bytes.toString("base64")}` : null;
}

export default handle(async (req) => {
	if (req.method !== "GET") {
		throw new HttpError(405, "GET only.");
	}
	const q = (new URL(req.url).searchParams.get("q") || "").trim();

	if (q.length < 2 || q.length > 40 || /[^\p{L}\p{N} .,:;!?&()+\-'/]/u.test(q)) {
		throw new HttpError(400, "An app's name, of 2 to 40 letters.");
	}
	const asked = (new URL(req.url).searchParams.get("country") || "").toLowerCase();
	const country = /^[a-z]{2}$/.test(asked) ? asked : "us";
	const url = `${SEARCH}?${new URLSearchParams({ term: q, entity: "software", country, limit: "15" })}`;
	let found;

	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });

		if (!response.ok) {
			throw new Error(`App Store search ${response.status}`);
		}
		found = (await response.json()).results || [];
	} catch (err) {
		console.error("logo search", err.message);
		throw new HttpError(502, "The App Store search did not answer. Try again in a moment.");
	}
	// The first few, one per app name, with an icon, whose name or maker has
	// a word of the search in it (the search answers something for anything):
	// those with every word first, in the App Store's order.
	const fold = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");
	const words = q.split(/\s+/).map(fold).filter((w) => w.length >= 2);
	const seen = new Set();
	const where = (app) => `${fold(app.trackName)} ${fold(app.sellerName)}`;
	const every = (app) => words.every((w) => where(app).includes(w));
	const picks = found.filter((app) => {
		const name = String(app.trackName || "");

		if (!name || seen.has(name) || !(app.artworkUrl512 || app.artworkUrl100) || !words.some((w) => where(app).includes(w))) {
			return false;
		}
		seen.add(name);
		return true;
	}).sort((a, b) => every(b) - every(a)).slice(0, RESULTS + 2);
	const icons = await Promise.all(picks.map((app) => icon(app.artworkUrl512 || app.artworkUrl100).catch(() => null)));
	const results = picks
		.map((app, i) => ({ name: String(app.trackName).slice(0, 80), seller: String(app.sellerName || "").slice(0, 80), image: icons[i] }))
		.filter((r) => r.image)
		.slice(0, RESULTS);

	return json({ results }, 200, { "Cache-Control": "public, max-age=86400" });
});
