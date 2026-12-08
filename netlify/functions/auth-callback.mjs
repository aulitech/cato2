// SPDX-License-Identifier: MIT
//
// GET /api/auth-callback: where GitHub sends the sign-in window back. Checks
// the state, swaps the code for a token, reads the user's login and their
// verified email addresses, and drops the token: it is used for nothing
// else. The window then hands MyCato, which opened it, an account token
// signed by this site (30 days) that names the login and those addresses,
// and closes. Sign in with Google: auth-google-callback.

import { accountToken, appSignInPage, env, github, handle, need, signInPage, verify } from "../lib/common.mjs";

export default handle(async (req) => {
	const url = new URL(req.url);
	const origin = url.origin;
	// Started by the iOS app (auth-start ?app=1): the answer goes back to it.
	let app = false;
	const fail = (error) => (app ? appSignInPage({ error }, false)
		: signInPage(origin, { type: "cato-account", error }, false));

	need("SESSION_SECRET", "GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET");
	const state = verify(url.searchParams.get("state"));

	if (!state || state.kind !== "state" || state.provider !== "github") {
		return fail("the sign-in took too long or did not start here. Try again.");
	}
	app = state.app === true;
	if (url.searchParams.get("error")) {
		return fail(url.searchParams.get("error_description") || "GitHub did not allow it.");
	}

	const exchange = await fetch("https://github.com/login/oauth/access_token", {
		method: "POST",
		headers: { Accept: "application/json", "Content-Type": "application/json" },
		body: JSON.stringify({
			client_id: env("GITHUB_OAUTH_CLIENT_ID"),
			client_secret: env("GITHUB_OAUTH_CLIENT_SECRET"),
			code: url.searchParams.get("code"),
			redirect_uri: `${origin}/api/auth-callback`,
		}),
	}).then((response) => response.json()).catch(() => ({}));

	if (!exchange.access_token) {
		return fail("GitHub did not confirm the sign-in. Try again.");
	}
	const token = exchange.access_token;
	const [user, emails] = await Promise.all([github("user", { token }), github("user/emails", { token })]);

	if (!user.ok || !emails.ok || !Array.isArray(emails.data)) {
		return fail("GitHub did not give the account's details.");
	}
	const verified = emails.data
		.filter((entry) => entry.verified && !/@users\.noreply\.github\.com$/i.test(entry.email))
		.map((entry) => ({ email: entry.email, primary: Boolean(entry.primary) }))
		.sort((a, b) => Number(b.primary) - Number(a.primary));

	const account = accountToken({ provider: "github", login: user.data.login, name: user.data.name, emails: verified });

	if (app) {
		return appSignInPage({ account, who: user.data.name || user.data.login }, true);
	}
	return signInPage(origin, { type: "cato-account", account }, true);
});
