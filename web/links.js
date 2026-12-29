// SPDX-License-Identifier: MIT
//
// The one way MyCato reaches a Cato: ControlLink, the Cato's Admin Link
// over Bluetooth (firmware 0.7.3 and later, src/control.c). It carries the
// shell, MCUmgr (upgrades, files), the orientation stream, the battery, the
// 6D position and the microphone, with a key of its own and every frame
// sealed. Nothing pairs with it. Over USB, MyCato only writes firmware onto
// the drive of a Cato in update mode (usb.js).

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// ------------------------------------------------------- Control channel ---
//
// The board's Admin Link (src/control.c, docs/control-channel.md): a
// Bluetooth identity no device pairs, advertised under the board's name, so
// Chrome's record of it never goes stale on Windows. Bluetooth does not encrypt it, so
// the channel does: a key set up once per browser (ECDH P-256, which the
// Cato keeps only once the colours it shows for the setup are entered or it
// is shaken), and every frame of a session sealed
// with AES-128-GCM, its nonce a counter each side keeps. Frame: the channel
// byte, then the payload (sealed once the session is open, with its 16-byte
// tag, the channel byte as associated data).

export const CC_SERVICE = "7c3b0030-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const CC_FRAME = "7c3b0031-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const CC = { SHELL: 1, SMP: 2, ORIENTATION: 3, STATUS: 4, AUDIO: 5, CHANGED: 6, NOTICE: 0x7e, CONTROL: 0x7f };

/**
 * What a "changed" frame (firmware 0.9.4) says changed on the board: a mask
 * of these. It never says what to: MyCato reads again what it shows.
 */
export const CHANGED = {
	BONDS: 1 << 0, DEVICES: 1 << 1, BROKEN: 1 << 2, KEYS: 1 << 3, NAME: 1 << 4,
	BLINK: 1 << 5, IMU: 1 << 6, HID: 1 << 7, TV: 1 << 8, MIC: 1 << 9, TAP: 1 << 10,
	GESTURE: 1 << 11, // firmware 0.12.2: a gesture seen while the Gestures or Movement tab watches
	START: 1 << 12, // firmware 0.16.9: Tune's names and steps
	PROFILES: 1 << 13, // firmware 0.29.1: the profiles, or the one in use
};
const CC_OP = {
	NOP: 0, HELLO: 1, ENROL: 2, CLOSE: 3, ORIENTATION_ON: 4, ORIENTATION_OFF: 5, AUDIO_ON: 6, AUDIO_OFF: 7,
	TAKEOVER: 8, COLOURS: 9,
};
const CC_NOTICE = { SESSION: 1, UNKNOWN: 2, ENROLLED: 3, REFUSED: 4, BUSY: 5, TAKEN: 6, READY: 7, SHAKEN: 8, COLOURS: 9 };
// In the key setup's answer (firmware 0.12.2): the key is kept only once the Cato is shaken,
const ENROLLED_SHAKE = 1;
// or (firmware 0.16.5) once the colours it shows, at random for this setup, are entered: whichever first.
const ENROLLED_COLOURS = 2;
// (firmware 0.16.6) Every place for a key is taken: the one used least recently goes once this one is kept.
const ENROLLED_REPLACES = 4;
// The answer to colours entered, unless they were right (then SHAKEN).
const COLOURS_TOO_SOON = 1;
// The services the tabs know from a Bluetooth connection, and what of them
// the Control channel stands in for (ControlLink.server).
const BATTERY_SERVICE = "battery_service";
const BATTERY_LEVEL = "battery_level";
const ORIENTATION_SERVICE = "7c3b0001-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const ORIENTATION_6D = "7c3b0003-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const AUDIO_SERVICE = "7c3b0010-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const AUDIO_STREAM = "7c3b0011-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const STATUS_WAIT_MS = 3000;
const CC_VERSION = 1;
const CC_TAG = 16;
const CC_FRAME_DEFAULT = 244;
const CC_CONNECT_MS = 15000;
const CC_ANSWER_MS = 8000;
const CC_ENROL_MS = 20000; // the board works out its half of the key
const CC_CONFIRM_MS = 180000; // for the user to enter the colours or shake the Cato
const CC_RETRY_MS = 4000; // Windows keeps an old link up for a few seconds
const CC_FREE_MS = 600000; // for another MyCato to let go of the Cato (untilFree())
const CC_STRAY_MS = 1000; // for an answer that may still be on its way (hello())
const CC_BYE_MS = 1000; // to tell the Cato that this MyCato is going (close())
const INFO_KEY = "cato cc key v1";
const INFO_SESSION = "cato cc session v1";
const INFO_COLOURS = "cato cc colours v1";
const TO_BOARD = [0x48, 0x32, 0x43, 0]; // "H2C"
const TO_HOST = [0x43, 0x32, 0x48, 0]; // "C2H"

