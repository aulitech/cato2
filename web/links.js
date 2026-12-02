// SPDX-License-Identifier: MIT
//
// The ways other than MyCato's own Bluetooth connection to reach a Cato, best
// first:
//
// - UsbConsole: the Cato's console on its USB port (Web Serial). The shell
//   only: every command the tabs run, and the console itself.
// - HidControl: the HID control channel (firmware 0.7.1 and later, see
//   src/hid_control.c) over the connection the computer already keeps to
//   the Cato as its mouse (WebHID). The shell, MCUmgr (upgrades, files) and
//   the orientation stream, with no Bluetooth connection of the browser's
//   own: so it works when the Cato's connections are all in use, and on
//   Windows, where Chrome's own connection to a Cato Windows paired fails.
//
// app.js uses each for what it carries and Bluetooth for the rest.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

export const SERIAL_SUPPORTED = "serial" in navigator;
export const HID_SUPPORTED = "hid" in navigator;

// ------------------------------------------------------------ USB console ---

const ZEPHYR_VID = 0x2fe3; // this firmware's USB console (usb.js has the same)
export const CONSOLE_FILTERS = [{ usbVendorId: ZEPHYR_VID }];
const CLEAR_LINE = "\x15";
const PROMPT_WAIT_MS = 1500;

/** Whether a serial port may be a Cato's console. */
export function isConsolePort(port) {
	return port.getInfo().usbVendorId === ZEPHYR_VID;
}

/**
 * The console of a Cato on USB. open() finds its name from the shell's
 * prompt, which is the name followed by ":~$ ", and rejects if no prompt
 * comes: not a Cato, or its port taken by another program.
 */
export class UsbConsole {
	constructor(port) {
		this.port = port;
		this.name = null;
		this.closed = false;
		this.ondata = null; // (Uint8Array) => void
		this.onclose = null; // () => void, when it goes by itself
		this.writer = null;
		this.reader = null;
		this.reading = null;
		this.seen = "";
	}

	async open() {
		await this.port.open({ baudRate: 115200 });
		try {
			// The shell writes nothing until the terminal is ready (DTR).
			await this.port.setSignals({ dataTerminalReady: true, requestToSend: true }).catch(() => {});
			this.writer = this.port.writable.getWriter();
			this.reader = this.port.readable.getReader();
			this.reading = this.read();

			// Enter draws the prompt.
			await this.writer.write(new TextEncoder().encode(`${CLEAR_LINE}\r`));

			const deadline = Date.now() + PROMPT_WAIT_MS;

			while (!this.name && Date.now() < deadline && !this.closed) {
				await sleep(50);
				const lines = this.seen.replace(ANSI, "").split(/\r?\n/);
				const match = /^(.*\S):~\$ ?$/.exec(lines[lines.length - 1].trimStart());

				if (match) {
					this.name = match[1];
				}
			}
			if (!this.name) {
				throw new Error("No Cato console on this port");
			}
			this.seen = "";
		} catch (err) {
			await this.close();
			throw err;
		}
		return this;
	}

	async read() {
		const decoder = new TextDecoder();

		try {
			for (;;) {
				const { value, done } = await this.reader.read();

				if (done) {
					break;
				}
				if (!this.name) {
					this.seen += decoder.decode(value, { stream: true });
				} else {
					this.ondata?.(value);
				}
			}
		} catch {
			// Unplugged, or the Cato restarted.
		}
		// Ended by itself, not by close(), which waits for this to return.
		if (!this.closed) {
			this.closed = true;
			await this.release();
			this.onclose?.();
		}
	}

	send(bytes) {
		if (this.closed || !this.writer) {
			return Promise.reject(new Error("Not connected"));
		}
		return this.writer.write(bytes);
	}

	async close() {
		if (this.closed) {
			return;
		}
		this.closed = true;
		await this.reader?.cancel().catch(() => {});
		await this.reading;
		await this.release();
	}

