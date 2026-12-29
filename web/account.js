// SPDX-License-Identifier: MIT
//
// The Account section of Settings: Sign in with GitHub or with Google,
// which gives MyCato the user's name (and GitHub login) and their verified
// email addresses, for Help's reports (report.js). Nothing else is
// asked of either.
//
// The site's server (netlify/functions/auth-*) does the signing in, in a
// window of its own, and hands this page an account token it signed: the
// name and addresses, readable here, and a signature that only the server
// can make or check, so that a report cannot claim addresses the user does
// not have.
//
// The sign-in is kept in this browser until the user signs out. Each token
// the server signs lasts 30 days, and the page swaps it for a new one
// (/api/auth-refresh) whenever it is more than a day old: when the page
// opens, when it comes back into view, every few hours while open, and before
// a report is reviewed or sent. The server renews a token of any age it
// signed, so a sign-in outlasts months away. Tabs share a renewed token
// through the browser's storage.

import { NATIVE, SITE, signInNative } from "./native.js";

const $ = (id) => document.getElementById(id);
const STORE_KEY = "cato-account";
const RENEW_AFTER_S = 24 * 3600; // a token older than this is renewed
const RENEW_EVERY_MS = 6 * 3600 * 1000; // while the page stays open
const PROVIDERS = {
	github: { name: "GitHub", start: "/api/auth-start" },
	google: { name: "Google", start: "/api/auth-google-start" },
};

/** The token's readable part (expired or not: it is renewed), or null if it is not one. */
function readToken(token) {
	try {
		const body = token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
		const payload = JSON.parse(decodeURIComponent(escape(atob(body))));

		return payload.kind === "account" && typeof payload.exp === "number" ? payload : null;
	} catch {
		return null;
	}
}

