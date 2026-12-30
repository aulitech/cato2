// SPDX-License-Identifier: MIT
//
// What the two halves of the Archive tab share (archive.js: the Cato connected;
// archivefind.js: the Catos that someone signed in can find): asking the site, how
// dates and names are written, and lists of a backup or a person a line.

import { SITE } from "./native.js";
import { Cancelled } from "./shell.js";
import { NO_STOP } from "./stop.js";

const API = `${SITE}/api/archive`;
const ANSWER_MS = 30_000; // for the site to answer: longer than it may work on a request

/** The site's answer to one request (archiveAction() in netlify/lib/archive.mjs), or an error that says why, with its status. stop: its Cancel (stop.js), or none. */
export async function post(body, stop = NO_STOP) {
	stop.check();
	const abort = new AbortController(); // AbortSignal.timeout() is not in iOS 15
	const timer = setTimeout(() => abort.abort(), ANSWER_MS);
	const listening = stop.onCancel(() => abort.abort());
	let response = null;
	let data = null;

	try {
		response = await fetch(API, {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: abort.signal,
		});
		data = await response.json().catch(() => null);
	} catch {
		// said below
	}
	clearTimeout(timer);
	listening();
	if (stop.given) {
		throw new Cancelled();
	}
	if (!data && abort.signal.aborted) {
		throw new Error("The site did not answer in time");
	}
	if (!response) {
		throw new Error("The site cannot be reached");
	}
	if (!response.ok || !data) {
		const err = new Error(data?.error || "Online backup is not available on this site.");

		err.status = response.status;
		throw err;
	}
	return data;
}

/** An account, to tell it from another. */
export const whoIs = (user) => (user ? `${user.provider}:${user.login}` : null);

// ------------------------------------------------------ dates and names ---

export const when = (at) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const dateOf = (at) => new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });
/** The same for a line of a list, with no comma in it: "Dec 26 2026 9:37 AM", "Dec 26 2026". */
export const stamp = (at) => when(at).replace(/,/g, "");
export const day = (at) => dateOf(at).replace(/,/g, "");

/** A name as a part of a line: in quotes if it has a comma itself. */
export const field = (name, none) => (!name ? none : name.includes(",") ? `“${name}”` : name);
/** A backup as a line: date, Cato, wearer, settings, firmware (the template above the list, index.html). */
export const lineOf = ({ at, name, user, settings, firmware, before }) => [stamp(at), field(name, "no name"),
	field(user, "no wearer"), settings, firmware, ...(before ? ["from before a factory reset"] : [])].join(", ");

const PROVIDERS = { github: "GitHub", google: "Google" };
/** Someone who can find a Cato as a line: name, sign-in, last backup. */
export const personLine = ({ name, provider, last, you }) => [field(name, "no name"), PROVIDERS[provider] ?? provider, day(last),
	...(you ? ["you"] : [])].join(", ");
/** The same in a sentence. */
export const personName = ({ name, provider }) => name || `someone signed in with ${PROVIDERS[provider] ?? provider}`;

// ---------------------------------------------------------------- lists ---

const icon = (paths, width = 1.6) => `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="${width}" ` +
	`stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths}"/></svg>`;

export const ICONS = {
	restore: icon("M3 9a6 6 0 1 0 1.9-4.4L3 6.4M3 3v3.4h3.4M9 5.8V9l2.3 1.4"), // a clock turned back
	delete: icon("M3.5 4.8h11M7 4.8V3h4v1.8M4.8 4.8l.7 10.2h7l.7-10.2M7.7 7.5v5M10.3 7.5v5", 1.5), // a bin
	open: icon("M7 3.8 12.2 9 7 14.2"),
	back: icon("M6.5 3 3 6.5 6.5 10M3 6.5h7.5a4.3 4.3 0 0 1 0 8.6H7"), // a curved arrow
	takeOff: icon("M7 8.4a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4M2.2 15a4.9 4.9 0 0 1 9.6 0M12.2 8.6h4", 1.5), // a person, less one
};

/** A button with only an icon: its label shows beside it. */
export function iconButton(kind, tip, label, onClick, className = "") {
	const made = document.createElement("button");

	made.type = "button";
	made.className = `icon-button ${className}`.trim();
	made.innerHTML = ICONS[kind];
	made.dataset.tip = tip;
	made.ariaLabel = label;
	made.addEventListener("click", onClick);
	return made;
}

/** A line of a list: a button before the text, or none, and one after it, or none. */
export function lineWith(text, before, after) {
	const line = document.createElement("li");

	line.append(...[before, Object.assign(document.createElement("span"), { textContent: text }), after].filter(Boolean));
	return line;
}