	async release() {
		try {
			this.reader?.releaseLock();
			this.writer?.releaseLock();
		} catch {
			// Released already.
		}
		await this.port.close().catch(() => {});
	}
}

/**
 * Opens the consoles of the Catos on USB that the page has been allowed to
 * use, except those in `skip` (ports already open). Resolves with the one
 * named `prefer` if it is there, else the first found; the rest are closed.
 */
export async function findUsbConsole(prefer, skip = []) {
	if (!SERIAL_SUPPORTED) {
		return null;
	}
	const ports = (await navigator.serial.getPorts().catch(() => []))
		.filter((port) => isConsolePort(port) && !skip.includes(port));
	const found = [];

	for (const port of ports) {
		try {
			const link = await new UsbConsole(port).open();

			if (link.name === prefer) {
				await Promise.all(found.map((other) => other.close()));
				return link;
			}
			found.push(link);
		} catch {
			// Not a Cato's console, or in use by another program.
		}
	}
	const [first, ...rest] = found;

	await Promise.all(rest.map((other) => other.close()));
	return first ?? null;
}

// ---------------------------------------------------------- HID control ---

export const CONTROL_FILTER = { usagePage: 0xffca, usage: 0x01 };
const REPORT = 8;
const FRAME = 128;
const HEADER = 4;
const PAYLOAD = FRAME - HEADER;
const MORE = 0x80;
const CH = { SHELL: 1, SMP: 2, ORIENTATION: 3, NOTICE: 0x7e, CONTROL: 0x7f };
const OP = { OPEN: 1, CLOSE: 2, ORIENTATION_ON: 3, ORIENTATION_OFF: 4 };
const NOTICE = { OPENED: 1, IN_USE: 2, CLOSED: 3, LINK_SMALL: 4 };
const OPEN_WAIT_MS = 4000;
const IDLE_MS = 40; // between reads while the Cato has nothing to send
const IDLE_HIDDEN_MS = 250; // the same, while the page is not in view
const FAILURES_GONE = 5; // reads or writes failing in a row: the channel is gone

/** Whether a HID device is a Cato's control channel. */
export function isControlDevice(device) {
	return device.collections.some((collection) =>
		collection.usagePage === CONTROL_FILTER.usagePage && collection.usage === CONTROL_FILTER.usage);
}

/**
 * Orientation frames, looking to orientation.js like the orientation
 * characteristic does: "characteristicvaluechanged" with the quaternion as
 * target.value, and notifications started and stopped.
 */
class OrientationSource extends EventTarget {
	constructor(link) {
		super();
		this.link = link;
		this.value = null;
	}

	async startNotifications() {
		this.link.control(OP.ORIENTATION_ON);
	}

	async stopNotifications() {
		this.link.control(OP.ORIENTATION_OFF);
	}

	push(payload) {
		// The quaternion as the characteristic has it; the 6D position after.
		this.value = new DataView(payload.slice(0, 8).buffer);
		this.dispatchEvent(new Event("characteristicvaluechanged"));
	}
}

/**
 * The HID control channel to one Cato. The page writes a frame to send and
 * reads one to receive, so it reads all the time: at once while the Cato
 * says it has more, a few times a second otherwise.
 */
export class HidControl {
	constructor(device) {
		this.device = device;
		this.name = device.productName || "Cato";
		this.tag = 0;
		this.queue = []; // { frame, done(err) }, in order
		this.pumping = false;
		this.closed = false;
		this.opened = null; // resolve(true) when the Cato says the session is open
		this.onshell = null; // (Uint8Array) => void
		this.onsmp = null; // (Uint8Array) => void, pieces of MCUmgr packets
		this.onclose = null; // (reason) => void, when it goes by itself: "taken" or "gone"
		this.orientation = new OrientationSource(this);
	}

	frame(channel, payload = new Uint8Array(0), more = false) {
		const frame = new Uint8Array(FRAME);

		frame[0] = channel | (more ? MORE : 0);
		frame[1] = payload.length;
		frame[3] = this.tag;
		frame.set(payload, HEADER);
		return frame;
	}

