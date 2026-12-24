// SPDX-License-Identifier: MIT
//
// Upgrade all connected Catos at once, over Bluetooth (decision 82): beside
// the Upgrade dialog's own upgrade of the Cato shown, which this leaves as it
// is. Each Cato connected (shown, or behind: app.js keeps them connected) gets
// an upgrade of its own, the same steps as the one Upgrade does (app.js,
// upgrade()): the latest firmware sent to its standby slot, marked for a test
// boot, the Cato reset; then, once it is back, a check that it runs the new
// firmware and has confirmed it. The uploads take turns, the Cato shown first:
// the computer has one radio, so uploads side by side are no faster in all,
// and on a Mac four at once lost their links within seconds. What takes the
// time after that, each Cato restarting and installing, overlaps. An upload
// whose link drops is tried once more when the Cato is back, from where it
// got to.
//
// Each upgrade has its own MCUmgr bookkeeping (packets put together, requests
// in flight), listening on its Cato's link beside whatever listened before
// (MyCato's own, on the Cato shown), and takes its sequence numbers from
// MyCato's one counter, so no answer is taken for another's. It installs the
// build Upgrade installs: the latest firmware, or the one chosen in Other
// versions. The latest goes only to a Cato that runs the same build (standard,
// say) at an older version; a chosen build, older or another build, goes to
// every Cato that does not already run that very image, as Upgrade does. Both
// need the flash layout the build was made for. The others are said and left
// alone. While this runs, MyCato's own Upgrade buttons, file
// transfers and switching Catos wait (app.js), so nothing else uses the links
// the same way.

import * as smp from "./smp.js";
import { ShellRunner } from "./shell.js";

const SMP_TIMEOUT_MS = 10000;
const FIRST_UPLOAD_TIMEOUT_MS = 90000; // the first piece may wait for the slot to be erased
const LARGE_WRITE = 244; // packet size for a Cato that does not say
const MAX_DEPTH = 5;
const GONE_MS = 20000; // for the link to go after the reset
const BACK_MS = 300000; // for the Cato to come back, the images swapped
const RETRY_BACK_MS = 60000; // for a link that dropped during the upload to be back
const CLOSED_CHECK_MS = 250; // how often requests in flight look whether their link closed
const LEGACY_SLOT = 0x33000; // firmware before "version" said where it runs from

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const encoder = new TextEncoder();

/** [major, minor, patch] of "0.22.0" or "0.22.0+3", or null. */
function versionOf(text) {
	const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ""));

	return match ? match.slice(1, 4).map(Number) : null;
}

function older(a, b) {
	for (let i = 0; i < 3; i++) {
		if (a[i] !== b[i]) {
			return a[i] < b[i];
		}
	}
	return false;
}

/** What "version" says: { version, build, slot }. */
function parseVersion(lines) {
	const find = (pattern) => lines.map((line) => pattern.exec(line)).find(Boolean);
	const version = find(/^firmware (\d+\.\d+\.\d+)/);
	const build = find(/^build (\S+):/);
	const slot = find(/^image slot at 0x([0-9a-f]+)$/i);

	return {
		version: version ? version[1] : null,
		// Firmware from before the catalog: the standard build.
		build: build ? build[1] : "standard",
		slot: slot ? parseInt(slot[1], 16) : LEGACY_SLOT,
	};
}

/**
 * One Cato's MCUmgr, on whichever link it has now: requests one at a time or
 * several in flight, each answer matched by its sequence number.
 */
class Mcumgr {
	constructor(nextSeq) {
		this.nextSeq = nextSeq;
		this.assembler = new smp.PacketAssembler();
		this.flight = new Map(); // seq → { resolve, reject, timer }, in the order sent
		this.link = null;
		this.before = null; // what listened on the link before
		this.mine = null;
	}

	/** Listens on a link, beside what listened before (MyCato's, on the Cato shown). */
	attach(link) {
		this.detach();
		this.link = link;
		this.before = link.onsmp;
		this.assembler.reset();
		this.mine = (bytes) => {
			this.feed(bytes);
			this.before?.(bytes);
		};
		link.onsmp = this.mine;
	}

