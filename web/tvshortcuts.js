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
// App buttons (the Apps row) are shortcuts too, marked app: the first time,
// a set of them is put in (DEFAULT_APPS), and Default apps puts them back.
// No Bluetooth code opens an app on every TV: YouTube, Netflix and Disney+
// send the consumer controls of Google TV remotes' app buttons (0x077, 0x078
// and 0x079, which Google TV acts on from its own remotes), the others search
// for the app by name. Each can be edited like any shortcut. A known
// service's button shows its logo (applogos.js) instead of its name.
//
// Each row (Apps, Shortcuts) has one Edit button. It puts the row in edit
// mode: pressing a button there chooses it instead of running it, and a bar
// moves the chosen one earlier or later or opens its editor. Done keeps the
// new order; Cancel puts back the order the row had when Edit was pressed.

import { ask } from "./dialog.js";
import { appLogo, showLogo } from "./applogos.js";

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
		list: $("tv-shortcut-list"),
		add: $("tv-shortcut-add"),
		apps: $("tv-app-list"),
		addApp: $("tv-app-add"),
		appDefaults: $("tv-app-defaults"),
		appEdit: $("tv-app-edit"),
		appBar: $("tv-app-arrange"),
		edit: $("tv-shortcut-edit"),
		bar: $("tv-shortcut-arrange"),
		dialog: $("tv-shortcut-dialog"),
		title: $("tv-shortcut-title"),
		name: $("tv-shortcut-name"),
		how: $("tv-shortcut-how"),
		steps: $("tv-shortcut-steps"),
		addStep: $("tv-shortcut-add-step"),
		note: $("tv-shortcut-note"),
		remove: $("tv-shortcut-delete"),
		try: $("tv-shortcut-try"),
		cancel: $("tv-shortcut-cancel"),
		save: $("tv-shortcut-save"),
	};
	let shortcuts = readStore();
	// The first time: the default app buttons, before any shortcuts.
	if (!localStorage.getItem(APPS_KEY)) {
		shortcuts = [...defaultApps(), ...shortcuts];
		if (writeStore(shortcuts)) {
			localStorage.setItem(APPS_KEY, "1");
		}
	}
	let running = null; // { id, stopped }: the shortcut running now
	let editing = null; // { id (null: new), app, steps: [...] }: the editor's draft
	// Edit mode: { app (which row), chosen (an id or null), before (the ids'
	// order when Edit was pressed, for Cancel) }; null when not editing.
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
			const logo = shortcut.app && !mine ? appLogo(shortcut.name) : null;

			if (logo) {
				showLogo(go, logo, shortcut.name);
			}
			if (picking) {
				// Edit mode: pressing chooses it.
				go.setAttribute("aria-pressed", String(arranging.chosen === shortcut.id));
				go.disabled = false;
				go.addEventListener("click", () => choose(shortcut.id));
			} else {
				go.disabled = mine ? false : !can || Boolean(running) || Boolean(arranging);
				go.addEventListener("click", () => (mine ? stop() : play(shortcut)));
			}
			group.append(go);
			return group;
		};

		ui.apps.replaceChildren(...shortcuts.filter((s) => s.app).map(button));
		ui.list.replaceChildren(...shortcuts.filter((s) => !s.app).map(button));
		ui.add.disabled = Boolean(running);
		ui.addApp.disabled = Boolean(running);
		ui.appDefaults.disabled = Boolean(running);
		for (const [app, bar, edit, list] of [[true, ui.appBar, ui.appEdit, ui.apps], [false, ui.bar, ui.edit, ui.list]]) {
			const here = arranging?.app === app;
			const row = shortcuts.filter((s) => Boolean(s.app) === app);
			const at = here ? row.findIndex((s) => s.id === arranging.chosen) : -1;

			bar.root.hidden = !here;
			edit.closest(".row").hidden = here;
			edit.disabled = Boolean(running) || Boolean(arranging) || !row.length;
			list.classList.toggle("arranging", here);
			bar.earlier.disabled = at <= 0;
			bar.later.disabled = at < 0 || at >= row.length - 1;
			bar.change.disabled = at < 0 || Boolean(running);
			bar.note.textContent = at < 0 ? "Choose a button, then move or change it."
				: `${row[at].name}: ${at + 1} of ${row.length}.`;
		}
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
				step.text = input.value;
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
				step.key = input.value.trim();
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
				step.usage = (/\((0x[0-9a-f]+)\)\s*$/i.exec(input.value)?.[1] || input.value).trim();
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

	function openEditor(shortcut = null, { app = false } = {}) {
		editing = {
			id: shortcut?.id ?? null,
			app: shortcut ? Boolean(shortcut.app) : app,
			steps: shortcut ? structuredClone(shortcut.steps) : template(),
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
		renderSteps();
		render();
		ui.dialog.showModal();
		ui.name.focus();
	}

	/** The draft, checked; null (and the note says why) if it will not do. */
	function draft({ named = true } = {}) {
		const name = ui.name.value.trim();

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
		return { name: name.slice(0, NAME_MAX), steps: structuredClone(editing.steps), ...(editing.app ? { app: true } : {}) };
	}

	// ---------------------------------------------------------- edit mode ---

	/** The bar under a row in edit mode: built here, the row's Edit hides while it shows. */
	function arrangeBar(root, app) {
		const make = (text, label, handler, kind = "") => {
			const b = document.createElement("button");

			b.type = "button";
			b.textContent = text;
			if (label) {
				b.setAttribute("aria-label", label);
			}
			if (kind) {
				b.className = kind;
			}
			b.addEventListener("click", handler);
			return b;
		};
		const note = document.createElement("p");
		const buttons = document.createElement("div");
		const bar = {
			root,
			note,
			earlier: make("◀\uFE0E Move", "Move earlier", () => move(-1)),
			later: make("Move ▶\uFE0E", "Move later", () => move(1)),
			change: make("Edit…", "", () => {
				const chosen = shortcuts.find((s) => s.id === arranging?.chosen);

				if (chosen) {
					openEditor(chosen);
				}
			}),
			cancel: make("Cancel", "", () => endArranging(false)),
			done: make("Done", "", () => endArranging(true), "primary"),
		};

		root.className = "tv-arrange";
		root.hidden = true;
		root.setAttribute("role", "group");
		root.setAttribute("aria-label", app ? "Edit app buttons" : "Edit shortcuts");
		note.className = "note";
		note.setAttribute("role", "status");
		buttons.className = "row";
		buttons.append(bar.earlier, bar.later, bar.change, bar.cancel, bar.done);
		root.append(note, buttons);
		return bar;
	}
	ui.appBar = arrangeBar(ui.appBar, true);
	ui.bar = arrangeBar(ui.bar, false);

	function startArranging(app) {
		if (running) {
			return;
		}
		arranging = { app, chosen: null, before: shortcuts.map((s) => s.id) };
		render();
	}

	function endArranging(keep) {
		if (!arranging) {
			return;
		}
		if (!keep) {
			// The order as it was; anything added since goes last.
			const at = new Map(arranging.before.map((id, i) => [id, i]));

			shortcuts = shortcuts
				.map((s, i) => [at.has(s.id) ? at.get(s.id) : arranging.before.length + i, s])
				.sort((a, b) => a[0] - b[0])
				.map(([, s]) => s);
			writeStore(shortcuts);
		}
		const edit = arranging.app ? ui.appEdit : ui.edit;

		arranging = null;
		render();
		edit.focus();
	}

	function choose(id) {
		arranging.chosen = arranging.chosen === id ? null : id;
		render();
	}

	/** The chosen one, one place earlier (-1) or later (1) in its row. */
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
		// Keep the head mouse where it was: the same move button.
		const bar = arranging.app ? ui.appBar : ui.bar;
		const again = by < 0 ? bar.earlier : bar.later;

		(again.disabled ? (by < 0 ? bar.later : bar.earlier) : again).focus();
	}

	ui.appEdit.addEventListener("click", () => startArranging(true));
	ui.edit.addEventListener("click", () => startArranging(false));

	ui.add.addEventListener("click", () => openEditor());
	ui.addApp.addEventListener("click", () => openEditor(null, { app: true }));
	ui.appDefaults.addEventListener("click", async () => {
		if (!await ask("Put the app buttons back as they came?\n\nChanges to them are lost, and any deleted come back. Shortcuts stay as they are.",
			{ action: "Default apps" })) {
			return;
		}
		shortcuts = [...defaultApps(), ...shortcuts.filter((s) => !s.app)];
		if (arranging?.app) {
			arranging = null;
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
			shortcuts = readStore();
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