	/** Opens a session; rejects if the Cato does not answer. */
	async open() {
		if (!this.device.opened) {
			await this.device.open();
		}
		// Any but 0, and not the tag of a session this page had before.
		const before = this.tag;

		do {
			this.tag = 1 + Math.floor(Math.random() * 255);
		} while (this.tag === before);
		const opened = new Promise((resolve) => {
			this.opened = resolve;
			setTimeout(() => resolve(false), OPEN_WAIT_MS);
		});

		this.queue.unshift({ frame: this.frame(CH.CONTROL, Uint8Array.of(OP.OPEN)), done: () => {} });
		this.pump();
		if (!await opened) {
			await this.close(false);
			throw new Error("The Cato did not open its control channel");
		}
		this.opened = null;
		return this;
	}

	/** Queues bytes on a channel, in frames; resolves once all are written. */
	send(channel, bytes) {
		if (this.closed) {
			return Promise.reject(new Error("Not connected"));
		}
		const writes = [];

		for (let at = 0; at < bytes.length; at += PAYLOAD) {
			const end = Math.min(at + PAYLOAD, bytes.length);

			writes.push(new Promise((resolve, reject) => {
				this.queue.push({
					frame: this.frame(channel, bytes.subarray(at, end), end < bytes.length),
					done: (err) => (err ? reject(err) : resolve()),
				});
			}));
		}
		this.pump();
		return Promise.all(writes).then(() => {});
	}

	sendShell(bytes) {
		return this.send(CH.SHELL, bytes);
	}

	sendSmp(packet) {
		return this.send(CH.SMP, packet);
	}

	control(op) {
		return this.send(CH.CONTROL, Uint8Array.of(op)).catch(() => {});
	}

	async readFrame() {
		const view = await this.device.receiveFeatureReport(REPORT);
		let bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);

		// Some systems give the report ID first.
		if (bytes.length === FRAME + 1 && bytes[0] === REPORT) {
			bytes = bytes.subarray(1);
		}
		return bytes;
	}

	/** One frame from the Cato. Returns whether it has more waiting. */
	take(frame) {
		const channel = frame[0] & ~MORE;
		const more = (frame[0] & MORE) !== 0;
		const payload = frame.slice(HEADER, HEADER + Math.min(frame[1], PAYLOAD));

		if (channel === CH.NOTICE) {
			const notice = payload[0];

			if (notice === NOTICE.OPENED && frame[3] === this.tag) {
				this.opened?.(true);
			} else if (!this.opened && (notice === NOTICE.IN_USE || notice === NOTICE.CLOSED)) {
				// Another page (or computer) opened it since, or the Cato
				// ended the session: either way this one is over.
				this.gone(notice === NOTICE.IN_USE ? "taken" : "gone");
			} else if (notice === NOTICE.LINK_SMALL) {
				this.gone("gone");
			}
			return more;
		}
		if (frame[3] !== this.tag || this.opened) {
			return more;
		}
		if (channel === CH.SHELL) {
			this.onshell?.(payload);
		} else if (channel === CH.SMP) {
			this.onsmp?.(payload);
		} else if (channel === CH.ORIENTATION && payload.length >= 8) {
			this.orientation.push(payload);
		}
		return more;
	}

	async pump() {
		if (this.pumping) {
			return;
		}
		this.pumping = true;

		let failures = 0;

		while (!this.closed) {
			try {
				if (this.queue.length) {
					const { frame, done } = this.queue[0];

					try {
						await this.device.sendFeatureReport(REPORT, frame);
					} catch (err) {
						// Tried again below, unless it keeps failing.
						if (failures + 1 >= FAILURES_GONE) {
							this.queue.shift();
							done(err);
						}
						throw err;
					}
					this.queue.shift();
					done(null);
					failures = 0;
					continue;
				}
				const more = this.take(await this.readFrame());

				failures = 0;
				if (!more && !this.queue.length) {
					await sleep(document.hidden ? IDLE_HIDDEN_MS : IDLE_MS);
				}
			} catch (err) {
				if (this.closed) {
					break;
				}
				if (++failures >= FAILURES_GONE || !this.device.opened) {
					console.warn("HID control channel:", err.message);
					this.gone("gone");
					break;
				}
				await sleep(200);
			}
		}
		this.pumping = false;
	}

	/** It went by itself. */
	gone(reason) {
		if (this.closed) {
			return;
		}
		this.close(false).then(() => this.onclose?.(reason));
	}

	/**
	 * Ends the session: with tell, the Cato is told, so that it frees the
	 * channel at once rather than when it has heard nothing for a while.
	 */
	async close(tell = true) {
		if (this.closed) {
			return;
		}
		if (tell && this.device.opened) {
			await this.device.sendFeatureReport(REPORT, this.frame(CH.CONTROL, Uint8Array.of(OP.CLOSE)))
				.catch(() => {});
		}
		this.closed = true;
		this.opened?.(false);
		for (const { done } of this.queue.splice(0)) {
			done(new Error("Not connected"));
		}
	}
}

