// SPDX-License-Identifier: MIT
//
// POST /api/report-upload: one file of a report (the recording, the
// configuration, the console log, a screenshot), stored in REPORT_FILES_REPO on
// its "reports" branch at reports/<login>/<report id>/<name>, where the
// issue links to it. GitHub's API cannot attach files to an issue itself.
// One file a request: Netlify takes 6 MB a request.

import { account, BRANCH, ensureBranch, filesRepo, handle, HttpError, json, need, putFile, readJson, reportFolder }
	from "../lib/common.mjs";

const MAX_BODY = 6_000_000;
const MAX_FILE = 4_400_000;
const TYPES = /^(audio\/(webm|ogg|mp4|mpeg|wav)|image\/(png|jpeg|webp)|application\/json|text\/plain)$/;

export default handle(async (req) => {
	need("SESSION_SECRET", "GITHUB_REPORT_TOKEN");
	const repo = filesRepo();
	const body = await readJson(req, MAX_BODY);
	const user = account(body.account);
	const id = String(body.reportId || "");
	const name = String(body.name || "");
	const type = String(body.contentType || "");
	const data = String(body.data || "");

	// contact.json is the report's own, written by report-submit.
	if (!/^\d{8}-\d{6}-[a-f0-9]{6}$/.test(id) || !/^[a-z0-9][a-z0-9._-]{0,60}$/.test(name) ||
	    name === "contact.json" || !TYPES.test(type)) {
		throw new HttpError(400, "Not a file of a report");
	}
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length * 0.75 > MAX_FILE) {
		throw new HttpError(413, `${name} is too large (4 MB at most)`);
	}

	await ensureBranch(repo);
	const path = `${reportFolder(user.login, id)}${name}`;

	if (!await putFile(repo, path, data, `Report ${id} from ${user.login}: ${name}`)) {
		throw new HttpError(502, `${name} could not be stored on GitHub.`);
	}
	return json({
		name,
		path,
		url: `https://github.com/${repo}/blob/${BRANCH}/${path}`,
		raw: `https://raw.githubusercontent.com/${repo}/${BRANCH}/${path}`,
	});
});
