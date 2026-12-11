// SPDX-License-Identifier: MIT
//
// Helper sessions: someone elsewhere (the helper) uses this Cato through the
// user's MyCato, browser to browser.
//
// The user's page (the host) invites: it makes its half of a WebRTC
// connection and leaves it with the site (/api/helper, netlify/lib/helper.mjs),
// which gives a link that works once, for 10 minutes. The helper opens it,
// signs in, and leaves the other half with their name, which the site takes
// from their sign-in; the user sees it and lets them in, or not. From then on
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
//   - some commands only the user may run (USER_ONLY), from their own page;
//   - the side without control has its tabs read-only (roles.js).
//
// "hid peer" chooses, for everyone, the device the hid commands are about. A
// helper's page holds the user's page's turn at it for each of its own
// (controls.js peerGuard), at most HOLD_MS, and both follow the device the
// Cato has chosen. Taking control back waits for a held turn to end.
//
// Not carried: MCUmgr (upgrades, files) and the microphone, whose tabs a
// helper's page leaves out, and typing in the console.

import { ShellError } from "./shell.js";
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

// Commands that change nothing on the Cato: a helper may run them without control.
const READS = [
	/^version$/, /^name$/, /^bonds$/, /^bonds broken$/, /^hid$/, /^control keys$/, /^blink$/,
	/^imu$/, /^imu read$/, /^imu reg read \S+$/, /^tap$/, /^tap panel$/, /^tap watch \d+$/,
	/^gesture$/, /^gesture watch \d+$/, /^mic$/, /^tv$/, /^start$/, /^crash$/,
	/^link (stats|info|buffers)$/,
];
// Commands only the user may run, from their own page, whoever has control.
const USER_ONLY = [
	/^factory_reset\b/, /^bootloader\b/, /^reboot\b/, /^bonds remove\b/, /^control keys remove\b/,
	/^files\b/, /^imu reg write\b/, /^crash clear\b/, /^sleep (off|nap)\b/, /^mic\s/,
];
// Tabs a helper's page leaves out: what goes over MCUmgr or the microphone,
// which a session does not carry, and roles, which are the user's.
const HELPER_HIDES = ["files", "mic", "firmware", "roles"];

const $ = (id) => document.getElementById(id);