/** Why the board would not go on: refused.reason is one of these. */
export const CC_REFUSED = { 1: "pairing-off", 2: "full", 3: "bad", 4: "failed", 5: "link-small", 6: "not-shaken" };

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

// The Admin Link advertises the board's own name. Up to firmware 0.9.0 it
// ended in " CC", and in the prototype in " Control"; the browser keeps a
// device's name by its address, so a computer that saw it then may still
// show it so.
const CC_NAME = /\s+(CC|Control)$/;

/** The name of the board an Admin Link belongs to. */
export function boardNameOf(device) {
	return (device.name || "").replace(CC_NAME, "");
}

// Chrome on a Mac counts the service lookups it has under way for a device,
// and never resets the count when the link drops in the middle of one: every
// lookup on every later connection then waits for ever, until Chrome is quit
// (BluetoothLowEnergyDeviceMac::discovery_pending_count_; decision 90). A
// lookup starts by itself as soon as the link is up and ends when
// getPrimaryService() answers. So a link is never let go in the middle of
// one here: it is once the lookup has ended, or LOOKUP_SETTLE_MS later. The
// next connection to that Cato waits for it: letting go late would cut it off.
const LOOKUP_SETTLE_MS = 5000;
const ON_MAC = /Mac/.test(navigator.platform ?? "");
const settling = new Map(); // device id → the promise of its link let go

function letGo(device, lookup) {
	if (!lookup) {
		device.gatt.disconnect();
		return;
	}
	const done = Promise.race([lookup, sleep(LOOKUP_SETTLE_MS)]).then(() => {
		if (settling.get(device.id) === done) {
			settling.delete(device.id);
		}
		device.gatt.disconnect();
	});

	settling.set(device.id, done);
}

// Nor does disconnect() stop a connection still being made, but in the newest
// Chrome: it comes up later all the same, with nobody using it, and the Cato
// keeps it for 20 s, telling any other MyCato that it is busy. So a link given
// up before it was up is let go once it is, unless a newer link to that Cato
// has taken the connection up meanwhile: newest is the last one to connect.
const newest = new WeakMap(); // device → its ControlLink

function connectFor(link) {
	const { device } = link;
	const up = device.gatt.connect();

	newest.set(device, link);
	up.then((server) => {
		if (link.closed && newest.get(device) === link) {
			letGo(device, server.getPrimaryService(CC_SERVICE).catch(() => {}));
		}
	}, () => {});
	return up;
}

/** The browser connected but its service lookup never answered: see above. */
export class Stuck extends Error {}

/** What Chrome says of a device it no longer has among those it has seen nearby. */
export const GONE_FROM_LIST = /no longer in range/i;

/**
 * Listens for the device's advertisements, for at most ms: resolves "heard"
 * once one comes, "quiet" if none does, "unsupported" if the browser
 * cannot listen (no watchAdvertisements(), or it refuses), and "aborted" at
 * once when signal (an AbortSignal, optional) is aborted: the look given up.
 *
 * Chrome on a Mac lets go of a device it has not heard for a while, and,
 * scanning only while asked to, never hears it again by itself: connecting
 * then fails at once with "Bluetooth Device is no longer in range", however
 * long the Cato has been back (issue 77, after an upgrade's restart).
 * Listening makes it scan, and it then finds the device again.
 */
export async function hearDevice(device, ms, signal = null) {
	if (typeof device.watchAdvertisements !== "function") {
		return "unsupported";
	}
	// Given up (signal): "aborted", at once, listening or not yet.
	if (signal?.aborted) {
		return "aborted";
	}
	const abort = new AbortController();
	let onAdvert = null;
	let onAbort = null;
	const heard = new Promise((resolve) => {
		onAdvert = () => resolve("heard");
		onAbort = () => resolve("aborted");
		device.addEventListener("advertisementreceived", onAdvert);
		signal?.addEventListener("abort", onAbort);
	});

	try {
		await device.watchAdvertisements({ signal: abort.signal });
		return await Promise.race([heard, sleep(ms).then(() => "quiet")]);
	} catch {
		return signal?.aborted ? "aborted" : "unsupported";
	} finally {
		device.removeEventListener("advertisementreceived", onAdvert);
		signal?.removeEventListener("abort", onAbort);
		abort.abort();
	}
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
	constructor(reason, detail = "") {
		super(`The Cato refused: ${reason}`);
		this.name = "Refused";
		this.reason = reason;
		this.detail = detail; // for "busy": the name of the MyCato connected
		this.byUser = false; // the user said no: they need not be told
	}
}

/** Refused because the user would not go on. */
function declined(reason, detail) {
	return Object.assign(new Refused(reason, detail), { byUser: true });
}

/** The MyCato that has the Cato, from the Cato's answer that it is busy. */
const nameOfOther = (answer) => new TextDecoder().decode(answer.slice(1)) || "another MyCato";