	/** Stops listening; what listened before listens again, unless it was replaced meanwhile. */
	detach() {
		if (this.link && this.link.onsmp === this.mine) {
			this.link.onsmp = this.before;
		}
		this.link = null;
		this.drop(new Error("Stopped"));
	}

	feed(bytes) {
		let packet;

		try {
			packet = this.assembler.push(bytes);
		} catch {
			this.assembler.reset();
			return;
		}
		for (; packet; packet = this.assembler.push(new Uint8Array(0))) {
			const flown = this.flight.get(packet.seq);

			if (!flown) {
				continue; // MyCato's own, on the Cato shown
			}
			// Answered in the order asked: those sent before and unanswered were lost.
			for (const [seq, earlier] of this.flight) {
				if (seq === packet.seq) {
					break;
				}
				clearTimeout(earlier.timer);
				this.flight.delete(seq);
				earlier.reject(Object.assign(new Error("No response from the Cato"), { lost: true }));
			}
			clearTimeout(flown.timer);
			this.flight.delete(packet.seq);
			flown.resolve(packet.payload);
		}
	}

	/** While requests are in flight: a link that closes fails them at once, not when they time out. */
	watch() {
		this.watcher ??= setInterval(() => {
			if (!this.flight.size) {
				clearInterval(this.watcher);
				this.watcher = null;
			} else if (this.link?.closed) {
				this.drop(Object.assign(new Error("The link closed"), { closed: true }));
			}
		}, CLOSED_CHECK_MS);
	}

	drop(err) {
		for (const flown of this.flight.values()) {
			clearTimeout(flown.timer);
			flown.reject(err);
		}
		this.flight.clear();
	}

	/** Sends a packet; a promise of its answer, a refusal included. */
	sendRaw(seq, packet, timeout = SMP_TIMEOUT_MS) {
		const link = this.link;
		const answer = new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.flight.delete(seq);
				reject(new Error("No response from the Cato"));
			}, timeout);

			this.flight.set(seq, { resolve, reject, timer });
		});

		answer.catch(() => {});
		this.watch();
		(link ? link.sendSmp(packet) : Promise.reject(new Error("Not connected"))).catch((err) => {
			const flown = this.flight.get(seq);

			if (flown) {
				clearTimeout(flown.timer);
				this.flight.delete(seq);
				flown.reject(err);
			}
		});
		return answer;
	}

	/** A request whose refusal is a failure. */
	async request(op, group, id, payload, timeout) {
		const seq = this.nextSeq();
		const answer = await this.sendRaw(seq, smp.encodePacket(op, group, id, seq, payload), timeout);
		const rc = smp.responseError(answer);

		if (rc) {
			throw new Error(`The Cato refused: ${smp.describeError(rc)}`);
		}
		return answer;
	}
}

/**
 * One Cato's upgrade. say(text, fraction, kind) shows where it is: fraction
 * 0 to 1 while it uploads, kind "ok", "warn" or "error" when it ends.
 */
class CatoUpgrade {
	constructor({ id, name, hooks, firmware, say, turn }) {
		this.turn = turn; // () => a promise of release(): uploads take turns
		this.id = id;
		this.name = name;
		this.hooks = hooks;
		this.firmware = firmware;
		this.say = say;
		this.mcumgr = new Mcumgr(hooks.nextSeq);
		this.sha = null;
		this.step = "starting";
		this.sent = 0; // bytes the Cato has said it has
		this.tuned = null; // { packetSize, depth }
	}

	link() {
		const link = this.hooks.linkOf(this.id);

		if (!link || link.closed) {
			throw new Error("Not connected any more");
		}
		return link;
	}

	/** Packet size and requests at once, as the Cato says (app.js, tuneLink()). */
	async tune() {
		let packetSize = LARGE_WRITE;
		let depth = 1;

		try {
			const params = await this.mcumgr.request(smp.OP_READ, smp.GROUP_OS, smp.OS_PARAMS);

			if (Number.isInteger(params.buf_size) && params.buf_size > LARGE_WRITE) {
				packetSize = params.buf_size - 16;
			}
			if (Number.isInteger(params.buf_count)) {
				depth = Math.max(1, Math.min(MAX_DEPTH, params.buf_count - 1));
			}
		} catch {
			// Not a Cato that says: one frame at a time.
		}
		return { packetSize, depth };
	}

