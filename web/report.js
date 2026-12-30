// SPDX-License-Identifier: MIT
//
// Help: report a problem or an idea, in the user's own words. A button in the
// top row opens it in a panel over the page (helppanel.js).
//
//   1  Describe it, in one box: speak (recorded, and written into the box
//      where the cursor is by the browser's speech recognition) and/or type.
//   2  Make it clear: Claude reads it, with a summary of the setup, the end
//      of the console log and any screenshots, checks it against the user
//      guide (guide.md) and the issues already reported, saying what the
//      guide answers and which issues are about the same thing (the user may
//      add theirs to one of those instead), and drafts the report: title,
//      summary, steps, expected and actual, and the user's own account
//      tidied up. It asks what it still needs; the user answers, edits the
//      draft, and asks again as often as they like.
//   3  What to send: the recording, the configuration of MyCato and the
//      board (a JSON file), the console log (a text file), screenshots, and
//      the user's verified email addresses (Settings › Account), which go
//      to the team privately, never into the issue. Each can be looked at,
//      and left out.
//   4  Send: the files are stored in the reports' files repository and the
//      GitHub issue is made, linking them.
//
// The work is done by the site's server functions (netlify/functions):
// Claude and GitHub need keys that a web page cannot hold. Sending needs the
// user signed in with GitHub or Google, which is also what makes their email
// addresses verified ones.

import { aside, guideForTab, guideInHelp, helpShows, helpWindow } from "./helppanel.js";
import { SITE } from "./native.js";
import { Cancelled } from "./shell.js";
import { NO_STOP, Stop } from "./stop.js";
import { cleanLine, cleanText } from "./textclean.js";

const $ = (id) => document.getElementById(id);
const MAX_RECORDING_S = 5 * 60;
const MAX_SHOTS = 5;
const SHOT_MAX_SIDE = 1600;
const API = `${SITE}/api`; // SITE: this site, but in the iOS app (native.js)

const KINDS = [["bug", "Problem"], ["idea", "Idea"], ["question", "Question"]];