/**
 * Something the Control channel carries, looking to the tabs like the
 * Bluetooth characteristic they used to read: notifications started and
 * stopped, "characteristicvaluechanged" with target.value, readValue().
 *
 * The page's tabs are one holder of the notifications; a helper session
 * (helper.js) is another. The board is asked to start when the first wants
 * them and to stop when the last no longer does, so neither stops the
 * other's.
 */
export class StandIn extends EventTarget {
	constructor({ start = null, stop = null, read = null } = {}) {
		super();
		this.value = null;
		this.onStart = start;
		this.onStop = stop;
		this.read = read;
		this.holders = new Set();
	}

	/** Whether who wants the notifications; the board is told when that changes anything. */
	async hold(who, on) {
		const before = this.holders.size;

		if (on) {
			this.holders.add(who);
		} else {
			this.holders.delete(who);
		}
		if (on && before === 0) {
			await this.onStart?.();
		} else if (on) {
			// Asked again by the same holder (as after a failed start): asked of the board again.
			if (before === this.holders.size) {
				await this.onStart?.();
			}
		} else if (before > 0 && this.holders.size === 0) {
			await this.onStop?.();
		}
		return this;
	}

	async startNotifications() {
		return this.hold("page", true);
	}

	async stopNotifications() {
		return this.hold("page", false);
	}

	async readValue() {
		return this.read ? this.read() : this.value;
	}

	push(view) {
		this.value = view;
		this.dispatchEvent(new Event("characteristicvaluechanged"));
	}
}

export const view = (bytes) => new DataView(Uint8Array.from(bytes).buffer);

// The status's flags (its fourth byte, firmware 0.16.4; src/control.c).
const STATUS_CHARGING = 0x01;

/** The battery stand-in's value: the level, and 1 or 0 for charging if the board says. */
export const batteryBytes = (status) => (status.length >= 4
	? [status[0], status[3] & STATUS_CHARGING ? 1 : 0]
	: [status[0]]);

/**
 * What battery.js, face.js and mic.js take for a Bluetooth GATT server, made
 * of stand-ins ({ battery, face, audio }, audio left out where there is none):
 * { server, orientationService }.
 */
export function standInServer(device, { battery, face, audio = null }) {
	const service = (uuid, characteristic) => ({
		uuid,
		getCharacteristic: async (wanted) => {
			if (wanted !== characteristic.uuid) {
				throw new DOMException("No such characteristic", "NotFoundError");
			}
			return characteristic.standIn;
		},
	});
	const services = {
		[BATTERY_SERVICE]: service(BATTERY_SERVICE, { uuid: BATTERY_LEVEL, standIn: battery }),
		[ORIENTATION_SERVICE]: service(ORIENTATION_SERVICE, { uuid: ORIENTATION_6D, standIn: face }),
	};

	if (audio) {
		services[AUDIO_SERVICE] = service(AUDIO_SERVICE, { uuid: AUDIO_STREAM, standIn: audio });
	}
	return {
		server: {
			device,
			getPrimaryService: async (uuid) => {
				if (!services[uuid]) {
					throw new DOMException("No such service", "NotFoundError");
				}
				return services[uuid];
			},
		},
		orientationService: services[ORIENTATION_SERVICE],
	};
}

/**
 * MyCato's channel to one Cato's Admin Link. open() connects, and
 * sets up a key first if this browser has none for it. Keys is keystore.js;
 * recall() resolves with the keys that may be this Cato's although the browser
 * has another id for it now, the likeliest first, as { record, likely }.
 * confirm({ done, check, count }) asks the user to enter the count colours
 * the Cato shows or to shake it, until the promise done settles (true once
 * the Cato says either happened), resolving true then and false if the user
 * gives up. check is null if the Cato only takes a shake (firmware before
 * 0.16.5), or else check(colours) sends the letters entered and resolves
 * with { right } or { right: false, waitS, tooSoon }. Label names this browser to the board. With
 * enrol false (reconnecting by itself, not asked to by the user) no key is
 * set up: open() rejects with Refused("unknown") instead.
 *
 * While another MyCato has the Cato, takeover(its name, gone) asks the user
 * whether to take it over, with a key, unless gone resolves first: it has let
 * go. Without a key the Cato knows, wait(its name, free, known) says that it
 * must let go there first, until the promise free settles, and resolves false
 * if the user gives up (known: this browser has a key, but not one the Cato
 * still knows).
 *
 * reached() is called once the radio connection is up: the Cato is there,
 * whatever comes of the rest.
 */
