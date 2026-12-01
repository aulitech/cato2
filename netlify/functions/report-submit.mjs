// SPDX-License-Identifier: MIT
//
// POST /api/report-submit: makes the GitHub issue of a report in
// REPORT_REPO (with GITHUB_ISSUES_TOKEN, where set), linking its files in
// REPORT_FILES_REPO, from the draft the user reviewed with Claude and approved,
// with the transcript of their recording, a summary of their setup, links to
// the files uploaded for it (report-upload) and, if they chose to give them,
// their verified email addresses: only addresses the signed account token
// holds, so none can be made up.
//
// Where Claude found an issue about the same thing (report-assist) and the
// user chose to add theirs to it (addTo), the report goes in as a comment on
// that issue instead of a new one.
//
// The addresses never go in the issue, which may be public: they are kept as
// contact.json in the report's folder of REPORT_FILES_REPO, and only if that
// repository is private (team only). Otherwise they are not kept at all.

import { account, BRANCH, ensureBranch, filesRepo, github, handle, HttpError, issuesToken, isPrivateRepo, json, need,
	putFile, readJson, reportFolder, reportRepo } from "../lib/common.mjs";

const MAX_BODY = 300_000;
const ISSUE_MAX = 60_000; // GitHub takes 65 536 characters

const clip = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");
// Text from the user goes in as it is, but must not close the fences and
// blocks it is put in, nor mention people.
const safe = (value) => value.replace(/@(?=\w)/g, "@​").replace(/<(\/?)(details|summary)/gi, "&lt;$1$2");
const quote = (value) => safe(value).split("\n").map((line) => `> ${line}`).join("\n");

const LABELS = { bug: "bug", idea: "enhancement", question: "question" };

/** Who sent it: a GitHub user by their login, anyone else by name (no mention). */
function reporter(user) {
	if (user.provider === "github") {
		return `@${user.login}`;
	}
	const name = safe(clip(user.name, 80)) || "a MyCato user";

	return `${name}, signed in with ${user.provider === "google" ? "Google" : user.provider}`;
}

function cell(value) {
	return safe(String(value ?? "")).replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 200) || "–";
}