	/** The image to the standby slot, several requests in flight (app.js, uploadImage()). */
	async upload() {
		const image = this.firmware.image;
		this.step = "asking for the link's sizes";
		const { packetSize, depth } = await this.tune();
		const started = performance.now();

		this.tuned = { packetSize, depth };
		this.step = "uploading";
		const flight = [];
		let next = 0;
		let done = 0;
		let stalled = 0;

		this.sha ??= new Uint8Array(await crypto.subtle.digest("SHA-256", image));
		this.say("Preparing its flash…", 0);
		try {
			while (done < image.length) {
				while (flight.length < (done === 0 ? 1 : depth) && next < image.length) {
					const seq = this.hooks.nextSeq();
					const chunk = smp.encodeUploadChunk(image, this.sha, next, seq, packetSize);
					const first = done === 0 && next === 0;
					const answer = this.mcumgr.sendRaw(seq, chunk.packet, first ? FIRST_UPLOAD_TIMEOUT_MS : SMP_TIMEOUT_MS)
						.then((payload) => {
							const rc = smp.responseError(payload);

							if (rc) {
								throw new Error(`The Cato refused: ${smp.describeError(rc)}`);
							}
							return payload;
						});

					answer.catch(() => {});
					flight.push({ end: chunk.next, answer });
					next = chunk.next;
				}
				const { end, answer } = flight.shift();
				let { off } = await answer;

				if (typeof off !== "number") {
					throw new Error("The Cato sent an unexpected upload answer");
				}
				if (off !== end) {
					for (const later of flight.splice(0)) {
						const payload = await later.answer.catch(() => ({}));

						if (typeof payload.off === "number") {
							off = payload.off;
						}
					}
					stalled = off <= done ? stalled + 1 : 0;
					if (stalled > 3) {
						throw new Error("The upload is not making progress");
					}
					next = off;
				}
				done = off;
				this.sent = done;
				const rate = done / 1024 / Math.max((performance.now() - started) / 1000, 0.1);

				this.say(`Uploading ${Math.round((done / image.length) * 100)}% · ${rate.toFixed(1)} kB/s`,
					done / image.length);
			}
		} finally {
			this.mcumgr.drop(new Error("Upload stopped"));
		}
	}

	async images() {
		return (await this.mcumgr.request(smp.OP_READ, smp.GROUP_IMAGE, smp.IMAGE_STATE)).images || [];
	}

	/** Waits for the link to go after the reset, then for the Cato to be back on a new one. */
	async waitForRestart(old) {
		const gone = Date.now() + GONE_MS;

		while (!old.closed && this.hooks.linkOf(this.id) === old && Date.now() < gone) {
			await sleep(250);
		}
		const deadline = Date.now() + BACK_MS;

		for (;;) {
			const link = this.hooks.linkOf(this.id);

			if (link && link !== old && !link.closed) {
				return link;
			}
			if (Date.now() >= deadline) {
				throw new Error("It did not come back after the restart. Connect to it to check its state");
			}
			await sleep(1000);
		}
	}