export class ControlLink {
	constructor(device, {
		keys, confirm, label, enrol = true, takeover = null, wait = null, recall = null, turn = null, reached = null,
	}) {
		this.mayEnrol = enrol;
		this.recall = recall;
		// () => a promise of release(): MyCato's connections to Catos take
		// turns for the radio connection itself, see open().
		this.turn = turn;
		this.timing = {}; // open()'s steps, see mark()
		this.takeover = takeover; // (name, gone) => Promise<boolean>: may this take over from that MyCato?
		this.wait = wait; // (name, free, known) => Promise<boolean>: until that MyCato lets go
		this.reached = reached;
		this.takenBy = null; // who took the Admin Link from this page
		this.device = device;
		this.name = boardNameOf(device);
		this.keys = keys;
		this.confirm = confirm;
		this.label = label;
		this.char = null;
		this.lookup = null; // the browser's service lookup under way, see letGo()
		this.closed = false;
		// Rejects once closed, so that no step of connecting is waited for in vain.
		this.ended = new Promise((resolve, reject) => {
			this.end = () => reject(new Error("Given up while connecting"));
		});
		this.ended.catch(() => {});
		// While another MyCato has the Cato (whenBusy()): the Cato keeps a second
		// one for a minute only, which is no reason to give up.
		this.patient = false;
		this.dropped = false; // the Cato let this one go meanwhile
		this.freed = false; // it said the other has gone
		this.onfreed = null; // called as it does
		this.nudge = null; // ends the wait under way (nudged())
		this.isNew = false; // open() set up a key
		this.state = "hello"; // then "open"
		this.frameMax = CC_FRAME_DEFAULT;
		this.rxChain = Promise.resolve();
		this.txChain = Promise.resolve();
		// How long sending takes, frame by frame: sealing, and the browser taking the write.
		this.txStats = { frames: 0, sealMs: 0, writeMs: 0, writeMaxMs: 0 };
		this.rxCounter = 0;
		this.txCounter = 0;
		this.rxKey = null;
		this.txKey = null;
		this.waiter = null; // resolve(notice payload) of the handshake step under way
		this.onshell = null; // (Uint8Array) => void
		this.onsmp = null; // (Uint8Array) => void, pieces of MCUmgr packets
		this.onclose = null; // (reason) => void, when it goes by itself: "gone" or "taken"
		this.onchanged = null; // (mask of CHANGED) => void, the board saying what changed
		this.onGattGone = () => {
			if (this.patient) {
				this.dropped = true;
				this.abortWait?.();
				this.nudge?.();
				return;
			}
			this.gone("gone");
		};
		this.status = null; // [battery %, 6D face, 6D bits, flags (from firmware 0.16.4)], once the board has said
		this.statusWaiters = [];
		this.audioPieces = [];
		const op = (code) => () => this.send(CC.CONTROL, Uint8Array.of(code)).catch(() => {});

		this.orientation = new StandIn({ start: op(CC_OP.ORIENTATION_ON), stop: op(CC_OP.ORIENTATION_OFF) });
		// The level, then (firmware 0.16.4) whether it charges: a byte more than
		// the Battery Service's level, which battery.js reads if it is there.
		this.battery = new StandIn({ read: async () => view(batteryBytes(await this.statusNow())) });
		this.face = new StandIn({ read: async () => view((await this.statusNow()).slice(1, 3)) });
		this.audio = new StandIn({ start: op(CC_OP.AUDIO_ON), stop: op(CC_OP.AUDIO_OFF) });
		Object.assign(this, standInServer({ id: device.id, name: this.name }, this));
	}

	/** Connects; again once if Windows drops it straight away. */
	async connect() {
		for (let attempt = 0; ; attempt++) {
			try {
				return await this.connectOnce();
			} catch (err) {
				// NotFoundError: no Control service, so not an Admin Link.
				if (attempt >= 1 || this.closed || err instanceof Refused || err instanceof Stuck || err.name === "NotFoundError") {
					throw err;
				}
				// Dropped from the browser's list of those nearby: where the page
				// cannot listen, only the browser's own list finds it again.
				if (GONE_FROM_LIST.test(err.message) && typeof this.device.watchAdvertisements !== "function") {
					throw err;
				}
				this.device.gatt.disconnect();
				this.retried = err.message;
				await Promise.race([sleep(CC_RETRY_MS), this.ended]);
			}
		}
	}

	async connectOnce() {
		// Every step: Windows may never answer one, just after the board restarts.
		const within = (promise, what) => this.inTime(promise, CC_CONNECT_MS, what);

		this.step = "Bluetooth";
		const server = await within(connectFor(this), "Connecting");

		this.mark("bluetooth");
		if (this.closed) {
			throw new Error("Given up while connecting");
		}
		this.reached?.();
		this.step = "finding the channel";
		const asked = server.getPrimaryService(CC_SERVICE);
		const ended = () => {
			this.lookup = null;
		};

		this.lookup = asked.then(ended, ended);
		const service = await within(asked, "Finding the Control service").catch((err) => {
			// No answer in all that time: nothing left to wait for.
			if (this.lookup && !this.closed) {
				this.lookup = null;
				throw ON_MAC ? new Stuck(err.message) : err;
			}
			throw err;
		});

		if (this.closed) {
			throw new Error("Given up while connecting");
		}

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
		this.mark("channel");
	}

	/**
	 * How long open()'s steps took, for MyCato's connection log: each mark is
	 * the time since the step before, in ms; step is the one under way.
	 */
	mark(name) {
		const now = performance.now();

		this.timing[name] = (this.timing[name] ?? 0) + now - this.markedAt;
		this.markedAt = now;
	}

