// SPDX-License-Identifier: MIT
//
// The TV tab's shortcuts: a button that presses a series of the remote's
// buttons for you, such as opening an app at a show. TVs give a Bluetooth
// remote or keyboard no way to open an app at a show directly, so a shortcut
// does what you would: Home, Search, the show's name typed in, Enter, with
// waits between for the TV to keep up. Each step is a remote button (as the
// brand chosen sends it), text typed a key at a time, one key, or a wait.
//
// Shortcuts are kept in this browser. Only one runs at a time, and its
// button stops it.
//
// The TV tab shows only app buttons (the Apps grid): shortcuts marked app.
// Shortcuts made before that are kept, as app buttons. The first time, a set
// of them is put in (DEFAULT_APPS); Default apps puts those back and keeps the
// rest.
// No Bluetooth code opens an app on every TV: YouTube, Netflix and Disney+
// send the consumer controls of Google TV remotes' app buttons (0x077, 0x078
// and 0x079, which Google TV acts on from its own remotes), the others search
// for the app by name. Each can be edited like any shortcut. A known
// service's button shows its logo (applogos.js) instead of its name.
//
// A pencil under the grid puts it in edit mode, with an edit panel (Add an
// app, Default apps): pressing a button there chooses it instead of running it, and the
// chosen one is surrounded by icons: move left, edit and duplicate (above),
// move right and delete (below). Moves are kept as they are made. A press anywhere else
// (or Escape, or Edit again) ends edit mode.

import { ask } from "./dialog.js";
import { allLogos, buttonLogo, goodImage, imageLogo, showLogo, suggestLogos } from "./applogos.js";
import { SITE } from "./native.js";
import { cleanAscii, cleanLine } from "./textclean.js";

const $ = (id) => document.getElementById(id);

const STORE_KEY = "cato-tv-shortcuts";
const APPS_KEY = "cato-tv-apps"; // set once the default app buttons were put in
const NAME_MAX = 40;
const STEPS_MAX = 40;
const TEXT_MAX = 60;
const WAIT_MIN_S = 0.1;
const WAIT_MAX_S = 30;
const WAIT_SLICE_MS = 100;

const KINDS = [
	["button", "Remote button"],
	["text", "Type text"],
	["key", "Key"],
	["control", "Media key"],
	["wait", "Wait"],
];

/** Searches for an app by name, then opens the first thing found. */
const searchFor = (name) => [
	{ kind: "button", button: "home" },
	{ kind: "wait", seconds: 2 },
	{ kind: "button", button: "search" },
	{ kind: "wait", seconds: 2 },
	{ kind: "text", text: name },
	{ kind: "wait", seconds: 1 },
	{ kind: "key", key: "enter" },
	{ kind: "wait", seconds: 3 },
	{ kind: "button", button: "ok" },
];

const DEFAULT_APPS = [
	["YouTube", [{ kind: "control", usage: "0x077" }]],
	["Netflix", [{ kind: "control", usage: "0x078" }]],
	["Disney+", [{ kind: "control", usage: "0x079" }]],
	["HBO Max", searchFor("HBO Max")],
	["Hulu", searchFor("Hulu")],
	["Prime Video", searchFor("Prime Video")],
	["Apple TV", searchFor("Apple TV")],
	["Peacock", searchFor("Peacock")],
	["Paramount+", searchFor("Paramount")],
];

/** Shortcuts made before there were only apps: kept, as apps. */
const asApps = (list) => list.map((s) => (s.app ? s : { ...s, app: true }));
/** One of the default app buttons (defaultApps gives them ids "app<n>…"). */
const isDefault = (s) => /^app\d/.test(String(s.id));

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const defaultApps = () => DEFAULT_APPS.map(([name, steps], i) => ({
	id: `app${i}${newId()}`, name, steps: structuredClone(steps), app: true,
}));

/** A consumer control as "tv tap" takes it: a name, or a number up to 0x3ff. */
function usageProblem(usage) {
	if (/^[a-z][a-z0-9]*$/i.test(usage || "")) {
		return "";
	}
	const n = /^0x[0-9a-f]{1,3}$/i.test(usage || "") ? parseInt(usage, 16) : /^\d{1,4}$/.test(usage || "") ? Number(usage) : -1;

	return n >= 0 && n <= 0x3ff ? "" : "A media key: a name such as volup, or a number up to 0x3ff, such as 0x078.";
}

