// SPDX-License-Identifier: MIT
//
// POST /api/report-submit: makes the GitHub issue of a report in
// REPORT_REPO, from the draft the user reviewed with Claude and approved,
// with the transcript of their recording, a summary of their setup, links to
// the files uploaded for it (report-upload) and, if they chose to give them,
// their verified email addresses: only addresses the signed account token
// holds, so none can be made up.

import { account, BRANCH, github, handle, HttpError, json, need, readJson, reportRepo } from "../lib/common.mjs";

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
	const folder = `reports/${user.login.toLowerCase()}/${id}/`;
	// Only files of this report, stored by report-upload.
	const files = (Array.isArray(body.files) ? body.files : []).slice(0, 12)
		.filter((file) => typeof file?.name === "string" && /^[a-z0-9][a-z0-9._-]{0,60}$/.test(file.name))
		.map((file) => ({
			name: file.name,
			label: clip(file.label, 80) || file.name,
			kind: ["audio", "image", "data", "log"].includes(file.kind) ? file.kind : "data",
			url: `https://github.com/${repo}/blob/${BRANCH}/${folder}${file.name}`,
			raw: `https://raw.githubusercontent.com/${repo}/${BRANCH}/${folder}${file.name}`,
		}));
	const chosen = new Set((Array.isArray(body.emails) ? body.emails : []).map(String));
	const emails = (user.emails || []).map((entry) => entry.email).filter((email) => chosen.has(email));
	const setup = body.setup || {};
	const isPrivate = (await github(`repos/${repo}`)).data?.private === true;

	const steps = (Array.isArray(draft.steps) ? draft.steps : []).map((step) => clip(step, 500)).filter(Boolean);
	const sections = [
		safe(clip(draft.summary, 3000)),
		kind === "bug" && clip(draft.actual, 3000) && `### What happened\n\n${safe(clip(draft.actual, 3000))}`,
		steps.length && `### Steps\n\n${steps.map((step, i) => `${i + 1}. ${safe(step)}`).join("\n")}`,
		kind === "bug" && clip(draft.expected, 3000) && `### Expected\n\n${safe(clip(draft.expected, 3000))}`,
		clip(draft.description, 8000) &&
			`### In the reporter's words\n\n${quote(clip(draft.description, 8000))}\n\n_Written or spoken by the reporter and reviewed with Claude._`,
		clip(body.transcript, 20000) &&
			`<details><summary>Transcript of the recording</summary>\n\n${quote(clip(body.transcript, 20000))}\n\n</details>`,
		clip(body.text, 20000) && clip(body.text, 20000) !== clip(draft.description, 8000) &&
			`<details><summary>As first typed</summary>\n\n${quote(clip(body.text, 20000))}\n\n</details>`,
		`### Setup\n\n| | |\n| --- | --- |\n` + [
			["MyCato", setup.mycato],
			["Browser", setup.browser],
			["System", setup.system],
			["Board", setup.board],
			["Firmware", setup.firmware],
		].filter(([, value]) => value).map(([label, value]) => `| ${label} | ${cell(value)} |`).join("\n"),
		files.length && `### Attachments\n\n${files.map((file) => {
			if (file.kind === "image" && !isPrivate) {
				return `- ${cell(file.label)}\n\n  ![${cell(file.label)}](${file.raw})`;
			}
			return `- [${cell(file.label)}](${file.url})`;
		}).join("\n")}`,
		`---\nReported by ${reporter(user)}${emails.length ? ` (${emails.join(", ")})` : ""} from MyCato's Help tab.`,
	].filter(Boolean);
	const issueBody = sections.join("\n\n").slice(0, ISSUE_MAX);
	const labels = ["report", LABELS[kind]];

	let made = await github(`repos/${repo}/issues`, { method: "POST", body: { title, body: issueBody, labels } });

	// Labels the token may not set, or that do not exist: without them.
	if (!made.ok && (made.status === 422 || made.status === 403)) {
		made = await github(`repos/${repo}/issues`, { method: "POST", body: { title, body: issueBody } });
	}
	if (!made.ok) {
		console.error("issue", made.status, JSON.stringify(made.data));
		throw new HttpError(502, "GitHub did not take the report. Try again in a while.");
	}
	return json({ number: made.data.number, url: made.data.html_url });
});