	/** A step of connecting, for at most ms, and no longer than this link is wanted: a browser may never answer. */
	inTime(promise, ms, what) {
		let timer;
		const late = new Promise((resolve, reject) => {
			timer = setTimeout(() => reject(new Error(`${what}: no answer in time`)), ms);
		});

		return Promise.race([promise, this.ended, late]).finally(() => clearTimeout(timer));
	}

	/** The radio connection and the Admin Link's channel, in turn with MyCato's others. */
	async reach() {
		// One radio connection at a time: the computer catches a Cato's
		// advertisement in the gaps between its other links, and connections
		// made together share those gaps. Only until the channel is found:
		// the hello, a key's setup and the session don't hold up the next.
		this.step = "waiting for its turn";
		const turn = this.turn ? this.turn() : Promise.resolve(() => {});
		const release = await Promise.race([turn, this.ended]).catch((err) => {
			turn.then((pass) => pass()); // given up while waiting for it
			throw err;
		});

		try {
			if (this.closed) {
				throw new Error("Given up before connecting");
			}
			if (this.turn) {
				this.mark("waited");
			}
			this.step = "Bluetooth";
			// The last link to this Cato is let go first, if that is under way.
			await Promise.race([settling.get(this.device.id), this.ended]);
			await this.connect();
		} finally {
			release();
		}
	}