/**
 * Opens the control channel of a Cato the page has been allowed to use
 * through the computer's connection to it: the one named `prefer` if it is
 * there, else the first. Resolves with null if there is none.
 */
export async function findHidControl(prefer) {
	if (!HID_SUPPORTED) {
		return null;
	}
	const devices = (await navigator.hid.getDevices().catch(() => [])).filter(isControlDevice);

	devices.sort((a, b) => Number(b.productName === prefer) - Number(a.productName === prefer));
	for (const device of devices) {
		try {
			return await new HidControl(device).open();
		} catch {
			// Not answering: off, or out of range while the computer still lists it.
		}
	}
	return null;
}

/** Asks the user to choose the Cato among those the computer is connected to. */
export async function chooseHidControl() {
	const [device] = await navigator.hid.requestDevice({ filters: [CONTROL_FILTER] });

	if (!device) {
		return null;
	}
	return new HidControl(device).open();
}

// ------------------------------------------------------- Control channel ---
//
// The board's Control identity (src/control.c, docs/control-channel.md): a
// Bluetooth identity no device pairs, advertised as "<name> CC", so Chrome's
// record of it never goes stale on Windows. Bluetooth does not encrypt it, so
// the channel does: a key set up once per browser (ECDH P-256, confirmed by
// the user comparing a blink pattern), and every frame of a session sealed
// with AES-128-GCM, its nonce a counter each side keeps. Frame: the channel
// byte, then the payload (sealed once the session is open, with its 16-byte
// tag, the channel byte as associated data).

export const CC_SERVICE = "7c3b0030-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const CC_FRAME = "7c3b0031-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const CC = { SHELL: 1, SMP: 2, NOTICE: 0x7e, CONTROL: 0x7f };
const CC_OP = { NOP: 0, HELLO: 1, ENROL: 2, CLOSE: 3 };
const CC_NOTICE = { SESSION: 1, UNKNOWN: 2, ENROLLED: 3, REFUSED: 4 };
const CC_VERSION = 1;
const CC_TAG = 16;
const CC_FRAME_DEFAULT = 244;
const CC_SUFFIX = " CC";
const CC_CONNECT_MS = 15000;
const CC_ANSWER_MS = 8000;
const CC_ENROL_MS = 20000; // the board works out its half of the key
const CC_RETRY_MS = 4000; // Windows keeps an old link up for a few seconds
const INFO_KEY = "cato cc key v1";
const INFO_SESSION = "cato cc session v1";
const TO_BOARD = [0x48, 0x32, 0x43, 0]; // "H2C"
const TO_HOST = [0x43, 0x32, 0x48, 0]; // "C2H"
const COLOURS = "bgry";

/** Why the board would not go on: refused.reason is one of these. */
export const CC_REFUSED = { 1: "pairing-off", 2: "full", 3: "bad", 4: "failed", 5: "link-small" };

