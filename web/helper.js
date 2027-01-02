// SPDX-License-Identifier: MIT
//
// Helper sessions: someone elsewhere (the helper) uses this Cato through the
// user's MyCato, browser to browser.
//
// The user's page (the host) invites: it makes its half of a WebRTC
// connection and leaves it with the site (/api/helper, netlify/lib/helper.mjs),
// which gives a link that works once, for 10 minutes. The user sends it in a
// message that says all a helper needs to know (invitation.js). The helper
// opens it, signs in, and leaves the other half with their name, which the site
// takes from their sign-in; the user sees it and lets them in, or not. From then on
// the two pages talk directly over a WebRTC data channel, encrypted end to
// end: the site never sees any of it.
//
// The Cato stays connected to the user's page, and its key never leaves it.
// The helper's page gets a stand-in for the user's link (RemoteLink), and
// runs its tabs over it: each command goes to the user's page, which runs it
// in its own queue, one at a time with its own, and answers. The user's page
// checks each one first:
//
//   - one side has control at a time, the user to begin with. Either side
//     asks for it, or gives it; the user can always take it back. Without
//     control, a helper's commands may only read (READS);
//   - each command carries the number of the turn of control it was sent in,
//     and one from an earlier turn is refused, so nothing sent just before
//     control moved is run after;
//   - the user gives the helper a role (roles.js), and a command the helper's
//     role does not let them change on any tab is refused (COMMAND_TABS);
//   - some commands run only once the user allows each, there and then
//     (ASK_USER); a few never go over a session (USER_ONLY);
//   - the side without control has its tabs read-only (roles.js).
//
// The user's page lists what the helper did (the Helper page's Activity).
// Either side may turn on its microphone and camera, and the user may share
// their screen: media tracks on the same connection, renegotiated over the
// data channel ("perfect negotiation", the helper's page the polite one).
// Tune steps 2 to 4 run on the user's page, on the helper's say-so while
// they have control, and the user's page shows the helper their progress;
// so does a firmware upgrade, which the helper may ask for and the user's
// page runs, once the user allows it.
//
// "hid peer" chooses, for everyone, the device the hid commands are about. A
// helper's page holds the user's page's turn at it for each of its own
// (controls.js peerGuard), at most HOLD_MS, and both follow the device the
// Cato has chosen. Taking control back waits for a held turn to end.
//
// The helper's page needs no Bluetooth, and so runs in Safari too. It says at
// each step what comes next, and how it ended, to someone who has never seen
// MyCato (guestStep(), guestEnd()).
//
// Not carried: MCUmgr (files; upgrades run on the user's page) and the Cato's
// microphone, whose tabs a helper's page leaves out, and typing in the console.
//
// Diagnostics: with Developer mode on and Settings' Allow remote diagnostics
// on, the user's page keeps an invitation of its own out while its Cato is
// connected (diag), made again before it ends. Only the site's diagnostics
// accounts can find or answer it (netlify/lib/helper.mjs), and the page lets
// one in without asking: a session like any other, the user in control, so
// the diagnostics only read, and may also ask for what a report holds
// (MyCato's log and settings, "diag"). tools/diagnose drives the other end,
// a MyCato signed in as such an account, through window.mycatoDiagnostics.

import { ShellError } from "./shell.js";
import { emailLink, writeInvitation } from "./invitation.js";
import { StandIn, batteryBytes, standInServer, view } from "./links.js";
import { SITE } from "./native.js";

const API = `${SITE}/api/helper`;
// Without a relay (not signed in, or none set up on the site): STUN finds the
// way between the two browsers, and carries nothing. Signed in, the site
// gives Cloudflare's TURN relay too (/api/helper "ice"), for when the two
// cannot reach each other directly.
const STUN_ONLY = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
const GATHER_MS = 5000; // finding the ways to reach this browser, at most
const POLL_MS = 1500; // asking the site whether the other side has answered
const CONNECT_MS = 30000; // for the connection to open, once the helper is let in
const HOLD_MS = 10000; // a helper's turn at "hid peer", at most
const PING_MS = 4000; // each side says it is there this often,
const QUIET_MS = 20000; // and the session ends when the other has said nothing for this long
const RUN_SLACK_MS = 15000; // a command's own time, and this for the way there and back and the queue
const RUN_TIMEOUT_MAX_MS = 30000;
const STREAM_BACKLOG_MAX = 64 * 1024; // orientation readings are dropped while this much waits to go
const COMMAND_MAX = 256; // the Cato's command line
const LINK_PARAM = "helper"; // the link: <page>#helper=<code>
const DIAG_SIGN_IN = "diagnostics-sign-in"; // <page>#diagnostics-sign-in: tools/diagnose's sign-in
const DIAG_SETTING = "cato-diagnose"; // Allow remote diagnostics, kept in this browser
const DIAG_TICK_MS = 5000; // whether this page should have its diagnostics invitation out
const DIAG_POLL_MS = 20000; // asking the site whether the diagnostics have answered it
const DIAG_RENEW_MS = 2 * 60 * 1000; // made again when this little of it is left
const DIAG_COLLECT_MS = 90000; // what a report holds, gathered: the Cato is asked a few things
const PART_CHARS = 60000; // a large answer goes in pieces: one message too large ends the session

// Commands that change nothing on the Cato: a helper may run them without control.
const READS = [
	/^version$/, /^name$/, /^bonds$/, /^bonds broken$/, /^bonds pair$/, /^bonds call$/, /^hid$/, /^control keys$/, /^blink$/,
	/^imu$/, /^imu read$/, /^imu reg read \S+$/, /^tap$/, /^tap panel$/, /^tap watch \d+$/,
	/^gesture$/, /^gesture watch \d+$/, /^gesture acts$/, /^gesture triggers$/, /^mic$/, /^tv$/, /^tv brand$/, /^repeat$/, /^start$/, /^crash$/, /^profile$/,
	/^link (stats|info|buffers)$/, /^battery$/, /^clock$/, /^uptime$/, /^control$/, /^button$/, /^backup$/, /^free$/,
	/^drain$/, /^drain log$/, // the battery-test build (src/drain.c)
];
// Commands that never go over a session: the user runs them on their own page.
// "backup seal" would let a helper list and delete the Cato's online backups.
const USER_ONLY = [/^bootloader\b/, /^files\b/, /^mic\s/, /^backup\s/];
// Commands a helper's run only once the user allows each: what each does, for the asking.
const ASK_USER = [
	[/^factory_reset\b/, () => "reset your Cato to its factory settings. That erases everything on it: settings, " +
		"paired devices, TV buttons and files. It forgets this computer too, so you then connect it again yourself"],
	[/^bonds remove all\b/, () => "forget every paired device"],
	[/^bonds remove (\d+)/, (m) => `forget paired device ${m[1]}`],
	[/^control keys remove (\d+)/, (m) => `remove MyCato key ${m[1]}`],
	[/^reboot\b/, () => "restart your Cato"],
	[/^sleep off\b/, () => "switch your Cato off (the reset button wakes it)"],
	[/^sleep nap\b(?: (\d+))?/, (m) => "put your Cato to nap (carrying it " +
		`${m[1] ? `about ${m[1]} step${m[1] === "1" ? "" : "s"}` : "a few steps"} wakes it)`],
	[/^imu reg write\b/, () => "write to one of the motion sensor's registers"],
	[/^crash clear\b/, () => "clear the crash log"],
];
// The tabs whose controls send a command: the helper's role must let them
// change one of them. A command not here needs a role with the console.
const COMMAND_TABS = [
	[/^name\b/, ["device"]], [/^blink\b/, ["device"]], [/^imu\b/, ["imu"]],
	// Asked by every list of devices (room.js).
	[/^bonds call\b/, ["bonds", "hid", "pointer", "tapper", "gestures", "movement", "gamepad", "tv"]],
	[/^(bonds|control keys)\b/, ["bonds"]], [/^hid pointer (joystick|center)\b/, ["pointer", "gamepad"]], [/^hid pointer\b/, ["pointer"]],
	[/^hid peer\b/, ["hid", "pointer", "gamepad"]], [/^hid (enable|disable) gamepad\b/, ["hid", "gamepad"]], [/^pad\b/, ["gamepad"]],
	[/^hid (enable|disable)\b/, ["hid", "pointer"]],
	[/^hid\b/, ["hid"]], [/^tap\b/, ["tapper"]], [/^gesture\b/, ["gestures", "movement"]], [/^(tv|repeat)\b/, ["tv"]], [/^profile\b/, ["profiles"]],
	[/^start\b/, ["device", "pointer"]], [/^(sleep|reboot|factory_reset|crash)\b/, ["device"]],
];
const APPROVE_MS = 60000; // the user's say on one of those, at most
// Tabs a helper's page leaves out: what goes over MCUmgr or the Cato's
// microphone, which a session does not carry, and roles and online backups,
// which are the user's.
const HELPER_HIDES = ["files", "mic", "roles", "archive"];
const HELPER_ROLE = "standard"; // the role a helper is offered first
const START_STEPS = ["fit", "screen", "pointer"];
const START_PARTS = ["step", "count", "message", "done"];
const ACTIVITY_MAX = 200;

const $ = (id) => document.getElementById(id);

async function post(body, { keepalive = false } = {}) {
	const response = await fetch(API, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		keepalive,
	});
	let data = {};

	try {
		data = await response.json();
	} catch {
		// no body
	}
	if (!response.ok) {
		const err = new Error(data.error || `The site answered ${response.status}.`);

		err.status = response.status;
		throw err;
	}
	return data;
}

/** What a command asks of the user, or "" if it needs no asking. */
export function askingFor(command) {
	const clean = String(command).trim().replace(/\s+/g, " ");

	for (const [pattern, describe] of ASK_USER) {
		const match = pattern.exec(clean);

		if (match) {
			return describe(match);
		}
	}
	return "";
}

/**
 * Why a helper's command may not run, or "": command as sent, in the turn of
 * control term; control is the user's page's { holder, term }; user, the
 * Cato's user's name; grant, the helper's role ({ name, levels, console }).
 */
export function refusal(command, term, control, user = "", grant = null) {
	if (typeof command !== "string" || !command.trim() || command.length > COMMAND_MAX ||
	    /[\u0000-\u001f\u007f]/.test(command)) {
		return "That is not a command.";
	}
	const clean = command.trim().replace(/\s+/g, " ");

	if (READS.some((pattern) => pattern.test(clean))) {
		return "";
	}
	if (USER_ONLY.some((pattern) => pattern.test(clean))) {
		return `Only ${user || "the Cato's user"} can do that, from their own MyCato.`;
	}
	if (control.holder !== "helper" || term !== control.term) {
		return `${user || "The Cato's user"} has control: ask for it first.`;
	}
	if (grant) {
		const tabs = COMMAND_TABS.find(([pattern]) => pattern.test(clean))?.[1];

		if (tabs ? !tabs.some((tab) => grant.levels[tab] === "write") : !grant.console) {
			return `Your role (${grant.name}) does not let you change that.`;
		}
	}
	return "";
}

