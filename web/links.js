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
