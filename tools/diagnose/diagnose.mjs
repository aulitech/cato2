#!/usr/bin/env node
// SPDX-License-Identifier: MIT
//
// MyCato's diagnostics, from a terminal. A Cato user's MyCato with Developer
// mode on and Settings' "Allow remote diagnostics" keeps an invitation out
// for the site's diagnostics accounts (HELPER_DIAGNOSTICS_ACCOUNTS) while
// its Cato is connected. This joins it as a helper, through a MyCato of its
// own signed in as such an account (Chrome, run by puppeteer-core), reads,
// and leaves. It only reads: the user's page refuses anything else unless
// the user gives control, which this never asks for.
//
//   node diagnose.mjs login             sign in once, in a Chrome window of its own
//   node diagnose.mjs list              the Catos waiting
//   node diagnose.mjs collect [which]   everything a report holds, and more, to a JSON file
//   node diagnose.mjs run <which> <command> [<command>...]
//                                       read commands on that Cato, printed
//
// which: the Cato's name, the user's name or the invitation's code; left out
// when only one is waiting. Options: --preview (https://preview.cng.auli.tech),
// --site <url>, --out <folder> (collect; ~/.mycato/diagnostics), --show (a
// window instead of headless). The sign-in is kept in ~/.mycato/diagnose-chrome,
// one per site (MYCATO_DIAGNOSE_PROFILE for another folder); the files hold a
// user's settings and logs: keep them private.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const SITES = { main: "https://cng.auli.tech/", preview: "https://preview.cng.auli.tech/" };
const PROFILE = process.env.MYCATO_DIAGNOSE_PROFILE || join(homedir(), ".mycato", "diagnose-chrome");
const OUT = join(homedir(), ".mycato", "diagnostics");
const CHROME = process.env.CHROME || [
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/usr/bin/google-chrome",
	"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((path) => existsSync(path));
// What collect reads on the Cato, beside what a report holds: all in helper.js's READS.
const READS = [
	"version", "name", "battery", "control", "control keys", "bonds", "bonds broken", "hid", "blink",
	"button", "tap", "start", "uptime", "crash", "mic", "tv", "repeat", "imu", "link info", "link stats", "link buffers",
	"drain", "drain log", // the battery-test build alone
];
// How long a command's answer may take: a battery's log can be long.
const waitFor = (command) => (command.trim() === "drain log" ? 30000 : 10000);

function usage(message) {
	if (message) {
		console.error(message);
	}
	console.error("Usage: node diagnose.mjs login | list | collect [which] | run <which> <command>... " +
		"[--preview | --site <url>] [--out <folder>] [--show]");
	process.exit(2);
}

function parse(argv) {
	const options = { site: SITES.main, out: OUT, show: false, words: [] };

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];

		if (arg === "--preview") {
			options.site = SITES.preview;
		} else if (arg === "--site") {
			options.site = new URL(argv[++i] ?? usage("--site needs a URL")).href;
		} else if (arg === "--out") {
			options.out = argv[++i] ?? usage("--out needs a folder");
		} else if (arg === "--show") {
			options.show = true;
		} else if (arg.startsWith("--")) {
			usage(`Unknown option ${arg}`);
		} else {
			options.words.push(arg);
		}
	}
	return options;
}

/** Chrome on its own, not driven: Google's sign-in refuses a browser under automation. */
function login({ site }) {
	if (!CHROME) {
		usage("Chrome not found: set CHROME to its path.");
	}
	const child = spawn(CHROME, [`--user-data-dir=${PROFILE}`, "--no-first-run", "--new-window",
		`${site}#diagnostics-sign-in`], { detached: true, stdio: "ignore" });

	child.unref();
	console.log(`A Chrome window opened at ${site}: tick the box on its first screen if it shows, sign in with a ` +
		"diagnostics account, then close it.");
}

