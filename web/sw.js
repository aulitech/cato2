// SPDX-License-Identifier: MIT
//
// Service worker: makes the app installable and usable offline. Requests go
// to the network first, so an edited or redeployed app shows up on the next
// load; the cached copy is used only when the server cannot be reached.

importScripts("version.js");

// A new version of the app gets a new cache, and the old one is dropped.
const CACHE = `mycato-${self.MYCATO_VERSION}`;

const FILES = [
	"./",
	"index.html",
	"firstscreen.js",
	"app.js",
	"archive.js",
	"archivefind.js",
	"archiveparts.js",
	"native.js",
	"back.js",
	"battery.js",
	"textclean.js",
	"console.html",
	"help.html",
	"catos.js",
	"colours.js",
	"controls.js",
	"dialog.js",
	"face.js",
	"files.js",
	"layout.js",
	"keystore.js",
	"links.js",
	"menu.js",
	"mic.js",
	"tv.js",
	"tvshortcuts.js",
	"tvstore.js",
	"transfer.js",
	"applogos.js",
	"gestures.js",
	"settings.js",
	"pointerfit.js",
	"start.js",
	"namefield.js",
	"helper.js",
	"invitation.js",
	"history.js",
	"helppanel.js",
	"taborder.js",
	"profiles.js",
	"inprofile.js",
	"debounce.js",
	"foldunder.js",
	"waiting.js",
	"pointerfirst.js",
	"recent.js",
	"room.js",
	"stop.js",
	"report.js",
	"account.js",
	"notes.js",
	"guide.js",
	"guidepics.js",
	"guide.md",
	"model.js",
	"cato.stl",
	"orientation.js",
	"padview.js",
	"padbuttons.js",
	"infotips.js",
	"pages.js", "topmessages.js",
	"upgradeall.js",
	"buffers.js",
	"sleepmenu.js",
	"roles.js",
	"shell.js",
	"smp.js",
	"usb.js",
	"version.js",
	"manifest.webmanifest",
	"vendor/xterm.js",
	"vendor/xterm.css",
	"vendor/addon-fit.js",
	"favicon.ico",
	"icons/favicon.svg",
	"icons/logo-on-dark.svg",
	"icons/logo-on-light.svg",
	"icons/icon-192.png",
	"icons/icon-512.png",
	"icons/maskable-192.png",
	"icons/maskable-512.png",
	"icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches.open(CACHE)
			.then((cache) => cache.addAll(FILES))
			.then(() => self.skipWaiting())
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches.keys()
			.then((names) => Promise.all(
				names.filter((name) => name !== CACHE).map((name) => caches.delete(name))
			))
			.then(() => self.clients.claim())
	);
});

self.addEventListener("fetch", (event) => {
	const request = event.request;

	const url = new URL(request.url);

	// The server functions (reports, sign-in) are never kept: their answers
	// are of the moment, and some carry a signed-in user's token.
	// Nor a firmware build served from this computer (history.js): always the newest.
	// Nor a download tried again past this worker ("direct", app.js download()).
	if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/") ||
	    url.pathname.startsWith("/local-build/") || url.searchParams.has("direct")) {
		return;
	}

	event.respondWith(
		fetch(request)
			.then((response) => {
				if (response.ok) {
					const copy = response.clone();

					caches.open(CACHE).then((cache) => cache.put(request, copy));
				}
				return response;
			})
			.catch(async () => {
				const cached = await caches.match(request, { ignoreSearch: true });

				return cached || Response.error();
			})
	);
});