function formatTime(seconds) {
	const s = Math.floor(seconds);

	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function reportId() {
	const d = new Date();
	const two = (n) => String(n).padStart(2, "0");
	const random = [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join("");

	return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-` +
		`${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${random}`;
}

function base64(blob) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();

		reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

/** An image (a file, or a captured frame) as a JPEG data URL, no side over SHOT_MAX_SIDE. */
async function toJpeg(source) {
	const bitmap = await createImageBitmap(source);
	const scale = Math.min(1, SHOT_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement("canvas");

	canvas.width = Math.round(bitmap.width * scale);
	canvas.height = Math.round(bitmap.height * scale);
	canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close?.();
	return canvas.toDataURL("image/jpeg", 0.85);
}

/**
 * @param account  account.js: who is signed in
 * @param collect  async () => { config, setup, consoleText }: what MyCato and
 *                 the board are and say (app.js)
 */
export function initReport({ account, collect, onConfig = () => {} }) {
	const ui = Object.fromEntries([
		"state", "record", "level", "time", "audio", "deleteRecording", "text",
		"review", "reviewNote", "draft", "kind", "title", "summary", "steps", "bugFields", "expected", "actual",
		"description", "questions", "update", "incAudio", "incConfig", "viewConfig", "incLog", "viewLog",
		"incShots", "shot", "shotAdd", "shotFile", "shots", "emails", "where", "send", "progress", "result",
		"message", "reviewCancel", "sendCancel", "preview", "previewTitle", "previewBody", "checks", "guide",
	].map((name) => [name, $(`help-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`)]));

	// The layout gives the card an id of its own (layout.js).
	ui.card = document.querySelector('[data-card="help"]');

	ui.guide.addEventListener("click", () => guideForTab());

	let config = null; // report-config: what this site can do
	let recording = null; // { recorder, stream, chunks, started, context, recognition, timer }
	let audio = null; // { blob, seconds, type }
	let spoken = ""; // all that speech recognition heard, for the report's transcript
	let listening = null; // the recording whose words may still come in
	let shots = []; // data URLs
	let questions = []; // [{ question, answer }] of the latest draft
	let answered = []; // [{ question, answer }] of earlier rounds
	let drafted = false;
	let lastDraft = null; // the fields as Claude last filled them, to tell the user's edits
	let reviewing = 0; // counts reviews: an overtaken answer is dropped
	let sending = false;
	let checks = null; // what Claude found in the guide and the issues
	let addTo = null; // the number of an issue to add the report to, or null

	for (const [value, label] of KINDS) {
		ui.kind.add(new Option(label, value));
	}

	function message(text = "", isError = false) {
		ui.message.textContent = text;
		ui.message.classList.toggle("error", isError);
	}

	// --------------------------------------------------------- the site ---

	async function loadConfig() {
		try {
			const response = await fetch(`${API}/report-config`, { cache: "no-store" });

			config = response.ok ? await response.json() : null;
		} catch {
			config = null;
		}
		account.setAvailable(config?.signInWith || null);
		if (config) { // not reached: what it said last stays
			onConfig(config);
		}
		update();
	}

	const CONTROLS = "button, input, select, textarea, audio, a";

	/**
	 * Claude, or the site, is waited for: Help takes no input but Cancel, the button
	 * given, until the returned function is called (stop.js).
	 */
	function waitWith(button) {
		const stop = new Stop(button);
		const still = [];
		const hold = (part) => {
			for (const child of part.children) {
				if (child.contains(button)) {
					hold(child);
				} else if (!child.inert && (child.matches(CONTROLS) || child.querySelector(CONTROLS))) {
					child.inert = true;
					still.push(child);
				}
			}
		};

		hold(ui.text.closest(".help-step").parentElement);
		return [stop, () => {
			stop.end();
			for (const child of still) {
				child.inert = false;
			}
		}];
	}

	async function api(name, body, stop = NO_STOP) {
		const user = await stop.race(account.fresh());

		if (!user) {
			throw new Error("Sign in first (Settings › Account).");
		}
		const response = await fetch(`${API}/${name}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ ...body, account: user.token }),
			signal: stop.signal,
		}).catch((err) => {
			stop.check(); // Cancelled, then
			throw err;
		});
		const data = await stop.race(response.json().catch(() => ({})));

		if (response.status === 401) {
			account.expired();
		}
		if (!response.ok) {
			throw new Error(data.error || `The server answered ${response.status}.`);
		}
		return data;
	}

	// ---------------------------------------------------------- record ---

	async function startRecording() {
		message();
		const view = helpWindow(); // the browser's question shows there
		let stream;

		try {
			stream = await view.navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true },
			});
		} catch (err) {
			message(err.name === "NotAllowedError"
				? "The browser was not allowed to use the microphone. Allow it (the icon in the address bar), or type instead."
				: `The microphone could not be used: ${err.message}`, true);
			return;
		}
		if (!helpShows() || view !== helpWindow()) {
			// Closed, or moved to another window, while the browser asked.
			stream.getTracks().forEach((track) => track.stop());
			return;
		}
		const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]
			.find((candidate) => MediaRecorder.isTypeSupported?.(candidate)) || "";
		const recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : {});
		const context = new AudioContext();
		const analyser = context.createAnalyser();
		const samples = new Float32Array(analyser.fftSize);
		const state = { recorder, stream, chunks: [], started: performance.now(), context, recognition: null, timer: 0, view,
				before: "", after: "", finals: "", done: false };

		context.createMediaStreamSource(stream).connect(analyser);
		recorder.addEventListener("dataavailable", (event) => event.data.size && state.chunks.push(event.data));
		recorder.addEventListener("stop", () => finishRecording(state));
		recorder.start(1000);
		recording = state;

		// The last words of a recording just stopped go in before this one starts.
		if (listening) {
			release(listening);
		}
		// Speech goes in where the cursor is; the box takes no typing meanwhile,
		// so that the two never overwrite each other.
		const at = ui.text.selectionEnd ?? ui.text.value.length;

		state.before = ui.text.value.slice(0, at);
		state.after = ui.text.value.slice(at);
		const Recognition = view.SpeechRecognition || view.webkitSpeechRecognition;

		if (Recognition) {
			startRecognition(state, Recognition);
		}
		if (state.recognition) {
			listening = state;
			ui.text.readOnly = true;
		}

		const tick = () => {
			if (recording !== state) {
				return;
			}
			analyser.getFloatTimeDomainData(samples);
			const rms = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
			const seconds = (performance.now() - state.started) / 1000;

			ui.level.style.width = `${Math.min(100, Math.round(rms * 400))}%`;
			ui.time.textContent = `${formatTime(seconds)} / ${formatTime(MAX_RECORDING_S)}`;
			if (seconds >= MAX_RECORDING_S) {
				stopRecording();
				message("Recordings stop at five minutes. Record again to add more, or type.");
				return;
			}
			state.timer = view.requestAnimationFrame(tick);
		};

		tick();
		update();
	}

	/** Puts what was heard so far into the box, where the cursor was. */
	function place(state, interim = "") {
		const said = `${state.finals}${interim ? ` ${interim}` : ""}`.trim();
		const lead = state.before && !/\s$/.test(state.before) && said ? " " : "";
		const tail = state.after && !/^\s/.test(state.after) && said ? " " : "";

		ui.text.value = `${state.before}${lead}${said}${tail}${state.after}`;
	}

	/** A recording's words are all in (or given up on): the box is the user's again. */
	function release(state, discard = false) {
		if (state.done) {
			return;
		}
		state.done = true;
		if (!discard && state.finals) {
			place(state);
			spoken += `${spoken ? "\n" : ""}${state.finals}`;
		}
		if (listening === state) {
			listening = null;
			ui.text.readOnly = false;
		}
		update();
	}

	function startRecognition(state, Recognition) {
		const recognition = new Recognition();

		recognition.continuous = true;
		recognition.interimResults = true;
		recognition.lang = navigator.language || "en-US";
		recognition.addEventListener("result", (event) => {
			let interim = "";

			for (let i = event.resultIndex; i < event.results.length; i++) {
				const piece = event.results[i][0].transcript;

				if (event.results[i].isFinal) {
					state.finals += `${state.finals && !state.finals.endsWith(" ") ? " " : ""}${piece.trim()}`;
				} else {
					interim += piece;
				}
			}
			if (!state.done) {
				place(state, interim);
			}
		});
		// Recognition stops by itself after a pause: go on while recording.
		// Once stopped, its last words have come in when it ends.
		recognition.addEventListener("end", () => {
			if (recording === state && state.recognition) {
				try {
					recognition.start();
				} catch {
					// already started again
				}
			} else {
				release(state);
			}
		});
		recognition.addEventListener("error", (event) => {
			if (["not-allowed", "service-not-allowed", "language-not-supported"].includes(event.error)) {
				state.recognition = null;
				release(state);
				message("This browser does not transcribe speech here: the recording is kept, and you " +
					"can type what you said.");
			}
		});
		try {
			recognition.start();
			state.recognition = recognition;
		} catch {
			state.recognition = null;
		}
	}

	/** Stops recording; discard drops words still to come (a new report). */
	function stopRecording(discard = false) {
		const state = recording;

		if (!state) {
			return;
		}
		recording = null;
		state.view.cancelAnimationFrame(state.timer);
		if (state.recognition && !discard) {
			state.recognition.stop();
			// Should the browser never say it has ended.
			setTimeout(() => release(state), 3000);
		} else {
			state.recognition?.abort();
			release(state, discard);
		}
		if (state.recorder.state !== "inactive") {
			state.recorder.stop();
		}
		state.stream.getTracks().forEach((track) => track.stop());
		state.context.close().catch(() => {});
		ui.level.style.width = "0";
		update();
	}

	function finishRecording(state) {
		const seconds = (performance.now() - state.started) / 1000;
		const type = state.recorder.mimeType || state.chunks[0]?.type || "audio/webm";

		if (audio) {
			URL.revokeObjectURL(ui.audio.src);
		}
		audio = { blob: new Blob(state.chunks, { type }), seconds, type: type.split(";")[0] };
		ui.audio.src = URL.createObjectURL(audio.blob);
		ui.time.textContent = formatTime(seconds);
		ui.incAudio.checked = true;
		update();
	}

	ui.record.addEventListener("click", () => {
		if (recording) {
			stopRecording();
		} else if (!sending) {
			startRecording();
		}
	});
	// Nothing is recorded out of sight. What was said so far is kept.
	ui.card.addEventListener("help-leaving", () => {
		stopRecording();
		if (ui.preview.ownerDocument !== document) {
			ui.preview.close();
			document.body.append(ui.preview);
		}
	});
	ui.deleteRecording.addEventListener("click", () => {
		if (audio) {
			URL.revokeObjectURL(ui.audio.src);
		}
		audio = null;
		ui.audio.removeAttribute("src");
		ui.time.textContent = "0:00";
		update();
	});

	// ------------------------------------------------------ with Claude ---

	function draftFromFields() {
		return {
			kind: ui.kind.value,
			title: cleanLine(ui.title.value, 120),
			summary: cleanText(ui.summary.value),
			description: cleanText(ui.description.value),
			steps: cleanText(ui.steps.value).split("\n").map((line) => line.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean),
			expected: cleanText(ui.expected.value),
			actual: cleanText(ui.actual.value),
		};
	}

	function showDraft(draft) {
		const next = {
			kind: KINDS.some(([value]) => value === draft.kind) ? draft.kind : "bug",
			title: draft.title || "",
			summary: draft.summary || "",
			description: draft.description || "",
			steps: (draft.steps || []).map((step, i) => `${i + 1}. ${step}`).join("\n"),
			expected: draft.expected || "",
			actual: draft.actual || "",
		};

		// A field the user changed since Claude last filled it keeps their words.
		for (const [field, value] of Object.entries(next)) {
			if (!lastDraft || ui[field].value === lastDraft[field]) {
				ui[field].value = value;
			}
		}
		lastDraft = Object.fromEntries(Object.keys(next).map((field) => [field, ui[field].value]));
		drafted = true;
		questions = (draft.questions || []).slice(0, 3).map((question) => ({ question, answer: "" }));
		renderQuestions();
		ui.reviewNote.textContent = draft.ready
			? "Claude thinks this is clear enough to send. Change anything you like."
			: questions.length ? "Claude has a few questions: answer what you can, then update." : "";
		update();
	}

	function renderQuestions() {
		ui.questions.replaceChildren(...questions.map((entry, i) => {
			const row = document.createElement("div");
			const label = document.createElement("label");
			const input = document.createElement("input");

			row.className = "help-question";
			label.htmlFor = `help-answer-${i}`;
			label.textContent = entry.question;
			input.id = `help-answer-${i}`;
			input.type = "text";
			input.placeholder = "Your answer";
			input.addEventListener("input", () => {
				entry.answer = cleanLine(input.value);
			});
			row.append(label, input);
			return row;
		}));
	}

	async function review() {
		const attempt = ++reviewing;
		const text = cleanText(ui.text.value);

		message();
		if (!text) {
			message("Say or type what happened first.", true);
			return;
		}
		// Answers given so far go with every later round.
		answered.push(...questions.filter((entry) => entry.answer.trim()));
		questions = [];
		renderQuestions();
		ui.review.disabled = true;
		ui.update.disabled = true;
		ui.reviewNote.textContent = "Claude is reading it…";
		const [stop, done] = waitWith(ui.reviewCancel);

		try {
			const facts = await stop.race(collect());
			const { draft, checks: found } = await api("report-assist", {
				text,
				spoken: Boolean(spoken.trim()),
				answers: answered,
				draft: drafted ? draftFromFields() : null,
				setup: facts.setup,
				log: ui.incLog.checked ? facts.consoleText.slice(-8000) : "",
				screenshots: ui.incShots.checked ? shots.slice(0, 3) : [],
			}, stop);

			if (attempt === reviewing) {
				showDraft(draft);
				renderChecks(found || null);
			}
		} catch (err) {
			if (attempt === reviewing) {
				ui.reviewNote.textContent = err instanceof Cancelled ? "Cancelled." : "";
				message(err instanceof Cancelled ? "" : err.message, true);
			}
		} finally {
			done();
			if (attempt === reviewing) {
				update();
			}
		}
	}

	ui.review.addEventListener("click", () => {
		if (config?.assist) {
			review();
		} else {
			// No Claude on this site: the user writes the report themselves.
			showDraft({ kind: "bug", title: "", summary: cleanText(ui.text.value),
				    description: "", steps: [], expected: "", actual: "", questions: [] });
			ui.title.focus();
		}
	});
	ui.update.addEventListener("click", review);

	// ------------------------------------------------------ attachments ---

	/** Over Help, in the window that is in. */
	function openPreview() {
		const { body } = helpWindow().document;

		if (ui.preview.ownerDocument.body !== body) {
			body.append(ui.preview);
		}
		ui.preview.showModal();
	}

	async function showPreview(title, text) {
		ui.previewTitle.textContent = title;
		ui.previewBody.textContent = text;
		ui.previewBody.scrollTop = 0;
		openPreview();
	}

	ui.viewConfig.addEventListener("click", async () => {
		const facts = await collect();

		showPreview("configuration.json", JSON.stringify(facts.config, null, 2));
	});
	ui.viewLog.addEventListener("click", async () => {
		const facts = await collect();

		showPreview("console.txt", facts.consoleText || "(empty)");
	});

	function renderShots() {
		ui.shots.replaceChildren(...shots.map((url, i) => {
			const figure = document.createElement("figure");
			const image = document.createElement("img");
			const remove = document.createElement("button");

			image.src = url;
			image.alt = `Screenshot ${i + 1}`;
			image.addEventListener("click", () => {
				ui.previewTitle.textContent = `Screenshot ${i + 1}`;
				ui.previewBody.replaceChildren(image.cloneNode());
				openPreview();
			});
			remove.type = "button";
			remove.className = "small";
			remove.textContent = "Remove";
			remove.addEventListener("click", () => {
				shots.splice(i, 1);
				renderShots();
			});
			figure.append(image, remove);
			return figure;
		}));
		update();
	}

	async function addShot(source) {
		if (shots.length >= MAX_SHOTS) {
			message(`At most ${MAX_SHOTS} screenshots.`, true);
			return;
		}
		shots.push(await toJpeg(source));
		ui.incShots.checked = true;
		renderShots();
	}

	// A picture of this tab (or another window), chosen in the browser's own
	// sharing dialog: a page cannot take one without asking. This panel is out of
	// sight from before the browser asks, which shows what the page looks like,
	// until the picture is taken or refused.
	ui.shot.addEventListener("click", async () => {
		const back = aside();

		try {
			await takeShot();
		} finally {
			back();
		}
	});

	async function takeShot() {
		const view = helpWindow();
		const beside = view !== window; // "this tab" would be Help itself
		let stream;

		message(beside ? "In the browser's list, choose the tab MyCato is in." : "");
		try {
			stream = await view.navigator.mediaDevices.getDisplayMedia({
				video: { displaySurface: "browser" }, audio: false,
				...(beside ? { selfBrowserSurface: "exclude" } : { preferCurrentTab: true }),
			});
			message();
		} catch (err) {
			message(err.name === "NotAllowedError" ? "" : `No screenshot: ${err.message}`, err.name !== "NotAllowedError");
			return;
		}
		try {
			const video = document.createElement("video");

			video.srcObject = stream;
			video.muted = true;
			await video.play();
			// Let the first frame settle.
			await new Promise((resolve) => setTimeout(resolve, 300));
			const canvas = document.createElement("canvas");

			canvas.width = video.videoWidth;
			canvas.height = video.videoHeight;
			canvas.getContext("2d").drawImage(video, 0, 0);
			await addShot(canvas);
		} catch (err) {
			message(`No screenshot: ${err.message}`, true);
		} finally {
			stream.getTracks().forEach((track) => track.stop());
		}
	}
	ui.shotAdd.addEventListener("click", () => ui.shotFile.click());
	ui.shotFile.addEventListener("change", async () => {
		for (const file of ui.shotFile.files) {
			await addShot(file).catch(() => message(`${file.name} is not an image this browser can read.`, true));
		}
		ui.shotFile.value = "";
	});
	// An image pasted anywhere on the tab.
	ui.card.addEventListener("paste", (event) => {
		const files = [...(event.clipboardData?.files || [])].filter((file) => file.type.startsWith("image/"));

		if (files.length) {
			event.preventDefault();
			files.forEach((file) => addShot(file));
		}
	});

	function renderEmails() {
		const user = account.get();

		ui.emails.replaceChildren();
		if (!user) {
			const note = document.createElement("p");
			const button = document.createElement("button");

			note.className = "note";
			note.textContent = "Sign in to send the report. MyCato reads your name and verified email " +
				"addresses, nothing else. ";
			for (const provider of account.offered()) {
				const each = button.cloneNode();

				each.type = "button";
				each.className = "small";
				each.textContent = `Sign in with ${account.providers[provider].name}`;
				each.disabled = !config?.signIn;
				each.addEventListener("click", () => account.signIn(provider, helpWindow()));
				note.append(each, " ");
			}
			ui.emails.append(note);
			return;
		}
		const head = document.createElement("p");

		head.className = "note";
		head.textContent = `From ${user.provider === "google" ? user.name || "you" : user.login}. ` +
			"Your email address, so that the team can write back. It is sent privately to the team, " +
			"never shown in the public report:";
		ui.emails.append(head);
		for (const entry of user.emails) {
			const label = document.createElement("label");
			const box = document.createElement("input");

			box.type = "checkbox";
			box.value = entry.email;
			box.checked = entry.primary;
			label.append(box, ` ${entry.email}`);
			ui.emails.append(label);
		}
	}

	account.onChange(() => {
		renderEmails();
		update();
	});

	// --------------------------------------------------------------- send ---

	function setProgress(done, total, text) {
		ui.progress.hidden = false;
		ui.progress.max = total;
		ui.progress.value = done;
		ui.state.textContent = text;
	}

	async function send() {
		const draft = draftFromFields();

		message();
		if (!draft.title) {
			message("Give the report a title (Review with Claude suggests one).", true);
			return;
		}
		sending = true;
		update();
		const id = reportId();
		const files = [];
		const sent = []; // of those, what the site has, or may have
		const [stop, done] = waitWith(ui.sendCancel);
		let facts;

		try {
			facts = await stop.race(collect());
		} catch (err) {
			done();
			sending = false;
			update();
			message(err instanceof Cancelled ? "Cancelled. Nothing was sent." : `Not sent: ${err.message}`, true);
			return;
		}

		if (ui.incAudio.checked && audio) {
			const extension = audio.type.includes("mp4") ? "m4a" : audio.type.includes("ogg") ? "ogg" : "webm";

			files.push({ name: `recording.${extension}`, kind: "audio", label: `Recording (${formatTime(audio.seconds)})`,
				     type: audio.type, blob: audio.blob });
		}
		if (ui.incConfig.checked) {
			files.push({ name: "configuration.json", kind: "data", label: "Configuration of MyCato and the Cato",
				     type: "application/json", blob: new Blob([JSON.stringify(facts.config, null, 2)]) });
		}
		if (ui.incLog.checked) {
			files.push({ name: "console.txt", kind: "log", label: "Console log", type: "text/plain",
				     blob: new Blob([facts.consoleText]) });
		}
		if (ui.incShots.checked) {
			shots.forEach((url, i) => files.push({ name: `screenshot-${i + 1}.jpg`, kind: "image",
				label: `Screenshot ${i + 1}`, type: "image/jpeg", dataUrl: url }));
		}

		try {
			const total = files.length + 1;

			for (const [i, file] of files.entries()) {
				setProgress(i, total, `Sending ${file.label.toLowerCase()}…`);
				const data = file.dataUrl ? file.dataUrl.split(",")[1] : await base64(file.blob);

				stop.check();
				sent.push(file.label.charAt(0).toLowerCase() + file.label.slice(1));
				await api("report-upload", { reportId: id, name: file.name, contentType: file.type, data }, stop);
			}
			stop.check();
			stop.can(false); // the report itself: once it is asked for, it may be made
			setProgress(files.length, total, "Making the report…");
			const emails = [...ui.emails.querySelectorAll("input:checked")].map((box) => box.value);
			const made = await api("report-submit", {
				reportId: id,
				draft,
				transcript: spoken.trim(),
				text: cleanText(ui.text.value),
				emails,
				setup: facts.setup,
				files: files.map(({ name, kind, label }) => ({ name, kind, label })),
				addTo,
			});

			setProgress(total, total, "Sent");
			showResult(made);
		} catch (err) {
			ui.state.textContent = "";
			message(!(err instanceof Cancelled) ? `Not sent: ${err.message}`
				: `Cancelled. No report was made.${sent.length ? ` AULI may already have, and keep: ${sent.join(", ")}.` : ""}`, true);
			ui.message.scrollIntoView({ block: "nearest" });
		} finally {
			done();
			sending = false;
			ui.progress.hidden = true;
			update();
		}
	}

	// ------------------------------------------------------------ checks ---

	/** What the guide says about it, and the issues about the same thing. */
	function renderChecks(found) {
		checks = found;
		if (!checks?.similar?.some((issue) => issue.number === addTo)) {
			addTo = null;
		}
		ui.checks.replaceChildren();
		ui.checks.hidden = !checks;
		if (!checks) {
			update();
			return;
		}
		const line = (...parts) => {
			const p = document.createElement("p");

			p.append(...parts);
			return p;
		};
		const strong = (text) => Object.assign(document.createElement("strong"), { textContent: text });

		ui.checks.append(line(strong("Checked before sending")));
		if (checks.answer) {
			const links = document.createElement("div");

			links.className = "row";
			for (const section of checks.sections || []) {
				const open = document.createElement("button");

				open.type = "button";
				open.className = "small";
				open.textContent = `Open “${section.title}” in the user guide`;
				open.addEventListener("click", () => guideInHelp(section.id));
				links.append(open);
			}
			ui.checks.append(line(strong("The user guide: "), checks.answer));
			if (links.children.length) {
				ui.checks.append(links);
			}
		} else if (checks.guide) {
			ui.checks.append(line("The user guide does not cover this."));
		}
		if (checks.similar?.length) {
			ui.checks.append(line(strong("Already reported: "),
				"you can add yours to one of these, so the team sees it with the others, or send it as a new report."));
			const choice = (value, ...label) => {
				const wrap = document.createElement("label");
				const radio = document.createElement("input");

				radio.type = "radio";
				radio.name = "help-add-to";
				radio.value = value;
				radio.checked = String(addTo ?? "") === value;
				radio.addEventListener("change", () => {
					addTo = value ? Number(value) : null;
					update();
				});
				wrap.append(radio, ...label);
				return wrap;
			};

			for (const issue of checks.similar) {
				const link = document.createElement("a");
				const why = document.createElement("span");

				link.href = issue.url;
				link.target = "_blank";
				link.rel = "noopener noreferrer";
				link.textContent = `#${issue.number} ${issue.title}`;
				why.className = "note";
				why.textContent = ` (${issue.state}) ${issue.why}`;
				ui.checks.append(choice(String(issue.number), "Add mine to ", link, why));
			}
			ui.checks.append(choice("", "Send it as a new report"));
		} else if (checks.issues) {
			ui.checks.append(line(`No report already sent is about the same thing (${checks.issues} looked at).`));
		}
		update();
	}

	function showResult(made) {
		const link = document.createElement("a");
		const again = document.createElement("button");

		link.href = made.url;
		link.target = "_blank";
		link.rel = "noopener noreferrer";
		link.textContent = `report #${made.number}`;
		again.type = "button";
		again.className = "small";
		again.textContent = "Start a new report";
		again.addEventListener("click", reset);
		ui.result.replaceChildren(made.added ? "Thank you! Your report was added to " : "Thank you! Your report is in: ",
			link, ". ", again);
		ui.result.hidden = false;
	}

	function reset() {
		stopRecording(true);
		if (listening) {
			release(listening, true);
		}
		reviewing++;
		ui.deleteRecording.click();
		spoken = "";
		for (const field of [ui.text, ui.title, ui.summary, ui.description, ui.steps, ui.expected, ui.actual]) {
			field.value = "";
		}
		shots = [];
		questions = [];
		answered = [];
		drafted = false;
		lastDraft = null;
		renderChecks(null);
		ui.result.hidden = true;
		ui.reviewNote.textContent = "";
		ui.state.textContent = "";
		renderQuestions();
		renderShots();
		message();
	}

	ui.send.addEventListener("click", () => {
		if (!sending) {
			send();
		}
	});

	// ---------------------------------------------------------- crashes ---

	// A crash log read in Developer mode (controls.js, "crash-log") goes to
	// /api/crash-report by itself, for a signed-in user: a new issue, or a
	// comment on the one for the same crash. Each crash is sent once from this
	// browser (CRASH_KEY, by its id) and once at a time (crashSending), and the
	// server counts each id once wherever it comes from.
	const CRASH_KEY = "mycato.crashIssues";
	const CRASH_KEPT = 50;
	const crashSending = new Set();

	async function crashId(name, text) {
		const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${name}\n${text}`));

		return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
	}

	function crashFiled() {
		try {
			return JSON.parse(localStorage.getItem(CRASH_KEY)) || {};
		} catch {
			return {};
		}
	}

	function showCrash(text, url = null) {
		const el = $("crash-issue");

		el.replaceChildren(text);
		if (url) {
			el.append(" ", Object.assign(document.createElement("a"), { href: url, target: "_blank", rel: "noopener", textContent: "Open it" }));
		}
		el.hidden = false;
	}

	async function fileCrash({ text, name, firmware, build }) {
		const id = await crashId(name, text);
		const done = crashFiled()[id];

		await configReady;
		if (done) {
			showCrash(`Filed as issue #${done.number}.`, done.url);
			return;
		}
		if (!config?.signInWith) {
			return; // no reporting on this site
		}
		if (!account.get()) {
			showCrash("Sign in (Settings › Account) and MyCato files this crash as a GitHub issue by itself.");
			return;
		}
		if (crashSending.has(id)) {
			return;
		}
		crashSending.add(id);
		try {
			// Not when it happened: the issue is public, and says nothing of the user.
			const crash = text.replace(/^time: .*\n?/m, "");
			const made = await api("crash-report", { crash, seen: id, firmware, build, mycato: self.MYCATO_VERSION });
			const filed = crashFiled();

			filed[id] = { number: made.number, url: made.url, at: Date.now() };
			// The newest CRASH_KEPT only.
			const kept = Object.entries(filed).sort(([, a], [, b]) => b.at - a.at).slice(0, CRASH_KEPT);

			localStorage.setItem(CRASH_KEY, JSON.stringify(Object.fromEntries(kept)));
			showCrash(made.added ? `Added to issue #${made.number}.` : `Filed as issue #${made.number}.`, made.url);
		} catch (err) {
			showCrash(`Not filed: ${err.message}`);
		} finally {
			crashSending.delete(id);
		}
	}

	window.addEventListener("crash-log", ({ detail }) => {
		fileCrash(detail).catch(() => {});
	});

	// ------------------------------------------------------------- show ---

	function update() {
		const user = account.get();
		const said = Boolean(cleanText(ui.text.value));

		ui.record.classList.toggle("recording", Boolean(recording));
		ui.record.querySelector("span").textContent = recording ? "Stop" : audio ? "Record again" : "Record";
		// After Stop, Record waits (a second or so) for the last words to come in.
		ui.record.disabled = sending || Boolean(listening && !recording) || !navigator.mediaDevices?.getUserMedia;
		ui.audio.hidden = !audio || Boolean(recording);
		ui.deleteRecording.hidden = !audio || Boolean(recording);
		ui.review.textContent = config && !config.assist ? "Write the report" : drafted ? "Review again" : "Review with Claude";
		ui.review.disabled = sending || Boolean(recording || listening) || !said || (config?.assist && !user);
		ui.update.disabled = sending || Boolean(recording) || !questions.length;
		ui.update.hidden = !questions.length;
		ui.draft.hidden = !drafted;
		ui.bugFields.hidden = ui.kind.value !== "bug";
		ui.incAudio.disabled = !audio;
		ui.incAudio.parentElement.lastChild.textContent = audio ? ` The recording (${formatTime(audio.seconds)})` : " The recording";
		ui.incShots.disabled = !shots.length;
		ui.send.disabled = sending || Boolean(recording || listening) || !drafted || !user || !config?.submit;
		ui.send.textContent = addTo ? `Add to report #${addTo}` : "Send report";
		if (config?.submit) {
			const files = config.filesRepo && config.filesRepo !== config.repo ? `, and the files to ${config.filesRepo}` : "";
			const issuePublic = config.private === false;
			const filesPublic = config.filesPrivate === false;

			ui.where.textContent = `Reports go to ${config.repo} on GitHub${files}` + (issuePublic && !filesPublic && files
				? ". The report is public, so leave out of it what you would rather not share; " +
				  "the files you include and your email address are kept for the team only."
				: issuePublic || filesPublic
				? ". They are public: anyone can read the report and open what you include with it, so " +
				  "leave out what you would rather not share. Your email address is not kept."
				: config.private ? ", which is private to the team." : ".");
		} else {
			ui.where.textContent = config === null
				? "Reports are sent from the hosted MyCato: this copy cannot send them."
				: "Sending reports is not set up on this copy of MyCato.";
		}
		const signInNote = "Sign in (below, or Settings › Account) to review with Claude.";

		if (config?.assist && !user && said && !drafted) {
			ui.reviewNote.textContent = signInNote;
		} else if (ui.reviewNote.textContent === signInNote) {
			ui.reviewNote.textContent = "";
		}
		renderEmailsIfNeeded();
	}

	let emailsFor = undefined;

	function renderEmailsIfNeeded() {
		const key = `${account.get()?.token || ""}|${JSON.stringify(config?.signInWith)}|${config?.private}`;

		if (key !== emailsFor) {
			emailsFor = key;
			renderEmails();
		}
	}

	ui.text.addEventListener("input", update);
	ui.kind.addEventListener("change", update);
	ui.audio.hidden = true;

	const configReady = loadConfig();
	update();

	return {};
}
