// SPDX-License-Identifier: MIT
//
// GET /api/logo-search?q=<name>[&country=<2 letters>][&from=<n>]: pictures
// for a TV app button's name, 5 at a time, for the TV tab's button editor to
// offer as logos (Find on the web). Three kinds, in one list:
//
// - apps: icons of media apps (TV, film, video, music, sport and news: what a
//   TV opens) in the App Store of that country (the browser's; the US's by
//   default), from Apple's App Store search (the iTunes Search API, no key);
// - shows: TV shows' pictures (posters) from TVmaze's show search (no key; its
//   data is CC BY-SA, credited by a link to TVmaze, which MyCato shows);
// - films: posters from Apple's search of its store (all media, as its film
//   search answers nothing; films are kind "feature-movie"). It lacks many
//   (no Toy Story): TMDB has them all, but needs a key and TMDB's agreement
//   that MyCato isn't commercial (decision 56).
//
// The answer is { results: [{ kind, name, seller, year, image }], next }:
// kind is "app", "show" or "film"; seller is the app's maker, the show's
// network or the film's director; next is the from for the next 5, or null
// when there are no more. No app, show or film, and no picture, comes twice.
//
// Each picture comes back as a small data URL (a 128 px PNG for an app, a
// 210 px wide JPEG for a show or film), fetched here, so MyCato keeps it with
// the button and never loads anything from Apple or TVmaze itself: they see only
// this server, not the user. Nothing is kept here. The pictures are their
// owners': shown only on the user's own button, to say what it opens.

import { handle, HttpError, json } from "../lib/common.mjs";

const PAGE = 5;
const SPARE = 3; // tried beyond a page, for icons that fail
const CANDIDATES = 50; // apps asked for; TVmaze answers up to 10 shows
const ALL_MEDIA = 100; // results of all kinds asked for, for the films among them (~10-30)
const FILM_PX = "210x315"; // a film poster's size, as Apple's artwork URLs take it
const ICON_PX = 128;
const ICON_MAX = 40_000; // bytes: a 128 px app icon is ~5 kB
const POSTER_MAX = 44_000; // bytes: a show's or film's picture is ~8-25 kB (MyCato keeps up to 60,000 characters)
const TIMEOUT_MS = 6000;
const SEARCH = "https://itunes.apple.com/search";
const SHOWS = "https://api.tvmaze.com/search/shows";
const ICON_HOST = /^https:\/\/is\d+-ssl\.mzstatic\.com\//;
const POSTER_HOST = /^https:\/\/static\.tvmaze\.com\//;
// The App Store's media genres, by an app's main genre ("Plex Dash", a
// Utilities app, is left out; Plex, Plexamp and Plex Photos are kept).
const MEDIA = new Set(["Entertainment", "Photo & Video", "Music", "Sports", "News"]);

/** An icon's URL at ICON_PX, as PNG: the artwork URLs end in "<w>x<h>bb.<ext>". */
const sized = (url) => url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, `/${ICON_PX}x${ICON_PX}bb.png`);

/** A picture as a data URL, from a host it may come from, if small enough. */
async function picture(url, host, max) {
	if (!host.test(url)) {
		return null;
	}
	const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
	const type = (response.headers.get("content-type") || "").split(";")[0].trim();

	if (!response.ok || !/^image\/(png|jpeg)$/.test(type)) {
		return null;
	}
	const bytes = Buffer.from(await response.arrayBuffer());

	return bytes.length && bytes.length <= max ? `data:${type};base64,${bytes.toString("base64")}` : null;
}

/** JSON from a search, or null if it doesn't answer. */
async function search(url, what) {
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "User-Agent": "MyCato logo search" } });

		if (!response.ok) {
			throw new Error(`${response.status}`);
		}
		return await response.json();
	} catch (err) {
		console.error("logo search", what, err.message);
		return null;
	}
}

