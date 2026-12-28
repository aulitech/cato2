// SPDX-License-Identifier: MIT
//
// POST /api/report-assist: Claude reads what the user said or wrote about a
// problem or idea, with what MyCato knows of the setup, and drafts the
// report: a title, a summary, steps, what was expected and what happened,
// the user's own account cleaned up, and the questions that would make it
// clearer. Each round takes the user's edits and answers, and drafts again.
// Signed-in users only (it costs money).
//
// Before anything is sent, Claude also checks the report against the user
// guide (web/guide.md, read from this same site) and against the issues
// already in REPORT_REPO: whether the guide answers it, and which issues are
// about the same thing. Only parts of the guide and issues that exist go back
// to the page, with their titles and links taken from the guide and GitHub,
// not from Claude.

import { createHash } from "node:crypto";

import { account, claude, cleanText, env, github, handle, HttpError, issuesToken, json, need, readJson, reportRepo }
	from "../lib/common.mjs";

const MAX_BODY = 5_500_000; // screenshots included; Netlify takes 6 MB
const MAX_TEXT = 20_000;
const MAX_IMAGES = 3;
const MAX_ISSUES = 100; // the most recently updated, open or closed
const MAX_GUIDE = 200_000; // characters: about twice the guide, so that none of it is left out
const CACHE_MS = 5 * 60 * 1000;

const SYSTEM = `You help people who use MyCato and Cato report problems and ideas to the team that makes them.

Cato is a small wearable Bluetooth device (a Seeed XIAO nRF52840 Sense board with Zephyr firmware): a Bluetooth mouse, keyboard, TV remote and motion sensor (IMU), with a microphone, an LED, a battery and files on flash. MyCato is the web app (Chrome or Edge, Web Bluetooth) that sets it up, controls it and upgrades its firmware. MyCato's tabs: General (the wearer's and helper's names, the Cato's name and blink pattern, restart, Upgrade: firmware over Bluetooth or USB, other versions and release notes), Connections (paired devices), Pointer (turning the Cato moves the mouse pointer; its mouse buttons; Calibrate, which sets the Cato up for its wearer), Tapper, Gestures, Game controller, TV (remote), Archive (online backups), Cato settings (all of them, to read), Help (this report), and with Developer mode on IMU, HID (mouse/keyboard/sensor reports), Files, Mic (recording) and Roles; a console shows the Cato's shell; Settings, Helper, the User guide and About are in the menu.

You are given the user guide (below, in <guide>, each section headed "## <title> {#<id>}" and each part of a section "### <title> {#<id>}"), the issues already reported (in the message, if any), the user's description, spoken and/or typed (spoken words come from speech recognition, so expect misheard words), their answers to earlier questions, the draft as they last edited it, a summary of their setup, the end of the console log, and possibly screenshots.

Always answer by calling the issue_draft tool, exactly once, and with nothing else. Draft the report with it:
- Keep to what the user said and what the setup, log and screenshots show. Never invent steps, versions or symptoms. Where something is unknown, ask rather than guess.
- Fix transcription mistakes when the meaning is clear (e.g. "my cattle" is "MyCato", "cater" is "Cato").
- "description" is the user's own account, tidied: their words and voice, first person, without filler, nothing added.
- The draft the user edited wins over yours where they changed it; build on it.
- Ask at most three short, friendly questions, only ones whose answers would change the report, plain words, no jargon. Ask none when the report is clear enough to act on, and then set ready.
- Plain, warm, concise English. No markdown headings inside the fields.

Before the user sends it, check the report:
- Against the user guide. If the guide answers it (it is how MyCato is meant to work, or something the guide says how to do, or a fix the guide gives), put a short, friendly answer in guide_answer, in plain words, saying what to do, and in guide_sections the ids of the parts that help, or of a section where all of it does. If the guide says one thing and the user saw another, that is worth reporting: say so in guide_answer and still draft it. If the guide does not cover it, leave guide_answer empty. Never claim the guide says what it does not.
- Against the issues already reported. In similar, list only issues about the same problem or the same wish (not merely the same tab), at most three, best first, each with one short sentence on why it is the same. Leave it empty when none is.
- Draft the report either way: the user decides whether to send it.`;

