// SPDX-License-Identifier: MIT
//
// GET /api/logo-search?q=<app name>[&country=<2 letters>][&from=<n>]: app
// icons for a name, 5 at a time, in the App Store of that country (the
// browser's; the US's by default), of media apps only (TV, film, video, music,
// sport and news: what a TV opens), from
// Apple's App Store search (the iTunes Search API, no key needed), for the
// TV tab's app button editor to offer as logos (Find on the web).
//
// The answer is { results: [{ name, seller, image }], next }: next is the
// from for the next 5, or null when there are no more. No app, and no icon,
// comes twice.
//
// Each icon comes back as a small PNG data URL (128 px), fetched here, so
// MyCato keeps it with the button and never loads anything from Apple
// itself: Apple sees only this server, not the user. Nothing is kept here.
// The icons are their apps' owners': shown only on the user's own button, to
// say which app it opens.

import { handle, HttpError, json } from "../lib/common.mjs";

const PAGE = 5;
const SPARE = 3; // tried beyond a page, for icons that fail
const CANDIDATES = 50;
const ICON_PX = 128;
const ICON_MAX = 40_000; // bytes: a 128 px app icon is ~5 kB
const TIMEOUT_MS = 6000;
const SEARCH = "https://itunes.apple.com/search";
const ICON_HOST = /^https:\/\/is\d+-ssl\.mzstatic\.com\//;
// The App Store's media genres, by an app's main genre ("Plex Dash", a
// Utilities app, is left out; Plex, Plexamp and Plex Photos are kept).
const MEDIA = new Set(["Entertainment", "Photo & Video", "Music", "Sports", "News"]);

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
	const from = Math.max(0, Math.min(CANDIDATES, Number.parseInt(new URL(req.url).searchParams.get("from") || "0", 10) || 0));
	const url = `${SEARCH}?${new URLSearchParams({ term: q, entity: "software", country, limit: String(CANDIDATES) })}`;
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
	// One per app name, a media app's, with an icon, whose name or maker has a word of the
	// search in it (the search answers something for anything): those with
	// every word first, in the App Store's order. The same order every time,
	// so from counts in it.
	const fold = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");
	const words = q.split(/\s+/).map(fold).filter((w) => w.length >= 2);
	const seen = new Set();
	// A word matches the start of a word of the app's name or maker's
	// ("Plex" finds "Plexamp", not "Complex"), or the name run together
	// ("HBOMax" finds "HBO Max").
	const tokens = (app) => `${app.trackName || ""} ${app.sellerName || ""}`.toLowerCase().normalize("NFKD").split(/[^\p{L}\p{N}]+/u);
	const has = (app, w) => tokens(app).some((t) => t.startsWith(w)) || fold(app.trackName).includes(w);
	const every = (app) => words.every((w) => has(app, w));
	const picks = found.filter((app) => {
		const name = String(app.trackName || "").trim().toLowerCase();

		if (!name || seen.has(name) || !MEDIA.has(app.primaryGenreName) || !(app.artworkUrl512 || app.artworkUrl100) || !words.some((w) => has(app, w))) {
			return false;
		}
		seen.add(name);
		return true;
	}).sort((a, b) => every(b) - every(a));
	// This page: the next PAGE whose icons come, trying a few spare for any
	// that fail, and none whose icon is one already given.
	const tried = picks.slice(from, from + PAGE + SPARE);
	const icons = await Promise.all(tried.map((app) => icon(app.artworkUrl512 || app.artworkUrl100).catch(() => null)));
	const images = new Set();
	const results = [];
	let next = from;

	for (const [i, app] of tried.entries()) {
		if (results.length >= PAGE) {
			break;
		}
		next = from + i + 1;
		if (!icons[i] || images.has(icons[i])) {
			continue;
		}
		images.add(icons[i]);
		results.push({ name: String(app.trackName).slice(0, 80), seller: String(app.sellerName || "").slice(0, 80), image: icons[i] });
	}

	return json({ results, next: next < picks.length ? next : null }, 200, { "Cache-Control": "public, max-age=86400" });
});