/** What a candidate's type means, for the note when connecting fails. */
const WAYS = { host: "this network", srflx: "the internet", prflx: "the internet", relay: "the relay" };

/**
 * The ways each side offered of being reached, and how far the checks got:
 * for the note and the page's log when connecting fails.
 */
async function triedWays(pc) {
	const local = new Set();
	const remote = new Set();
	const pairs = [];

	try {
		for (const report of (await pc.getStats()).values()) {
			if (report.type === "local-candidate") {
				local.add(report.candidateType);
			} else if (report.type === "remote-candidate") {
				remote.add(report.candidateType);
			} else if (report.type === "candidate-pair") {
				pairs.push(report.state);
			}
		}
	} catch {
		// none to say
	}
	const ways = (types) => [...new Set([...types].map((type) => WAYS[type] || type))].join(", ") || "none";

	console.warn("helper: could not connect", {
		ice: pc.iceConnectionState, gathering: pc.iceGatheringState, local: [...local], remote: [...remote], pairs,
	});
	return `Ways tried: from here ${ways(local)}; from there ${ways(remote)}.`;
}

/** Waits for the browser to find its ways of being reached, at most GATHER_MS. */
function gathered(pc) {
	return new Promise((resolve) => {
		const check = () => {
			if (pc.iceGatheringState === "complete") {
				finish();
			}
		};
		const timer = setTimeout(finish, GATHER_MS);

		function finish() {
			clearTimeout(timer);
			pc.removeEventListener("icegatheringstatechange", check);
			resolve();
		}
		pc.addEventListener("icegatheringstatechange", check);
		check();
	});
}

/** Resolves once the data channel is open; rejects after ms. */
function opened(dc, ms) {
	return new Promise((resolve, reject) => {
		if (dc.readyState === "open") {
			resolve(dc);
			return;
		}
		const timer = setTimeout(() => reject(new Error("timed out")), ms);

		dc.addEventListener("open", () => {
			clearTimeout(timer);
			resolve(dc);
		}, { once: true });
	});
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The whole of a DataView's bytes, as numbers. */
const bytesOf = (value) => [...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)];

/**
 * One end of a session's data channel: JSON messages, a ping every PING_MS,
 * and the end when the other side says bye, goes quiet, or the connection
 * fails. onclose(reason) once: "ended" (this side), "left" (the other
 * side), or "gone".
 */
class Channel {
	constructor(pc, dc) {
		this.pc = pc;
		this.dc = dc;
		this.closed = false;
		this.onmessage = null;
		this.onclose = null;
		this.heard = Date.now();
		dc.addEventListener("message", (event) => {
			this.heard = Date.now();
			let message;

			try {
				message = JSON.parse(event.data);
			} catch {
				return;
			}
			if (message?.t === "bye") {
				this.end("left");
			} else if (message?.t !== "ping") {
				this.onmessage?.(message);
			}
		});
		dc.addEventListener("close", () => this.end("gone"));
		pc.addEventListener("connectionstatechange", () => {
			if (pc.connectionState === "failed" || pc.connectionState === "closed") {
				this.end("gone");
			}
		});
		this.pinger = setInterval(() => {
			if (Date.now() - this.heard > QUIET_MS) {
				this.end("gone");
			} else {
				this.send({ t: "ping" });
			}
		}, PING_MS);
	}

	get open() {
		return !this.closed && this.dc.readyState === "open";
	}

	/** What waits to go, in bytes. */
	get backlog() {
		return this.dc.bufferedAmount;
	}

	send(message) {
		if (!this.open) {
			return false;
		}
		try {
			this.dc.send(JSON.stringify(message));
			return true;
		} catch {
			this.end("gone");
			return false;
		}
	}

	end(reason) {
		if (this.closed) {
			return;
		}
		if (reason === "ended") {
			this.send({ t: "bye" });
		}
		this.closed = true;
		clearInterval(this.pinger);
		// After the bye has had its chance to go.
		setTimeout(() => {
			try {
				this.dc.close();
			} catch {
				// already
			}
			this.pc.close();
		}, reason === "ended" ? 300 : 0);
		this.onclose?.(reason);
	}
}

/**
 * In a helper's page, the user's Cato: what app.js takes for a ControlLink
 * (links.js), its commands, readings and stand-ins all over the session.
 */
class RemoteLink {
	constructor(session, name, status) {
		this.remote = true;
		this.session = session;
		this.name = name;
		this.device = { id: `helper:${name}`, name };
		this.keyId = null;
		this.closed = false;
		this.onshell = null;
		this.onsmp = null;
		this.onchanged = null;
		this.onclose = null;
		this.status = null;
		this.statusWaiters = [];
		this.orientation = new StandIn({
			start: () => session.send({ t: "stream", on: true }),
			stop: () => session.send({ t: "stream", on: false }),
		});
		this.battery = new StandIn({ read: async () => view(batteryBytes(await this.statusNow())) });
		this.face = new StandIn({ read: async () => view((await this.statusNow()).slice(1, 3)) });
		Object.assign(this, standInServer(this.device, this));
		if (status) {
			this.onStatus(status);
		}
	}

	onStatus(status) {
		const before = this.status;

		this.status = [...status.slice(0, 4)];
		for (const resolve of this.statusWaiters.splice(0)) {
			resolve(this.status);
		}
		if (!before || before[0] !== this.status[0] || before[3] !== this.status[3]) {
			this.battery.push(view(batteryBytes(this.status)));
		}
		if (!before || before[1] !== this.status[1] || before[2] !== this.status[2]) {
			this.face.push(view(this.status.slice(1, 3)));
		}
	}

	statusNow() {
		if (this.status) {
			return Promise.resolve(this.status);
		}
		return new Promise((resolve, reject) => {
			this.statusWaiters.push(resolve);
			setTimeout(() => reject(new Error("No status from the Cato")), 5000);
		});
	}

	/** The Cato's firmware images, as the user's page last read them. */
	async images() {
		const { images } = await this.session.request({ t: "images" });

		return (images || []).map((image) => ({ ...image, hash: image.hash ? Uint8Array.from(image.hash) : null }));
	}

	/**
	 * The user's TV buttons, which their page keeps on the Cato (tvstore.js,
	 * forHelper()); changed first, if next says how. tv: of which TV, by its key there.
	 */
	async tvButtons(next = null, tv = undefined) {
		const message = { t: "tvButtons", next, tv, term: this.session.control.term };

		if (JSON.stringify(message).length > PART_CHARS) {
			throw new Error("That is too much for a helper session. Make fewer changes at once.");
		}
		const { kept, error } = await this.session.request(message);

		if (error) {
			throw new Error(error);
		}
		return kept;
	}

	sendShell() {
		return Promise.reject(new Error("Typing in the console is not part of a helper session."));
	}

	sendSmp() {
		return Promise.reject(new Error("Upgrades and files are not part of a helper session."));
	}

	/** The user's Cato went, or the session ended. */
	gone(reason = "gone") {
		if (this.closed) {
			return;
		}
		this.closed = true;
		this.onclose?.(reason);
	}

	async close() {
		this.closed = true;
	}
}

/**
 * deps:
 *   shell                  ShellRunner (shell.js)
 *   account                account.js
 *   controls               controls.js
 *   roles                  roles.js
 *   start                  start.js
 *   cato()                 the user's ControlLink now, or null
 *   images()               the Cato's images as the page last read them
 *   startNames()           Promise<{ user, helper }> from the Cato (start.js)
 *   adopt(link)            a helper's page: take up the RemoteLink as the Cato
 *   releaseOwn()           a helper's page: let go of its own Cato, without forgetting it
 *   consoleWrite(text)     shows text in this page's console
 *   note(text)             a line in the console, dimmed
 *   tvButtons              the TV buttons kept on the Cato (tvstore.js)
 *   updated()              the session started, ended or changed hands: app.js updates its controls
 */