export default handle(async (req) => {
	need("SESSION_SECRET", "GITHUB_REPORT_TOKEN");
	const repo = reportRepo();
	const store = filesRepo();
	const token = issuesToken();
	const body = await readJson(req, MAX_BODY);
	const user = account(body.account);
	const id = String(body.reportId || "");
	const draft = body.draft || {};
	const title = clip(draft.title, 120);

	if (!/^\d{8}-\d{6}-[a-f0-9]{6}$/.test(id)) {
		throw new HttpError(400, "Not a report");
	}
	if (!title) {
		throw new HttpError(400, "The report needs a title.");
	}
	const kind = LABELS[draft.kind] ? draft.kind : "bug";
	const addTo = body.addTo === undefined || body.addTo === null ? null : Number(body.addTo);

	if (addTo !== null && !(Number.isInteger(addTo) && addTo > 0)) {
		throw new HttpError(400, "Not an issue to add to");
	}
	// The issue to add to must be there, and an issue (not a pull request).
	if (addTo !== null) {
		const target = await github(`repos/${repo}/issues/${addTo}`, { token });

		if (!target.ok || target.data?.pull_request) {
			throw new HttpError(404, `Report #${addTo} was not found. Send yours as a new report instead.`);
		}
		if (target.data.locked) {
			throw new HttpError(409, `Report #${addTo} takes no more comments. Send yours as a new report instead.`);
		}
	}
	const folder = reportFolder(user.login, id);
	// Only files of this report, stored by report-upload.
	const files = (Array.isArray(body.files) ? body.files : []).slice(0, 12)
		.filter((file) => typeof file?.name === "string" && /^[a-z0-9][a-z0-9._-]{0,60}$/.test(file.name))
		.map((file) => ({
			name: file.name,
			label: clip(file.label, 80) || file.name,
			kind: ["audio", "image", "data", "log"].includes(file.kind) ? file.kind : "data",
			url: `https://github.com/${store}/blob/${BRANCH}/${folder}${file.name}`,
			raw: `https://raw.githubusercontent.com/${store}/${BRANCH}/${folder}${file.name}`,
		}));
	const chosen = new Set((Array.isArray(body.emails) ? body.emails : []).map(String));
	const emails = (user.emails || []).map((entry) => entry.email).filter((email) => chosen.has(email));
	const setup = body.setup || {};
	// Pictures show in the issue only if anyone may fetch them.
	const filesPrivate = await isPrivateRepo(store);
	// The addresses, for the team only: kept before the issue is made, so that
	// no report goes out saying they were kept when they were not.
	let kept = false;

	if (emails.length && filesPrivate) {
		await ensureBranch(store);
		const contact = {
			report: id,
			provider: user.provider,
			login: user.login,
			name: user.name || "",
			emails,
			issues: repo,
			at: new Date().toISOString(),
		};

		kept = await putFile(store, `${folder}contact.json`,
			Buffer.from(JSON.stringify(contact, null, 2) + "\n").toString("base64"), `Report ${id} from ${user.login}: contact`);
		if (!kept) {
			throw new HttpError(502, "Your email address could not be stored. Try again, or send without it.");
		}
	}

	const steps = (Array.isArray(draft.steps) ? draft.steps : []).map((step) => clip(step, 500)).filter(Boolean);
	const sections = [
		// A comment has no title of its own.
		addTo !== null && `### ${safe(title)}`,
		safe(clip(draft.summary, 3000)),
		kind === "bug" && clip(draft.actual, 3000) && `### What happened\n\n${safe(clip(draft.actual, 3000))}`,
		steps.length && `### Steps\n\n${steps.map((step, i) => `${i + 1}. ${safe(step)}`).join("\n")}`,
		kind === "bug" && clip(draft.expected, 3000) && `### Expected\n\n${safe(clip(draft.expected, 3000))}`,
		clip(draft.description, 8000) &&
			`### In the reporter's words\n\n${quote(clip(draft.description, 8000))}\n\n_Written or spoken by the reporter and reviewed with Claude._`,
		clip(body.transcript, 20000) &&
			`<details><summary>Transcript of the recording</summary>\n\n${quote(clip(body.transcript, 20000))}\n\n</details>`,
		clip(body.text, 20000) && clip(body.text, 20000) !== clip(draft.description, 8000) &&
			clip(body.text, 20000) !== clip(body.transcript, 20000) &&
			`<details><summary>As first described</summary>\n\n${quote(clip(body.text, 20000))}\n\n</details>`,
		`### Setup\n\n| | |\n| --- | --- |\n` + [
			["MyCato", setup.mycato],
			["Browser", setup.browser],
			["System", setup.system],
			["Board", setup.board],
			["Firmware", setup.firmware],
		].filter(([, value]) => value).map(([label, value]) => `| ${label} | ${cell(value)} |`).join("\n"),
		files.length && `### Attachments\n\n${files.map((file) => {
			if (file.kind === "image" && !filesPrivate) {
				return `- ${cell(file.label)}\n\n  ![${cell(file.label)}](${file.raw})`;
			}
			return `- [${cell(file.label)}](${file.url})`;
		}).join("\n")}`,
		`---\n${addTo !== null ? "Added" : "Reported"} by ${reporter(user)} from MyCato's Help tab.` +
			(kept ? ` Their contact details are kept privately for the team, in [${folder}contact.json](https://github.com/${store}/blob/${BRANCH}/${folder}contact.json).` : ""),
	].filter(Boolean);
	const issueBody = sections.join("\n\n").slice(0, ISSUE_MAX);
	const labels = ["report", LABELS[kind]];

	if (addTo !== null) {
		const comment = await github(`repos/${repo}/issues/${addTo}/comments`, { method: "POST", body: { body: issueBody }, token });

		if (!comment.ok) {
			console.error("comment", comment.status, JSON.stringify(comment.data));
			throw new HttpError(502, "GitHub did not take the report. Try again in a while.");
		}
		return json({ number: addTo, url: comment.data.html_url, added: true });
	}

	let made = await github(`repos/${repo}/issues`, { method: "POST", body: { title, body: issueBody, labels }, token });

	// Labels the token may not set, or that do not exist: without them.
	if (!made.ok && (made.status === 422 || made.status === 403)) {
		made = await github(`repos/${repo}/issues`, { method: "POST", body: { title, body: issueBody }, token });
	}
	if (!made.ok) {
		console.error("issue", made.status, JSON.stringify(made.data));
		throw new HttpError(502, "GitHub did not take the report. Try again in a while.");
	}
	return json({ number: made.data.number, url: made.data.html_url });
});