async function openPage({ site, show }) {
	if (!CHROME) {
		usage("Chrome not found: set CHROME to its path.");
	}
	let browser;

	try {
		browser = await puppeteer.launch({
			executablePath: CHROME,
			headless: !show,
			userDataDir: PROFILE,
			args: ["--no-first-run", "--autoplay-policy=no-user-gesture-required"],
		});
	} catch (err) {
		throw new Error(`Chrome would not start with ${PROFILE}: is the login window still open? (${err.message})`);
	}
	const page = await browser.newPage();

	page.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warn") {
			console.error(`  page ${message.type()}: ${message.text()}`);
		}
	});
	await page.goto(site, { waitUntil: "load" });
	// MyCato is off until its privacy box is ticked (web/firstscreen.js). This browser is
	// AULI's own, and nobody else's data is in it until a user lets it in.
	await page.evaluate(() => {
		const box = document.getElementById("agree");

		if (document.documentElement.classList.contains("asking") && box && !box.checked) {
			box.click();
		}
	});
	await page.waitForFunction(() => Boolean(window.mycatoDiagnostics), { timeout: 30000, polling: 200 });
	return { browser, page };
}

const call = (page, name, ...args) =>
	page.evaluate((fn, rest) => window.mycatoDiagnostics[fn](...rest), name, args);

function pick(waiting, which) {
	if (!waiting.length) {
		throw new Error("No Cato is waiting. On the user's MyCato: Developer mode on, Settings › " +
			"Allow remote diagnostics, and the Cato connected.");
	}
	if (!which) {
		const catos = new Set(waiting.map(({ cato }) => cato));

		if (catos.size > 1) {
			throw new Error(`More than one Cato is waiting: say which (${[...catos].join(", ")}).`);
		}
		return waiting[0]; // the newest: the list is newest first
	}
	const wanted = which.toLowerCase();
	const found = waiting.find(({ code, cato, user }) =>
		[code, cato, user].some((value) => String(value || "").toLowerCase() === wanted));

	if (!found) {
		throw new Error(`No Cato waiting matches "${which}".`);
	}
	return found;
}

function stamp() {
	return new Date().toISOString().replace(/[:.]/g, "-");
}

async function main() {
	const options = parse(process.argv.slice(2));
	const [verb, which, ...commands] = options.words;

	if (verb === "login") {
		login(options);
		return;
	}
	if (!["list", "collect", "run"].includes(verb)) {
		usage();
	}
	if (verb === "run" && (!which || !commands.length)) {
		usage("run needs which Cato, and at least one command (quote commands with spaces).");
	}
	const { browser, page } = await openPage(options);

	try {
		const waiting = await call(page, "list");

		if (verb === "list") {
			for (const { cato, user, code, expires } of waiting) {
				console.log(`${cato || "(no name)"}\t${user || "-"}\t${code}\tuntil ${new Date(expires).toLocaleTimeString()}`);
			}
			if (!waiting.length) {
				console.log("No Cato is waiting.");
			}
			return;
		}
		const chosen = pick(waiting, which);

		console.error(`Joining ${chosen.cato || "a Cato"}${chosen.user ? ` (${chosen.user})` : ""}…`);
		const joined = await call(page, "join", chosen.code);

		if (!joined?.linked) {
			console.error("  The Cato is not connected to the user's MyCato right now: only MyCato's own facts.");
		}
		if (verb === "run") {
			for (const command of commands) {
				console.log(`$ ${command}`);
				try {
					console.log((await call(page, "run", command, waitFor(command))).join("\n"));
				} catch (err) {
					console.log(`(${err.message})`);
				}
			}
			return;
		}
		const result = { generated: new Date().toISOString(), site: options.site, invitation: chosen, joined };

		result.facts = await call(page, "collect").catch((err) => ({ error: err.message }));
		result.commands = {};
		for (const command of joined?.linked ? READS : []) {
			result.commands[command] = await call(page, "run", command, waitFor(command)).catch((err) => ({ error: err.message }));
		}
		await mkdir(options.out, { recursive: true, mode: 0o700 });
		const file = join(options.out, `${(chosen.cato || "cato").replace(/[^\w.-]+/g, "_")}-${stamp()}.json`);

		await writeFile(file, `${JSON.stringify(result, null, "\t")}\n`, { mode: 0o600 });
		console.log(file);
	} finally {
		await call(page, "end").catch(() => {});
		// The bye has a moment to go before the browser closes.
		await new Promise((resolve) => setTimeout(resolve, 500));
		await browser.close();
	}
}

main().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
