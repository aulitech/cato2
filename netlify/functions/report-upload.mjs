// SPDX-License-Identifier: MIT
//
// POST /api/report-upload: one file of a report (the recording, the
// configuration, the console log, a screenshot), stored in REPORT_REPO on
// its "reports" branch at reports/<login>/<report id>/<name>, where the
// issue links to it. GitHub's API cannot attach files to an issue itself.
// One file a request: Netlify takes 6 MB a request.

import { account, BRANCH, github, handle, HttpError, json, need, readJson, reportRepo } from "../lib/common.mjs";

const MAX_BODY = 6_000_000;
const MAX_FILE = 4_400_000;
const TYPES = /^(audio\/(webm|ogg|mp4|mpeg|wav)|image\/(png|jpeg|webp)|application\/json|text\/plain)$/;

/** The reports branch, made (on its own, with no history) the first time. */
async function ensureBranch(repo) {
	const found = await github(`repos/${repo}/git/ref/heads/${BRANCH}`);

	if (found.ok) {
		return;
	}
	const tree = await github(`repos/${repo}/git/trees`, {
		method: "POST",
		body: { tree: [{ path: "README.md", mode: "100644", type: "blob",
				 content: "# Reports\n\nFiles attached to reports sent from MyCato's Help tab: one folder per report.\n" }] },
	});
	const commit = tree.ok && await github(`repos/${repo}/git/commits`, {
		method: "POST", body: { message: "Reports from MyCato", tree: tree.data.sha, parents: [] },
	});
	const ref = commit?.ok && await github(`repos/${repo}/git/refs`, {
		method: "POST", body: { ref: `refs/heads/${BRANCH}`, sha: commit.data.sha },
	});

	// Made meanwhile by another upload: as good.
	if (!ref?.ok && !(ref?.status === 422)) {
		throw new HttpError(502, "The reports could not be stored on GitHub.");
	}
}

export default handle(async (req) => {
	need("SESSION_SECRET", "GITHUB_REPORT_TOKEN");
	const repo = reportRepo();
	const body = await readJson(req, MAX_BODY);
	const user = account(body.account);
	const id = String(body.reportId || "");
	const name = String(body.name || "");
	const type = String(body.contentType || "");
	const data = String(body.data || "");

	if (!/^\d{8}-\d{6}-[a-f0-9]{6}$/.test(id) || !/^[a-z0-9][a-z0-9._-]{0,60}$/.test(name) || !TYPES.test(type)) {
		throw new HttpError(400, "Not a file of a report");
	}
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length * 0.75 > MAX_FILE) {
		throw new HttpError(413, `${name} is too large (4 MB at most)`);
	}

	await ensureBranch(repo);
	const path = `reports/${user.login.toLowerCase()}/${id}/${name}`;

	// Other reports may be stored at the same moment: GitHub then refuses
	// one of the commits, which is simply made again.
	let stored;

	for (let attempt = 0; attempt < 4; attempt++) {
		stored = await github(`repos/${repo}/contents/${path}`, {
			method: "PUT",
			body: { message: `Report ${id} from ${user.login}: ${name}`, content: data, branch: BRANCH },
		});
		if (stored.ok || (stored.status !== 409 && stored.status !== 422)) {
			break;
		}
		// Already there: an earlier try that went through, though its answer was lost.
		if (stored.status === 422 && (await github(`repos/${repo}/contents/${path}?ref=${BRANCH}`)).ok) {
			stored = { ok: true };
			break;
		}
		await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
	}
	if (!stored.ok) {
		console.error("upload", stored.status, JSON.stringify(stored.data));
		throw new HttpError(502, `${name} could not be stored on GitHub.`);
	}
	return json({
		name,
		path,
		url: `https://github.com/${repo}/blob/${BRANCH}/${path}`,
		raw: `https://raw.githubusercontent.com/${repo}/${BRANCH}/${path}`,
	});
});