/** a, b, c, a, b, c, … then the rest of the longer ones. */
const alternate = (...lists) => Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i])).flat().filter(Boolean);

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
	const from = Math.max(0, Math.min(CANDIDATES + 10 + ALL_MEDIA, Number.parseInt(new URL(req.url).searchParams.get("from") || "0", 10) || 0));
	const [store, tv, media] = await Promise.all([
		search(`${SEARCH}?${new URLSearchParams({ term: q, entity: "software", country, limit: String(CANDIDATES) })}`, "App Store"),
		search(`${SHOWS}?${new URLSearchParams({ q })}`, "TVmaze"),
		search(`${SEARCH}?${new URLSearchParams({ term: q, media: "all", country, explicit: "No", limit: String(ALL_MEDIA) })}`, "films"),
	]);

	if (!store && !tv && !media) {
		throw new HttpError(502, "The searches did not answer. Try again in a moment.");
	}
	const found = Array.isArray(store?.results) ? store.results : [];
	const shows = Array.isArray(tv) ? tv.map((r) => r?.show).filter(Boolean) : [];
	const movies = Array.isArray(media?.results) ? media.results.filter((r) => r?.kind === "feature-movie") : [];
	// One per app name, a media app's, with an icon, whose name or maker has a
	// word of the search in it (the search answers something for anything),
	// one per show and network, and one per film and year, with a picture,
	// whose name has one; the kinds in turn, each in its search's order. The
	// same order every time, so from counts in it.
	const fold = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");
	const words = q.split(/\s+/).map(fold).filter((w) => w.length >= 2);
	const seen = new Set();
	// A word matches the start of a word of the app's name or maker's (a
	// show's or film's name only)
	// ("Plex" finds "Plexamp", not "Complex"), or the name run together
	// ("HBOMax" finds "HBO Max").
	const tokens = (text) => text.toLowerCase().normalize("NFKD").split(/[^\p{L}\p{N}]+/u);
	const has = (pick, w) => tokens(pick.kind === "app" ? `${pick.name} ${pick.seller}` : pick.name).some((t) => t.startsWith(w)) || fold(pick.name).includes(w);
	const every = (pick) => words.every((w) => has(pick, w));
	const keep = (pick) => {
		const key = `${pick.kind}|${pick.name.toLowerCase()}|${pick.kind === "show" ? pick.seller.toLowerCase() : pick.kind === "film" ? pick.year : ""}`;

		if (!pick.name || !pick.url || seen.has(key) || !words.some((w) => has(pick, w))) {
			return false;
		}
		seen.add(key);
		return true;
	};
	const apps = found.filter((app) => MEDIA.has(app.primaryGenreName)).map((app) => ({
		kind: "app",
		name: String(app.trackName || "").trim(),
		seller: String(app.sellerName || "").trim(),
		year: "",
		url: app.artworkUrl512 || app.artworkUrl100 ? sized(app.artworkUrl512 || app.artworkUrl100) : "",
	})).filter(keep);
	const tvShows = shows.map((show) => ({
		kind: "show",
		name: String(show.name || "").trim(),
		seller: String(show.network?.name || show.webChannel?.name || "").trim(),
		year: /^\d{4}/.test(show.premiered || "") ? show.premiered.slice(0, 4) : "",
		url: String(show.image?.medium || ""),
	})).filter(keep);
	const films = movies.map((film) => ({
		kind: "film",
		name: String(film.trackName || "").trim(),
		seller: /^unknown$/i.test(String(film.artistName || "").trim()) ? "" : String(film.artistName || "").trim(),
		year: /^\d{4}/.test(film.releaseDate || "") ? film.releaseDate.slice(0, 4) : "",
		url: String(film.artworkUrl100 || "").replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, `/${FILM_PX}bb.jpg`),
	})).filter(keep);
	// The name itself ("Plex" is "Plex: Find Movies and TV Shows"), then every
	// word, then some; in each, apps, shows and films in turn, the kind with
	// the best match first ("Breaking Bad": the show; "Dune": the films).
	// The whole name ("Dune") beats its first part ("Dune: Prophecy").
	const rank = (pick) => (fold(pick.name) === fold(q) ? 0
		: fold(pick.name.split(/\s*[:|–—-]\s/)[0]) === fold(q) ? 1
		: every(pick) ? 2 : 3);
	const best = (kind) => Math.min(4, ...kind.map(rank));
	const order = [apps, tvShows, films].map((kind, i) => [kind, i]).sort((a, b) => best(a[0]) - best(b[0]) || a[1] - b[1]).map(([kind]) => kind);
	const tier = (n) => alternate(...order.map((kind) => kind.filter((p) => rank(p) === n)));
	const picks = [0, 1, 2, 3].flatMap(tier);
	// This page: the next PAGE whose pictures come, trying a few spare for any
	// that fail, and none whose picture is one already given.
	const tried = picks.slice(from, from + PAGE + SPARE);
	const icons = await Promise.all(tried.map((pick) => (pick.kind === "app"
		? picture(pick.url, ICON_HOST, ICON_MAX)
		: pick.kind === "film" ? picture(pick.url, ICON_HOST, POSTER_MAX)
		: picture(pick.url, POSTER_HOST, POSTER_MAX)).catch(() => null)));
	const images = new Set();
	const results = [];
	let next = from;

	for (const [i, pick] of tried.entries()) {
		if (results.length >= PAGE) {
			break;
		}
		next = from + i + 1;
		if (!icons[i] || images.has(icons[i])) {
			continue;
		}
		images.add(icons[i]);
		results.push({ kind: pick.kind, name: pick.name.slice(0, 80), seller: pick.seller.slice(0, 80), year: pick.year, image: icons[i] });
	}
	// A day, unless a search didn't answer: then soon again.
	const cache = store && tv && media ? "public, max-age=86400" : "public, max-age=300";

	return json({ results, next: next < picks.length ? next : null }, 200, { "Cache-Control": cache });
});