	async run() {
		const version = this.firmware.version;

		let release = null;

		try {
			this.say("Waiting for its turn to upload…", 0);
			release = await this.turn();
			// A Cato back from its restart waits for the upload to end before it
			// is connected to: on a radio kept busy its new link would soon drop,
			// which can leave Chrome unable to reach it (links.js, letGo()).
			this.radio = await this.hooks.radioTurn();
			this.mcumgr.attach(this.link());
			this.uploadStarted = performance.now();
			await this.uploadOrRetry();
			this.uploadSeconds = (performance.now() - this.uploadStarted) / 1000;
			this.step = "marking the image for a test boot";
			const uploaded = (await this.images()).find((image) => image.slot === 1);

			if (!uploaded?.hash) {
				throw new Error("The uploaded firmware is not in its standby slot");
			}
			await this.mcumgr.request(smp.OP_WRITE, smp.GROUP_IMAGE, smp.IMAGE_STATE,
						  { hash: uploaded.hash, confirm: false });
			this.say("Restarting to install it…", 1);
			const old = this.link();

			// It may restart before its answer gets through.
			await this.mcumgr.request(smp.OP_WRITE, smp.GROUP_OS, smp.OS_RESET).catch(() => {});
			this.mcumgr.detach();
			// The next Cato uploads while this one restarts.
			this.freeRadio();
			release();
			release = null;
			this.say("Installing, then reconnecting…", 1);
			this.step = "waiting for it to restart";
			this.mcumgr.attach(await this.waitForRestart(old));
			this.step = "checking what it runs";
			const running = (await this.images()).find((image) => image.slot === 0);
			const same = running?.hash && smp.toHex(running.hash) === smp.toHex(uploaded.hash);

			if (same && running.confirmed) {
				this.say(`Done: version ${running.version}.`, 1, "ok");
				return "ok";
			}
			if (same) {
				this.say(`Version ${running.version} runs, not confirmed yet: it goes back on its next ` +
					"restart if it never does.", 1, "warn");
				return "warn";
			}
			throw new Error(`It is still on its previous firmware: it did not take ${version}. Upgrade it over USB`);
		} catch (err) {
			const why = err.message.replace(/\.$/, "");
			const size = this.firmware.image.length;
			const far = this.step === "uploading" ? ` at ${Math.round((this.sent / size) * 100)}%` : "";

			this.say(`Failed${far}: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`, null, "error");
			this.failure = `failed while ${this.step}${far} (${this.sent} of ${size} bytes): ${why}.`;
			return "error";
		} finally {
			this.freeRadio();
			release?.();
			this.mcumgr.detach();
		}
	}

	freeRadio() {
		this.radio?.();
		this.radio = null;
	}

	/**
	 * The upload; if its link drops, once more when the Cato is back. The Cato
	 * says where it got to, and the upload goes on from there (upload()).
	 */
	async uploadOrRetry() {
		try {
			await this.upload();
		} catch (err) {
			if (/refused/.test(err.message)) {
				throw err;
			}
			this.retried = err.message;
			this.step = "waiting for its link to come back";
			this.say(`Its link dropped at ${Math.round((this.sent / this.firmware.image.length) * 100)}%: ` +
				"waiting for it to come back…", null);
			const old = this.mcumgr.link;
			const deadline = Date.now() + RETRY_BACK_MS;

			this.freeRadio(); // for this Cato to be connected to again

			this.mcumgr.detach();
			for (;;) {
				const link = this.hooks.linkOf(this.id);

				if (link && !link.closed && (link !== old || !old.closed)) {
					this.radio = await this.hooks.radioTurn();
					this.mcumgr.attach(this.link());
					break;
				}
				if (Date.now() >= deadline) {
					throw new Error(`${err.message}, and it did not come back`);
				}
				await sleep(1000);
			}
			await this.upload();
		}
	}
}

/**
 * @param hooks  from app.js:
 *   connected()       [{ id, name }] of the Catos connected now, the one shown first
 *   linkOf(id)        that Cato's Control link now, or null
 *   shellOf(id)       a ShellRunner for it: MyCato's own for the Cato shown, else null
 *   nextSeq()         MyCato's MCUmgr sequence numbers
 *   install()         the build Upgrade installs: { info, firmware, chosen }, chosen
 *                     null for the latest firmware; or null while it loads
 *   blocked()         why nothing can be upgraded now (an upgrade, a helper session), or ""
 *   setRunning(bool)  while this runs: MyCato's own upgrade, files and switching wait
 *   done(ids)         the Catos upgraded, when all have ended
 *   radioTurn()       a promise of release(): the turn MyCato's connections to
 *                     Catos take, so that none is made during an upload
 *   log(text, kind)   a line in Upgrade's log, which a report includes; kind
 *                     "detail" for how the transfer went
 */
