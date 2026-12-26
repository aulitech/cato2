// SPDX-License-Identifier: MIT
//
// GET /api/report-config: what the Help tab can do on this site, and where
// reports go, so that it can tell the user before they send anything; and
// whether the site keeps online backups (the Archive tab).

import { archiveReady } from "../lib/archive.mjs";
import { claudeModel, env, github, handle, issuesToken, json, providers } from "../lib/common.mjs";

// Whether each repository is private, asked of GitHub once an hour at most.
const visibility = new Map(); // repo -> { private, at }

async function isPrivate(repo, token) {
	const known = visibility.get(repo);

	if (!known || Date.now() - known.at > 3600e3) {
		const found = await github(`repos/${repo}`, { token });

		visibility.set(repo, { private: found.ok ? Boolean(found.data.private) : null, at: Date.now() });
	}
	return visibility.get(repo).private;
}

export default handle(async () => {
	const repo = env("REPORT_REPO");
	// Signing in, with GitHub or Google: needed for Claude and for sending.
	const signInWith = providers();
	const signIn = signInWith.github || signInWith.google;
	const files = env("REPORT_FILES_REPO") || repo;
	const submit = Boolean(signIn && repo && env("GITHUB_REPORT_TOKEN"));
	const assist = Boolean(signIn && env("ANTHROPIC_API_KEY"));
	const issuesPrivate = submit ? await isPrivate(repo, issuesToken()) : null;
	const filesPrivate = submit ? (files === repo ? issuesPrivate : await isPrivate(files)) : null;
	// Whether Netlify's AI Gateway gives the functions an address of its own (see claude()).
	return json({ signIn, signInWith, assist, submit, repo: submit ? repo : null, private: issuesPrivate,
		      filesRepo: submit ? files : null, filesPrivate, archive: archiveReady(env("ARCHIVE_KEY")),
		      model: assist ? claudeModel() : null, gateway: Boolean(env("ANTHROPIC_BASE_URL")) });
});
