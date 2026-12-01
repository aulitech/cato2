// SPDX-License-Identifier: MIT
//
// GET /api/report-config: what the Help tab can do on this site, and where
// reports go, so that it can tell the user before they send anything.

import { claudeModel, env, github, handle, json, providers } from "../lib/common.mjs";

let visibility = null; // { repo, private, at }: asked of GitHub once an hour at most

export default handle(async () => {
	const repo = env("REPORT_REPO");
	// Signing in, with GitHub or Google: needed for Claude and for sending.
	const signInWith = providers();
	const signIn = signInWith.github || signInWith.google;
	const submit = Boolean(signIn && repo && env("GITHUB_REPORT_TOKEN"));
	const assist = Boolean(signIn && env("ANTHROPIC_API_KEY"));
	let isPrivate = null;

	if (submit) {
		if (!visibility || visibility.repo !== repo || Date.now() - visibility.at > 3600e3) {
			const found = await github(`repos/${repo}`);

			visibility = { repo, private: found.ok ? Boolean(found.data.private) : null, at: Date.now() };
		}
		isPrivate = visibility.private;
	}
	// Whether Netlify's AI Gateway gives the functions an address of its own (see claude()).
	return json({ signIn, signInWith, assist, submit, repo: submit ? repo : null, private: isPrivate,
		      model: assist ? claudeModel() : null, gateway: Boolean(env("ANTHROPIC_BASE_URL")) });
});