export function initUpgradeAll(hooks) {
	const $ = (id) => document.getElementById(id);
	const section = $("upgrade-all");
	const list = $("upgrade-all-list");
	const button = $("upgrade-all-start");
	const summary = $("upgrade-all-summary");
	let running = false;
	let checked = []; // [{ id, name, version, build, slot, why }] at the last look
	let looking = null;
	let again = false; // asked to look again while looking

	/** Runs "version" on a Cato: MyCato's shell for the one shown, else one of its own on the link. */
	async function versionOf_(id) {
		const own = hooks.shellOf(id);

		if (own) {
			return parseVersion(await own.run("version", { quiet: true }));
		}
		const link = hooks.linkOf(id);

		if (!link || link.closed) {
			throw new Error("not connected");
		}
		const runner = new ShellRunner({ send: (text) => link.sendShell(encoder.encode(text)), display: () => {} });
		const before = link.onshell;
		const mine = (bytes) => {
			runner.feed(bytes);
			before?.(bytes);
		};

		link.onshell = mine;
		try {
			return parseVersion(await runner.run("version", { quiet: true }));
		} finally {
			if (link.onshell === mine) {
				link.onshell = before;
			}
		}
	}

	/** The hash of the image a Cato runs, read over its link, or null. */
	async function runningHash(id) {
		const link = hooks.linkOf(id);

		if (!link || link.closed) {
			throw new Error("not connected");
		}
		const mcumgr = new Mcumgr(hooks.nextSeq);

		mcumgr.attach(link);
		try {
			const state = await mcumgr.request(smp.OP_READ, smp.GROUP_IMAGE, smp.IMAGE_STATE);

			return (state.images || []).find((image) => image.slot === 0)?.hash ?? null;
		} finally {
			mcumgr.detach();
		}
	}

	/** Why a Cato is not upgraded by this, or "" if it is. */
	function whyNot(cato, latest) {
		const want = versionOf(latest.info.version);
		const has = versionOf(cato.version);
		const fits = latest.firmware.loadAddress === null || cato.slot === latest.firmware.loadAddress;

		if (latest.chosen) {
			if (cato.hash && latest.firmware.hash && smp.toHex(cato.hash) === smp.toHex(latest.firmware.hash)) {
				return "it already runs the chosen build";
			}
			return fits ? "" : "its flash layout needs an upgrade over USB";
		}
		if (!has) {
			return "its version could not be read";
		}
		if (cato.build !== (latest.info.variant || "standard")) {
			return `it runs the ${cato.build} build: choose one in Other versions`;
		}
		if (!older(has, want)) {
			return `up to date (${cato.version})`;
		}
		if (!fits) {
			return "its flash layout needs an upgrade over USB";
		}
		return "";
	}

	/** What the build is called in what this says. */
	function called(latest) {
		return latest.chosen ? latest.chosen.label : latest.info.version;
	}

	function row(cato) {
		const item = document.createElement("li");
		const name = document.createElement("span");
		const text = document.createElement("span");
		const bar = document.createElement("progress");

		item.className = "upgrade-all-row";
		name.className = "upgrade-all-name";
		name.textContent = cato.name;
		text.className = "upgrade-all-text note";
		bar.max = 1;
		bar.value = 0;
		bar.hidden = true;
		bar.setAttribute("aria-label", `${cato.name}: upload`);
		item.append(name, text, bar);
		return { item, text, bar };
	}

	function show() {
		const latest = hooks.install();
		const blocked = hooks.blocked();
		const ready = checked.filter((cato) => !cato.why);

		list.replaceChildren(...checked.map((cato) => {
			const { item, text } = row(cato);

			text.textContent = cato.why ? `Left as it is: ${cato.why}.` : `${cato.version ?? "?"} → ${latest ? called(latest) : "?"}`;
			return item;
		}));
		button.disabled = running || Boolean(blocked) || !latest || ready.length === 0;
		button.textContent = ready.length > 1 ? `Upgrade all ${ready.length} Catos`
			: ready.length === 1 ? "Upgrade 1 Cato" : "Upgrade them all";
		summary.textContent = blocked || (!latest ? "Checking for the latest firmware…"
			: ready.length ? "" : latest.chosen ? "Every connected Cato already runs the chosen build, or needs USB."
				: "No connected Cato needs this upgrade.");
	}

	/** Reads what each connected Cato runs; shown only with two or more connected. */
	async function look() {
		if (running) {
			return;
		}
		const catos = hooks.connected();

		section.hidden = catos.length < 2;
		if (section.hidden) {
			return;
		}
		const latest = hooks.install();
		const results = [];

		for (const cato of catos) {
			try {
				const read = await versionOf_(cato.id);

				if (latest?.chosen) {
					read.hash = await runningHash(cato.id);
				}

				results.push({ ...cato, ...read, why: latest ? whyNot({ ...cato, ...read }, latest) : "the latest firmware is still loading" });
			} catch (err) {
				results.push({ ...cato, why: `it could not be asked (${err.message})` });
			}
		}
		if (!running) {
			checked = results;
			show();
		}
	}

	/** Looks; asked again while looking (a build chosen meanwhile, say), it looks once more after. */
	function refresh() {
		if (looking) {
			again = true;
			return looking;
		}
		looking = (async () => {
			do {
				again = false;
				await look();
			} while (again);
		})().finally(() => {
			looking = null;
		});
		return looking;
	}

	async function start() {
		if (running) {
			return;
		}
		await refresh();
		const latest = hooks.install();
		const blocked = hooks.blocked();
		const ready = checked.filter((cato) => !cato.why);

		if (!latest || blocked || !ready.length) {
			show();
			return;
		}
		running = true;
		hooks.setRunning(true);
		button.disabled = true;
		let ended = 0;
		const results = [];

		hooks.log?.(`All connected Catos: installing ${called(latest)} on ` +
			`${ready.map((c) => `${c.name} (${c.version ?? "?"})`).join(", ")}, one upload at a time.`);
		summary.textContent = `Upgrading ${ready.length === 1 ? "1 Cato" : `${ready.length} Catos, one upload at a time,`} to ` +
			`${called(latest)}. Keep them near this computer.`;
		const rows = new Map(checked.map((cato) => [cato.id, row(cato)]));

		list.replaceChildren(...[...rows.values()].map((r) => r.item));
		for (const cato of checked.filter((c) => c.why)) {
			rows.get(cato.id).text.textContent = `Left as it is: ${cato.why}.`;
		}
		// One upload at a time, in the order listed: each waits for the one before.
		let queue = Promise.resolve();
		const turn = () => {
			let release;
			const mine = new Promise((resolve) => {
				release = resolve;
			});
			const before = queue;

			queue = queue.then(() => mine);
			return before.then(() => release);
		};

		await Promise.all(ready.map(async (cato) => {
			const { item, text, bar } = rows.get(cato.id);
			const upgrade = new CatoUpgrade({
				id: cato.id,
				name: cato.name,
				hooks,
				firmware: latest.firmware,
				turn,
				say: (words, fraction, kind) => {
					text.textContent = words;
					bar.hidden = fraction === null || kind !== undefined;
					if (typeof fraction === "number") {
						bar.value = fraction;
					}
					item.dataset.kind = kind || "";
				},
			});
			const result = await upgrade.run();
			const how = upgrade.tuned
				? ` Requests of ${upgrade.tuned.packetSize} bytes, ${upgrade.tuned.depth} at a time` +
					(upgrade.uploadSeconds ? `; upload ${upgrade.uploadSeconds.toFixed(1)} s.` : ".")
				: "";

			if (upgrade.retried) {
				hooks.log?.(`${cato.name}: its upload stopped once (${upgrade.retried}) and was tried again.`, "warn");
			}
			hooks.log?.(`${cato.name}: ${result === "error" ? upgrade.failure : `${text.textContent}`}`,
				result === "error" ? "error" : result === "warn" ? "warn" : "ok");
			if (how) {
				hooks.log?.(`${cato.name}:${how}`, "detail");
			}
			results.push({ id: cato.id, result });
			ended++;
			summary.textContent = ended < ready.length ? `${ended} of ${ready.length} done…` : "";
		}));
		running = false;
		hooks.setRunning(false);
		const good = results.filter((r) => r.result === "ok").length;
		const failed = results.filter((r) => r.result === "error").length;

		summary.textContent = failed
			? `${good} of ${ready.length} upgraded; ${failed} failed (said beside it).`
			: `${ready.length === 2 ? "Both" : ready.length === 1 ? "It is" : `All ${ready.length}`} upgraded to ${called(latest)}.`;
		button.disabled = false;
		hooks.done(results.filter((r) => r.result !== "error").map((r) => r.id));
	}

	button.addEventListener("click", start);

	return {
		/** Looks again: the dialog opened, a Cato came or went, a build was chosen or loaded. */
		refresh,
		get running() {
			return running;
		},
	};
}