	/** Connects and opens a session, setting up a key first if need be. */
	async open() {
		this.timing = {};
		this.openedAt = this.markedAt = performance.now();
		try {
			await this.reach();
		} catch (err) {
			// Not left connecting, nor connected with no session.
			if (!this.closed) {
				this.closed = true;
				letGo(this.device, this.lookup);
			}
			throw err;
		}
		this.step = "hello";
		this.device.addEventListener("gattserverdisconnected", this.onGattGone);
		try {
			const own = await this.keys.get(this.device.id);
			// None: the browser may have a new id for a Cato it has a key for,
			// as Chrome does each time it starts, unless a flag is on. The
			// Cato is asked about those keys, one after another (decision 116).
			const others = own || !this.mayEnrol || !this.recall ? [] : await this.recall();
			const records = own ? [own] : others.map(({ record }) => record);
			let { record, answer } = await this.greet(records);

			this.mark("hello");
			if (answer[0] === CC_NOTICE.BUSY) {
				this.step = "busy";
				({ record, answer } = await this.whenBusy(answer, records,
					Boolean(own) || others.some(({ likely }) => likely)));
				this.mark("busy");
			}
			this.step = "session";
			if (answer[0] === CC_NOTICE.UNKNOWN) {
				if (own) {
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
				this.isNew = true;
				answer = await this.hello(record.keyId);
			}
			this.checkAnswer(answer);
			if (answer[0] !== CC_NOTICE.SESSION) {
				throw new Error(`The Cato answered something unexpected (${answer[0]})`);
			}
			await this.session(record.ltk, answer);
			this.mark("session");
			this.step = null;
			this.keyId = record.keyId;
			this.openGate();
			// The first sealed frame: tells the board the key is good (and keeps a new one).
			await this.inTime(this.send(CC.CONTROL, Uint8Array.of(CC_OP.NOP)), CC_ANSWER_MS, "Sending");
			if (record.deviceId !== this.device.id) {
				// Kept under the browser's id of now as well. The other stays until
				// what else is kept by it has gone over (app.js, sameCato()).
				await this.keys.put({ ...record, deviceId: this.device.id }).catch(() => {});
			}
			return this;
		} catch (err) {
			await this.close(false);
			throw err;
		}
	}

	/** Fails if the Cato's answer is a no: it refused, or another MyCato took it over just then. */
	checkAnswer(answer) {
		if (answer[0] === CC_NOTICE.TAKEN) {
			throw new Refused("busy", nameOfOther(answer));
		}
		if (answer[0] === CC_NOTICE.REFUSED) {
			throw new Refused(CC_REFUSED[answer[1]] || `reason ${answer[1]}`);
		}
	}

	/**
	 * Says hello with each of these keys until the Cato knows one, which opens
	 * a session: { record, answer }, the Cato's answer; or its answer that it
	 * knows none, and a null record. Another MyCato having it, the first
	 * answer says so, whichever the key.
	 */
	async greet(records) {
		let answer;

		for (const record of records.length ? records : [null]) {
			answer = await this.hello(record?.keyId);
			if (answer[0] !== CC_NOTICE.UNKNOWN) {
				return { record, answer };
			}
		}
		return { record: null, answer };
	}

	/**
	 * Another MyCato has the Cato, and only one can. Never taken from it when
	 * reconnecting by itself. Otherwise, with a key the Cato is likely to know,
	 * it is taken over, if the user agrees; without, this one waits until the
	 * other lets go. Resolves as greet() does, once the Cato is this MyCato's.
	 */
	async whenBusy(answer, records, likely) {
		const other = nameOfOther(answer);

		if (!this.mayEnrol) {
			throw new Refused("busy", other);
		}
		this.patient = true;
		try {
			if (likely && this.takeover) {
				// The other going meanwhile answers it.
				const gone = new Promise((resolve) => {
					this.onfreed = () => resolve(true);
				});

				if (!this.freed && !await this.takeover(other, gone)) {
					throw declined("busy", other);
				}
				const taken = await this.takeOver(records);

				if (taken) {
					return taken;
				}
			}
			if (!this.wait) {
				throw new Refused("busy-new", other);
			}
			return await this.untilFree(records, other, likely);
		} finally {
			this.patient = false;
		}
	}

	/** Takes the Cato over with the first of these keys it knows: as greet() does, or null if it knows none. */
	async takeOver(records) {
		for (let tries = 0; ; tries++) {
			try {
				// The question may have been open for longer than the Cato waits.
				if (this.dropped) {
					await this.again();
					const greeted = await this.greet(records);

					if (greeted.answer[0] !== CC_NOTICE.BUSY) {
						return greeted; // the other has gone meanwhile
					}
				}
				for (const record of records) {
					const answer = await this.asked(concat([CC.CONTROL, CC_OP.TAKEOVER], record.keyId));

					// Still busy: not a key it knows. Anything else: the other has
					// gone, made to or by itself, and hello says which key it knows.
					if (answer[0] !== CC_NOTICE.BUSY) {
						return await this.greet([record, ...records.filter((one) => one !== record)]);
					}
				}
				return null;
			} catch (err) {
				// Let go by the Cato just then.
				if (tries >= 1 || this.closed || !this.wasDropped()) {
					throw err;
				}
			}
		}
	}

	/** Whether the link has dropped, which a write may say before the browser's event does. */
	wasDropped() {
		this.dropped ||= !this.device.gatt.connected;
		return this.dropped;
	}

	/**
	 * Stays connected, as the second MyCato, until the first lets go of the
	 * Cato, which then says that this one's turn has come (READY); as greet()
	 * does, then. Let go by the Cato meanwhile, it connects again.
	 */
	async untilFree(records, other, known) {
		const late = performance.now() + CC_FREE_MS;
		let given = false;
		let settle;
		const free = new Promise((resolve) => {
			settle = resolve;
		});

		this.wait(other, free, known).then((went) => {
			if (!went) {
				given = true;
				this.end();
				this.abortWait?.();
				this.nudge?.();
			}
		});
		let trouble = null; // the last try's

		try {
			for (;;) {
				if (!given && !this.closed && !this.dropped && !this.freed) {
					await this.nudged(late - performance.now());
				}
				if (given || this.closed) {
					throw declined("busy-new", other);
				}
				if (performance.now() >= late) {
					throw trouble ?? new Refused("busy-new", other);
				}
				try {
					if (this.wasDropped()) {
						await this.again();
					}
					this.freed = false;
					const greeted = await this.greet(records);

					trouble = null;
					if (greeted.answer[0] !== CC_NOTICE.BUSY && !given) {
						return greeted;
					}
				} catch (err) {
					if (err instanceof Stuck || err.name === "NotFoundError") {
						throw err;
					}
					// Out of reach for a moment, or let go just then: once more,
					// on a new connection, after a while.
					trouble = err;
					letGo(this.device, this.lookup);
					this.dropped = true;
					if (!given && !this.closed) {
						await this.nudged(CC_RETRY_MS);
					}
				}
			}
		} finally {
			settle(true);
		}
	}

	/** Connects again, the Cato having let this MyCato go while another had it. */
	async again() {
		if (this.char) {
			this.char.oncharacteristicvaluechanged = null;
		}
		this.txChain = Promise.resolve(); // the last connection's writes went with it
		await this.reach();
		this.step = "busy";
		this.dropped = false;
		this.freed = false;
	}

	/** Until something happens (READY, the link dropped, the user giving up), for at most ms. */
	nudged(ms) {
		return new Promise((resolve) => {
			const timer = setTimeout(() => this.nudge?.(), ms);

			this.nudge = () => {
				clearTimeout(timer);
				this.nudge = null;
				resolve();
			};
		});
	}

	/**
	 * Writes a frame in the clear (before the session), once the one before is
	 * written: Android takes one at a time, and fails a second.
	 */
	writeClear(bytes) {
		const { char } = this;
		const written = this.txChain.then(() => char.writeValueWithoutResponse(bytes));

		this.txChain = written.catch(() => {});
		return written;
	}

	/** Waits for the next notice of the handshake. */
	answer(ms = CC_ANSWER_MS) {
		return new Promise((resolve, reject) => {
			// This wait's own, and no later one's, is what ends here.
			const over = () => {
				clearTimeout(timer);
				if (this.waiter === waiter) {
					this.waiter = null;
				}
				if (this.abortWait === abort) {
					this.abortWait = null;
				}
			};
			const timer = setTimeout(() => {
				over();
				reject(new Error("The Cato did not answer"));
			}, ms);
			const waiter = (payload) => {
				over();
				resolve(payload);
			};
			// Closed meanwhile: given up at once, not when the time runs out.
			const abort = () => {
				over();
				reject(new Error("The connection dropped"));
			};

			this.waiter = waiter;
			this.abortWait = abort;
		});
	}

	/** Writes a frame in the clear, and waits for the notice that answers it. */
	async asked(bytes, ms) {
		const answer = this.answer(ms);
		const { abortWait } = this;

		answer.catch(() => {}); // not written: that is what is thrown
		try {
			// Or not answered in time: the browser may never say it is written.
			await Promise.race([this.writeClear(bytes), answer]);
		} catch (err) {
			abortWait();
			throw err;
		}
		return answer;
	}

	/** Says hello, with a key's id or none: the Cato's answer. */
	async hello(keyId, again = true) {
		this.nonceHost = crypto.getRandomValues(new Uint8Array(16));
		this.gate = new Promise((resolve) => {
			this.openGate = resolve;
		});
		let answer = await this.asked(concat([CC.CONTROL, CC_OP.HELLO, CC_VERSION],
			keyId ?? new Uint8Array(16), this.nonceHost));

		// Late answers to the key's setup (its colours checked and the Cato
		// shaken at once, say) are none to this.
		while (answer[0] === CC_NOTICE.SHAKEN || answer[0] === CC_NOTICE.COLOURS) {
			answer = await this.answer();
		}
		// The other MyCato went just as this was asked: that it is this one's
		// turn (READY), or that a takeover came too late ("bad", which a hello
		// never is), is no answer to it. That follows, unless the Cato read the
		// hello while it was still busy: then it is said again.
		if (again && (answer[0] === CC_NOTICE.READY ||
		    (answer[0] === CC_NOTICE.REFUSED && CC_REFUSED[answer[1]] === "bad"))) {
			return await this.answer(CC_STRAY_MS).catch(() => null) ?? this.hello(keyId, false);
		}
		return answer;
	}

	/** Sets up a key with the board; resolves with its stored record. */
	async enrol() {
		const pair = await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
		const mine = new Uint8Array(await subtle().exportKey("raw", pair.publicKey));
		const label = new TextEncoder().encode(this.label).slice(0, 40);
		const answer = await this.asked(concat([CC.CONTROL, CC_OP.ENROL], mine, label), CC_ENROL_MS);

		this.checkAnswer(answer);
		if (answer[0] !== CC_NOTICE.ENROLLED || answer.length < 1 + 65 + 16) {
			throw new Error("The Cato's key setup answer was not understood");
		}
		const theirs = answer.slice(1, 66);
		const keyId = answer.slice(66, 82);
		const peer = await subtle().importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []);
		const secret = new Uint8Array(await subtle().deriveBits({ name: "ECDH", public: peer }, pair.privateKey, 256));
		const derived = await hkdf(concat(mine, theirs), secret, INFO_KEY, 32);

		secret.fill(0);
		// Firmware before 0.12.2 does not ask to be shaken, nor does any for the first key: kept at once.
		if (answer.length > 82 && (answer[82] & (ENROLLED_SHAKE | ENROLLED_COLOURS))) {
			const watch = this.watchConfirm(derived, Boolean(answer[82] & ENROLLED_COLOURS));
			let confirmed = false;

			try {
				confirmed = await this.confirm({
					done: watch.done, check: watch.check, count: answer[83] || 0,
					replaces: Boolean(answer[82] & ENROLLED_REPLACES),
				});
			} finally {
				watch.stop();
			}
			if (!confirmed) {
				derived.fill(0);
				throw watch.over() ?? declined("not-confirmed");
			}
		}
		const ltk = await subtle().importKey("raw", derived, "HKDF", false, ["deriveBits"]);
		const record = { deviceId: this.device.id, keyId, ltk, name: this.name, created: new Date().toISOString() };

		derived.fill(0);
		await this.keys.put(record);
		return record;
	}