async function post(body) {
	const response = await fetch(API, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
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

/**
 * Why a helper's command may not run, or "": command as sent, in the turn of
 * control term; control is the user's page's { holder, term }; user, the
 * Cato's user's name.
 */
export function refusal(command, term, control, user = "") {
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
 *   updated()              the session started, ended or changed hands: app.js updates its controls
 */
export function initHelper(deps) {
	const { shell, account, controls, roles, start } = deps;
	const ui = {
		page: $("page-helper"),
		hostPart: $("helper-host"),
		invite: $("helper-invite"),
		inviteBox: $("helper-invite-box"),
		link: $("helper-link"),
		copy: $("helper-copy"),
		expires: $("helper-expires"),
		cancel: $("helper-cancel"),
		askBox: $("helper-let-in"),
		askText: $("helper-let-in-text"),
		allow: $("helper-allow"),
		decline: $("helper-decline"),
		hostNote: $("helper-host-note"),
		guestPart: $("helper-guest"),
		guestText: $("helper-guest-text"),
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
	};

	// The user's page: an invitation out ({ pc, dc, code, secret, expires,
	// poller, answer, helper }), then the session.
	let invitation = null;
	// The session, on either side: { role: "host" | "guest", channel, peer
	// (the other side's name), control: { holder, term, asking, taking } }.
	let session = null;
	// A helper's page: the invitation opened ({ code, offer, cato, user }).
	let joining = null;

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
		});
	}

	function showBar() {
		const s = session;

		ui.bar.hidden = !s;
		for (const button of [ui.barGive, ui.barTake, ui.barAsk, ui.barKeep]) {
			button.hidden = true;
		}
		if (!s) {
			return;
		}
		const { holder, asking, taking } = s.control;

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
				ui.barText.textContent = `Helping with ${whose}. ${s.peer} has control: the tabs are read-only.` +
					(s.kept ? ` ${s.peer} kept control.` : "");
				ui.barAsk.hidden = false;
			}
			if (!s.linked) {
				ui.barText.textContent += ` The Cato is not connected to ${s.peer}'s MyCato right now.`;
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

			ui.link.value = `${base}#${LINK_PARAM}=${made.code}`;
			ui.inviteBox.hidden = false;
			hostNote("Send this link to your helper, by message or email. It works once." +
				(account.get() ? "" : " Signing in first (Settings › Account) lets the session go through " +
					"MyCato's relay where a direct connection is blocked."));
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

		ui.expires.textContent = `Ends in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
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

			ui.askText.textContent = `Let ${who} in? They will see your Cato's settings and can change ` +
				"them when you give them control. You can take control back, or end the session, at any time.";
			ui.askBox.hidden = false;
			ui.inviteBox.hidden = true;
			hostNote("");
			showPage();
			ui.allow.focus();
			alertTitle(`${result.helper.name} is waiting`);
		} catch (err) {
			if (invitation === mine && err.status === 404) {
				dropInvitation();
				hostNote("The invitation ended without anyone answering. Make a new one to try again.");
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
	}

	async function cancelInvitation() {
		const mine = invitation;

		if (!mine) {
			return;
		}
		dropInvitation();
		hostNote("Invitation cancelled.");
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

	function startHost(mine) {
		const channel = new Channel(mine.pc, mine.dc);

		session = {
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
		};
		channel.onmessage = onHostMessage;
		channel.onclose = (reason) => endSession(reason);
		controls.setFollowPeer(true);
		ui.page.close();
		hostNote("");
		showHostButtons();
		deps.note(`${session.peer} joined: a helper session`);
		watchCato();
		sendHello();
		changedHands();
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
				sendControl();
				changedHands();
			} else if (message.op === "give" && s.control.holder === "helper") {
				handBack(s);
			}
			break;
		default:
			break;
		}
	}

	async function hostRun(s, { id, command, quiet, timeout, term, fire }) {
		const why = refusal(command, term, s.control, s.user);
		const reply = (body) => s.channel.send({ t: "answer", id, ...body });

		if (why) {
			reply({ error: why, refused: true });
			return;
		}
		if (!deps.cato()) {
			reply({ error: "The Cato is not connected." });
			return;
		}
		try {
			if (fire) {
				await shell.fire(command);
				reply({ lines: [] });
			} else {
				const ms = Math.min(Math.max(Number(timeout) || 4000, 1000), RUN_TIMEOUT_MAX_MS);

				reply({ lines: await shell.run(command, { quiet: Boolean(quiet), timeout: ms }) });
			}
		} catch (err) {
			reply({ error: err.message, shell: err instanceof ShellError });
		}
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
		history.replaceState(null, "", location.pathname + location.search);
		return match[1].toLowerCase();
	}

	function showGuestPart(on) {
		ui.guestPart.hidden = !on;
		ui.hostPart.hidden = on;
	}

	async function openInvitation(code) {
		if (session) {
			return;
		}
		joining = { code, offer: null };
		showGuestPart(true);
		ui.guestText.textContent = "Someone has asked you to help with their Cato.";
		ui.join.hidden = true;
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
			guestNote("Sign in first, with Google or GitHub: the Cato's user sees your name and email " +
				"address before letting you in.");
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
			guestNote(`You are signed in as ${found.you}. ${who} sees your name and email address, and ` +
				"decides whether to let you in. You see their Cato's settings, and can change them when they " +
				"give you control." + (deps.cato() ? " Your own Cato is disconnected from this page meanwhile." : ""));
			ui.join.hidden = false;
			ui.join.focus();
		} catch (err) {
			if (err.status === 401) {
				account.expired();
				ui.signIn.hidden = false;
			}
			guestNote(err.message);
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
			}
			return;
		}
		guestNote(`Waiting for ${mine.user || "them"} to let you in…`);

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
			guestNote(state === "declined" ? `${mine.user || "They"} did not let you in.`
				: "Could not connect. One of your networks may block connections between browsers " +
				  `(some workplace and school networks do), or the invitation ended. ${tried}`);
			return;
		}
		startGuest(mine, pc, dc);
	}

	function startGuest(mine, pc, dc) {
		const channel = new Channel(pc, dc);
		const s = {
			role: "guest",
			pc,
			channel,
			peer: mine.user || "The Cato's user",
			cato: mine.cato || "",
			control: { holder: "user", term: 1, asking: false, taking: false },
			pending: new Map(), // id -> { resolve, reject, timer }
			nextId: 1,
			link: null,
			linked: false,
			kept: false,
			hello: false,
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
		changedHands();
	}

	async function guestRun(s, command, { quiet = false, timeout = 4000, fire = false }) {
		const answer = await s.request({ t: "run", command, quiet, timeout, fire, term: s.control.term },
			(fire ? 4000 : timeout) + RUN_SLACK_MS);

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
		case "answer": {
			const pending = s.pending.get(message.id);

			if (pending) {
				clearTimeout(pending.timer);
				s.pending.delete(message.id);
				pending.resolve(message);
			}
			break;
		}
		case "hello":
			s.hello = true;
			s.peer = message.user || s.peer;
			s.cato = message.cato || s.cato;
			Object.assign(s.control, message.control || {});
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
		default:
			break;
		}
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
		if (s.role === "host") {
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
		}
		showHostButtons();
		changedHands();
	}

	function end() {
		endSession("ended");
	}

	// --------------------------------------------------------------- wiring ---

	ui.invite.addEventListener("click", invite);
	ui.copy.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(ui.link.value);
			hostNote("Link copied. Paste it into a message or email to your helper.");
		} catch {
			ui.link.select();
			hostNote("Copy the link above (it is selected), and send it to your helper.");
		}
	});
	ui.link.addEventListener("focus", () => ui.link.select());
	ui.cancel.addEventListener("click", cancelInvitation);
	ui.allow.addEventListener("click", allow);
	ui.decline.addEventListener("click", decline);
	ui.join.addEventListener("click", join);
	ui.notNow.addEventListener("click", () => {
		joining = null;
		ui.page.close();
	});
	ui.signInGithub.addEventListener("click", () => account.signIn("github"));
	ui.signInGoogle.addEventListener("click", () => account.signIn("google"));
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
	// Closing the page leaves the invitation as it is; opening it again shows it.
	ui.page.addEventListener("close", () => {
		if (joining && !joining.pc) {
			joining = null;
		}
	});
	// The menu's Helper item opens the page (menu.js): as the user's, unless an invitation is open.
	document.querySelector('#menu [data-page="helper"]')?.addEventListener("click", () => {
		if (!joining) {
			showGuestPart(false);
		}
		showHostButtons();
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
	});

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
		/** Whether this page is a helper's, in a session. */
		get guest() {
			return session?.role === "guest";
		},
		/** Whether this page is the user's, with a helper in. */
		get hosting() {
			return session?.role === "host";
		},
	};
}