export function initAccount() {
	const ui = {
		status: $("account-status"),
		emails: $("account-emails"),
		github: $("account-github"),
		google: $("account-google"),
		signOut: $("account-signout"),
		note: $("account-note"),
	};
	const listeners = new Set();
	let token = null;
	let payload = null;
	let popup = null;
	let available = null; // { github, google }: which sign-ins this site has, once known
	let renewing = null; // the renewal under way, shared by all who ask meanwhile

	try {
		token = localStorage.getItem(STORE_KEY);
	} catch {
		token = null;
	}
	payload = token ? readToken(token) : null;
	if (!payload) {
		token = null;
	}

	function save() {
		try {
			if (token) {
				localStorage.setItem(STORE_KEY, token);
			} else {
				localStorage.removeItem(STORE_KEY);
			}
		} catch {
			// for this visit only
		}
	}

	function render() {
		ui.emails.replaceChildren();
		if (payload) {
			ui.status.textContent = payload.provider === "google"
				? `Signed in with Google as ${payload.name || payload.emails[0]?.email || "you"}`
				: `Signed in with GitHub as ${payload.login}${payload.name ? ` (${payload.name})` : ""}`;
			for (const entry of payload.emails) {
				const item = document.createElement("li");

				item.textContent = entry.email + (entry.primary ? " · primary" : "");
				ui.emails.append(item);
			}
			if (!payload.emails.length) {
				const item = document.createElement("li");

				item.className = "note";
				item.textContent = `No verified email address on this ${payload.provider === "google" ? "Google" : "GitHub"} account.`;
				ui.emails.append(item);
			}
		} else {
			ui.status.textContent = "Not signed in";
		}
		ui.signOut.hidden = !payload;
		for (const provider of Object.keys(PROVIDERS)) {
			// Before the site has said, both are offered.
			ui[provider].hidden = Boolean(payload) || (available !== null && !available[provider]);
		}
		ui.emails.hidden = !payload;
		for (const listener of listeners) {
			listener(get());
		}
	}

	function get() {
		return payload ? { token, provider: payload.provider || "github", login: payload.login, name: payload.name,
				   emails: payload.emails } : null;
	}

	/** from: the window the button is in, for the browser to allow another: Help can have its own (helppanel.js). */
	function signIn(provider = "github", from = window) {
		ui.note.textContent = "";
		if (NATIVE) {
			// In the iOS app: Apple's sign-in sheet, which answers here.
			const started = {};

			popup = started;
			signInNative(PROVIDERS[provider].start).then((data) => {
				if (popup !== started) {
					return; // another sign-in since
				}
				if (data.cancelled) {
					popup = null;
					return;
				}
				answer(data);
			});
			return true;
		}
		popup = from.open(PROVIDERS[provider].start, "cato-signin", "popup,width=560,height=720");
		if (!popup) {
			ui.note.textContent = "The browser blocked the sign-in window: allow pop-ups for this page.";
			return false;
		}
		return true;
	}

	function signOut() {
		token = null;
		payload = null;
		renewing = null;
		save();
		render();
	}

	/**
	 * The user, with a token renewed first if it is more than a day old. Only
	 * a server that refuses the sign-in signs the user out; one that cannot be
	 * reached (offline, a copy of MyCato with no server) leaves it as it is.
	 */
	function fresh() {
		if (!payload || Date.now() / 1000 - payload.iat < RENEW_AFTER_S) {
			return Promise.resolve(get());
		}
		renewing ||= (async () => {
			const sent = token;

			try {
				const response = await fetch(`${SITE}/api/auth-refresh`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ account: sent }),
				});
				const data = await response.json().catch(() => ({}));
				const next = typeof data.account === "string" ? readToken(data.account) : null;

				// Signed out, or signed in afresh, meanwhile: that wins.
				if (token !== sent) {
					return;
				}
				if (response.ok && next) {
					token = data.account;
					payload = next;
					save();
					render();
				} else if (response.status === 401) {
					// Another tab may have just signed in afresh: keep that one.
					let stored = null;

					try {
						stored = localStorage.getItem(STORE_KEY);
					} catch {
						// no storage: this tab's alone
					}
					if (stored && stored !== sent && readToken(stored)) {
						token = stored;
						payload = readToken(stored);
						render();
						return;
					}
					signOut();
					ui.note.textContent = "Your sign-in is no longer accepted: sign in again.";
				}
			} catch {
				// Not reachable now: the next time, then.
			} finally {
				renewing = null;
			}
		})();
		return renewing.then(get);
	}

	// Another tab of this site signed in, renewed or signed out.
	window.addEventListener("storage", (event) => {
		if (event.key !== STORE_KEY && event.key !== null) {
			return;
		}
		let stored = null;

		try {
			stored = localStorage.getItem(STORE_KEY);
		} catch {
			return;
		}
		if (stored !== token) {
			token = stored;
			payload = stored ? readToken(stored) : null;
			if (!payload) {
				token = null;
			}
			render();
		}
	});
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") {
			fresh();
		}
	});
	setInterval(fresh, RENEW_EVERY_MS);

	// The answer comes twice: from the sign-in window, and over a channel of
	// this site for when the trip through GitHub cut the window's link to
	// this page. The first one taken, while a sign-in is under way, counts.
	function answer(data) {
		if (!popup || !data || data.type !== "cato-account") {
			return;
		}
		popup = null;
		const next = typeof data.account === "string" ? readToken(data.account) : null;

		if (next) {
			token = data.account;
			payload = next;
			save();
			ui.note.textContent = "";
		} else {
			ui.note.textContent = `Not signed in: ${data.error || "the answer could not be read."}`;
		}
		render();
	}

	window.addEventListener("message", (event) => {
		if (event.origin === location.origin && event.source === popup) {
			answer(event.data);
		}
	});
	if ("BroadcastChannel" in window) {
		new BroadcastChannel("cato-account").addEventListener("message", (event) => answer(event.data));
	}

	ui.signOut.addEventListener("click", signOut);
	for (const provider of Object.keys(PROVIDERS)) {
		ui[provider].addEventListener("click", () => signIn(provider));
	}

	render();
	fresh();

	return {
		/** { token, provider, login, name, emails: [{ email, primary }] } while signed in, else null. */
		get,
		/** The same, once a token more than a day old has been renewed: before calling the server. */
		fresh,
		providers: PROVIDERS,
		signIn,
		/** The server no longer takes the token: sign in again. */
		expired() {
			signOut();
			ui.note.textContent = "Your sign-in is no longer accepted: sign in again.";
		},
		/** Which sign-ins this site has set up ({ github, google }), once known (report-config). */
		setAvailable(value) {
			available = value || { github: false, google: false };
			if (!available.github && !available.google && !payload) {
				ui.note.textContent = "Signing in is not set up on this copy of MyCato.";
			}
			render();
		},
		/** Which sign-ins to offer: those the site has, or both until it has said. */
		offered() {
			return Object.keys(PROVIDERS).filter((provider) => available === null || available[provider]);
		},
		onChange(listener) {
			listeners.add(listener);
		},
	};
}
