// SPDX-License-Identifier: MIT
//
// GET /api/auth-google-start: Sign in with Google (Settings › Account), the
// first step. Sends the sign-in window to Google to ask for the account's
// email address and name (scopes openid email profile, nothing else), with
// a signed, short-lived state that the callback checks.

import { env, handle, need, nonce, sign } from "../lib/common.mjs";

export default handle(async (req) => {
	need("SESSION_SECRET", "GOOGLE_OAUTH_CLIENT_ID");
	const origin = new URL(req.url).origin;
	const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");

	url.searchParams.set("client_id", env("GOOGLE_OAUTH_CLIENT_ID"));
	url.searchParams.set("redirect_uri", `${origin}/api/auth-google-callback`);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("scope", "openid email profile");
	url.searchParams.set("state", sign({ kind: "state", provider: "google", nonce: nonce(), app: new URL(req.url).searchParams.get("app") === "1" }, 600));
	url.searchParams.set("prompt", "select_account");
	url.searchParams.set("access_type", "online");

	return new Response(null, { status: 302, headers: { Location: url.href, "Cache-Control": "no-store" } });
});