const subtle = () => crypto.subtle;
const concat = (...parts) => {
	const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
	let at = 0;

	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

// The name the identity advertises ends in " CC". A computer that saw it
// before may still show the name the prototype gave it (" Control"): the
// browser keeps a device's name by its address.
const CC_NAME = /\s+(CC|Control)$/;

/** The name of the board a Control identity belongs to. */
export function boardNameOf(device) {
	return (device.name || "").replace(CC_NAME, "");
}

/** Whether a chosen Bluetooth device's name says it is a board's Control identity. */
export function isControlIdentity(device) {
	return CC_NAME.test(device.name || "");
}

/**
 * The colours both sides work out from the key setup, as control.c does:
 * four, each blue, green, red or yellow, two bits of the byte apiece, the
 * first from the lowest.
 */
export function checkPattern(byte) {
	return [0, 1, 2, 3].map((i) => COLOURS[(byte >> (2 * i)) & 3]).join("");
}

async function hkdf(salt, ikm, info, bytes) {
	const base = ikm instanceof CryptoKey ? ikm
		: await subtle().importKey("raw", ikm, "HKDF", false, ["deriveBits"]);

	return new Uint8Array(await subtle().deriveBits(
		{ name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode(info) }, base, bytes * 8));
}

function nonce(direction, counter) {
	const iv = new Uint8Array(12);

	iv.set(direction);
	new DataView(iv.buffer).setBigUint64(4, BigInt(counter), true);
	return iv;
}

export class Refused extends Error {
	constructor(reason) {
		super(`The Cato refused: ${reason}`);
		this.name = "Refused";
		this.reason = reason;
	}
}

/**
 * MyCato's channel to one board's Control identity. open() connects, and
 * sets up a key first if this browser has none for it: keys is keystore.js,
 * confirm(pattern) asks the user whether the board blinks that pattern
 * (resolving true or false), label names this browser to the board. With
 * enrol false (reconnecting by itself, not asked to by the user) no key is
 * set up: open() rejects with Refused("unknown") instead.
 */
export class ControlLink {
	constructor(device, { keys, confirm, label, enrol = true }) {
		this.mayEnrol = enrol;
		this.device = device;
		this.name = boardNameOf(device);
		this.keys = keys;
		this.confirm = confirm;
		this.label = label;
		this.char = null;
		this.closed = false;
		this.state = "hello"; // then "open"
		this.frameMax = CC_FRAME_DEFAULT;
		this.rxChain = Promise.resolve();
		this.txChain = Promise.resolve();
		this.rxCounter = 0;
		this.txCounter = 0;
		this.rxKey = null;
		this.txKey = null;
		this.waiter = null; // resolve(notice payload) of the handshake step under way
		this.onshell = null; // (Uint8Array) => void
		this.onsmp = null; // (Uint8Array) => void, pieces of MCUmgr packets
		this.onclose = null; // (reason) => void, when it goes by itself
		this.orientation = null; // not over this channel yet
		this.onGattGone = () => this.gone("gone");
	}

	/** Connects; again once if Windows drops it straight away. */
	async connect() {
		for (let attempt = 0; ; attempt++) {
			try {
				return await this.connectOnce();
			} catch (err) {
				// NotFoundError: no Control service, so not a Control identity.
				if (attempt >= 1 || this.closed || err instanceof Refused || err.name === "NotFoundError") {
					throw err;
				}
				this.device.gatt.disconnect();
				await sleep(CC_RETRY_MS);
			}
		}
	}

	async connectOnce() {
		// Every step: Windows may never answer one, just after the board restarts.
		const within = (promise, what) => Promise.race([promise, sleep(CC_CONNECT_MS).then(() => {
			throw new Error(`${what}: no answer in time`);
		})]);
		const server = await within(this.device.gatt.connect(), "Connecting");
		const service = await within(server.getPrimaryService(CC_SERVICE), "Finding the Control service");

		this.char = await within(service.getCharacteristic(CC_FRAME), "Finding the Control channel");
		this.char.oncharacteristicvaluechanged = (event) => {
			const value = event.target.value;
			const frame = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();

			// In order: the counters depend on it.
			this.rxChain = this.rxChain.then(() => this.receive(frame)).catch((err) => {
				console.warn("Control channel:", err.message);
				this.gone("gone");
			});
		};
		await within(this.char.startNotifications(), "Starting notifications");
	}

	/** Connects and opens a session, setting up a key first if need be. */
	async open() {
		await this.connect();
		this.device.addEventListener("gattserverdisconnected", this.onGattGone);
		try {
			let record = await this.keys.get(this.device.id);
			let answer = await this.hello(record?.keyId);

			if (answer[0] === CC_NOTICE.UNKNOWN) {
				if (record) {
					// The board no longer has this browser's key (a factory reset).
					await this.keys.remove(this.device.id);
				}
				if (!this.mayEnrol) {
					throw new Refused("unknown");
				}
				if (!answer[1]) {
					throw new Refused("pairing-off");
				}
				record = await this.enrol();
				answer = await this.hello(record.keyId);
			}
			if (answer[0] === CC_NOTICE.REFUSED) {
				throw new Refused(CC_REFUSED[answer[1]] || `reason ${answer[1]}`);
			}
			if (answer[0] !== CC_NOTICE.SESSION) {
				throw new Error("The Cato answered something unexpected");
			}
			await this.session(record.ltk, answer);
			this.openGate();
			// The first sealed frame: tells the board the key is good (and keeps a new one).
			await this.send(CC.CONTROL, Uint8Array.of(CC_OP.NOP));
			return this;
		} catch (err) {
			await this.close(false);
			throw err;
		}
	}

	/** Writes a frame in the clear (before the session). */
	writeClear(bytes) {
		return this.char.writeValueWithoutResponse(bytes);
	}

	/** Waits for the next notice of the handshake. */
	answer(ms = CC_ANSWER_MS) {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.waiter = null;
				reject(new Error("The Cato did not answer"));
			}, ms);

			this.waiter = (payload) => {
				clearTimeout(timer);
				this.waiter = null;
				resolve(payload);
			};
		});
	}

	async hello(keyId) {
		this.nonceHost = crypto.getRandomValues(new Uint8Array(16));
		this.gate = new Promise((resolve) => {
			this.openGate = resolve;
		});
		const answer = this.answer();

		await this.writeClear(concat([CC.CONTROL, CC_OP.HELLO, CC_VERSION],
			keyId ?? new Uint8Array(16), this.nonceHost));
		return answer;
	}

	/** Sets up a key with the board; resolves with its stored record. */
	async enrol() {
		const pair = await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
		const mine = new Uint8Array(await subtle().exportKey("raw", pair.publicKey));
		const label = new TextEncoder().encode(this.label).slice(0, 40);
		const answering = this.answer(CC_ENROL_MS);

		await this.writeClear(concat([CC.CONTROL, CC_OP.ENROL], mine, label));
		const answer = await answering;

		if (answer[0] === CC_NOTICE.REFUSED) {
			throw new Refused(CC_REFUSED[answer[1]] || `reason ${answer[1]}`);
		}
		if (answer[0] !== CC_NOTICE.ENROLLED || answer.length < 1 + 65 + 16) {
			throw new Error("The Cato's key setup answer was not understood");
		}
		const theirs = answer.slice(1, 66);
		const keyId = answer.slice(66, 82);
		const peer = await subtle().importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []);
		const secret = new Uint8Array(await subtle().deriveBits({ name: "ECDH", public: peer }, pair.privateKey, 256));
		const derived = await hkdf(concat(mine, theirs), secret, INFO_KEY, 34);
		const pattern = checkPattern(derived[32]);

		secret.fill(0);
		if (!await this.confirm(pattern)) {
			derived.fill(0);
			throw new Refused("not-confirmed");
		}
		const ltk = await subtle().importKey("raw", derived.subarray(0, 32), "HKDF", false, ["deriveBits"]);
		const record = { deviceId: this.device.id, keyId, ltk, name: this.name, created: new Date().toISOString() };

		derived.fill(0);
		await this.keys.put(record);
		return record;
	}

	async session(ltk, answer) {
		const nonceBoard = answer.slice(2, 18);
		const bytes = await hkdf(concat(this.nonceHost, nonceBoard), ltk, INFO_SESSION, 32);
		const key = (raw) => subtle().importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

		[this.txKey, this.rxKey] = await Promise.all([key(bytes.slice(0, 16)), key(bytes.slice(16, 32))]);
		bytes.fill(0);
		if (answer.length >= 20) {
			this.frameMax = Math.max(1 + CC_TAG + 1, answer[18] | (answer[19] << 8));
		}
		this.rxCounter = 0;
		this.txCounter = 0;
		this.state = "open";
	}

	async receive(frame) {
		if (this.closed || frame.length < 1) {
			return;
		}
		const channel = frame[0] & 0x7f;

		if (this.state !== "open") {
			// In the clear: the handshake's notices.
			if (channel === CC.NOTICE) {
				const payload = frame.slice(1);

				this.waiter?.(payload);
				if (payload[0] === CC_NOTICE.SESSION) {
					// Sealed frames may follow at once: none is read before
					// open() has the session's keys ready.
					await this.gate;
				}
			}
			return;
		}
		const plain = new Uint8Array(await subtle().decrypt({
			name: "AES-GCM", iv: nonce(TO_HOST, this.rxCounter), additionalData: frame.subarray(0, 1), tagLength: 128,
		}, this.rxKey, frame.subarray(1)));

		this.rxCounter++;
		if (channel === CC.SHELL) {
			this.onshell?.(plain);
		} else if (channel === CC.SMP) {
			this.onsmp?.(plain);
		}
	}

	/** Seals and sends bytes on a channel, in frames; resolves once all are written. */
	send(channel, bytes) {
		if (this.closed || this.state !== "open") {
			return Promise.reject(new Error("Not connected"));
		}
		const room = this.frameMax - 1 - CC_TAG;
		const pieces = [];

		for (let at = 0; at < bytes.length || at === 0; at += room) {
			pieces.push(bytes.subarray(at, Math.min(at + room, bytes.length)));
			if (bytes.length === 0) {
				break;
			}
		}
		const result = this.txChain.then(async () => {
			for (let i = 0; i < pieces.length; i++) {
				if (this.closed) {
					throw new Error("Not connected");
				}
				const head = Uint8Array.of(channel | (i < pieces.length - 1 ? 0x80 : 0));
				const counter = this.txCounter++;
				const sealed = new Uint8Array(await subtle().encrypt({
					name: "AES-GCM", iv: nonce(TO_BOARD, counter), additionalData: head, tagLength: 128,
				}, this.txKey, pieces[i]));

				// A write that fails is never sealed again with the same counter:
				// the session ends instead.
				try {
					await this.char.writeValueWithoutResponse(concat(head, sealed));
				} catch (err) {
					this.gone("gone");
					throw err;
				}
			}
		});

		this.txChain = result.catch(() => {});
		return result;
	}

	sendShell(bytes) {
		return this.send(CC.SHELL, bytes);
	}

	sendSmp(packet) {
		return this.send(CC.SMP, packet);
	}

	gone(reason) {
		if (this.closed) {
			return;
		}
		this.close(false).then(() => this.onclose?.(reason));
	}

	/** Ends the session and the connection; with tell, the board is told first. */
	async close(tell = true) {
		if (this.closed) {
			return;
		}
		if (tell && this.state === "open") {
			await this.send(CC.CONTROL, Uint8Array.of(CC_OP.CLOSE)).catch(() => {});
		}
		this.closed = true;
		this.waiter = null;
		this.openGate?.();
		this.device.removeEventListener("gattserverdisconnected", this.onGattGone);
		if (this.char) {
			this.char.oncharacteristicvaluechanged = null;
		}
		this.device.gatt.disconnect();
	}
}