export function initHelper(deps) {
	const { shell, account, controls, roles, start } = deps;
	const ui = {
		page: $("page-helper"),
		title: $("helper-title"),
		hostPart: $("helper-host"),
		about: $("helper-about"),
		invite: $("helper-invite"),
		inviteBox: $("helper-invite-box"),
		message: $("helper-message"),
		copy: $("helper-copy"),
		copyLink: $("helper-copy-link"),
		email: $("helper-email"),
		share: $("helper-share"),
		sent: $("helper-sent"),
		expires: $("helper-expires"),
		cancel: $("helper-cancel"),
		askBox: $("helper-let-in"),
		askText: $("helper-let-in-text"),
		allow: $("helper-allow"),
		decline: $("helper-decline"),
		hostNote: $("helper-host-note"),
		guestPart: $("helper-guest"),
		guestText: $("helper-guest-text"),
		guestAbout: $("helper-guest-about"),
		guestSteps: $("helper-guest-steps"),
		signIn: $("helper-sign-in"),
		signInGithub: $("helper-sign-in-github"),
		signInGoogle: $("helper-sign-in-google"),
		join: $("helper-join"),
		notNow: $("helper-not-now"),
		guestNote: $("helper-guest-note"),
		bar: $("helper-bar"),
		barText: $("helper-bar-text"),
		barGive: $("helper-bar-give"),
		barTake: $("helper-bar-take"),
		barAsk: $("helper-bar-ask"),
		barKeep: $("helper-bar-keep"),
		barEnd: $("helper-bar-end"),
		barAllow: $("helper-bar-allow"),
		barRefuse: $("helper-bar-refuse"),
		barMic: $("helper-bar-mic"),
		barCamera: $("helper-bar-camera"),
		barScreen: $("helper-bar-screen"),
		barActivity: $("helper-bar-activity"),
		role: $("helper-role"),
		sessionBox: $("helper-session"),
		sessionText: $("helper-session-text"),
		roleNow: $("helper-role-now"),
		activity: $("helper-activity"),
		media: $("helper-media"),
		videoMain: $("helper-video-main"),
		videoSmall: $("helper-video-small"),
		videoSelf: $("helper-video-self"),
		mediaLabel: $("helper-media-label"),
		mediaSize: $("helper-media-size"),
		audio: $("helper-audio"),
	};

	// The user's page: an invitation out ({ pc, dc, code, secret, expires,
	// poller, answer, helper }), then the session.
	let invitation = null;
	// The session, on either side: { role: "host" | "guest", channel, peer
	// (the other side's name), control: { holder, term, asking, taking } }.
	let session = null;
	// A helper's page: the invitation opened ({ code, offer, cato, user }).
	let joining = null;
	// The user's page: its diagnostics invitation out, as invitation's.
	let diag = null;

	// ------------------------------------------------------------ common ---

	function hostNote(text) {
		ui.hostNote.textContent = text;
	}

	function guestNote(text) {
		ui.guestNote.textContent = text;
	}

	/** The ICE servers to use: with the relay when signed in and the site has one. */
	async function iceServers() {
		const signedIn = await account.fresh().catch(() => account.get());

		if (signedIn) {
			try {
				const { iceServers: servers } = await post({ action: "ice", token: signedIn.token });

				if (Array.isArray(servers) && servers.length) {
					return servers;
				}
			} catch {
				// directly, then
			}
		}
		return STUN_ONLY;
	}

	function showPage() {
		if (!ui.page.open) {
			ui.page.showModal();
		}
	}

	function controlFor(side) {
		return session?.control.holder === side;
	}

	/** Each side's tabs read-only without control; a helper's page leaves some out. */
	function narrow() {
		if (!session) {
			roles.setSession(null);
			return;
		}
		const mine = session.role === "host" ? "user" : "helper";

		roles.setSession({
			readOnly: !controlFor(mine),
			hide: session.role === "guest" ? HELPER_HIDES : [],
			console: session.role === "host",
			// In the helper's page, the role the user gave them.
			levels: session.role === "guest" ? session.grant?.levels ?? null : null,
		});
		if (session.role === "guest") {
			start.setRemote?.(session.peer, controlFor("helper") ? (step) => guestStart(session, step) : null);
		}
	}

	function showBar() {
		const s = session;

		ui.bar.hidden = !s;
		for (const button of [ui.barGive, ui.barTake, ui.barAsk, ui.barKeep, ui.barAllow, ui.barRefuse]) {
			button.hidden = true;
		}
		ui.barScreen.hidden = s?.role !== "host";
		ui.barActivity.hidden = s?.role !== "host";
		if (!s) {
			return;
		}
		showMediaButtons(s);
		const { holder, asking, taking } = s.control;

		// The user's say on something the helper asked for comes before anything else.
		if (s.role === "host" && s.approval) {
			ui.barText.textContent = s.approval.text;
			ui.barAllow.textContent = s.approval.yes;
			ui.barRefuse.textContent = s.approval.no;
			ui.barAllow.hidden = false;
			ui.barRefuse.hidden = false;
			return;
		}

		if (s.role === "host") {
			ui.barEnd.textContent = "End session";
			if (taking) {
				ui.barText.textContent = `Taking control back once ${s.peer}'s change has finished…`;
			} else if (holder === "helper") {
				ui.barText.textContent = `${s.peer} has control of your Cato. Your tabs are read-only.`;
				ui.barTake.hidden = false;
			} else if (asking) {
				ui.barText.textContent = `${s.peer} asks for control of your Cato.`;
				ui.barGive.hidden = false;
				ui.barKeep.hidden = false;
			} else if (s.diag) {
				ui.barText.textContent = `${s.peer} (MyCato's diagnostics) is reading your Cato's settings and ` +
					"MyCato's log. You have control.";
				ui.barGive.hidden = false;
			} else {
				ui.barText.textContent = `${s.peer} is helping, and watching. You have control.`;
				ui.barGive.hidden = false;
			}
			if (!s.linked) {
				ui.barText.textContent += " Your Cato is not connected: connect it to carry on.";
			}
		} else {
			ui.barEnd.textContent = "Leave";
			const whose = `${s.peer}'s Cato${s.cato ? ` (${s.cato})` : ""}`;

			if (holder === "helper") {
				ui.barText.textContent = taking
					? `${s.peer} is taking control back.`
					: `You have control of ${whose}.`;
				ui.barGive.hidden = Boolean(taking);
				ui.barGive.textContent = "Give control back";
			} else if (asking) {
				ui.barText.textContent = `Helping with ${whose}. Asked ${s.peer} for control…`;
			} else {
				ui.barText.textContent = `Helping with ${whose}. ` + (s.kept
					? `${s.peer} kept control: you can go on looking at the tabs.`
					: "You can look at all the tabs. To change something, ask for control.");
				ui.barAsk.hidden = false;
			}
			if (!s.linked) {
				ui.barText.textContent += ` The Cato is not connected to ${s.peer}'s MyCato right now.`;
			}
			if (s.progress) {
				ui.barText.textContent += ` ${s.progress}`;
			}
		}
	}

	function changedHands() {
		narrow();
		showBar();
		deps.updated?.();
	}

	// -------------------------------------------------------------- host ---

	async function invite() {
		if (invitation || session || joining) {
			return;
		}
		dropDiag(true); // the user's own invitation comes first
		if (!deps.cato()) {
			hostNote("Connect to your Cato first.");
			return;
		}
		ui.invite.disabled = true;
		hostNote("Making an invitation…");
		const pc = new RTCPeerConnection({ iceServers: await iceServers() });
		const dc = pc.createDataChannel("mycato", { ordered: true });
		const mine = { pc, dc, code: null, secret: null, expires: 0, poller: null, answer: null, helper: null };

		invitation = mine;
		try {
			await pc.setLocalDescription(await pc.createOffer());
			await gathered(pc);
			const names = await deps.startNames().catch(() => ({}));
			const made = await post({
				action: "invite",
				offer: pc.localDescription.toJSON(),
				cato: deps.cato()?.name || "",
				user: names?.user || "",
			});

			if (invitation !== mine) {
				return; // cancelled meanwhile
			}
			Object.assign(mine, made);
			const base = SITE || `${location.origin}${location.pathname}`;

			mine.link = `${base}#${LINK_PARAM}=${made.code}`;
			mine.message = writeInvitation({ link: mine.link, user: names?.user || "", expires: made.expires,
				signIns: account.offered().map((id) => account.providers[id].name).sort().reverse() });
			ui.message.value = mine.message.text;
			ui.email.href = emailLink(mine.message);
			ui.sent.textContent = "";
			ui.inviteBox.hidden = false;
			hostNote([names?.user ? "" : "Your name is not in it: put it on the General tab, and the next one has it.",
				account.get() ? "" : "Should your networks block the connection, sign in first (Settings › Account): " +
					"it can then go through MyCato's relay."].filter(Boolean).join(" "));
			showHostButtons();
			showExpiry();
			mine.poller = setInterval(() => poll(mine), POLL_MS);
		} catch (err) {
			if (invitation === mine) {
				dropInvitation();
				hostNote(`Could not make an invitation: ${err.message}`);
			}
		} finally {
			ui.invite.disabled = false;
			showHostButtons();
		}
	}

	function showExpiry() {
		if (!invitation?.expires || invitation.answer) {
			ui.expires.textContent = "";
			return;
		}
		const left = Math.max(0, Math.round((invitation.expires - Date.now()) / 1000));

		ui.expires.textContent = `Works for another ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
	}

	let polling = false;

	async function poll(mine) {
		showExpiry();
		if (polling || invitation !== mine || mine.answer) {
			return;
		}
		polling = true;
		try {
			const result = await post({ action: "wait", code: mine.code, secret: mine.secret });

			if (invitation !== mine || !result.answer) {
				return;
			}
			clearInterval(mine.poller);
			mine.answer = result.answer;
			mine.helper = result.helper;
			const who = result.helper.email && result.helper.email !== result.helper.name
				? `${result.helper.name} (${result.helper.email})` : result.helper.name;

			ui.askText.textContent = `${who} has opened your invitation. Let them in only if you sent it to them. ` +
				"They then see your Cato's settings, and can change them when you give them control. You can take " +
				"control back, or end the session, at any time.";
			fillRoles(ui.role, HELPER_ROLE);
			ui.askBox.hidden = false;
			ui.inviteBox.hidden = true;
			hostNote("");
			showPage();
			ui.allow.focus();
			alertTitle(`${result.helper.name} is waiting`);
		} catch (err) {
			if (invitation === mine && err.status === 404) {
				dropInvitation();
				hostNote("The invitation has ended: nobody answered it within 10 minutes. The link in it no longer " +
					"works, so send your helper a new one.");
			}
			// Otherwise asked again on the next tick.
		} finally {
			polling = false;
		}
	}

	// While the user is elsewhere (sending the link, say), the page's title says someone is waiting.
	const title = document.title;

	function alertTitle(text) {
		document.title = text ? `● ${text} – ${title}` : title;
	}

	function dropInvitation() {
		const mine = invitation;

		invitation = null;
		alertTitle("");
		if (mine) {
			clearInterval(mine.poller);
			if (!session || session.pc !== mine.pc) {
				mine.pc.close();
			}
		}
		ui.inviteBox.hidden = true;
		ui.askBox.hidden = true;
		showExpiry();
		showHostButtons();
	}

	function showHostButtons() {
		ui.invite.hidden = Boolean(invitation || session);
		ui.about.hidden = Boolean(invitation?.code || session);
	}

	/** Puts text on the clipboard, and says so under the buttons; if the browser won't, what to do. */
	async function copy(text, done) {
		try {
			await navigator.clipboard.writeText(text);
			ui.sent.textContent = done;
		} catch {
			ui.message.focus();
			ui.message.select();
			ui.sent.textContent = "This browser does not let MyCato copy. The invitation is selected below: copy it yourself.";
		}
	}

	async function share() {
		try {
			await navigator.share({ title: invitation.message.subject, text: invitation.message.text });
			ui.sent.textContent = "";
		} catch (err) {
			if (err.name !== "AbortError") {
				ui.sent.textContent = "Sharing does not work here: copy the invitation instead.";
			}
		}
	}

	async function cancelInvitation() {
		const mine = invitation;

		if (!mine) {
			return;
		}
		dropInvitation();
		hostNote("Invitation cancelled: its link no longer works.");
		if (mine.code) {
			await post({ action: "cancel", code: mine.code, secret: mine.secret }).catch(() => {});
		}
	}

	async function decline() {
		const mine = invitation;

		if (!mine) {
			return;
		}
		dropInvitation();
		hostNote(`${mine.helper?.name || "The helper"} was not let in.`);
		await post({ action: "decline", code: mine.code, secret: mine.secret }).catch(() => {});
	}

	async function allow() {
		const mine = invitation;

		if (!mine?.answer) {
			return;
		}
		ui.askBox.hidden = true;
		hostNote(`Connecting to ${mine.helper.name}…`);
		try {
			await mine.pc.setRemoteDescription(mine.answer);
			post({ action: "allow", code: mine.code, secret: mine.secret }).catch(() => {});
			await opened(mine.dc, CONNECT_MS);
		} catch {
			if (invitation === mine) {
				const tried = await triedWays(mine.pc);

				dropInvitation();
				hostNote(`Could not connect to ${mine.helper.name}. One of your networks may block ` +
					`connections between browsers (some workplace and school networks do). ${tried}`);
			}
			return;
		}
		if (invitation !== mine) {
			return;
		}
		invitation = null;
		alertTitle("");
		clearInterval(mine.poller);
		startHost(mine);
	}

	/** A select of the roles there are, with chosen selected (or the first). */
	function fillRoles(select, chosen) {
		const choices = roles.choices();

		select.replaceChildren(...choices.map(({ id, name }) => new Option(name, id)));
		select.value = choices.some(({ id }) => id === chosen) ? chosen : choices[0].id;
	}

	function startHost(mine, { diagnostics = false } = {}) {
		const channel = new Channel(mine.pc, mine.dc);
		const roleId = diagnostics ? HELPER_ROLE : ui.role.value || HELPER_ROLE;

		session = lastHosted = {
			role: "host",
			pc: mine.pc,
			channel,
			peer: mine.helper.name,
			helper: mine.helper,
			control: { holder: "user", term: 1, asking: false, taking: false },
			holds: new Map(), // id -> { resolve, timer }
			streaming: false,
			watched: null, // the ControlLink whose readings go to the helper
			unwatch: null,
			linked: Boolean(deps.cato()),
			sentLink: deps.cato(), // the Cato the helper was last told of
			decoder: new TextDecoder(),
			roleId,
			grant: roles.grant(roleId),
			approval: null, // the user's say being asked: { text, yes, no, resolve, timer }
			approvals: [], // and those waiting their turn
			activity: [],
			observers: [],
			diag: diagnostics, // MyCato's diagnostics, let in without asking
		};
		channel.onmessage = onHostMessage;
		channel.onclose = (reason) => endSession(reason);
		controls.setFollowPeer(true);
		if (!diagnostics) {
			ui.page.close();
		}
		hostNote("");
		showHostButtons();
		if (diagnostics) {
			deps.note(`${session.peer} joined: MyCato's diagnostics, reading`);
			did(session, `${session.peer} joined: MyCato's diagnostics. They read, and change nothing ` +
				"unless you give them control.");
		} else {
			deps.note(`${session.peer} joined: a helper session`);
			did(session, `${session.peer} joined, with the role ${session.grant.name}.`);
		}
		startMedia(session);
		watchCato();
		watchStart(session);
		watchProgress(session);
		sendHello();
		changedHands();
		showSession();
	}

	// ------------------------------------------------- activity, approvals ---

	/** One line of what went on, for the user's Activity list. */
	function did(s, text, outcome = "") {
		s.activity.unshift({ at: new Date(), text, outcome });
		s.activity.length = Math.min(s.activity.length, ACTIVITY_MAX);
		showActivity(s);
	}

	function showActivity(s) {
		ui.activity.replaceChildren(...s.activity.map(({ at, text, outcome }) => {
			const item = document.createElement("li");
			const time = document.createElement("span");

			time.className = "note";
			time.textContent = at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
			item.append(time, ` ${text}`, outcome ? ` – ${outcome}` : "");
			return item;
		}));
	}

	// The user's last session, its activity kept to read once it has ended.
	let lastHosted = null;

	/** The Helper page, for the user: the helper in now, or the last one, and what they did. */
	function showSession() {
		const s = session?.role === "host" ? session : session ? null : lastHosted;

		ui.sessionBox.hidden = !s;
		if (s) {
			const who = `${s.peer}${s.helper.email && s.helper.email !== s.peer ? ` (${s.helper.email})` : ""}`;

			ui.sessionText.textContent = s === session ? `${who} is in this session.` : `Your last session was with ${who}.`;
			ui.roleNow.parentElement.hidden = s !== session;
			fillRoles(ui.roleNow, s.roleId);
			showActivity(s);
		}
	}

	/** Asks the user, in the bar, whether to let something happen: resolves true or false. */
	function askUser(s, text, yes = "Allow", no = "Refuse") {
		return new Promise((resolve) => {
			s.approvals.push({ text, yes, no, resolve, timer: null });
			nextApproval(s);
		});
	}

	function nextApproval(s) {
		if (s.approval || !s.approvals.length || session !== s) {
			return;
		}
		s.approval = s.approvals.shift();
		s.approval.timer = setTimeout(() => answerApproval(s, false), APPROVE_MS);
		alertTitle(`${s.peer} is asking`);
		showBar();
	}

	function answerApproval(s, yes) {
		const approval = s.approval;

		if (!approval) {
			return;
		}
		clearTimeout(approval.timer);
		s.approval = null;
		alertTitle("");
		approval.resolve(yes);
		showBar();
		nextApproval(s);
	}

	function setRole(s, roleId) {
		s.roleId = roleId;
		s.grant = roles.grant(roleId);
		s.channel.send({ t: "grant", grant: s.grant });
		did(s, `Role changed to ${s.grant.name}.`);
	}

	// ------------------------------- Tune steps and upgrades, shown ---

	/** Tune's steps 2 to 4 as they show here, for the helper's page. */
	function watchStart(s) {
		const card = $("tune");
		let timer = null;
		const send = () => {
			timer = null;
			const parts = {};

			for (const step of START_STEPS) {
				for (const part of START_PARTS) {
					const element = $(`start-${step}-${part}`);

					if (element) {
						parts[element.id] = [element.textContent, element.className, element.hidden];
					}
				}
			}
			s.channel.send({ t: "startView", parts, running: start.running ?? null });
		};
		const observer = new MutationObserver(() => {
			timer ??= setTimeout(send, 150);
		});

		if (card) {
			observer.observe(card, { subtree: true, childList: true, characterData: true, attributes: true,
				attributeFilter: ["class", "hidden"] });
			s.observers.push(observer);
		}
		s.sendStart = send;
	}

	/** A firmware upgrade's progress here, for the helper's page. */
	function watchProgress(s) {
		const box = $("upgrade-progress");
		const text = $("progress-text");
		const observer = new MutationObserver(() => {
			s.channel.send({ t: "progress", active: Boolean(box && !box.hidden), text: text?.textContent ?? "" });
		});

		if (box && text) {
			observer.observe(box, { attributes: true, attributeFilter: ["hidden"] });
			observer.observe(text, { subtree: true, childList: true, characterData: true });
			s.observers.push(observer);
		}
	}

	async function sendHello() {
		const s = session;
		const cc = deps.cato();
		const names = await deps.startNames().catch(() => ({}));

		if (session !== s) {
			return;
		}
		s.user = names?.user || "";
		s.channel.send({
			t: "hello",
			user: s.user,
			cato: cc?.name || "",
			linked: Boolean(cc),
			status: cc?.status ?? null,
			control: s.control,
			grant: s.grant,
			version: self.MYCATO_VERSION,
		});
	}

	function sendControl(extra = {}) {
		session?.channel.send({ t: "control", ...session.control, ...extra });
	}

	/** The readings of the user's Cato, as they come, for the helper. */
	function watchCato() {
		const s = session;
		const cc = deps.cato();

		if (!s || s.role !== "host" || s.watched === cc) {
			return;
		}
		s.unwatch?.();
		s.unwatch = null;
		if (s.watched && s.streaming) {
			s.watched.orientation.hold("helper", false).catch(() => {});
		}
		s.watched = cc;
		if (!cc) {
			return;
		}
		const onOrientation = (event) => {
			if (session === s && s.streaming && s.channel.backlog < STREAM_BACKLOG_MAX) {
				s.channel.send({ t: "o", b: bytesOf(event.target.value) });
			}
		};
		const onStatus = () => {
			if (session === s && cc.status) {
				s.channel.send({ t: "status", status: cc.status });
			}
		};

		cc.orientation.addEventListener("characteristicvaluechanged", onOrientation);
		cc.battery.addEventListener("characteristicvaluechanged", onStatus);
		cc.face.addEventListener("characteristicvaluechanged", onStatus);
		s.unwatch = () => {
			cc.orientation.removeEventListener("characteristicvaluechanged", onOrientation);
			cc.battery.removeEventListener("characteristicvaluechanged", onStatus);
			cc.face.removeEventListener("characteristicvaluechanged", onStatus);
		};
		if (s.streaming) {
			cc.orientation.hold("helper", true).catch(() => {});
		}
	}

	function onHostMessage(message) {
		const s = session;

		if (!s) {
			return; // it has just ended
		}
		switch (message.t) {
		case "run":
			hostRun(s, message);
			break;
		case "hold":
			hostHold(s, message.id);
			break;
		case "release":
			hostRelease(s, message.id);
			break;
		case "stream":
			s.streaming = Boolean(message.on);
			s.watched?.orientation.hold("helper", s.streaming).catch(() => {});
			break;
		case "images":
			s.channel.send({
				t: "answer",
				id: message.id,
				images: deps.images().map((image) => ({ ...image, hash: image.hash ? [...image.hash] : null })),
			});
			break;
		case "control":
			if (message.op === "ask" && s.control.holder === "user" && !s.control.asking) {
				s.control.asking = true;
				did(s, `${s.peer} asked for control.`);
				sendControl();
				changedHands();
			} else if (message.op === "give" && s.control.holder === "helper") {
				did(s, `${s.peer} gave control back.`);
				handBack(s);
			}
			break;
		case "start":
			hostStart(s, message);
			break;
		case "firmware":
			hostFirmware(s, message);
			break;
		case "tvButtons":
			hostTvButtons(s, message);
			break;
		case "diag":
			hostDiag(s, message);
			break;
		default:
			onMediaMessage(s, message);
			break;
		}
	}

	/** An answer too large for one message: in pieces, then the answer saying how many. */
	function sendLarge(s, id, body) {
		const text = JSON.stringify(body);
		let parts = 0;

		for (let at = 0; at < text.length; at += PART_CHARS) {
			s.channel.send({ t: "part", id, text: text.slice(at, at + PART_CHARS) });
			parts++;
		}
		s.channel.send({ t: "answer", id, parts });
	}

	/** The diagnostics ask for what a report holds: MyCato's log and settings, and the Cato's. */
	async function hostDiag(s, { id }) {
		if (!s.diag) {
			s.channel.send({ t: "answer", id, error: "Only MyCato's diagnostics may ask for that." });
			return;
		}
		try {
			const facts = await deps.collect();

			if (session === s) {
				did(s, "Read MyCato's log and settings.");
				sendLarge(s, id, { facts });
			}
		} catch (err) {
			s.channel.send({ t: "answer", id, error: err.message });
		}
	}

	/** Whether the helper may change what a tab does: control, in this turn, and their role. */
	function helperMay(s, tab, term) {
		if (s.control.holder !== "helper" || term !== s.control.term) {
			return `${s.user || "The Cato's user"} has control: ask for it first.`;
		}
		if (s.grant.levels[tab] !== "write") {
			return `Your role (${s.grant.name}) does not let you do that.`;
		}
		return "";
	}

	/** The helper's page asks for the TV buttons kept on the Cato; changed first, if next says how. */
	async function hostTvButtons(s, { id, next, tv, term }) {
		const change = Boolean(next);
		const answer = (error) => {
			if (change) {
				did(s, "Changed the TV buttons.", `not done: ${error}`);
			}
			s.channel.send({ t: "answer", id, error });
		};
		// Asked again right before the change: control may have moved meanwhile.
		const may = () => (session !== s ? "The helper session has ended." : change ? helperMay(s, "tv", term)
			: ["read", "write"].includes(s.grant.levels.tv) ? "" : `Your role (${s.grant.name}) does not show you that.`);

		if (may()) {
			answer(may());
			return;
		}
		s.tvAsked = true; // the answer says how they are: no need to say that they changed
		try {
			const { mark, ...kept } = await deps.tvButtons.forHelper(next, may, tv);

			if (session === s) {
				if (change) {
					did(s, "Changed the TV buttons.");
				}
				s.tvMark = mark;
				sendLarge(s, id, { kept });
			}
		} catch (err) {
			answer(err.message);
		}
		s.tvAsked = false;
		tellTv(s);
	}

	/** Tells the helper's page that the TV buttons are not as it was last told. */
	function tellTv(s) {
		if (session === s && s.tvMark !== undefined && !s.tvAsked && deps.tvButtons.mark() !== s.tvMark) {
			s.tvMark = deps.tvButtons.mark();
			s.channel.send({ t: "tvChanged" });
		}
	}

	async function hostRun(s, { id, command, quiet, timeout, term, fire }) {
		const why = refusal(command, term, s.control, s.user, s.grant);
		const reply = (body) => (JSON.stringify(body).length > PART_CHARS ? sendLarge(s, id, body)
			: s.channel.send({ t: "answer", id, ...body }));
		const clean = typeof command === "string" ? command.trim().replace(/\s+/g, " ") : "";
		const reads = READS.some((pattern) => pattern.test(clean));

		if (why) {
			if (!reads) {
				did(s, clean || "(not a command)", "refused");
			}
			reply({ error: why, refused: true });
			return;
		}
		const link = deps.cato();
		const same = () => deps.cato() === link; // or it was for a Cato, or a connection, that is gone by now

		if (!link) {
			reply({ error: "The Cato is not connected." });
			return;
		}
		if (deps.busy()) {
			reply({ error: "The Cato is busy installing firmware: try again once it is done." });
			return;
		}
		const asking = askingFor(clean);

		if (asking) {
			if (!await askUser(s, `${s.peer} wants to ${asking}.`)) {
				did(s, clean, "you refused");
				reply({ error: `${s.user || "The Cato's user"} did not allow it.`, refused: true });
				return;
			}
			// Control may have moved while the user was deciding.
			const now = refusal(command, term, s.control, s.user, s.grant);

			if (now || session !== s) {
				reply({ error: now || "The helper session has ended.", refused: true });
				return;
			}
		}
		try {
			let lines = [];

			if (fire) {
				await shell.fire(command, { when: same });
			} else {
				const ms = Math.min(Math.max(Number(timeout) || 4000, 1000), RUN_TIMEOUT_MAX_MS);

				// The Cato restarts after that answer: no prompt comes.
				const until = /^factory_reset\b/.test(clean) ? /^Restarting/m : null;

				lines = await shell.run(command, { quiet: Boolean(quiet), timeout: ms, when: same, until });
			}
			if (!reads) {
				did(s, clean, asking ? "you allowed it" : "");
			}
			reply({ lines });
			if (/^factory_reset\b/.test(clean)) {
				// The Cato no longer knows this browser: as when the user resets it.
				deps.afterFactoryReset?.(link);
			}
		} catch (err) {
			if (!reads) {
				did(s, clean, `failed: ${err.message}`);
			}
			reply({ error: err.message, shell: err instanceof ShellError });
		}
	}

	/** The helper starts or stops Tune step 2, 3 or 4 here, on the user's screen. */
	function hostStart(s, { id, step, term }) {
		const reply = (body) => s.channel.send({ t: "answer", id, ...body });

		if (!step) {
			start.stop();
			reply({ ok: true });
			return;
		}
		// Tune opens from the Pointer tab: a helper who may change it may run the steps.
		const why = !START_STEPS.includes(step) ? "There is no such step." : helperMay(s, "pointer", term);

		if (why) {
			reply({ error: why });
			return;
		}
		deps.showStart();
		if (!start.begin(step)) {
			reply({ error: "Tune cannot start it now: another step may be under way." });
			return;
		}
		did(s, `Started Tune step ${START_STEPS.indexOf(step) + 2}.`);
		reply({ ok: true });
	}

	/** The helper asks for the latest firmware: installed here, once the user allows it. */
	async function hostFirmware(s, { id, version, term }) {
		const reply = (body) => s.channel.send({ t: "answer", id, ...body });
		const why = helperMay(s, "device", term);

		if (why) {
			reply({ error: why });
			return;
		}
		if (!await askUser(s, `${s.peer} asks you to install firmware ${version} on your Cato. It takes a few ` +
			"minutes, and your Cato restarts at the end.", "Install", "Not now")) {
			did(s, `Asked to install firmware ${version}.`, "you said not now");
			reply({ error: `${s.user || "The Cato's user"} said not now.` });
			return;
		}
		const cannot = deps.installFirmware(version);

		did(s, `Asked to install firmware ${version}.`, cannot ? `could not: ${cannot}` : "installing");
		reply(cannot ? { error: cannot } : { ok: true });
	}

	/** The helper's turn at "hid peer": this page's own wait until it is over. */
	function hostHold(s, id) {
		if (s.control.taking) {
			s.channel.send({ t: "answer", id, error: `${s.user || "The Cato's user"} is taking control back.` });
			return;
		}
		controls.peerTurn(() => new Promise((resolve) => {
			if (session !== s) {
				resolve();
				return;
			}
			const timer = setTimeout(() => hostRelease(s, id), HOLD_MS);

			s.holds.set(id, { resolve, timer });
			s.channel.send({ t: "answer", id });
		})).catch(() => {});
	}

	function hostRelease(s, id) {
		const hold = s.holds.get(id);

		if (!hold) {
			return;
		}
		clearTimeout(hold.timer);
		s.holds.delete(id);
		hold.resolve();
		if (s.control.taking && !s.holds.size) {
			handBack(s);
		}
	}

	/** Control goes to the user: a new turn, so nothing sent in the helper's is run. */
	function handBack(s) {
		Object.assign(s.control, { holder: "user", term: s.control.term + 1, asking: false, taking: false });
		sendControl();
		changedHands();
	}

	function give() {
		const s = session;

		if (s?.role === "host" && s.control.holder === "user") {
			did(s, `You gave ${s.peer} control.`);
			Object.assign(s.control, { holder: "helper", term: s.control.term + 1, asking: false });
			sendControl();
			changedHands();
		} else if (s?.role === "guest" && s.control.holder === "helper") {
			s.channel.send({ t: "control", op: "give" });
		}
	}

	function keep() {
		const s = session;

		if (s?.role === "host" && s.control.asking) {
			s.control.asking = false;
			sendControl({ kept: true });
			changedHands();
		}
	}

	/** The user takes control back: at once, or once the helper's change under way ends. */
	function take() {
		const s = session;

		if (s?.role !== "host" || s.control.holder !== "helper" || s.control.taking) {
			return;
		}
		did(s, "You took control back.");
		if (s.holds.size) {
			s.control.taking = true;
			sendControl();
			changedHands();
		} else {
			handBack(s);
		}
	}

	// ------------------------------------------------------------- guest ---

	/** The invitation in the page's address, if any: taken out of it, so a reload does not open it again. */
	function invitationInAddress() {
		const match = new RegExp(`(?:^#|&)${LINK_PARAM}=([a-z0-9]+)`, "i").exec(location.hash);

		if (!match) {
			return null;
		}
		history.replaceState(history.state, "", location.pathname + location.search);
		return match[1].toLowerCase();
	}

	function showGuestPart(on) {
		ui.guestPart.hidden = !on;
		ui.hostPart.hidden = on;
		ui.title.textContent = on ? "Help with a Cato" : "Helper";
		showHelping();
	}

	/** Whether this page is a helper's now (index.html's styles): from the invitation's link to the end of it all. */
	function showHelping() {
		document.documentElement.classList.toggle("helping", Boolean(joining || session?.role === "guest" ||
			(ui.page.open && !ui.guestPart.hidden)));
	}

	/** Which of the steps on a helper's page is next, from 0; those before it are done. */
	function guestStep(next) {
		[...ui.guestSteps.children].forEach((step, n) => {
			step.classList.toggle("done", n < next);
			if (n === next) {
				step.setAttribute("aria-current", "step");
			} else {
				step.removeAttribute("aria-current");
			}
		});
	}

	/** It is over for the helper: how, and what they can do now. Nothing else is left on their page. */
	function guestEnd(text) {
		joining = null;
		showGuestPart(true);
		ui.guestText.textContent = text;
		ui.guestAbout.hidden = true;
		ui.signIn.hidden = true;
		ui.join.hidden = true;
		ui.notNow.textContent = "Close";
		guestNote("");
		showPage();
		showHelping();
	}

	/** Why the site won't give, or take, an invitation: for the helper. */
	function whyNot(err) {
		if (err.status === 404) {
			return "This invitation has ended, or part of its link is missing. An invitation works once, for 10 minutes: " +
				"ask the person who sent it for a new one.";
		}
		if (err.status === 409) {
			return "This invitation has been used already, and each works only once. Ask the person who sent it for a " +
				"new one, and tell them if it wasn't you who used it.";
		}
		return err.status ? err.message
			: "MyCato's site can't be reached. Check the internet connection, then open the invitation's link again.";
	}

	async function openInvitation(code) {
		if (session) {
			return;
		}
		dropDiag(true);
		joining = { code, offer: null, opened: true };
		showGuestPart(true);
		ui.guestText.textContent = "Someone has asked you to help with their Cato.";
		ui.guestAbout.hidden = false;
		ui.join.hidden = true;
		ui.notNow.textContent = "Not now";
		guestStep(0);
		guestNote("");
		showPage();
		await lookUp();
	}

	async function lookUp() {
		const mine = joining;

		if (!mine || mine.offer) {
			return;
		}
		const signedIn = await account.fresh().catch(() => account.get());

		ui.signIn.hidden = Boolean(signedIn);
		if (!signedIn) {
			const offered = account.offered();

			ui.signInGithub.hidden = !offered.includes("github");
			ui.signInGoogle.hidden = !offered.includes("google");
			guestStep(0);
			guestNote($("account-note").textContent); // why it didn't work, if they have tried (account.js)
			return;
		}
		guestNote("Reading the invitation…");
		try {
			const found = await post({ action: "look", code: mine.code, token: signedIn.token });

			if (joining !== mine) {
				return;
			}
			Object.assign(mine, found);
			const who = found.user || "Someone";

			ui.guestText.textContent = `${who} has asked you to help with their Cato${found.cato ? `, ${found.cato}` : ""}.`;
			guestStep(1);
			guestNote(`You are signed in as ${found.you}.` +
				(deps.cato() ? " Your own Cato is disconnected from this page meanwhile." : ""));
			ui.join.hidden = false;
			ui.join.focus();
		} catch (err) {
			if (joining !== mine) {
				return;
			}
			if (err.status === 401) {
				account.expired();
				ui.signIn.hidden = false;
				guestNote(err.message);
			} else if (mine.opened) {
				guestEnd(whyNot(err));
			} else {
				guestNote(err.message); // MyCato's diagnostics (diagnostics.join())
			}
		}
	}

	async function join() {
		const mine = joining;

		if (!mine?.offer || session) {
			return;
		}
		ui.join.hidden = true;
		guestNote("Connecting…");
		const signedIn = await account.fresh().catch(() => account.get());
		const pc = new RTCPeerConnection({ iceServers: await iceServers() });
		const channelCame = new Promise((resolve) => {
			pc.addEventListener("datachannel", (event) => resolve(event.channel), { once: true });
		});

		mine.pc = pc;
		try {
			await pc.setRemoteDescription(mine.offer);
			await pc.setLocalDescription(await pc.createAnswer());
			await gathered(pc);
			await post({ action: "answer", code: mine.code, token: signedIn?.token, answer: pc.localDescription.toJSON() });
		} catch (err) {
			pc.close();
			if (joining === mine) {
				joining = null;
				guestNote(err.message);
				if (mine.opened) {
					guestEnd(whyNot(err));
				}
			}
			return;
		}
		guestNote(`Waiting for ${mine.user || "them"} to let you in… Keep this page open.`);

		// Until the channel opens: the site says whether the user declined.
		let state = "waiting";
		let goneAt = 0;
		const dc = await Promise.race([
			channelCame.then((channel) => opened(channel, CONNECT_MS)),
			(async () => {
				while (joining === mine && state !== "declined") {
					await sleep(POLL_MS);
					const result = await post({ action: "status", code: mine.code, token: signedIn?.token }).catch(() => null);

					state = result?.state ?? state;
					if (state === "gone") {
						goneAt ||= Date.now();
						if (Date.now() - goneAt > CONNECT_MS) {
							break;
						}
					}
				}
				return null;
			})(),
		]).catch(() => null);

		if (joining !== mine) {
			pc.close();
			return;
		}
		joining = null;
		if (!dc) {
			const tried = state === "declined" ? "" : await triedWays(pc);

			pc.close();
			const why = state === "declined" ? `${mine.user || "They"} did not let you in.`
				: "Could not connect. One of your networks may block connections between browsers " +
				  "(some workplace and school networks do), or the invitation ended. Try another network, such as a " +
				  `phone's hotspot, with a new invitation. ${tried}`;

			guestNote(why);
			if (mine.opened) {
				guestEnd(why);
			}
			return;
		}
		startGuest(mine, pc, dc);
	}

	function startGuest(mine, pc, dc) {
		const channel = new Channel(pc, dc);
		const s = {
			role: "guest",
			opened: mine.opened, // from an invitation's link: someone is looking at this page
			pc,
			channel,
			peer: mine.user || "The Cato's user",
			cato: mine.cato || "",
			control: { holder: "user", term: 1, asking: false, taking: false },
			pending: new Map(), // id -> { resolve, reject, timer }
			parts: new Map(), // id -> [text]: a large answer's pieces, as they come
			nextId: 1,
			link: null,
			linked: false,
			kept: false,
			hello: false,
			grant: null, // the role the user gave this helper
			progress: "", // a firmware upgrade's, on the user's page
		};

		s.send = (message) => channel.send(message);
		s.request = (message, ms = RUN_SLACK_MS) => {
			const id = s.nextId++;

			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => {
					s.pending.delete(id);
					reject(new Error("No answer from the user's MyCato"));
				}, ms);

				s.pending.set(id, { resolve, reject, timer });
				if (!channel.send({ ...message, id })) {
					clearTimeout(timer);
					s.pending.delete(id);
					reject(new Error("The helper session has ended"));
				}
			});
		};
		session = s;
		channel.onmessage = (message) => onGuestMessage(s, message);
		channel.onclose = (reason) => endSession(reason);
		deps.releaseOwn();
		shell.via = (command, { quiet, timeout, fire } = {}) => guestRun(s, command, { quiet, timeout, fire });
		controls.setPeerGuard((task) => guestHold(s, task));
		controls.setFollowPeer(true);
		start.setRemote?.(s.peer);
		ui.page.close();
		guestNote("");
		startMedia(s);
		changedHands();
	}

	async function guestRun(s, command, { quiet = false, timeout = 4000, fire = false }) {
		// The user may be asked first, and has a minute to answer.
		const asking = askingFor(command) ? APPROVE_MS : 0;
		const answer = await s.request({ t: "run", command, quiet, timeout, fire, term: s.control.term },
			(fire ? 4000 : timeout) + asking + RUN_SLACK_MS);

		if (answer.error) {
			throw answer.shell ? new ShellError(answer.error) : new Error(answer.error);
		}
		return answer.lines || [];
	}

	async function guestHold(s, task) {
		const id = s.nextId; // the request's own id, sent back with the release
		const answer = await s.request({ t: "hold" }, HOLD_MS + RUN_SLACK_MS);

		if (answer.error) {
			throw new Error(answer.error);
		}
		try {
			return await task();
		} finally {
			s.send({ t: "release", id });
		}
	}

	/** Asks the user's page to start Tune step 2, 3 or 4 (or, null, to stop it). */
	async function guestStart(s, step) {
		try {
			const answer = await s.request({ t: "start", step, term: s.control.term });

			if (answer.error && step) {
				const message = $(`start-${step}-message`);

				if (message) {
					message.textContent = answer.error;
				}
			}
		} catch (err) {
			deps.note(err.message);
		}
	}

	/** Asks the user's page to install the latest firmware: "" once it has begun, or why not. */
	async function askFirmware(s, version) {
		try {
			const answer = await s.request({ t: "firmware", version, term: s.control.term }, APPROVE_MS + RUN_SLACK_MS);

			return answer.error || "";
		} catch (err) {
			return err.message;
		}
	}

	function attach(s, name, status) {
		s.link?.gone("gone");
		s.link = new RemoteLink(s, name || s.cato || "Cato", status);
		s.linked = true;
		deps.adopt(s.link);
	}

	function detach(s) {
		s.linked = false;
		const link = s.link;

		s.link = null;
		link?.gone("gone");
	}

	function onGuestMessage(s, message) {
		switch (message.t) {
		case "part":
			if (s.pending.has(message.id) && typeof message.text === "string") {
				s.parts.set(message.id, [...s.parts.get(message.id) ?? [], message.text]);
			}
			break;
		case "answer": {
			const pending = s.pending.get(message.id);
			const parts = s.parts.get(message.id) ?? [];

			s.parts.delete(message.id);
			if (pending) {
				clearTimeout(pending.timer);
				s.pending.delete(message.id);
				if (message.parts === undefined) {
					pending.resolve(message);
				} else if (parts.length !== message.parts) {
					pending.reject(new Error("Part of the answer was lost"));
				} else {
					try {
						pending.resolve({ ...JSON.parse(parts.join("")), id: message.id });
					} catch {
						pending.reject(new Error("The answer could not be read"));
					}
				}
			}
			break;
		}
		case "hello":
			s.hello = true;
			s.peer = message.user || s.peer;
			s.cato = message.cato || s.cato;
			Object.assign(s.control, message.control || {});
			s.grant = message.grant || null;
			start.setRemote?.(s.peer);
			if (message.linked) {
				attach(s, message.cato, message.status);
			}
			deps.note(`helping ${s.peer} with ${s.cato || "their Cato"}`);
			changedHands();
			break;
		case "link":
			if (message.up) {
				s.cato = message.cato || s.cato;
				attach(s, message.cato, message.status);
			} else {
				detach(s);
			}
			showBar();
			break;
		case "control": {
			s.control = {
				holder: message.holder === "helper" ? "helper" : "user",
				term: Number(message.term) || s.control.term,
				asking: Boolean(message.asking),
				taking: Boolean(message.taking),
			};
			s.kept = Boolean(message.kept);
			changedHands();
			break;
		}
		case "changed":
			s.link?.onchanged?.(Number(message.mask) || 0);
			break;
		case "tvChanged":
			// Not asked for yet, they are once the TV tab shows.
			if (s.link && deps.tvButtons.can()) {
				deps.tvButtons.sync(s.link);
			}
			break;
		case "status":
			if (Array.isArray(message.status)) {
				s.link?.onStatus(message.status);
			}
			break;
		case "o":
			if (Array.isArray(message.b)) {
				s.link?.orientation.push(view(message.b));
			}
			break;
		case "console":
			if (typeof message.text === "string") {
				deps.consoleWrite(message.text);
			}
			break;
		case "grant":
			s.grant = message.grant || null;
			changedHands();
			break;
		case "startView":
			for (const [id, [text, className, hidden]] of Object.entries(message.parts || {})) {
				const element = /^start-(fit|screen|pointer)-(step|count|message|done)$/.test(id) ? $(id) : null;

				if (element) {
					element.textContent = text;
					element.className = className;
					element.hidden = Boolean(hidden);
				}
			}
			start.setRemoteRunning?.(message.running);
			break;
		case "progress":
			s.progress = message.active ? `Installing firmware on ${s.peer}'s Cato: ${message.text}` : "";
			showBar();
			break;
		default:
			onMediaMessage(s, message);
			break;
		}
	}

	// ------------------------------------------- microphone, camera, screen ---

	const MEDIA_KINDS = ["mic", "camera", "screen"];
	let mediaBig = false;

	/** Media on the session's connection: negotiated again over the data channel when tracks come. */
	function startMedia(s) {
		const m = {
			local: { mic: null, camera: null, screen: null }, // this side's tracks on
			senders: {},
			streams: { mic: new MediaStream(), camera: new MediaStream(), screen: new MediaStream() },
			remote: { on: {}, ids: {} }, // what the other side says it has on, and its streams' ids
			remoteStreams: new Map(), // id -> MediaStream
			self: null, // this side's camera, for its own view
			makingOffer: false,
			ignoreOffer: false,
			polite: s.role === "guest",
		};

		s.media = m;
		s.pc.addEventListener("negotiationneeded", async () => {
			try {
				m.makingOffer = true;
				await s.pc.setLocalDescription();
				s.channel.send({ t: "sdp", description: s.pc.localDescription.toJSON() });
			} catch (err) {
				console.warn("helper: offering media", err);
			} finally {
				m.makingOffer = false;
			}
		});
		s.pc.addEventListener("icecandidate", (event) => {
			if (event.candidate && session === s) {
				s.channel.send({ t: "candidate", candidate: event.candidate.toJSON() });
			}
		});
		s.pc.addEventListener("track", (event) => {
			const [stream] = event.streams;

			if (stream) {
				m.remoteStreams.set(stream.id, stream);
				event.track.addEventListener("unmute", () => renderMedia(s));
				event.track.addEventListener("mute", () => renderMedia(s));
				renderMedia(s);
			}
		});
	}

	async function onMediaMessage(s, message) {
		const m = s.media;

		if (!m || session !== s) {
			return;
		}
		try {
			if (message.t === "sdp" && message.description) {
				const description = message.description;
				const collision = description.type === "offer" &&
					(m.makingOffer || s.pc.signalingState !== "stable");

				m.ignoreOffer = !m.polite && collision;
				if (m.ignoreOffer) {
					return;
				}
				await s.pc.setRemoteDescription(description);
				if (description.type === "offer") {
					await s.pc.setLocalDescription();
					s.channel.send({ t: "sdp", description: s.pc.localDescription.toJSON() });
				}
			} else if (message.t === "candidate" && message.candidate) {
				try {
					await s.pc.addIceCandidate(message.candidate);
				} catch (err) {
					if (!m.ignoreOffer) {
						throw err;
					}
				}
			} else if (message.t === "media") {
				m.remote = { on: message.on || {}, ids: message.ids || {} };
				renderMedia(s);
			}
		} catch (err) {
			console.warn("helper: media", err);
		}
	}

	/** Turns this side's microphone, camera or (the user's) screen on or off. */
	async function toggleMedia(kind) {
		const s = session;
		const m = s?.media;

		if (!m) {
			return;
		}
		const on = m.local[kind];

		if (on) {
			m.local[kind] = null;
			on.stop();
			await m.senders[kind]?.replaceTrack(null).catch(() => {});
		} else {
			let stream;

			try {
				stream = kind === "screen"
					? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10 } }, audio: false })
					: await navigator.mediaDevices.getUserMedia(kind === "mic"
						? { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }
						: { video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 15 } } });
			} catch (err) {
				const what = { mic: "the microphone", camera: "the camera", screen: "the screen" }[kind];

				deps.note(err.name === "NotAllowedError" ? `${what} was not allowed`
					: err.name === "NotReadableError" ? `${what} is in use by something else`
					: `could not use ${what}: ${err.message}`);
				return;
			}
			const [track] = stream.getTracks();

			if (session !== s || !track) {
				stream.getTracks().forEach((t) => t.stop());
				return;
			}
			m.local[kind] = track;
			// The browser's own "Stop sharing", or the camera unplugged.
			track.addEventListener("ended", () => {
				if (m.local[kind] === track) {
					toggleMedia(kind);
				}
			});
			if (m.senders[kind]) {
				await m.senders[kind].replaceTrack(track);
			} else {
				m.senders[kind] = s.pc.addTrack(track, m.streams[kind]);
			}
		}
		m.self = m.local.camera ? new MediaStream([m.local.camera]) : null;
		s.channel.send({
			t: "media",
			on: Object.fromEntries(MEDIA_KINDS.map((k) => [k, Boolean(m.local[k])])),
			ids: Object.fromEntries(MEDIA_KINDS.map((k) => [k, m.streams[k].id])),
		});
		renderMedia(s);
	}

	function showVideo(element, stream) {
		if (element.srcObject !== stream) {
			element.srcObject = stream;
		}
		element.hidden = !stream;
		if (stream) {
			element.play().catch(() => {});
		}
	}

	function renderMedia(s) {
		const m = s?.media;

		if (!m || session !== s) {
			showVideo(ui.videoMain, null);
			showVideo(ui.videoSmall, null);
			showVideo(ui.videoSelf, null);
			ui.audio.srcObject = null;
			ui.media.hidden = true;
			return;
		}
		const theirs = (kind) => (m.remote.on[kind] ? m.remoteStreams.get(m.remote.ids[kind]) ?? null : null);
		const screen = theirs("screen");
		const camera = theirs("camera");
		const mic = theirs("mic");

		showVideo(ui.videoMain, screen || camera);
		showVideo(ui.videoSmall, screen && camera ? camera : null);
		showVideo(ui.videoSelf, m.self);
		if (ui.audio.srcObject !== mic) {
			ui.audio.srcObject = mic;
		}
		if (mic) {
			ui.audio.play().catch(() => {});
		}
		ui.media.hidden = !screen && !camera && !m.self;
		ui.media.classList.toggle("big", mediaBig);
		ui.mediaLabel.textContent = screen ? `${s.peer}'s screen` : camera ? s.peer : `${s.peer}'s camera is off`;
		showMediaButtons(s);
	}

	function showMediaButtons(s) {
		const m = s?.media;
		const label = { mic: ["Microphone", "Mute"], camera: ["Camera", "Camera off"], screen: ["Share screen", "Stop sharing"] };

		for (const kind of MEDIA_KINDS) {
			const button = ui[`bar${kind === "mic" ? "Mic" : kind === "camera" ? "Camera" : "Screen"}`];
			const on = Boolean(m?.local[kind]);

			button.textContent = label[kind][on ? 1 : 0];
			button.setAttribute("aria-pressed", String(on));
		}
		const heard = m?.remote.on.mic;

		ui.barMic.title = heard ? `${s.peer}'s microphone is on` : "";
	}

	function stopMedia(s) {
		const m = s.media;

		if (!m) {
			return;
		}
		for (const kind of MEDIA_KINDS) {
			m.local[kind]?.stop();
			m.local[kind] = null;
		}
		s.media = null;
		renderMedia(null);
	}

	function ask() {
		const s = session;

		if (s?.role === "guest" && s.control.holder === "user" && !s.control.asking) {
			s.control.asking = true;
			s.kept = false;
			s.send({ t: "control", op: "ask" });
			showBar();
		}
	}

	// ---------------------------------------------------------- the end ---

	function endSession(reason) {
		const s = session;

		if (!s) {
			return;
		}
		session = null;
		s.channel.end(reason);
		controls.setFollowPeer(false);
		stopMedia(s);
		if (s.role === "host") {
			for (const observer of s.observers) {
				observer.disconnect();
			}
			for (const approval of [s.approval, ...s.approvals].filter(Boolean)) {
				clearTimeout(approval.timer);
				approval.resolve(false);
			}
			s.approval = null;
			s.approvals = [];
			alertTitle("");
			did(s, reason === "left" ? `${s.peer} left.` : reason === "gone" ? "The connection was lost." : "You ended the session.");
			for (const hold of s.holds.values()) {
				clearTimeout(hold.timer);
				hold.resolve();
			}
			s.holds.clear();
			s.unwatch?.();
			if (s.streaming) {
				s.watched?.orientation.hold("helper", false).catch(() => {});
			}
			deps.note(reason === "left" ? `${s.peer} left the helper session`
				: reason === "gone" ? `the helper session with ${s.peer} was lost`
				: "helper session ended");
			hostNote(reason === "gone" ? `The connection to ${s.peer} was lost.` : "");
		} else {
			shell.via = null;
			controls.setPeerGuard(null);
			start.setRemote?.(null);
			for (const pending of s.pending.values()) {
				clearTimeout(pending.timer);
				pending.reject(new Error("The helper session has ended"));
			}
			s.pending.clear();
			detach(s);
			deps.note(reason === "left" ? `${s.peer} ended the helper session`
				: reason === "gone" ? "the helper session was lost" : "you left the helper session");
			guestNote("");
			if (s.opened) {
				guestEnd(reason === "left" ? `${s.peer} has ended the session. Thank you for helping! You can close this page now.`
					: reason === "gone" ? `The connection was lost. To go on, ask ${s.peer} for a new invitation.`
					: "You have left the session. Thank you for helping! You can close this page now.");
			}
		}
		showHostButtons();
		changedHands();
		showSession();
		setTimeout(diagTick, 0); // the diagnostics invitation out again, if wanted
	}

	function end() {
		endSession("ended");
	}

	// ------------------------------------------- diagnostics: the user's page ---

	const diagUi = { setting: $("setting-diagnose"), note: $("setting-diagnose-note") };

	function diagNote(text) {
		if (diagUi.note) {
			diagUi.note.textContent = text;
		}
	}

	function diagOn() {
		try {
			return localStorage.getItem(DIAG_SETTING) === "on";
		} catch {
			return false;
		}
	}

	/** Whether this page should have its diagnostics invitation out now. */
	function diagWanted() {
		return document.body.classList.contains("developer") && diagOn() && Boolean(deps.cato()) &&
			!session && !invitation && !joining && navigator.onLine !== false;
	}

	let diagMaking = false;
	let diagPolling = false;

	/** Puts the diagnostics invitation out, makes it again before it ends, or takes it back. */
	async function diagTick() {
		// Turning the setting or Developer mode off sends the diagnostics away too.
		if (session?.diag && !(document.body.classList.contains("developer") && diagOn())) {
			endSession("ended");
			return;
		}
		if (diagMaking) {
			return;
		}
		if (!diagWanted()) {
			if (diag) {
				dropDiag(true);
				diagNote("");
			}
			return;
		}
		if (diag?.expires && !diag.answer && diag.expires - Date.now() < DIAG_RENEW_MS) {
			dropDiag(true);
		}
		if (!diag) {
			await diagInvite();
		}
	}

	async function diagInvite() {
		diagMaking = true;
		try {
			const servers = await iceServers();

			if (!diagWanted() || diag) {
				return;
			}
			const pc = new RTCPeerConnection({ iceServers: servers });
			const dc = pc.createDataChannel("mycato", { ordered: true });
			const mine = { pc, dc, code: null, secret: null, expires: 0, poller: null, answer: null, helper: null };

			diag = mine;
			try {
				await pc.setLocalDescription(await pc.createOffer());
				await gathered(pc);
				const names = await deps.startNames().catch(() => ({}));
				const made = await post({
					action: "invite",
					diag: true,
					offer: pc.localDescription.toJSON(),
					cato: deps.cato()?.name || "",
					user: names?.user || "",
				});

				if (diag !== mine) {
					post({ action: "cancel", code: made.code, secret: made.secret }).catch(() => {});
					return;
				}
				Object.assign(mine, made);
				mine.poller = setInterval(() => diagPoll(mine), DIAG_POLL_MS);
				diagNote("Ready: MyCato's diagnostics can join while your Cato is connected.");
			} catch (err) {
				if (diag === mine) {
					dropDiag(false);
					diagNote(`Not ready: ${err.message} Trying again shortly.`);
				}
			}
		} finally {
			diagMaking = false;
		}
	}

	/** Takes the diagnostics invitation back: from the site too, with cancel. */
	function dropDiag(cancel, { keepalive = false } = {}) {
		const mine = diag;

		diag = null;
		if (!mine) {
			return;
		}
		clearInterval(mine.poller);
		if (!session || session.pc !== mine.pc) {
			mine.pc.close();
		}
		if (cancel && mine.code) {
			post({ action: "cancel", code: mine.code, secret: mine.secret }, { keepalive }).catch(() => {});
		}
	}

	async function diagPoll(mine) {
		if (diagPolling || diag !== mine || mine.answer) {
			return;
		}
		diagPolling = true;
		try {
			const result = await post({ action: "wait", code: mine.code, secret: mine.secret });

			if (diag !== mine || !result.answer) {
				return;
			}
			clearInterval(mine.poller);
			mine.answer = result.answer;
			mine.helper = result.helper;
			// The site marks a diagnostics account's answer; anything else is turned away.
			if (!result.helper?.diag || !diagWanted()) {
				dropDiag(false);
				post({ action: "decline", code: mine.code, secret: mine.secret }).catch(() => {});
				return;
			}
			await diagAllow(mine);
		} catch (err) {
			if (diag === mine && err.status === 404) {
				dropDiag(false); // made again on the next tick
			}
		} finally {
			diagPolling = false;
		}
	}

	async function diagAllow(mine) {
		try {
			await mine.pc.setRemoteDescription(mine.answer);
			post({ action: "allow", code: mine.code, secret: mine.secret }).catch(() => {});
			await opened(mine.dc, CONNECT_MS);
		} catch {
			if (diag === mine) {
				const tried = await triedWays(mine.pc);

				dropDiag(false);
				diagNote(`MyCato's diagnostics could not connect. ${tried}`);
			}
			return;
		}
		if (diag !== mine || session || invitation || joining) {
			if (diag === mine) {
				dropDiag(false);
			}
			mine.pc.close();
			return;
		}
		diag = null;
		diagNote("MyCato's diagnostics are in: see the bar at the top.");
		startHost(mine, { diagnostics: true });
	}

	// ----------------------------------- diagnostics: the diagnostics' page ---

	function guestSession() {
		if (session?.role !== "guest") {
			throw new Error("Not in a session.");
		}
		return session;
	}

	/** For tools/diagnose, through window.mycatoDiagnostics (app.js): reads only, as any helper's. */
	const diagnostics = {
		/** The Catos whose MyCato waits for the diagnostics: [{ code, cato, user, expires }]. */
		async list() {
			const signedIn = await account.fresh().catch(() => account.get());

			if (!signedIn) {
				throw new Error("Not signed in: run the tool's login first.");
			}
			return (await post({ action: "diagnose", token: signedIn.token })).waiting;
		},
		/** Joins one: once the user's page has said hello, what it said. */
		async join(code) {
			if (session || joining) {
				throw new Error("Already in a session, or joining one.");
			}
			joining = { code: String(code).toLowerCase(), offer: null };
			await lookUp();
			if (!joining?.offer) {
				const why = ui.guestNote.textContent;

				joining = null;
				throw new Error(why || "Could not read the invitation.");
			}
			await join();
			const s = session;

			if (s?.role !== "guest") {
				throw new Error(ui.guestNote.textContent || "Could not connect.");
			}
			for (let waited = 0; !s.hello && session === s && waited < 10000; waited += 200) {
				await sleep(200);
			}
			return diagnostics.state();
		},
		/** One command on the user's Cato, through their page: its lines. Refused unless it reads. */
		run: (command, timeout = 4000) => guestRun(guestSession(), command, { timeout }),
		/** What a report holds: { config, setup, consoleText }. */
		async collect() {
			const answer = await guestSession().request({ t: "diag" }, DIAG_COLLECT_MS);

			if (answer.error) {
				throw new Error(answer.error);
			}
			return answer.facts;
		},
		state() {
			const s = session;

			return s?.role === "guest"
				? { user: s.peer, cato: s.cato, linked: s.linked, hello: s.hello, control: { ...s.control } }
				: null;
		},
		end() {
			if (session) {
				endSession("ended");
			}
		},
	};

	/** <page>#diagnostics-sign-in: the tool's one sign-in, in a window of its own. */
	function diagSignIn() {
		history.replaceState(history.state, "", location.pathname + location.search);
		showGuestPart(true);
		ui.guestAbout.hidden = true;
		ui.join.hidden = true;
		ui.notNow.hidden = true;
		ui.guestText.textContent = "MyCato's diagnostics: sign in with the account they use. This window " +
			"keeps the sign-in for tools/diagnose.";
		const show = () => {
			const signedIn = account.get();
			const offered = account.offered();

			ui.signIn.hidden = Boolean(signedIn);
			ui.signInGithub.hidden = !offered.includes("github");
			ui.signInGoogle.hidden = !offered.includes("google");
			guestNote(signedIn ? `Signed in as ${signedIn.name}. You can close this window.` : "");
		};

		account.onChange(show);
		show();
		showPage();
	}

	// --------------------------------------------------------------- wiring ---

	ui.invite.addEventListener("click", invite);
	ui.copy.addEventListener("click", () => copy(ui.message.value,
		"Copied. Now paste it into an email or a message to your helper."));
	ui.copyLink.addEventListener("click", () => copy(invitation.link,
		"Only the link is copied. It does not say what it is for: tell your helper yourself."));
	ui.share.hidden = !navigator.share || navigator.canShare?.({ text: "MyCato" }) === false;
	ui.share.addEventListener("click", share);
	ui.cancel.addEventListener("click", cancelInvitation);
	ui.allow.addEventListener("click", allow);
	ui.decline.addEventListener("click", decline);
	ui.join.addEventListener("click", join);
	ui.notNow.addEventListener("click", () => {
		joining = null;
		ui.page.close();
	});
	for (const [button, provider] of [[ui.signInGithub, "github"], [ui.signInGoogle, "google"]]) {
		button.addEventListener("click", () => {
			account.signIn(provider);
			guestNote($("account-note").textContent); // a blocked window, say (account.js)
		});
	}
	account.onChange(() => {
		if (joining && !joining.offer) {
			lookUp();
		}
	});
	ui.barGive.addEventListener("click", give);
	ui.barKeep.addEventListener("click", keep);
	ui.barTake.addEventListener("click", take);
	ui.barAsk.addEventListener("click", ask);
	ui.barEnd.addEventListener("click", end);
	ui.barAllow.addEventListener("click", () => session?.role === "host" && answerApproval(session, true));
	ui.barRefuse.addEventListener("click", () => session?.role === "host" && answerApproval(session, false));
	ui.barMic.addEventListener("click", () => toggleMedia("mic"));
	ui.barCamera.addEventListener("click", () => toggleMedia("camera"));
	ui.barScreen.addEventListener("click", () => toggleMedia("screen"));
	ui.barActivity.addEventListener("click", () => {
		showGuestPart(false);
		showHostButtons();
		showSession();
		showPage();
	});
	ui.roleNow.addEventListener("change", () => {
		if (session?.role === "host" && ui.roleNow.value !== session.roleId) {
			setRole(session, ui.roleNow.value);
		}
	});
	ui.mediaSize.addEventListener("click", () => {
		mediaBig = !mediaBig;
		ui.mediaSize.textContent = mediaBig ? "Smaller" : "Bigger";
		renderMedia(session);
	});
	// Closing the page leaves the invitation as it is; opening it again shows it.
	ui.page.addEventListener("close", () => {
		if (joining && !joining.pc) {
			joining = null;
		}
		showHelping();
	});
	// The menu's Helper item opens the page (menu.js): as the user's, unless an invitation is open.
	document.querySelector('#menu [data-page="helper"]')?.addEventListener("click", () => {
		if (!joining) {
			showGuestPart(false);
		}
		showHostButtons();
		showSession();
	});
	setInterval(showExpiry, 1000);
	// A page out of view has its timers slowed: on coming back, asked at once.
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden && invitation?.poller) {
			poll(invitation);
		}
	});
	window.addEventListener("pagehide", () => {
		if (session) {
			end();
		}
		dropDiag(true, { keepalive: true });
	});

	if (diagUi.setting) {
		diagUi.setting.checked = diagOn();
		diagUi.setting.addEventListener("change", () => {
			try {
				if (diagUi.setting.checked) {
					localStorage.setItem(DIAG_SETTING, "on");
				} else {
					localStorage.removeItem(DIAG_SETTING);
				}
			} catch {
				// storage closed to this page: on until it reloads
			}
			diagTick();
		});
	}
	window.addEventListener("developer-mode", () => diagTick());
	setInterval(diagTick, DIAG_TICK_MS);

	if (location.hash === `#${DIAG_SIGN_IN}`) {
		diagSignIn();
	}
	const opening = invitationInAddress();

	if (opening) {
		openInvitation(opening);
	}
	window.addEventListener("hashchange", () => {
		const code = invitationInAddress();

		if (code) {
			openInvitation(code);
		}
	});

	return {
		/** The user's Cato connected, went, or changed (app.js linksChanged). */
		linkChanged() {
			const s = session;

			diagTick();
			if (s?.role !== "host") {
				return;
			}
			const cc = deps.cato();
			const linked = Boolean(cc);

			if (s.watched !== cc) {
				watchCato();
			}
			if (linked !== s.linked || (cc && s.sentLink !== cc)) {
				s.linked = linked;
				s.sentLink = cc;
				s.channel.send({ t: "link", up: linked, cato: cc?.name || "", status: cc?.status ?? null });
				showBar();
			}
		},
		/** The Cato says what changed (a mask of links.CHANGED). */
		changed(mask) {
			if (session?.role === "host") {
				session.channel.send({ t: "changed", mask });
			}
		},
		/** The TV's brand or app buttons are not what this page showed before. */
		tvChanged() {
			if (session?.role === "host") {
				tellTv(session);
			}
		},
		/** What the user's console shows, for the helper's. */
		consoleOut(data) {
			const s = session;

			if (s?.role === "host") {
				const text = typeof data === "string" ? data : s.decoder.decode(data, { stream: true });

				if (text) {
					s.channel.send({ t: "console", text });
				}
			}
		},
		/** In a helper's page: asks the user's page to install firmware version; "" once begun, or why not. */
		askFirmware(version) {
			return session?.role === "guest" ? askFirmware(session, version) : Promise.resolve("Not in a helper session.");
		},
		/** In a helper's page: the Cato's user's name. */
		get peer() {
			return session?.peer ?? "";
		},
		/** Whether this page is a helper's, in a session. */
		get guest() {
			return session?.role === "guest";
		},
		/** Whether this page is the user's, with a helper in. */
		get hosting() {
			return session?.role === "host";
		},
		/** For tools/diagnose (window.mycatoDiagnostics): a diagnostics account's page. */
		diagnostics,
	};
}
