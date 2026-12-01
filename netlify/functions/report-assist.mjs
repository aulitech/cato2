// SPDX-License-Identifier: MIT
//
// POST /api/report-assist: Claude reads what the user said or wrote about a
// problem or idea, with what MyCato knows of the setup, and drafts the
// report: a title, a summary, steps, what was expected and what happened,
// the user's own account cleaned up, and the questions that would make it
// clearer. Each round takes the user's edits and answers, and drafts again.
// Signed-in users only (it costs money).

import { createHash } from "node:crypto";

import { account, claude, handle, HttpError, json, need, readJson } from "../lib/common.mjs";

const MAX_BODY = 5_500_000; // screenshots included; Netlify takes 6 MB
const MAX_TEXT = 20_000;
const MAX_IMAGES = 3;

const SYSTEM = `You help people who use MyCato and Cato report problems and ideas to the team that makes them.

Cato is a small wearable Bluetooth device (a Seeed XIAO nRF52840 Sense board with Zephyr firmware): a Bluetooth mouse, keyboard, TV remote and motion sensor (IMU), with a microphone, an LED, a battery and files on flash. MyCato is the web app (Chrome or Edge, Web Bluetooth) that sets it up, controls it and upgrades its firmware. MyCato's tabs: General (name, restart), Blink (LED), IMU, Connections (paired devices), Sleep, HID (mouse/keyboard/sensor reports), Pointer (air mouse), Files, Mic (recording), TV (remote), History (firmware builds and release notes), Upgrade (over Bluetooth or USB), Help (this report), Roles; a console shows the board's shell; Settings, Help and About are in the menu.

You are given the user's description: a transcript of what they said (speech recognition, so expect misheard words) and/or what they typed, their answers to earlier questions, the draft as they last edited it, a summary of their setup, the end of the console log, and possibly screenshots.

Always answer by calling the issue_draft tool, exactly once, and with nothing else. Draft the report with it:
- Keep to what the user said and what the setup, log and screenshots show. Never invent steps, versions or symptoms. Where something is unknown, ask rather than guess.
- Fix transcription mistakes when the meaning is clear (e.g. "my cattle" is "MyCato", "cater" is "Cato").
- "description" is the user's own account, tidied: their words and voice, first person, without filler, nothing added.
- The draft the user edited wins over yours where they changed it; build on it.
- Ask at most three short, friendly questions, only ones whose answers would change the report, plain words, no jargon. Ask none when the report is clear enough to act on, and then set ready.
- Plain, warm, concise English. No markdown headings inside the fields.`;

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
		},
		required: ["kind", "title", "summary", "description", "steps", "expected", "actual", "areas", "questions", "ready"],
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

const text = (value, max = MAX_TEXT) => (typeof value === "string" ? value.slice(0, max) : "");

export default handle(async (req) => {
	need("SESSION_SECRET", "ANTHROPIC_API_KEY");
	const body = await readJson(req, MAX_BODY);
	const user = account(body.account);
	const transcript = text(body.transcript);
	const typed = text(body.text);

	if (!transcript.trim() && !typed.trim()) {
		throw new HttpError(400, "Say or type what happened first.");
	}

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
	].filter(Boolean).join("\n\n---\n\n");

	const images = (Array.isArray(body.screenshots) ? body.screenshots : []).slice(0, MAX_IMAGES)
		.map((url) => /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(url)))
		.filter(Boolean)
		.map(([, mediaType, data]) => ({ type: "image", source: { type: "base64", media_type: mediaType, data } }));

	const reply = await claude({
		max_tokens: 2000,
		system: SYSTEM,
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
	return json({ draft });
});
