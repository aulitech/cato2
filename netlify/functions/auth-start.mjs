// SPDX-License-Identifier: MIT
//
// GET /api/auth-start: the first step of Sign in with GitHub (Settings ›
// Account). Sends the sign-in window to GitHub to ask the user for their
// email addresses (scope user:email, which reads them and nothing else),
// with a signed, short-lived state that the callback checks.

import { env, handle, need, nonce, sign } from "../lib/common.mjs";

export default handle(async (req) => {
	need("SESSION_SECRET", "GITHUB_OAUTH_CLIENT_ID");
	const origin = new URL(req.url).origin;
	const state = sign({ kind: "state", provider: "github", nonce: nonce(), app: new URL(req.url).searchParams.get("app") === "1" }, 600);
	const url = new URL("https://github.com/login/oauth/authorize");

	url.searchParams.set("client_id", env("GITHUB_OAUTH_CLIENT_ID"));
	url.searchParams.set("redirect_uri", `${origin}/api/auth-callback`);
	url.searchParams.set("scope", "user:email");
	url.searchParams.set("state", state);
	url.searchParams.set("allow_signup", "true");

	return new Response(null, { status: 302, headers: { Location: url.href, "Cache-Control": "no-store" } });
});