const TOOL = {
	name: "issue_draft",
	description: "The draft report, and what to ask the user next.",
	input_schema: {
		type: "object",
		properties: {
			kind: { type: "string", enum: ["bug", "idea", "question"], description: "A problem, a wish, or a question" },
			title: { type: "string", description: "Short and specific, under 80 characters" },
			summary: { type: "string", description: "Two or three sentences: what is wrong or wanted, and where" },
			description: { type: "string", description: "The user's own account, tidied, first person" },
			steps: { type: "array", items: { type: "string" }, description: "Steps to make it happen again, if known" },
			expected: { type: "string", description: "What the user expected (bugs); empty if unknown" },
			actual: { type: "string", description: "What happened instead (bugs); empty if unknown" },
			areas: { type: "array", items: { type: "string" }, description: "Parts involved: tab names, firmware, Bluetooth, USB..." },
			questions: { type: "array", items: { type: "string" }, maxItems: 3, description: "What to ask the user; empty when ready" },
			ready: { type: "boolean", description: "Clear enough to send as it is" },
			guide_answer: { type: "string", description: "What the user guide says about this, in plain words; empty if it does not cover it" },
			guide_sections: { type: "array", items: { type: "string" }, maxItems: 3, description: "Ids of the guide's parts or sections that help, the best first" },
			similar: {
				type: "array",
				maxItems: 3,
				description: "Issues already reported about the same thing",
				items: {
					type: "object",
					properties: { number: { type: "integer" }, why: { type: "string" } },
					required: ["number", "why"],
				},
			},
		},
		required: ["kind", "title", "summary", "description", "steps", "expected", "actual", "areas", "questions", "ready",
			   "guide_answer", "guide_sections", "similar"],
	},
};

