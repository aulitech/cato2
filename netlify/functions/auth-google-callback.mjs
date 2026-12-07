// SPDX-License-Identifier: MIT
//
// GET /api/auth-google-callback: where Google sends the sign-in window back.
// Checks the state, swaps the code for a token (directly with Google, with
// this site's client secret), reads the account's id, name and email
// address, and drops the token. The address counts only if Google has
// verified it. The window then hands MyCato an account token signed by this
// site (30 days), as Sign in with GitHub does (auth-callback). A Google
// account has no GitHub login: it is known as "g-<its id>".

import { accountToken, appSignInPage, env, handle, need, signInPage, verify } from "../lib/common.mjs";

export default handle(async (req) => {
	const url = new URL(req.url);
	const origin = url.origin;
	// Started by the iOS app (auth-start ?app=1): the answer goes back to it.
	let app = false;
	const fail = (error) => (app ? appSignInPage({ error }, false)
		: signInPage(origin, { type: "cato-account", error }, false));

	need("SESSION_SECRET", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET");
	const state = verify(url.searchParams.get("state"));

	if (!state || state.kind !== "state" || state.provider !== "google") {
		return fail("the sign-in took too long or did not start here. Try again.");
	}
	app = state.app === true;
	if (url.searchParams.get("error")) {
		return fail(url.searchParams.get("error") === "access_denied" ? "Google was not allowed to." : "Google refused.");
	}

	const exchange = await fetch("https://oauth2.googleapis.com/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
		body: new URLSearchParams({
			code: url.searchParams.get("code") || "",
			client_id: env("GOOGLE_OAUTH_CLIENT_ID"),
			client_secret: env("GOOGLE_OAUTH_CLIENT_SECRET"),
			redirect_uri: `${origin}/api/auth-google-callback`,
			grant_type: "authorization_code",
		}),
	}).then((response) => response.json()).catch(() => ({}));

	if (!exchange.access_token) {
		return fail("Google did not confirm the sign-in. Try again.");
	}
	const user = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
		headers: { Authorization: `Bearer ${exchange.access_token}` },
	}).then((response) => (response.ok ? response.json() : null)).catch(() => null);

	if (!user || !/^\d{1,40}$/.test(String(user.sub || ""))) {
		return fail("Google did not give the account's details.");
	}
	const verified = user.email && user.email_verified === true
		? [{ email: String(user.email), primary: true }]
		: [];
	const account = accountToken({ provider: "google", login: `g-${user.sub}`, name: user.name, emails: verified });

	if (app) {
		return appSignInPage({ account, who: user.name || verified[0]?.email || "your Google account" }, true);
	}
	return signInPage(origin, { type: "cato-account", account }, true);
});
