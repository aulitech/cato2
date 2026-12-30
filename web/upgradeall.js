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
// alone.
//
// A Cato plugged into a computer is upgraded over USB instead (decision 101),
// one after another beside the Bluetooth uploads: put in update mode over its
// link, the firmware written onto the drive it then shows (usb.js), and
// checked once it is back, like the others. In update mode it has no
// Bluetooth, and stays there until it has firmware or its button is pressed:
// so only one that a computer is talking to over USB (not a charger) is put
// there, looked at again just before, and in any doubt before that it goes
// over Bluetooth. The first time, the browser has the user choose the drive,
// which nobody can whose pointer is that very Cato: one with a device
// connected goes over USB only if the browser knows its drive already. And
// once one is left in update mode, no other is put there.
//
// While this runs, MyCato's own Upgrade buttons, file
// transfers and switching Catos wait (app.js), so nothing else uses the links
// the same way.

import * as smp from "./smp.js";
import { Cancelled, runOnLink, ShellError } from "./shell.js";
import { Stop } from "./stop.js";
import * as usb from "./usb.js";

const SMP_TIMEOUT_MS = 10000;
const FIRST_UPLOAD_TIMEOUT_MS = 90000; // the first piece may wait for the slot to be erased
const LARGE_WRITE = 244; // packet size for a Cato that does not say
const MAX_DEPTH = 5;
const GONE_MS = 20000; // for the link to go after the reset
const BACK_MS = 300000; // for the Cato to come back, the images swapped
const RETRY_BACK_MS = 60000; // for a link that dropped during the upload to be back
const CLOSED_CHECK_MS = 250; // how often requests in flight look whether their link closed
const LEGACY_SLOT = 0x33000; // firmware before "version" said where it runs from

const UPDATE_MODE_MS = 15000; // for the link to go, or the drive to show, once asked into update mode
const DRIVE_WAIT_MS = 180000; // for the drive: to appear, or to be chosen the first time
const DRIVE_OFFER_MS = 8000; // by when a drive the browser knows has appeared; then it is to be chosen
const DRIVE_POLL_MS = 500;
const STARTED_CHECK_MS = 10000; // watching that the new firmware stays up (app.js)
const DRIVES_KEY = "cato-usb-drive-names"; // { <Cato id>: what its update drive is called }
const USB_KEY = "cato-upgrade-all-usb"; // "off": over Bluetooth even where plugged in

// The nRF52840's USB device, read with "devmem": the address a computer gave
// it (0 for none, as on a charger), and the number of the last frame, which
// moves every millisecond while a computer talks to it. The address alone can
// be left from before the cable was pulled.
const USB_ADDRESS = "devmem 0x40027470 32";
const USB_FRAME = "devmem 0x40027520 32";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

/** The value a "devmem" read answers, or null. */
function parseRead(lines) {
	const match = lines.map((line) => /^Read value (0x[0-9a-f]+)/i.exec(line)).find(Boolean);

	return match ? parseInt(match[1], 16) : null;
}

/** Whether a computer is talking to the Cato over USB now; run(command) asks the Cato. */
async function onComputer(run) {
	try {
		if (!parseRead(await run(USB_ADDRESS))) {
			return false;
		}
		const before = parseRead(await run(USB_FRAME));

		await sleep(20);
		const after = parseRead(await run(USB_FRAME));

		return before !== null && after !== null && before !== after;
	} catch {
		return false; // not a Cato that can say: over Bluetooth
	}
}

/** Whether a device (not MyCato) is connected to the Cato: it may be someone's pointer. */
async function inUse(run) {
	try {
		return (await run("bonds")).some((line) => /\(connected\)/.test(line));
	} catch {
		return true; // not known: taken to be
	}
}

function driveNames() {
	try {
		return JSON.parse(localStorage.getItem(DRIVES_KEY)) || {};
	} catch {
		return {};
	}
}

function keepDriveName(id, name) {
	try {
		localStorage.setItem(DRIVES_KEY, JSON.stringify({ ...driveNames(), [id]: name }));
	} catch {
		// Not kept: chosen again, or found among the drives known.
	}
}