// What "Type text" can type: each character is one "tv tap key" (src/hid.c,
// a US layout). Quotes and backslashes would confuse the console's parsing.
const TYPABLE = /^[A-Za-z0-9 .,:;!?&()+\-/=@#$%*_]*$/;

/** The key "tv tap key" takes for a character. */
const keyFor = (ch) => (ch === " " ? "space" : ch);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readStore() {
	try {
		const list = JSON.parse(localStorage.getItem(STORE_KEY));

		return Array.isArray(list) ? list.filter((s) => s && typeof s.name === "string" && Array.isArray(s.steps)) : [];
	} catch {
		return [];
	}
}

function writeStore(list) {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(list));
		return true;
	} catch {
		return false;
	}
}

/** What is wrong with a step, or "". */
function stepProblem(step) {
	switch (step.kind) {
	case "button":
		return step.button ? "" : "Choose a remote button.";
	case "text":
		if (!step.text) {
			return "Type the text to send, such as the show's name.";
		}
		if (step.text.length > TEXT_MAX) {
			return `Text of at most ${TEXT_MAX} characters.`;
		}
		return TYPABLE.test(step.text) ? ""
			: "Letters, digits, spaces and . , : ; ! ? & ( ) + - / = @ # $ % * _ only.";
	case "key":
		return step.key && !/[\s"'\\]/.test(step.key) ? "" : "One key, such as enter, esc, f5 or ctrl+c.";
	case "control":
		return usageProblem(step.usage);
	case "wait":
		return step.seconds >= WAIT_MIN_S && step.seconds <= WAIT_MAX_S ? ""
			: `A wait of ${WAIT_MIN_S} to ${WAIT_MAX_S} seconds.`;
	default:
		return "Unknown step.";
	}
}

/**
 * @param run      (command, { quiet }) => Promise<boolean>: tv.js's, which shows errors
 * @param brand    () => the brand chosen ({ keys })
 * @param buttons  () => [[id, label]] of the remote's buttons
 * @param ready    () => whether the TV can be sent to now
 * @param message  (text, isError) => void
 */
export function initTvShortcuts({ run, brand, buttons, ready, message }) {
	const ui = {
		apps: $("tv-app-list"),
		addApp: $("tv-app-add"),
		appDefaults: $("tv-app-defaults"),
		appEdit: $("tv-app-edit"),
		appNote: $("tv-app-arrange"),
		appPanel: $("tv-app-panel"),
		dialog: $("tv-shortcut-dialog"),
		title: $("tv-shortcut-title"),
		name: $("tv-shortcut-name"),
		logo: $("tv-shortcut-logo"),
		logoChoices: $("tv-logo-choices"),
		logoHint: $("tv-logo-hint"),
		logoFind: $("tv-logo-find"),
		logoWeb: $("tv-logo-web"),
		logoWebLabel: $("tv-logo-web-label"),
		logoCredit: $("tv-logo-credit"),
		how: $("tv-shortcut-how"),
		steps: $("tv-shortcut-steps"),
		addStep: $("tv-shortcut-add-step"),
		note: $("tv-shortcut-note"),
		remove: $("tv-shortcut-delete"),
		try: $("tv-shortcut-try"),
		cancel: $("tv-shortcut-cancel"),
		save: $("tv-shortcut-save"),
	};
	const stored = readStore();
	let shortcuts = asApps(stored);
	// The first time: the default app buttons, before any others.
	if (!localStorage.getItem(APPS_KEY)) {
		shortcuts = [...defaultApps(), ...shortcuts];
		if (writeStore(shortcuts)) {
			localStorage.setItem(APPS_KEY, "1");
		}
	} else if (stored.some((s) => !s.app)) {
		writeStore(shortcuts); // shortcuts made before there were only apps, kept as apps
	}
	let running = null; // { id, stopped }: the shortcut running now
	let editing = null; // { id (null: new), app, steps: [...] }: the editor's draft
	// Edit mode: { app (which row), chosen (an id or null) }; null when not editing.
	let arranging = null;

	const buttonLabel = (id) => (buttons().find(([b]) => b === id) || [id, id])[1];

	// ------------------------------------------------------------ running ---

	async function waitFor(seconds, job) {
		const until = performance.now() + seconds * 1000;

		while (!job.stopped && performance.now() < until) {
			await sleep(Math.min(WAIT_SLICE_MS, until - performance.now()));
		}
	}

	/** One step; false if it failed (tv.js has said why) or cannot be done. */
	async function doStep(step, job) {
		switch (step.kind) {
		case "button": {
			const target = brand().keys[step.button];

			if (!target) {
				message(`This brand of TV has no ${buttonLabel(step.button)} button.`, true);
				return false;
			}
			return run(`tv tap ${target}`, { quiet: true });
		}
		case "text":
			for (const ch of step.text) {
				if (job.stopped) {
					return true;
				}
				if (!await run(`tv tap key ${keyFor(ch)}`, { quiet: true })) {
					return false;
				}
			}
			return true;
		case "key":
			return run(`tv tap key ${step.key}`, { quiet: true });
		case "control":
			return run(`tv tap ${step.usage}`, { quiet: true });
		case "wait":
			await waitFor(step.seconds, job);
			return true;
		default:
			return false;
		}
	}

	/** Runs a shortcut's steps (a draft's, for Try it); its button stops it meanwhile. */
	async function play(shortcut) {
		if (running) {
			return;
		}
		const job = { id: shortcut.id, stopped: false };
		const total = shortcut.steps.length;
		let done = 0;

		running = job;
		render();
		try {
			for (const step of shortcut.steps) {
				if (job.stopped) {
					break;
				}
				message(`${shortcut.name || "Shortcut"}: step ${done + 1} of ${total}…`);
				if (!await doStep(step, job)) {
					return;
				}
				if (job.stopped) {
					break; // stopped during it: not done
				}
				done++;
			}
			message(job.stopped ? `${shortcut.name || "Shortcut"}: stopped after ${done} of ${total} steps.`
				: `${shortcut.name || "Shortcut"}: done.`);
		} finally {
			if (running === job) {
				running = null;
			}
			render();
		}
	}

	function stop() {
		if (running) {
			running.stopped = true;
		}
	}

	// ------------------------------------------------------------ the list ---

	function render() {
		const can = ready();

		const button = (shortcut) => {
			const group = document.createElement("div");
			const go = document.createElement("button");
			const mine = running?.id === shortcut.id;
			const picking = arranging?.app === Boolean(shortcut.app);

			group.className = "tv-shortcut";
			go.type = "button";
			go.className = mine ? "danger" : "primary";
			go.textContent = mine ? `Stop ${shortcut.name}` : shortcut.name;
			// An app button for a known service shows its logo, not its name.
			const logo = shortcut.app && !mine ? buttonLogo(shortcut) : null;

			if (logo) {
				showLogo(go, logo, shortcut.name);
			}
			if (!picking) {
				go.disabled = mine ? false : !can || Boolean(running) || Boolean(arranging);
				go.addEventListener("click", () => (mine ? stop() : play(shortcut)));
				group.append(go);
				return group;
			}
			// Edit mode: pressing chooses it; the chosen one gets its icons around it.
			const chosen = arranging.chosen === shortcut.id;
			const row = shortcuts.filter((s) => Boolean(s.app) === arranging.app);
			const at = row.findIndex((s) => s.id === shortcut.id);

			go.setAttribute("aria-pressed", String(chosen));
			go.disabled = false;
			go.classList.add("tv-tile");
			go.addEventListener("click", () => choose(shortcut.id));
			if (!chosen) {
				group.append(go);
				return group;
			}
			group.classList.add("chosen");
			group.append(
				icon("left", `Move ${shortcut.name} left`, at <= 0, () => move(-1)),
				top(icon("edit", `Edit ${shortcut.name}`, Boolean(running), () => openEditor(shortcut)),
				    icon("copy", `Duplicate ${shortcut.name}`, false, () => duplicate(shortcut))),
				go,
				icon("right", `Move ${shortcut.name} right`, at >= row.length - 1, () => move(1)),
				icon("delete", `Delete ${shortcut.name}`, Boolean(running), () => remove(shortcut)));
			return group;
		};

		ui.apps.replaceChildren(...shortcuts.filter((s) => s.app).map(button));
		ui.addApp.disabled = Boolean(running);
		ui.appDefaults.disabled = Boolean(running);
		// Edit mode: the pencil pressed, and the edit panel (its note, Add, Default apps).
		const here = arranging?.app === true;
		const row = shortcuts.filter((s) => s.app);
		const at = here ? row.findIndex((s) => s.id === arranging.chosen) : -1;

		ui.appEdit.setAttribute("aria-pressed", String(here));
		ui.appEdit.disabled = !here && Boolean(running);
		ui.apps.classList.toggle("arranging", here);
		ui.appPanel.hidden = !here;
		ui.appNote.textContent = !here ? "" : !row.length ? "No apps. Add one, or put the default ones back."
			: at < 0 ? "Choose an app to move, edit, duplicate or delete it. Press anywhere else to finish."
			: `${row[at].name}: ${at + 1} of ${row.length}. Press anywhere else to finish.`;
		// The editor's Try it: Stop while it runs.
		const trying = running?.id === "try";

		ui.try.textContent = trying ? "Stop" : "Try it";
		ui.try.disabled = !trying && (!can || Boolean(running));
	}

	// ------------------------------------------------------------- editor ---

	function template() {
		const keys = brand().keys;

		if (keys.search) {
			return [
				{ kind: "button", button: "home" },
				{ kind: "wait", seconds: 2 },
				{ kind: "button", button: "search" },
				{ kind: "wait", seconds: 2 },
				{ kind: "text", text: "" },
				{ kind: "wait", seconds: 1 },
				{ kind: "key", key: "enter" },
			];
		}
		return [
			{ kind: "button", button: "home" },
			{ kind: "wait", seconds: 2 },
		];
	}

	function control(step, index) {
		switch (step.kind) {
		case "button": {
			const select = document.createElement("select");
			const list = buttons().filter(([id]) => brand().keys[id]);

			if (step.button && !list.some(([id]) => id === step.button)) {
				list.push([step.button, `${buttonLabel(step.button)} (not on this brand)`]);
			}
			for (const [id, label] of list) {
				select.add(new Option(label, id));
			}
			select.value = step.button || list[0]?.[0] || "";
			step.button = select.value;
			select.setAttribute("aria-label", `Step ${index + 1}: which button`);
			select.addEventListener("change", () => {
				step.button = select.value;
			});
			return select;
		}
		case "text": {
			const input = Object.assign(document.createElement("input"), {
				type: "text", value: step.text || "", maxLength: TEXT_MAX, placeholder: "The show's name",
				spellcheck: false, autocapitalize: "off",
			});

			input.className = "grow";
			input.setAttribute("aria-label", `Step ${index + 1}: text to type`);
			input.addEventListener("input", () => {
				step.text = cleanLine(input.value, TEXT_MAX);
			});
			return input;
		}
		case "key": {
			const input = Object.assign(document.createElement("input"), {
				type: "text", value: step.key || "", placeholder: "enter, esc, f5, ctrl+c",
				spellcheck: false, autocapitalize: "off",
			});

			input.className = "mono";
			input.setAttribute("aria-label", `Step ${index + 1}: key`);
			input.addEventListener("input", () => {
				step.key = cleanAscii(input.value);
			});
			return input;
		}
		case "control": {
			const input = Object.assign(document.createElement("input"), {
				type: "text", value: step.usage || "", placeholder: "0x078, or a name such as volup",
				spellcheck: false, autocapitalize: "off",
			});

			input.className = "mono";
			input.setAttribute("list", "tv-usages"); // tv.js's list of them
			input.setAttribute("aria-label", `Step ${index + 1}: media key`);
			input.addEventListener("input", () => {
				// "Volume Up (0x0e9)", as the list shows them, is its number.
				step.usage = cleanAscii(/\((0x[0-9a-f]+)\)\s*$/i.exec(input.value)?.[1] || input.value);
			});
			return input;
		}
		case "wait": {
			const wrap = document.createElement("span");
			const input = Object.assign(document.createElement("input"), {
				type: "number", min: WAIT_MIN_S, max: WAIT_MAX_S, step: 0.5, value: step.seconds ?? 2,
			});
			const unit = Object.assign(document.createElement("span"), { className: "note", textContent: "s" });

			input.setAttribute("aria-label", `Step ${index + 1}: seconds to wait`);
			input.addEventListener("input", () => {
				step.seconds = Number(input.value);
			});
			wrap.className = "tv-step-wait";
			wrap.append(input, unit);
			return wrap;
		}
		default:
			return document.createElement("span");
		}
	}

	function renderSteps() {
		const steps = editing.steps;

		ui.steps.replaceChildren(...steps.map((step, index) => {
			const item = document.createElement("li");
			const kind = document.createElement("select");
			const tool = (text, label, disabled, act) => {
				const button = Object.assign(document.createElement("button"), { type: "button", textContent: text });

				button.className = "small";
				button.setAttribute("aria-label", `${label} step ${index + 1}`);
				button.disabled = disabled;
				button.addEventListener("click", () => {
					act();
					renderSteps();
				});
				return button;
			};

			item.className = "tv-step";
			for (const [value, label] of KINDS) {
				kind.add(new Option(label, value));
			}
			kind.value = step.kind;
			kind.setAttribute("aria-label", `Step ${index + 1}: what it does`);
			kind.addEventListener("change", () => {
				steps[index] = { kind: kind.value, ...(kind.value === "wait" ? { seconds: 2 } : {}) };
				renderSteps();
			});
			item.append(kind, control(step, index),
				tool("↑", "Move up", index === 0, () => steps.splice(index - 1, 0, ...steps.splice(index, 1))),
				tool("↓", "Move down", index === steps.length - 1,
				     () => steps.splice(index + 1, 0, ...steps.splice(index, 1))),
				tool("✕", "Remove", false, () => steps.splice(index, 1)));
			return item;
		}));
		ui.addStep.disabled = steps.length >= STEPS_MAX;
	}

	/** The App Store of the browser's country ("en-GB": gb), for apps sold only there. */
	const storeCountry = () => /-([a-z]{2})$/i.exec(navigator.language || "")?.[1]?.toLowerCase() || "us";

	/**
	 * The editor's logos for an app, in two groups: MyCato's own (those the
	 * name suggests first, then the rest, then None), and those found on the
	 * web (its picture now, then what Find on the web found), with Find on the
	 * web, or Find 5 more, under them. None is shown twice.
	 */
	function renderLogos() {
		if (!editing?.app) {
			ui.logoChoices.replaceChildren();
			ui.logoWeb.replaceChildren();
			ui.logoCredit.hidden = true;
			return;
		}
		const q = cleanLine(ui.name.value, NAME_MAX);
		const suggested = suggestLogos(q);
		const own = [...suggested, ...allLogos().filter((logo) => !suggested.includes(logo))];
		const pictures = [...editing.web];

		if (editing.image && !pictures.some((p) => p.image === editing.image)) {
			pictures.unshift({ kind: "", name: "Its picture now", seller: "", year: "", image: editing.image });
		}
		const choice = (logo, label, pressed, pick) => {
			const b = document.createElement("button");

			b.type = "button";
			b.className = "tv-logo-choice";
			b.setAttribute("aria-pressed", String(pressed));
			if (logo) {
				showLogo(b, logo, label);
			} else {
				b.textContent = "None";
				b.setAttribute("aria-label", label);
				b.title = label;
			}
			b.addEventListener("click", () => {
				pick();
				editing.picked = true;
				renderLogos();
			});
			return b;
		};

		ui.logoChoices.replaceChildren(
			...own.map((logo) => choice(logo, `${logo.title} logo`, !editing.image && editing.logo === logo.id,
				() => { editing.image = ""; editing.logo = logo.id; })),
			choice(null, "No logo: the name", !editing.image && !editing.logo, () => { editing.image = ""; editing.logo = ""; }));
		const label = (p) => (p.kind === "show"
			? `${p.name}${p.year ? ` (${p.year})` : ""}${p.seller ? `, on ${p.seller}` : ""}: the show's picture, from TVmaze`
			: p.kind === "film"
			? `${p.name}${p.year ? ` (${p.year})` : ""}${p.seller ? `, by ${p.seller}` : ""}: the film's poster, from Apple`
			: p.seller ? `${p.name}, by ${p.seller}: its App Store icon` : p.name);

		ui.logoWeb.replaceChildren(...pictures.map((p) => choice(imageLogo(p.image, p.name), label(p),
			editing.image === p.image, () => { editing.image = p.image; editing.logo = ""; })));
		ui.logoWebLabel.hidden = !pictures.length;
		// TVmaze's data is CC BY-SA: credited, with a link, wherever its pictures are shown.
		ui.logoCredit.hidden = !pictures.some((p) => p.kind === "show");
		// Find on the web for a new name; Find 5 more for the same one, while there are more.
		const same = editing.webFor === q && q.length >= 2;

		ui.logoFind.textContent = editing.finding ? "Finding…"
			: same && editing.next === null ? "No more found"
			: same ? "Find 5 more" : "Find on the web";
		ui.logoFind.disabled = editing.finding || (same && editing.next === null);
		if (editing.finding) {
			return;
		}
		ui.logoHint.textContent = same && editing.web.length
			? `Found ${editing.web.length} on the web for "${editing.webFor}", under MyCato's logos.`
			: !q ? "Type the app's name for a logo to match it, or choose one."
			: suggested.length ? `Suggested from the name: ${suggested.map((logo) => logo.title).join(", ")}. Choose another, Find on the web, or None for the name as text.`
			: "No logo of MyCato's matches the name. Find on the web, choose one, or None for the name as text.";
	}

	ui.name.addEventListener("input", () => {
		if (!editing?.app) {
			return;
		}
		// A new or changed name: its best match, unless one was chosen by hand.
		if (!editing.picked && cleanLine(ui.name.value, NAME_MAX) !== editing.name) {
			editing.logo = suggestLogos(ui.name.value)[0]?.id ?? "";
			editing.image = "";
		}
		renderLogos();
	});

	/**
	 * Find on the web: 5 pictures for the name (media apps' App Store icons, TV
	 * shows' pictures from TVmaze and films' posters from Apple), then 5 more
	 * each press,
	 * added to those found; a new name starts again. None is added twice.
	 */
	ui.logoFind.addEventListener("click", async () => {
		const draftNow = editing;
		const q = cleanLine(ui.name.value, NAME_MAX);

		if (!draftNow?.app || draftNow.finding) {
			return;
		}
		if (q.length < 2) {
			ui.logoHint.textContent = "Type the app's, show's or film's name first.";
			return;
		}
		const more = draftNow.webFor === q;
		const from = more ? draftNow.next : 0;

		if (from === null) {
			return;
		}
		draftNow.finding = true;
		renderLogos();
		ui.logoHint.textContent = more ? `Looking for 5 more for "${q}"…` : `Looking for "${q}" on the web…`;
		let found = null;
		let next = null;
		let problem = "";

		try {
			const response = await fetch(`${SITE}/api/logo-search?${new URLSearchParams({ q, country: storeCountry(), from: String(from) })}`);
			const body = await response.json().catch(() => ({}));

			if (response.ok && Array.isArray(body.results)) {
				found = body.results.filter((r) => r && goodImage(r.image))
					.map((r) => ({
						kind: ["show", "film"].includes(r.kind) ? r.kind : "app",
						name: String(r.name || q).slice(0, 80),
						seller: String(r.seller || "").slice(0, 80),
						year: /^\d{4}$/.test(r.year) ? r.year : "",
						image: r.image,
					}));
				next = Number.isInteger(body.next) && body.next > from ? body.next : null;
			} else {
				problem = body.error || `The search answered ${response.status}.`;
			}
		} catch {
			problem = "MyCato could not reach the search. Check the internet connection.";
		}
		draftNow.finding = false;
		// The editor was closed, or opened on another, meanwhile: nothing to show.
		if (editing !== draftNow) {
			return;
		}
		if (found) {
			const kept = more ? editing.web : [];
			const images = new Set([...kept.map((p) => p.image), editing.image]);
			// An app by its name; a show by its name and network (there are
			// several called "The Office"); a film by its name and year.
			const key = (p) => `${p.kind}|${p.name.toLowerCase()}|${p.kind === "show" ? p.seller.toLowerCase() : p.kind === "film" ? p.year : ""}`;
			const keys = new Set(kept.map(key));

			editing.web = [...kept, ...found.filter((p) => !images.has(p.image) && !keys.has(key(p))
				&& images.add(p.image) && keys.add(key(p)))];
			editing.webFor = q;
			editing.next = next;
		}
		renderLogos();
		if (problem) {
			ui.logoHint.textContent = problem;
		} else if (!editing.web.length) {
			ui.logoHint.textContent = `Nothing called "${q}" was found on the web. Try its full name.`;
		}
	});

	function openEditor(shortcut = null, { app = false } = {}) {
		editing = {
			id: shortcut?.id ?? null,
			app: shortcut ? Boolean(shortcut.app) : app,
			steps: shortcut ? structuredClone(shortcut.steps) : template(),
			// An app's logo: an id, or "" for none. It follows the name as it
			// changes, until one is chosen by hand.
			name: shortcut?.name || "",
			logo: shortcut ? buttonLogo(shortcut)?.id ?? "" : "",
			// Its picture (a data URL), if it has one: it wins over logo.
			image: goodImage(shortcut?.image) ? shortcut.image : "",
			picked: false,
			web: [], // { kind, name, seller, year, image }: what Find on the web found
			webFor: "", // the name it was found for
			next: null, // where Find 5 more goes on from, or null: no more
			finding: false,
		};
		ui.title.textContent = shortcut ? `Edit ${shortcut.name}` : app ? "New app button" : "New shortcut";
		ui.name.value = shortcut?.name || "";
		ui.how.textContent = editing.app
			? "The steps run in order. A Media key step sends one code: Google TV remotes' YouTube, Netflix " +
			  "and Disney+ buttons send 0x077, 0x078 and 0x079. Or search for the app: Home, Search, its name " +
			  "typed in, Enter, then OK. Try it to check, then Save."
			: brand().keys.search
			? "The steps run in order. For a show: Home, then Search, then the show's name typed in, then " +
			  "Enter. Add OK presses after it to open the show and start it. Lengthen a wait if the TV " +
			  "is slow to keep up. Try it to check, then Save."
			: "The steps run in order. From Home, add arrow presses to reach the app, then OK, and " +
			  "more for the show. Lengthen a wait if the TV is slow to keep up. Try it to check, then Save.";
		ui.note.textContent = "";
		ui.remove.hidden = !shortcut;
		ui.logo.hidden = !editing.app;
		renderLogos();
		renderSteps();
		render();
		ui.dialog.showModal();
		ui.name.focus();
	}

	/** The draft, checked; null (and the note says why) if it will not do. */
	function draft({ named = true } = {}) {
		const name = cleanLine(ui.name.value, NAME_MAX);

		if (named && !name) {
			ui.note.textContent = editing.app ? "Give the button the app's name." : "Give the shortcut a name, such as the show's.";
			return null;
		}
		if (!editing.steps.length) {
			ui.note.textContent = "Add a step.";
			return null;
		}
		for (const [index, step] of editing.steps.entries()) {
			const problem = stepProblem(step);

			if (problem) {
				ui.note.textContent = `Step ${index + 1}: ${problem}`;
				return null;
			}
		}
		ui.note.textContent = "";
		return {
			name: name.slice(0, NAME_MAX), steps: structuredClone(editing.steps),
			...(editing.app ? { app: true, logo: editing.logo, ...(editing.image ? { image: editing.image } : {}) } : {}),
		};
	}

	// ---------------------------------------------------------- edit mode ---

	const ICONS = {
		left: '<path d="M15 5 8 12l7 7"/>',
		right: '<path d="m9 5 7 7-7 7"/>',
		edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>',
		copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
		delete: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
	};

	/** Edit and Duplicate, side by side above the chosen button. */
	function top(...tools) {
		const row = document.createElement("div");

		row.className = "tv-tools-top";
		row.append(...tools);
		return row;
	}

	/** One of the icons around the chosen button. */
	function icon(kind, label, disabled, handler) {
		const b = document.createElement("button");

		b.type = "button";
		b.className = `tv-tool tv-tool-${kind}`;
		b.setAttribute("aria-label", label);
		b.title = label;
		b.dataset.tool = kind;
		b.disabled = disabled;
		b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[kind]}</svg>`;
		b.addEventListener("click", handler);
		return b;
	}

	function startArranging(app) {
		if (running) {
			return;
		}
		arranging = { app, chosen: null };
		render();
	}

	function endArranging() {
		if (!arranging) {
			return;
		}
		arranging = null;
		render();
	}

	function choose(id) {
		arranging.chosen = arranging.chosen === id ? null : id;
		render();
	}

	/** The chosen one, one place left (-1) or right (1) in its row; kept at once. */
	function move(by) {
		if (!arranging?.chosen) {
			return;
		}
		const places = shortcuts.flatMap((s, i) => (Boolean(s.app) === arranging.app ? [i] : []));
		const at = places.findIndex((i) => shortcuts[i].id === arranging.chosen);
		const to = at + by;

		if (at < 0 || to < 0 || to >= places.length) {
			return;
		}
		const next = [...shortcuts];

		[next[places[at]], next[places[to]]] = [next[places[to]], next[places[at]]];
		shortcuts = next;
		writeStore(shortcuts);
		render();
		// Keep the head mouse where it was: the same arrow, now moved with the button.
		const list = ui.apps;
		const again = list.querySelector(`.chosen [data-tool="${by < 0 ? "left" : "right"}"]`);

		(again && !again.disabled ? again : list.querySelector(".chosen .tv-tile"))?.focus();
	}

	/** A copy, just after it, chosen; an app's copy keeps its logo whatever it is renamed. */
	function duplicate(shortcut) {
		const at = shortcuts.findIndex((s) => s.id === shortcut.id);
		const copy = {
			...structuredClone(shortcut),
			id: newId(),
			name: `${shortcut.name.slice(0, NAME_MAX - 5)} copy`,
			...(shortcut.app ? { logo: buttonLogo(shortcut)?.id ?? "" } : {}),
		};

		if (at < 0) {
			return;
		}
		shortcuts = [...shortcuts.slice(0, at + 1), copy, ...shortcuts.slice(at + 1)];
		writeStore(shortcuts);
		if (arranging) {
			arranging.chosen = copy.id;
		}
		render();
		ui.apps.querySelector('.chosen [data-tool="copy"]')?.focus();
	}

	async function remove(shortcut) {
		const what = shortcut.app ? "app button" : "shortcut";

		if (!await ask(`Delete the ${what} ${shortcut.name}?`, { action: "Delete", danger: true })) {
			return;
		}
		shortcuts = shortcuts.filter((s) => s.id !== shortcut.id);
		writeStore(shortcuts);
		if (arranging?.chosen === shortcut.id) {
			arranging.chosen = null;
		}
		render();
	}

	ui.appEdit.addEventListener("click", () => (arranging ? endArranging() : startArranging(true)));
	// A press anywhere but the apps, the pencil, the edit panel or an open
	// dialog (the editor, Delete's question) ends edit mode. pointerdown,
	// as disabled buttons get no click.
	document.addEventListener("pointerdown", (event) => {
		if (!arranging) {
			return;
		}
		const target = event.target instanceof Element ? event.target : null;
		if (!target || ui.apps.contains(target) || ui.appEdit.contains(target) || ui.appPanel.contains(target)
			|| target.closest("dialog[open]")) {
			return;
		}
		endArranging();
	}, true);
	document.addEventListener("keydown", (event) => {
		if (arranging && event.key === "Escape" && !document.querySelector("dialog[open]")) {
			endArranging();
		}
	});

	ui.addApp.addEventListener("click", () => openEditor(null, { app: true }));
	ui.appDefaults.addEventListener("click", async () => {
		if (!await ask("Put the default app buttons back as they came?\n\nChanges to them are lost, and any of them deleted come back. Apps you added stay, after them.",
			{ action: "Default apps" })) {
			return;
		}
		// The default ones have ids "app<n>…" (defaultApps); the rest were added.
		shortcuts = [...defaultApps(), ...shortcuts.filter((s) => !isDefault(s))];
		if (arranging) {
			arranging.chosen = null;
		}
		writeStore(shortcuts);
		message("App buttons back as they came.");
		render();
	});
	ui.addStep.addEventListener("click", () => {
		editing.steps.push({ kind: "button", button: "ok" });
		renderSteps();
	});
	ui.try.addEventListener("click", () => {
		if (running?.id === "try") {
			stop();
			return;
		}
		const tried = draft({ named: false });

		if (tried) {
			play({ id: "try", ...tried });
		}
	});
	ui.save.addEventListener("click", () => {
		const saved = draft();

		if (!saved) {
			return;
		}
		if (editing.id) {
			shortcuts = shortcuts.map((s) => (s.id === editing.id ? { id: s.id, ...saved } : s));
		} else {
			shortcuts.push({ id: newId(), ...saved });
		}
		if (!writeStore(shortcuts)) {
			ui.note.textContent = "This browser would not keep it: it is here until the page closes.";
		}
		ui.dialog.close();
		render();
	});
	ui.remove.addEventListener("click", () => {
		shortcuts = shortcuts.filter((s) => s.id !== editing.id);
		if (arranging?.chosen === editing.id) {
			arranging.chosen = null;
		}
		writeStore(shortcuts);
		ui.dialog.close();
		render();
	});
	ui.cancel.addEventListener("click", () => ui.dialog.close());
	ui.dialog.addEventListener("close", () => {
		if (running?.id === "try") {
			stop();
		}
		editing = null;
	});
	// Another tab of this browser changed them.
	window.addEventListener("storage", (event) => {
		if (event.key === STORE_KEY || event.key === null) {
			shortcuts = asApps(readStore());
			if (arranging && !shortcuts.some((s) => s.id === arranging.chosen)) {
				arranging.chosen = null;
			}
			render();
		}
	});

	render();

	return {
		/** The TV became sendable or not: the buttons follow. */
		update: render,
		/** The link went: a shortcut running stops. */
		stop,
	};
}