/** A draft Claude wrote out as JSON instead of calling the tool, or null. */
function draftFromText(content) {
	const written = (content || []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
	const start = written.indexOf("{");
	const end = written.lastIndexOf("}");

	if (start < 0 || end <= start) {
		return null;
	}
	try {
		const draft = JSON.parse(written.slice(start, end + 1));

		return typeof draft.title === "string" && typeof draft.summary === "string" ? draft : null;
	} catch {
		return null;
	}
}

/** A section's id from its heading, as the page makes it (web/notes.js). */
const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

let guideCache = null; // { at, origin, text, sections: Map(id -> title), the parts of sections too }

/** The user guide of this site, with its sections and their parts; null if it cannot be read. */
async function readGuide(origin) {
	if (guideCache && guideCache.origin === origin && Date.now() - guideCache.at < CACHE_MS) {
		return guideCache;
	}
	try {
		const response = await fetch(new URL("/guide.md", origin));

		if (!response.ok) {
			throw new Error(String(response.status));
		}
		// Without its comments: they are for the page (web/guide.js), and nothing is said only there.
		const markdown = (await response.text()).replace(/<!--[\s\S]*?-->/g, "").replace(/\n{3,}/g, "\n\n");
		const sections = new Map();

		if (markdown.length > MAX_GUIDE) {
			console.log(`User guide cut to ${MAX_GUIDE} of its ${markdown.length} characters`);
		}
		// Each section, and each part of one, marked with its id, so that Claude names it exactly.
		const marked = markdown.slice(0, MAX_GUIDE).replace(/^(##|###) +(.+)$/gm, (_, level, title) => {
			sections.set(slug(title), title.trim());
			return `${level} ${title.trim()} {#${slug(title)}}`;
		});

		guideCache = { at: Date.now(), origin, text: marked, sections };
	} catch (err) {
		console.log(`User guide not read: ${err.message}`);
		guideCache = null;
	}
	return guideCache;
}

let issuesCache = null; // { at, repo, list: [{ number, title, state, url, text }] }

/** The issues already in the reports' repository, newest activity first; [] if none can be read. */
async function readIssues() {
	if (!env("REPORT_REPO")) {
		return [];
	}
	const repo = reportRepo();

	if (issuesCache && issuesCache.repo === repo && Date.now() - issuesCache.at < CACHE_MS) {
		return issuesCache.list;
	}
	const found = await github(`repos/${repo}/issues?state=all&sort=updated&direction=desc&per_page=${MAX_ISSUES}`,
		{ token: issuesToken() });

	if (!found.ok || !Array.isArray(found.data)) {
		console.log(`Issues not read: ${found.status}`);
		return [];
	}
	const list = found.data.filter((issue) => !issue.pull_request).map((issue) => ({
		number: issue.number,
		title: String(issue.title || ""),
		state: issue.state === "closed" ? "closed" : "open",
		url: issue.html_url,
		// The start of the report, past the setup table and the rest.
		text: String(issue.body || "").split(/\n### Setup|\n---\n/)[0].replace(/\s+/g, " ").trim().slice(0, 400),
	}));

	issuesCache = { at: Date.now(), repo, list };
	return list;
}

const text = (value, max = MAX_TEXT) => cleanText(value, max);

export default handle(async (req) => {
	need("SESSION_SECRET", "ANTHROPIC_API_KEY");
	const body = await readJson(req, MAX_BODY);
	const user = account(body.account);
	const transcript = text(body.transcript);
	const typed = text(body.text);

	if (!transcript.trim() && !typed.trim()) {
		throw new HttpError(400, "Say or type what happened first.");
	}

	const [guide, issues] = await Promise.all([readGuide(new URL(req.url).origin), readIssues()]);
	const answers = (Array.isArray(body.answers) ? body.answers : []).slice(0, 12)
		.map((entry) => `Q: ${text(entry?.question, 500)}\nA: ${text(entry?.answer, 2000)}`).join("\n\n");
	const parts = [
		transcript && `What the user said (speech transcript):\n${transcript}`,
		typed && (body.spoken
			? `What the user described, spoken (speech transcript, perhaps corrected) and/or typed:\n${typed}`
			: `What the user typed:\n${typed}`),
		answers && `Their answers to your earlier questions:\n${answers}`,
		body.draft && `The draft as the user last left it (their edits win):\n${JSON.stringify(body.draft).slice(0, 8000)}`,
		body.setup && `Their setup:\n${JSON.stringify(body.setup).slice(0, 4000)}`,
		body.log && `The end of the console log:\n${text(body.log, 8000)}`,
		issues.length
			? `Issues already reported (#number [state] title: start of the text):\n${issues.map((issue) =>
				`#${issue.number} [${issue.state}] ${issue.title}: ${issue.text}`).join("\n")}`
			: "No issues have been reported yet.",
	].filter(Boolean).join("\n\n---\n\n");

	const images = (Array.isArray(body.screenshots) ? body.screenshots : []).slice(0, MAX_IMAGES)
		.map((url) => /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(url)))
		.filter(Boolean)
		.map(([, mediaType, data]) => ({ type: "image", source: { type: "base64", media_type: mediaType, data } }));

	const reply = await claude({
		max_tokens: 3000,
		// The instructions and the guide are the same for everyone: cached.
		system: [{
			type: "text",
			text: guide ? `${SYSTEM}\n\n<guide>\n${guide.text}\n</guide>` : `${SYSTEM}\n\n(The user guide could not be read: leave guide_answer empty.)`,
			cache_control: { type: "ephemeral" },
		}],
		tools: [TOOL],
		// Claude Opus 5.5 takes no forced tool choice ("tool" or "any"): it is
		// asked to use the tool, and a draft written out as JSON is taken too.
		tool_choice: { type: "auto" },
		messages: [{
			role: "user",
			content: [
				...images,
				{ type: "text", text: `${images.length ? `${images.length} screenshot(s) above.\n\n` : ""}${parts}` },
			],
		}],
		// An opaque id, not the login: for Anthropic's abuse checks only.
		metadata: { user_id: createHash("sha256").update(`mycato:${user.login}`).digest("hex").slice(0, 32) },
	});
	const draft = reply.content?.find((block) => block.type === "tool_use" && block.name === TOOL.name)?.input ||
		draftFromText(reply.content);

	if (!draft) {
		throw new HttpError(502, "Claude did not return a draft. Try again.");
	}
	// Only what exists, described by the guide and GitHub themselves.
	const sections = [...new Set(Array.isArray(draft.guide_sections) ? draft.guide_sections.map(String) : [])]
		.filter((id) => guide?.sections.has(id)).slice(0, 3)
		.map((id) => ({ id, title: guide.sections.get(id) }));
	const byNumber = new Map(issues.map((issue) => [issue.number, issue]));
	const seen = new Set();
	const similar = (Array.isArray(draft.similar) ? draft.similar : [])
		.filter((entry) => byNumber.has(Number(entry?.number)) && !seen.has(Number(entry.number)) && seen.add(Number(entry.number)))
		.slice(0, 3)
		.map((entry) => {
			const issue = byNumber.get(Number(entry.number));

			return { number: issue.number, title: issue.title, state: issue.state, url: issue.url,
				 why: text(entry.why, 300) };
		});
	const checks = {
		guide: Boolean(guide),
		issues: issues.length,
		answer: guide ? text(draft.guide_answer, 1500).trim() : "",
		sections,
		similar,
	};

	delete draft.guide_answer;
	delete draft.guide_sections;
	delete draft.similar;
	return json({ draft, checks });
});
