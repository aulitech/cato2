// SPDX-License-Identifier: MIT
//
// POST /api/crash-report: a Cato's crash log ("crash"), sent by MyCato by
// itself in Developer mode for a signed-in user, as a GitHub issue in
// REPORT_REPO (with GITHUB_ISSUES_TOKEN, where set), labelled "crash".
//
// One issue for each crash, wherever it happens: the signature is a hash of
// the log without how long the Cato had been running, so the same fault at the
// same place in the same firmware finds its issue (a search for the
// signature) and adds a comment for each new time it was seen. Each time has
// an id of its own from MyCato (a hash of the Cato and its log), so a log read
// again is not counted twice.
//
// Nothing about the user or their Cato goes in the issue, which may be
// public: no name, no address, no login. Only the log, the firmware and the
// MyCato version.

import { createHash } from "node:crypto";
import { account, github, handle, HttpError, issuesToken, json, need, readJson, reportRepo } from "../lib/common.mjs";

const MAX_BODY = 20_000;
const LOG_MAX = 4000;

const clip = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");
// Printable text only, no fence of its own, nobody mentioned.
const plain = (value) => value.replace(/[^\n\x20-\x7e]/g, "?").replace(/`/g, "'").replace(/@(?=\w)/g, "@​");
const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The fault without when: the same crash in the same firmware has the same signature. */
function signature(log) {
	return hash(log.split("\n").map((line) => line.replace(/, \d+ s after starting$/, "").trim()).join("\n"));
}

function details({ log, firmware, build, mycato }) {
	const uptime = /, (\d+) s after starting$/m.exec(log)?.[1];

	return [
		"| | |",
		"|---|---|",
		`| Firmware when it crashed | ${/^firmware (\d+\.\d+\.\d+)/.exec(log)?.[1] || "–"} |`,
		uptime ? `| Running for | ${(Number(uptime) / 3600).toFixed(1)} h (${uptime} s) |` : null,
		`| Firmware now | ${firmware || "–"} |`,
		`| Build | ${build || "–"} |`,
		`| MyCato | ${mycato || "–"} |`,
		"",
		"```",
		log,
		"```",
	].filter((line) => line !== null).join("\n");
}

export default handle(async (req) => {
	need("SESSION_SECRET", "GITHUB_REPORT_TOKEN");
	const repo = reportRepo();
	const token = issuesToken();
	const body = await readJson(req, MAX_BODY);

	account(body.account); // signed in, or 401
	// Without its time, which MyCato leaves out too: it is the user's, and
	// would make each crash one of its own (signature()).
	const log = plain(clip(body.crash, LOG_MAX)).replace(/^time: .*\n?/m, "");
	const seen = String(body.seen || "");
	const facts = {
		log,
		firmware: plain(clip(body.firmware, 40)),
		build: plain(clip(body.build, 60)),
		mycato: plain(clip(body.mycato, 20)),
	};

	if (!/^firmware \d+\.\d+\.\d+/.test(log) || !/^reason: /m.test(log)) {
		throw new HttpError(400, "Not a crash log");
	}
	if (!/^[a-f0-9]{16}$/.test(seen)) {
		throw new HttpError(400, "Not a crash's id");
	}
	const sig = signature(log);
	const marker = `Seen: \`${seen}\``;
	const found = await github(`search/issues?q=${encodeURIComponent(`repo:${repo} is:issue ${sig} in:body`)}`, { token });
	const issue = found.ok ? found.data?.items?.[0] : null;

	if (issue) {
		// Already counted: in the issue itself or one of its comments.
		if (issue.body?.includes(marker)) {
			return json({ number: issue.number, url: issue.html_url, added: true, already: true });
		}
		const comments = await github(`repos/${repo}/issues/${issue.number}/comments?per_page=100`, { token });

		if (comments.ok && comments.data.some((comment) => comment.body?.includes(marker))) {
			return json({ number: issue.number, url: issue.html_url, added: true, already: true });
		}
		const comment = await github(`repos/${repo}/issues/${issue.number}/comments`, {
			method: "POST",
			token,
			body: { body: [`Seen again${issue.state === "closed" ? ", after this issue was closed" : ""}.`, "",
				details(facts), "", marker].join("\n") },
		});

		if (!comment.ok) {
			console.error("crash comment", comment.status, JSON.stringify(comment.data));
			throw new HttpError(502, "GitHub did not take the crash. MyCato tries again next time.");
		}
		return json({ number: issue.number, url: comment.data.html_url, added: true });
	}

	const reason = /^reason: (.*)$/m.exec(log)[1].slice(0, 80);
	const version = /^firmware (\d+\.\d+\.\d+)/.exec(log)[1];
	const variant = /^[a-z]+/.exec(facts.build)?.[0] || "standard";
	const title = `Crash: ${reason} (firmware ${version})`;
	const issueBody = [
		"Filed by MyCato by itself, from a Cato's crash log, in Developer mode.",
		"",
		details(facts),
		"",
		`To decode the code addresses: \`arm-zephyr-eabi-addr2line -f -i -p -e ${variant}-zephyr.elf <address - 1>\`, with the \`elf\` build artifact of firmware ${version}.`,
		"",
		`Signature: \`${sig}\` (the same crash elsewhere adds a comment here)`,
		marker,
	].join("\n");

	let made = await github(`repos/${repo}/issues`, { method: "POST", body: { title, body: issueBody, labels: ["crash", "bug"] }, token });

	// Labels the token may not set, or that do not exist: without them.
	if (!made.ok && (made.status === 422 || made.status === 403)) {
		made = await github(`repos/${repo}/issues`, { method: "POST", body: { title, body: issueBody }, token });
	}
	if (!made.ok) {
		console.error("crash issue", made.status, JSON.stringify(made.data));
		throw new HttpError(502, "GitHub did not take the crash. MyCato tries again next time.");
	}
	return json({ number: made.data.number, url: made.data.html_url });
});