	/**
	 * While a key setup waits for its colours or a shake: done resolves true
	 * once the Cato says it is confirmed, false if CC_CONFIRM_MS goes by, the
	 * link closes or stop() is called. check(colours) proves the letters
	 * entered with the key set up (derived), without sending them.
	 */
	watchConfirm(derived, colours) {
		let settle;
		let over = null; // why it ended with no answer, if the user did not end it: a Refused
		let reply = null; // resolve() of the check under way
		const done = new Promise((resolve) => {
			settle = resolve;
		});
		const finish = (value) => {
			clearTimeout(timer);
			if (this.waiter === onNotice) {
				this.waiter = null;
				this.abortWait = null;
			}
			reply?.(null);
			reply = null;
			settle(value);
		};
		const timer = setTimeout(() => {
			over ??= new Refused("not-confirmed");
			finish(false);
		}, CC_CONFIRM_MS);
		const onNotice = (payload) => {
			if (payload[0] === CC_NOTICE.SHAKEN) {
				finish(true);
			} else if (payload[0] === CC_NOTICE.TAKEN) {
				over ??= new Refused("busy", nameOfOther(payload));
				finish(false);
			} else if (payload[0] === CC_NOTICE.COLOURS && payload.length >= 4) {
				const answered = reply;

				reply = null;
				answered?.(payload);
			}
		};

		this.waiter = onNotice;
		this.abortWait = () => {
			over ??= new Refused("dropped");
			finish(false);
		};
		const check = async (letters) => {
			if (reply) {
				throw new Error("Still checking the colours entered before");
			}
			let late = null;
			const answered = new Promise((resolve, reject) => {
				late = setTimeout(() => reject(new Error("The Cato did not answer")), CC_ANSWER_MS);
				reply = resolve;
			});
			const mine = reply;

			answered.catch(() => {}); // not sent: that is what is thrown
			try {
				const proof = await hkdf(new TextEncoder().encode(letters), derived, INFO_COLOURS, 16);
				// Right: the Cato says it is confirmed (done), in place of an answer.
				const payload = await Promise.race([answered, done.then(() => null),
					this.writeClear(concat([CC.CONTROL, CC_OP.COLOURS], proof)).then(() => answered)]);

				if (payload === null) {
					return { right: await done };
				}
				return { right: false, tooSoon: payload[1] === COLOURS_TOO_SOON, waitS: payload[2] | (payload[3] << 8) };
			} finally {
				clearTimeout(late);
				if (reply === mine) {
					reply = null;
				}
			}
		};

		return { done, check: colours ? check : null, stop: () => finish(false), over: () => over };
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

				if (payload[0] === CC_NOTICE.READY && !this.waiter) {
					this.freed = true;
					this.onfreed?.();
					this.nudge?.();
				}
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
		} else if (channel === CC.ORIENTATION && plain.length >= 8) {
			// The quaternion as the characteristic had it, then the 6D position
			// and, firmware 0.20.4 on, the game controller (padview.js).
			this.orientation.push(view(plain));
		} else if (channel === CC.CHANGED && plain.length >= 4) {
			// What the page does about it is no reason to end the session.
			try {
				this.onchanged?.(new DataView(plain.buffer, plain.byteOffset, 4).getUint32(0, true));
			} catch (err) {
				console.warn("What changed:", err);
			}
		} else if (channel === CC.STATUS && plain.length >= 3) {
			this.onStatus(plain);
		} else if (channel === CC.AUDIO) {
			// A frame, in pieces while bit 7 is set.
			this.audioPieces.push(plain);
			if (!(frame[0] & 0x80)) {
				this.audio.push(view(concat(...this.audioPieces)));
				this.audioPieces = [];
			}
		} else if (channel === CC.NOTICE && plain[0] === CC_NOTICE.TAKEN) {
			// Another MyCato took over, by its user's say-so: this one does not come back.
			this.takenBy = new TextDecoder().decode(plain.slice(1)) || "another MyCato";
			this.gone("taken");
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

	/** The status, waiting a little for the board's first. */
	statusNow() {
		if (this.status) {
			return Promise.resolve(this.status);
		}
		return new Promise((resolve, reject) => {
			this.statusWaiters.push(resolve);
			setTimeout(() => reject(new Error("No status from the Cato")), STATUS_WAIT_MS);
		});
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
				const sealStarted = performance.now();
				const sealed = new Uint8Array(await subtle().encrypt({
					name: "AES-GCM", iv: nonce(TO_BOARD, counter), additionalData: head, tagLength: 128,
				}, this.txKey, pieces[i]));
				const writeStarted = performance.now();

				// A write that fails is never sealed again with the same counter:
				// the session ends instead.
				try {
					await this.char.writeValueWithoutResponse(concat(head, sealed));
				} catch (err) {
					this.gone("gone");
					throw err;
				}
				const stats = this.txStats;
				const wrote = performance.now() - writeStarted;

				stats.frames++;
				stats.sealMs += writeStarted - sealStarted;
				stats.writeMs += wrote;
				stats.writeMaxMs = Math.max(stats.writeMaxMs, wrote);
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
			// A courtesy: the Cato sees it go all the same. Not waited for in
			// vain, behind a write that the browser never says is written.
			await Promise.race([this.send(CC.CONTROL, Uint8Array.of(CC_OP.CLOSE)).catch(() => {}), sleep(CC_BYE_MS)]);
			if (this.closed) {
				return; // gone by itself meanwhile
			}
		}
		this.closed = true;
		this.end();
		this.waiter = null;
		this.abortWait?.();
		this.nudge?.();
		this.openGate?.();
		this.device.removeEventListener("gattserverdisconnected", this.onGattGone);
		if (this.char) {
			this.char.oncharacteristicvaluechanged = null;
		}
		letGo(this.device, this.lookup);
	}
}