/** The browser has another id for a Cato now (from, to): the name of its drive goes with it. */
export function moveDriveName(from, to) {
	const { [from]: name, ...all } = driveNames();

	if (!name) {
		return;
	}
	try {
		localStorage.setItem(DRIVES_KEY, JSON.stringify({ [to]: name, ...all }));
	} catch {
		// as above
	}
}

/** Whether a Cato's drive is among those of these names: its own if it is known, else whichever it has. */
function driveKnown(id, names) {
	const own = driveNames()[id];

	return own !== undefined ? names.includes(own) : usb.UPDATE_DRIVES.every((name) => names.includes(name));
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
	constructor({ id, name, hooks, firmware, say, turn, stop, onStoppable, overUsb = null }) {
		this.stop = stop; // Cancel, for all of them (stop.js)
		this.stoppable = true; // whether it ends this one now; onStoppable() is told when that changes
		this.onStoppable = onStoppable;
		this.turn = turn; // () => a promise of release(): uploads take turns
		// null for Bluetooth, or { turn, drives, file, name, only, run, offer, stuck } (start()).
		this.overUsb = overUsb;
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

	/** From here Cancel ends this one, or no longer does. */
	canStop(may) {
		if (may !== this.stoppable) {
			this.stoppable = may;
			this.onStoppable();
		}
	}

	/** A turn of its own, given back at once if it comes after Cancel. */
	async take(turn) {
		try {
			return await this.stop.race(turn);
		} catch (err) {
			turn.then((release) => release(), () => {});
			throw err;
		}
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
		const { packetSize, depth } = await this.stop.race(this.tune());
		const started = performance.now();

		this.tuned = { packetSize, depth };
		this.step = "uploading";
		const flight = [];
		let next = 0;
		let done = 0;
		let stalled = 0;

		this.sha ??= new Uint8Array(await crypto.subtle.digest("SHA-256", image));
		this.say("Preparing its flash…", 0);
		const listening = this.stop.onCancel(() => this.mcumgr.drop(new Cancelled()));

		try {
			while (done < image.length) {
				this.stop.check();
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
			listening();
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

	/** Over USB where it is plugged in, else (or if that could not begin) over Bluetooth. */
	async run() {
		if (this.overUsb) {
			const result = await this.runUsb();

			if (result) {
				return result;
			}
			this.wentBluetooth = true;
		}
		return this.runBluetooth();
	}

	/** Asks for update mode. True once its link has gone or its drive is there. */
	async enterUpdateMode() {
		const old = this.link();

		try {
			await this.overUsb.run("bootloader");
		} catch (err) {
			if (err instanceof ShellError) {
				return false; // refused: not plugged in any more
			}
			// No prompt came back: it restarted before it could send one.
		}
		const deadline = Date.now() + UPDATE_MODE_MS;

		while (Date.now() < deadline) {
			if (old.closed || this.hooks.linkOf(this.id) !== old || await usb.mountedDrive(this.overUsb.drives)) {
				return true;
			}
			await sleep(250);
		}
		return false;
	}

	/**
	 * The drive the Cato shows in update mode: one the browser knows, or chosen
	 * now. Null if it is back on a new link meanwhile: its button was pressed.
	 */
	async findDrive(old) {
		const { drives, offer } = this.overUsb;
		const deadline = Date.now() + DRIVE_WAIT_MS;
		const offerAt = Date.now() + DRIVE_OFFER_MS;
		let chosen = null;
		let offered = false;

		try {
			while (Date.now() < deadline) {
				const drive = chosen ?? await usb.mountedDrive(drives);

				if (drive) {
					return drive;
				}
				const link = this.hooks.linkOf(this.id);

				if (link && link !== old && !link.closed) {
					return null;
				}
				if (offered && this.stop.given) {
					throw new Error("Cancelled, but it is in update mode, without Bluetooth: press its white button once to leave it");
				}
				if (!offered && (!drives.length || Date.now() >= offerAt)) {
					offered = true;
					this.canStop(true); // only a press can go on now
					this.say(`Press Choose the drive and pick ${usb.DRIVE_NAMES}.`, null);
					offer((picked) => {
						drives.push(picked); // for the next Cato too
						chosen = picked;
					});
				}
				await sleep(DRIVE_POLL_MS);
			}
		} finally {
			offer(null);
			this.canStop(false);
		}
		throw new Error("Its drive did not appear. Press its white button once to leave update mode, " +
			"then upgrade it over Bluetooth");
	}

	/** The upgrade over USB: "ok", "warn" or "error"; null if it did not begin, the Cato as it was. */
	async runUsb() {
		const { drives, file, only } = this.overUsb;
		let release = null;
		let asked = false; // for update mode
		let inUpdateMode = false;

		// Not begun: over Bluetooth, unless its layout needs USB.
		const notBegun = (why) => {
			if (!only) {
				this.hooks.log?.(`${this.name}: not over USB (${why}): over Bluetooth.`);
				return null;
			}
			this.say(`Not upgraded: ${why}.`, null, "error");
			this.failure = `not upgraded over USB: ${why}.`;
			return "error";
		};

		try {
			this.say("Waiting for its turn over USB…", null);
			release = await this.take(this.overUsb.turn());
			let bytes;

			this.step = "downloading the USB firmware";
			try {
				bytes = await this.stop.race(file());
			} catch (err) {
				if (err instanceof Cancelled) {
					throw err;
				}
				return notBegun(err.message.replace(/\.$/, ""));
			}
			// Another Cato's drive could not be told from this one's.
			if (this.overUsb.stuck.any || await usb.mountedDrive(drives)) {
				return notBegun("another Cato is in update mode");
			}
			if (!driveKnown(this.id, drives.map((drive) => drive.name)) &&
			    await inUse((command) => this.overUsb.run(command))) {
				return notBegun("it is in use, and this browser has not opened its drive before");
			}
			if (!await onComputer((command) => this.overUsb.run(command))) {
				return notBegun("it is not plugged into a computer any more");
			}
			this.stop.check();
			this.canStop(false); // in update mode, it needs its firmware to go on
			this.say("Putting it in update mode…", null);
			this.step = "putting it in update mode";
			const old = this.link();

			asked = true;
			if (!await this.enterUpdateMode()) {
				this.canStop(true);
				return notBegun("it did not go into update mode");
			}
			inUpdateMode = true;
			this.step = "waiting for its drive";
			this.say("In update mode: waiting for its drive…", null);
			const drive = await this.findDrive(old);

			if (!drive) {
				inUpdateMode = false;
				this.canStop(true);
				return notBegun("it left update mode");
			}

			this.step = "writing the firmware over USB";
			const started = performance.now();
			const taken = await usb.installOnDrive(drive, this.overUsb.name, bytes, (fraction) =>
				this.say(`Installing over USB ${Math.round(fraction * 100)}%: leave it plugged in`, fraction));

			this.uploadSeconds = (performance.now() - started) / 1000;
			if (!taken) {
				throw new Error("It did not take the firmware. Install it with Upgrade over USB");
			}
			this.say("Installed: checking that it starts…", 1);
			this.step = "waiting for it to start";
			if (!await usb.driveStaysGone(drive, STARTED_CHECK_MS)) {
				throw new Error("It went back to update mode. Install it again with Upgrade over USB");
			}
			inUpdateMode = false;
			keepDriveName(this.id, drive.name);
			release(); // the next one's drive can be told from this one's now
			release = null;
			this.say("Reconnecting…", 1);
			this.mcumgr.attach(await this.waitForRestart(old));
			this.step = "checking what it runs";
			const running = (await this.images()).find((image) => image.slot === 0);
			const wanted = this.firmware.hash;

			if (!running || (wanted && running.hash && smp.toHex(running.hash) !== smp.toHex(wanted))) {
				throw new Error(`It runs ${running?.version ?? "something else"}, not what was installed. ` +
					"Install it again with Upgrade over USB");
			}
			this.say(`Done over USB: version ${running.version}.`, 1, "ok");
			return "ok";
		} catch (err) {
			if (err instanceof Cancelled) {
				return this.cancelled();
			}
			const why = err.message.replace(/\.$/, "");

			// Whatever went wrong, the Cato is as it was: Bluetooth can still do it.
			if (!asked) {
				return notBegun(why);
			}
			this.say(`Failed: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`, null, "error");
			this.failure = `failed over USB while ${this.step}: ${why}.`;
			return "error";
		} finally {
			this.overUsb.stuck.any ||= inUpdateMode;
			release?.();
			this.mcumgr.detach();
		}
	}

	async runBluetooth() {
		const version = this.firmware.version;

		let release = null;

		try {
			this.stop.check();
			this.say("Waiting for its turn to upload…", 0);
			release = await this.take(this.turn());
			// A Cato back from its restart waits for the upload to end before it
			// is connected to: on a radio kept busy its new link would soon drop,
			// which can leave Chrome unable to reach it (links.js, letGo()).
			this.radio = await this.take(this.hooks.radioTurn());
			this.mcumgr.attach(this.link());
			this.uploadStarted = performance.now();
			await this.uploadOrRetry();
			this.uploadSeconds = (performance.now() - this.uploadStarted) / 1000;
			this.step = "marking the image for a test boot";
			const uploaded = (await this.stop.race(this.images())).find((image) => image.slot === 1);

			if (!uploaded?.hash) {
				throw new Error("The uploaded firmware is not in its standby slot");
			}
			this.stop.check();
			this.canStop(false); // marked, it installs it when it next restarts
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
			if (err instanceof Cancelled) {
				return this.cancelled();
			}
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

	cancelled() {
		this.say("Cancelled: it keeps the firmware it has.", null);
		return "cancelled";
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
			if (err instanceof Cancelled || /refused/.test(err.message)) {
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
				this.stop.check();
				const link = this.hooks.linkOf(this.id);

				if (link && !link.closed && (link !== old || !old.closed)) {
					this.radio = await this.take(this.hooks.radioTurn());
					this.mcumgr.attach(this.link());
					break;
				}
				if (Date.now() >= deadline) {
					throw new Error(`${err.message}, and it did not come back`);
				}
				await this.stop.race(sleep(1000));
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
 *   usbDrives()       a promise of the update drives the page may write to, asking
 *                     the user if it has to: straight after a press
 *   usbFile(build)    a promise of the bytes of a build's USB firmware file
 *   log(text, kind)   a line in Upgrade's log, which a report includes; kind
 *                     "detail" for how the transfer went
 */
export function initUpgradeAll(hooks) {
	const $ = (id) => document.getElementById(id);
	const section = $("upgrade-all");
	const list = $("upgrade-all-list");
	const button = $("upgrade-all-start");
	const summary = $("upgrade-all-summary");
	const useUsb = $("upgrade-all-usb");
	let running = false;
	let starting = false; // pressed, and looking once more
	// [{ id, name, version, build, slot, plugged, error }] at the last look, and
	// what that comes to with the build to install (assess()): why, usb, only.
	let checked = [];
	let drivesKnown = []; // the names of the update drives this browser knows
	let looking = null;
	let again = false; // asked to look again while looking

	/** Runs a command on a Cato: MyCato's shell for the one shown, else one of its own on the link. */
	async function runOn(id, command, timeout) {
		const own = hooks.shellOf(id);
		const options = { quiet: true, ...(timeout ? { timeout } : {}) };

		if (own) {
			return own.run(command, options);
		}
		return runOnLink(hooks.linkOf(id), command, options);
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
		// Over USB any layout does: the whole of it is written.
		const fits = cato.usb || latest.firmware.loadAddress === null || cato.slot === latest.firmware.loadAddress;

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

	/** What the last look comes to: why each is left alone, and which go over USB. */
	function assess() {
		const latest = hooks.install();

		for (const cato of checked) {
			const plugged = Boolean(cato.plugged && useUsb.checked && latest?.info.usb);

			cato.usb = plugged && (!cato.inUse || driveKnown(cato.id, drivesKnown));
			cato.note = plugged && !cato.usb ? ": it is in use, and this browser has not opened its drive before" : "";
			cato.only = cato.usb && latest.firmware.loadAddress !== null && cato.slot !== latest.firmware.loadAddress;
			cato.why = cato.error ? `it could not be asked (${cato.error})`
				: latest ? whyNot(cato, latest) : "the latest firmware is still loading";
		}
		useUsb.closest("label").hidden = !checked.some((cato) => cato.plugged);
		return checked.filter((cato) => !cato.why);
	}

	function row(cato) {
		const item = document.createElement("li");
		const name = document.createElement("span");
		const text = document.createElement("span");
		const bar = document.createElement("progress");
		const drive = document.createElement("button");

		drive.type = "button";
		drive.className = "small primary";
		drive.textContent = "Choose the drive…";
		drive.setAttribute("aria-label", `Choose the drive of ${cato.name}`);
		drive.hidden = true;
		item.className = "upgrade-all-row";
		name.className = "upgrade-all-name";
		name.textContent = cato.name;
		text.className = "upgrade-all-text note";
		bar.max = 1;
		bar.value = 0;
		bar.hidden = true;
		bar.setAttribute("aria-label", `${cato.name}: upload`);
		item.append(name, text, bar, drive);
		return { item, text, bar, drive };
	}

	function show() {
		const latest = hooks.install();
		const blocked = hooks.blocked();
		const ready = assess();

		list.replaceChildren(...checked.map((cato) => {
			const { item, text } = row(cato);

			text.textContent = cato.why ? `Left as it is: ${cato.why}.` : `${cato.version ?? "?"} → ${latest ? called(latest) : "?"}, over ${cato.usb ? "USB" : "Bluetooth"}${cato.note}`;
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
				const read = parseVersion(await runOn(cato.id, "version"));

				read.plugged = usb.DRIVE_SUPPORTED && await onComputer((command) => runOn(cato.id, command));

				read.inUse = read.plugged && await inUse((command) => runOn(cato.id, command));
				if (latest?.chosen) {
					read.hash = await runningHash(cato.id);
				}

				results.push({ ...cato, ...read });
			} catch (err) {
				results.push({ ...cato, error: err.message });
			}
		}
		const names = (await usb.rememberedDrives()).map((drive) => drive.name);

		if (!running) {
			checked = results;
			drivesKnown = names;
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
		if (running || starting) {
			return;
		}
		starting = true;
		let drives = [];

		try {
			// First, while the press still counts for the browser's permission.
			const ask = assess().some((cato) => cato.usb);

			if (ask) {
				drives = await hooks.usbDrives().catch(() => []);
			}
			await refresh();
			// Those it may write to: a refusal now counts as not known.
			drivesKnown = drives.map((drive) => drive.name);
		} finally {
			starting = false;
		}
		const latest = hooks.install();
		const blocked = hooks.blocked();
		const ready = assess();

		if (!latest || blocked || !ready.length) {
			show();
			return;
		}
		running = true;
		hooks.setRunning(true);
		button.disabled = true;
		useUsb.disabled = true;
		let ended = 0;
		const results = [];

		hooks.log?.(`All connected Catos: installing ${called(latest)} on ` +
			`${ready.map((c) => `${c.name} (${c.version ?? "?"}, ${c.usb ? "USB" : "Bluetooth"})`).join(", ")}, one upload at a time.`);
		summary.textContent = `Upgrading ${ready.length === 1 ? "1 Cato" : `${ready.length} Catos, one upload at a time,`} to ` +
			`${called(latest)}. Keep them near this computer` +
			`${ready.some((c) => c.usb) ? ", and those on USB plugged in" : ""}.`;
		const rows = new Map(checked.map((cato) => [cato.id, row(cato)]));

		list.replaceChildren(...[...rows.values()].map((r) => r.item));
		for (const cato of checked.filter((c) => c.why)) {
			rows.get(cato.id).text.textContent = `Left as it is: ${cato.why}.`;
		}
		// One upload at a time, in the order listed: each waits for the one before.
		// Those on USB take turns of their own, so that only one drive shows.
		const turns = () => {
			let queue = Promise.resolve();

			return () => {
				let release;
				const mine = new Promise((resolve) => {
					release = resolve;
				});
				const before = queue;

				queue = queue.then(() => mine);
				return before.then(() => release);
			};
		};
		const turn = turns();
		const usbTurn = turns();
		const stuck = { any: false }; // one was left in update mode
		let usbFile = null; // downloaded once
		const file = () => (usbFile ??= hooks.usbFile(latest));
		// Cancel ends those not yet installing; the others go on to their end.
		const stop = new Stop($("upgrade-cancel"));
		const upgrades = new Set();
		const showStop = () => stop.can([...upgrades].some(({ stoppable }) => stoppable));

		stop.onCancel(() => {
			summary.textContent = "Cancelled. Those already restarting go on to their end…";
		});
		await Promise.all(ready.map(async (cato) => {
			const { item, text, bar, drive } = rows.get(cato.id);
			let chosen = null; // told the drive picked with the row's button

			drive.addEventListener("click", async () => {
				drive.disabled = true;
				try {
					const picked = await usb.pickCatoDrive();

					if (picked.kind === "bootloader") {
						chosen?.(picked.drive);
					} else {
						text.textContent = `That is not its update drive. Press Choose the drive and pick ${usb.DRIVE_NAMES}.`;
					}
				} catch (err) {
					text.textContent = err.name === "AbortError"
						? `Nothing was chosen. Press Choose the drive and pick ${usb.DRIVE_NAMES}.`
						: `The drive could not be opened (${err.message}).`;
				} finally {
					drive.disabled = false;
				}
			});
			const upgrade = new CatoUpgrade({
				id: cato.id,
				name: cato.name,
				hooks,
				firmware: latest.firmware,
				turn,
				stop,
				onStoppable: showStop,
				overUsb: cato.usb ? {
					turn: usbTurn,
					drives,
					file,
					name: latest.info.usb,
					only: cato.only,
					stuck,
					run: (command) => runOn(cato.id, command, 3000),
					offer: (tell) => {
						chosen = tell;
						drive.hidden = !tell;
					},
				} : null,
				say: (words, fraction, kind) => {
					text.textContent = words;
					bar.hidden = fraction === null || kind !== undefined;
					if (typeof fraction === "number") {
						bar.value = fraction;
					}
					item.dataset.kind = kind || "";
				},
			});
			upgrades.add(upgrade);
			const result = await upgrade.run();

			upgrades.delete(upgrade);
			showStop();
			const how = upgrade.tuned
				? ` Requests of ${upgrade.tuned.packetSize} bytes, ${upgrade.tuned.depth} at a time` +
					(upgrade.uploadSeconds ? `; upload ${upgrade.uploadSeconds.toFixed(1)} s.` : ".")
				: cato.usb && upgrade.uploadSeconds ? ` Written over USB in ${upgrade.uploadSeconds.toFixed(1)} s.` : "";

			if (upgrade.retried) {
				hooks.log?.(`${cato.name}: its upload stopped once (${upgrade.retried}) and was tried again.`, "warn");
			}
			hooks.log?.(`${cato.name}: ${result === "error" ? upgrade.failure : `${text.textContent}`}`,
				{ error: "error", warn: "warn", cancelled: "" }[result] ?? "ok");
			if (how) {
				hooks.log?.(`${cato.name}:${how}`, "detail");
			}
			results.push({ id: cato.id, result });
			ended++;
			if (!stop.given) {
				summary.textContent = ended < ready.length ? `${ended} of ${ready.length} done…` : "";
			}
		}));
		stop.end();
		running = false;
		hooks.setRunning(false);
		const good = results.filter((r) => r.result === "ok").length;
		const failed = results.filter((r) => r.result === "error").length;
		const cancelled = results.filter((r) => r.result === "cancelled").length;

		summary.textContent = cancelled
			? `Cancelled: ${good} of ${ready.length} upgraded${failed ? `; ${failed} failed (said beside it)` : ""}.`
			: failed
			? `${good} of ${ready.length} upgraded; ${failed} failed (said beside it).`
			: `${ready.length === 2 ? "Both" : ready.length === 1 ? "It is" : `All ${ready.length}`} upgraded to ${called(latest)}.`;
		button.disabled = false;
		useUsb.disabled = false;
		hooks.done(results.filter((r) => r.result === "ok" || r.result === "warn").map((r) => r.id));
	}

	button.addEventListener("click", start);
	try {
		useUsb.checked = localStorage.getItem(USB_KEY) !== "off";
	} catch {
		// Not kept: on.
	}
	useUsb.addEventListener("change", () => {
		try {
			localStorage.setItem(USB_KEY, useUsb.checked ? "on" : "off");
		} catch {
			// Not kept: for this visit only.
		}
		if (!running) {
			show();
		}
	});

	return {
		/** Looks again: the dialog opened, a Cato came or went, a build was chosen or loaded. */
		refresh,
		get running() {
			return running;
		},
	};
}
