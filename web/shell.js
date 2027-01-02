// SPDX-License-Identifier: MIT
//
// Runs shell commands for the GUI over the same byte stream as the console.
//
// A command is typed for the user (after Ctrl-U, to clear anything already on
// the line), and everything the board sends until its next prompt is collected
// as the reply. No browser APIs, so this module also runs under Node.
//
// What someone types in the console goes through here too (type()), as both use
// the one line the Cato has. A command of the GUI's waits for the reply to what
// was typed; what is typed while one runs is sent after it; and a line typed
// halfway, which Ctrl-U cleared, is put back.

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const ERROR_COLOUR = "\x1b[1;31m";
// The prompt is the board's name, which may hold any characters, then ":~$ ".
const PROMPT = /:~\$ $/;
const LOG_LINE = /^\[\d\d:\d\d:\d\d\.\d{3},\d{3}\] <\w+> /;
const CLEAR_LINE = "\x15";
const TYPED_MS = 4000; // for the reply to what was typed: some run on and on
const EDITED_MS = 5000; // after the last key, for a line that can't be put back to be finished
const ECHO_MS = 1000; // for the Cato to show a line put back
const SHOWN_MS = 500; // after the last key, for it to show on the screen

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class ShellError extends Error {}

/**
 * Whether a command failed because this firmware does not have it, as
 * Zephyr's shell says: a command it does not know, a group of commands
 * given no subcommand it knows, or more words than the command takes.
 * Anything else the command says in red is a real error, not a missing
 * feature: "hid" with no device chosen, say.
 */
export function isMissing(err) {
	return err instanceof ShellError &&
		/command not found|Please specify a subcommand|wrong parameter count/i.test(err.message);
}

/**
 * Matches the board's echo of a command: its characters, then the end of the
 * line. A long command wraps in the board's idea of the terminal, which puts
 * line ends and cursor movements between the characters.
 */
function echoOf(command) {
	const between = "(?:\\x1b\\[[0-9;]*[A-Za-z]|[\\r\\n])*";
	const characters = [...command].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

	return new RegExp(`${characters.join(between)}${between}\\r?\\n`, "g");
}

/**
 * Whether the command's own output is in the shell's error colour. Log
 * lines are left out: the firmware's logs go to the same console, errors in
 * red, and one from elsewhere arriving mid-command is not the command failing.
 * A colour set on a line with no text applies to the next line with some.
 */
function failed(raw) {
	let red = false;

	for (const line of raw.split(/\r?\n/).slice(0, -1)) {
		const text = line.replace(ANSI, "").trim();

		red ||= line.includes(ERROR_COLOUR);
		if (!text) {
			continue;
		}
		if (red && !LOG_LINE.test(text)) {
			return true;
		}
		red = false;
	}
	return false;
}

/**
 * One command is one line of plain characters: a line break in it would start
 * a second one, and a control character edits the line. The fields it is made
 * from are cleaned (textclean.js); this is for what was missed.
 */
function checkCommand(command) {
	if (/[\u0000-\u001f\u007f-\u009f]/.test(command)) {
		throw new Error("That text has characters the Cato cannot take.");
	}
}

/** A command's turn has come. when: false if it is for another Cato than the one shown by now. */
function checkTurn(command, when) {
	checkCommand(command);
	if (when && !when()) {
		throw new Error("Not sent: another Cato is shown");
	}
}

/** What was asked of the Cato was given up (ShellRunner.cancel()): not a fault, and nothing to say. */
export class Cancelled extends Error {
	constructor() {
		super("Cancelled.");
	}
}

export class ShellRunner {
	/**
	 * @param send     async (string) => void, writes to the board
	 * @param display  (Uint8Array) => void, shows console output to the user
	 */
	constructor({ send, display }) {
		this.send = send;
		this.display = display;
		this.decoder = new TextDecoder();
		this.active = null;
		this.queue = Promise.resolve();
		this.asked = new Set(); // () => gives one up: those not answered yet
		// The console's line: what is typed and not entered yet, or null once it
		// was edited in a way not followed here (arrows, Tab, the history).
		this.line = "";
		this.keyAt = 0;
		this.unseen = 0; // keys sent that the Cato has not shown yet
		this.entered = 0; // lines entered and not answered yet
		this.enteredAt = 0;
		this.after = ""; // what came since
		this.holding = false; // a command of the GUI's has the line: what is typed waits
		this.held = "";
		this.cleared = false; // the line was cleared for it
		this.echo = null; // { text, seen, done } of a line put back, kept off the screen
		// In a helper's page (helper.js): (command, { quiet, timeout, fire })
		// => Promise<lines>, run by the user's page on its Cato instead.
		this.via = null;
	}

	/** Every chunk received from the board goes through here. */
	feed(bytes) {
		const active = this.active;

		if (this.echo) {
			const echo = this.echo;

			echo.seen += this.decoder.decode(bytes, { stream: true });
			if (echo.seen.replace(ANSI, "").replace(/[\r\n]/g, "").includes(echo.text)) {
				echo.done();
			}
			return;
		}
		if (!active || !active.quiet) {
			this.display(bytes);
		}
		if (!active) {
			const text = this.decoder.decode(bytes, { stream: true });

			this.unseen = Math.max(0, this.unseen - Math.max(1, text.replace(ANSI, "").length));
			if (this.entered) {
				this.after += text;
				if (this.after.replace(ANSI, "").split(":~$ ").length > this.entered) {
					this.entered = 0;
				}
			}
			return;
		}

		active.text += this.decoder.decode(bytes, { stream: true });

		// The reply follows the echo of the command and is complete once the
		// prompt is back. Whatever came before the echo is not part of it: after
		// a restart the board first sends what it had waiting, boot messages and
		// a prompt among it.
		let echoEnd = -1;

		for (const match of active.text.matchAll(active.echo)) {
			echoEnd = match.index + match[0].length;
		}
		if (echoEnd < 0) {
			return;
		}

		const raw = active.text.slice(echoEnd);
		const reply = raw.replace(ANSI, "");

		if (!PROMPT.test(reply) && !(active.until?.test(reply) && !failed(raw))) {
			return;
		}

		const lines = reply
			.split(/\r?\n/)
			.slice(0, -1)
			.map((line) => line.trimEnd())
			.filter((line) => line !== "" && !LOG_LINE.test(line));

		this.finish(active, failed(raw)
			? new ShellError(lines.join(" ") || "Command failed")
			: null, lines);
	}

	/** What was typed in the console: sent now, or once the GUI's command is done. */
	type(text) {
		if (this.holding) {
			this.held += text;
			return Promise.resolve();
		}
		this.keyAt = Date.now();
		this.unseen += text.length;
		for (const key of text) {
			if (key === "\r" || key === "\n") {
				this.after = this.entered ? this.after : "";
				this.entered++;
				this.enteredAt = this.keyAt;
				this.line = "";
			} else if (key === "\x03" || key === CLEAR_LINE) {
				this.line = "";
			} else if (key === "\x7f" || key === "\b") {
				this.line = this.line && this.line.slice(0, -1);
			} else if (key < " " || key > "~") {
				this.line = null;
			} else if (this.line !== null) {
				this.line += key;
			}
		}
		return this.send(text);
	}

	/** Until the GUI may have the line: what was entered is answered, and no line is lost that could be finished. */
	async free() {
		while ((this.unseen && Date.now() - this.keyAt < SHOWN_MS) ||
		       (this.entered && Date.now() - this.enteredAt < TYPED_MS) ||
		       (this.line === null && Date.now() - this.keyAt < EDITED_MS)) {
			await pause(20);
		}
		this.entered = this.unseen = 0;
	}

	/** After a command of the GUI's: the line as it was, then what was typed meanwhile. */
	async giveBack(quiet) {
		const line = this.line;
		const cleared = this.cleared;

		this.cleared = false;
		try {
			if (cleared && line === null) {
				// Not known, so gone: a new prompt shows it.
				this.line = "";
				await this.send("\r");
			} else if (cleared && line) {
				let timer = null;
				const shown = quiet && new Promise((resolve) => {
					timer = setTimeout(resolve, ECHO_MS);
					this.echo = { text: line, seen: "", done: resolve };
				});

				await this.send(line);
				await shown;
				clearTimeout(timer);
			}
		} catch {
			// The link went: reset() follows.
		}
		this.echo = null;
		this.holding = false;
		const held = this.held;

		this.held = "";
		if (held) {
			await this.type(held).catch(() => {});
		}
	}

	finish(active, error, lines) {
		if (this.active !== active) {
			return;
		}
		clearTimeout(active.timer);
		this.active = null;
		if (error) {
			active.reject(error);
		} else {
			active.resolve(lines);
		}
	}

	/**
	 * Runs one command and resolves with its output lines. Rejects with a
	 * ShellError carrying the board's message if the command reports an error.
	 * With quiet, the exchange is kept out of the console. With when, it is
	 * asked once the command's turn has come: false, and it is not sent
	 * (another Cato is shown by then). until: a reply with this in it is the
	 * whole of it, for a command after which no prompt comes.
	 */
	run(command, options = {}) {
		let given = false;
		let stop = null;
		const up = new Promise((resolve, reject) => {
			stop = () => {
				given = true;
				reject(new Cancelled());
			};
		});
		const answer = this.take(command, options, () => {
			if (given) {
				throw new Cancelled(); // not sent
			}
		});

		this.asked.add(stop);
		const result = Promise.race([answer, up]).finally(() => this.asked.delete(stop));

		result.catch(() => {}); // not everyone who asks waits for the answer
		return result;
	}

	/**
	 * Gives up all that was asked and not answered: what was not sent is not, and
	 * the reply to what was still ends its turn, so that the next command does not
	 * take it for its own. Those who asked get Cancelled.
	 */
	cancel() {
		for (const stop of [...this.asked]) {
			stop();
		}
	}

	/** run(), in its turn, to its end. */
	take(command, { quiet = false, timeout = 4000, when = null, until = null }, still) {
		const check = () => {
			still();
			checkTurn(command, when);
		};

		if (this.via) {
			const via = this.via;
			const result = this.queue.then(() => {
				check();
				return via(command, { quiet, timeout });
			});

			this.queue = result.catch(() => {});
			return result;
		}
		const result = this.queue.then(() => this.free()).then(check).then(() => new Promise((resolve, reject) => {
			const active = { text: "", echo: echoOf(command), quiet, until, resolve, reject, timer: null };

			active.timer = setTimeout(() => {
				this.finish(active, new Error(`No reply to "${command}"`));
			}, timeout);
			this.active = active;
			this.holding = true;
			this.cleared = true;

			Promise.resolve(this.send(`${CLEAR_LINE}${command}\r`)).catch((err) => {
				this.finish(active, err);
			});
		}));

		this.queue = result.catch(() => {}).then(() => this.giveBack(quiet));
		return result;
	}

	/**
	 * Sends a command that ends the connection (sleep, bootloader), so no
	 * reply is awaited. when: as for run().
	 */
	fire(command, { when = null } = {}) {
		const via = this.via;
		const result = this.queue.then(() => {
			checkTurn(command, when);
			return via ? via(command, { fire: true }) : this.send(`${CLEAR_LINE}${command}\r`);
		});

		this.queue = result.catch(() => {});
		return result;
	}

	/** Call when the link drops: fails whatever is waiting for a reply. */
	reset() {
		if (this.active) {
			this.finish(this.active, new Error("Disconnected"));
		}
		// The next line is another one, perhaps another Cato's.
		this.echo?.done();
		this.line = this.held = this.after = "";
		this.entered = this.unseen = 0;
		this.cleared = false;
		this.decoder = new TextDecoder();
	}
}

/**
 * Runs one command quietly on a Cato's Admin Link that no ShellRunner has, a
 * Cato connected and not shown: resolves and rejects as ShellRunner.run().
 */
export function runOnLink(link, command, options = {}) {
	// One at a time on a link: two would each take the other's reply for theirs.
	const result = (link?.shellTurn || Promise.resolve()).then(() => runNow(link, command, options));

	if (link) {
		link.shellTurn = result.catch(() => {});
	}
	return result;
}

async function runNow(link, command, options) {
	if (!link || link.closed) {
		throw new Error("not connected");
	}
	const encoder = new TextEncoder();
	const runner = new ShellRunner({ send: (text) => link.sendShell(encoder.encode(text)), display: () => {} });
	const before = link.onshell;
	const mine = (bytes) => {
		runner.feed(bytes);
		before?.(bytes);
	};

	link.onshell = mine;
	try {
		return await runner.run(command, { ...options, quiet: true });
	} finally {
		// Not if the Cato has been shown meanwhile: its shell has the link then.
		if (link.onshell === mine) {
			link.onshell = before;
		}
	}
}

// ---------------------------------------------------------- Reply parsers ---

export function parseBlink(lines) {
	const match = /^rate (\d+) ms, pattern (\S+)$/.exec(lines[0] || "");

	if (!match) {
		throw new Error("Unexpected reply to blink");
	}
	return { rate: Number(match[1]), pattern: match[2] };
}

export function parseImu(lines) {
	const sensor = (name) => {
		const line = lines.find((l) => l.startsWith(name)) || "";
		const match = /odr (\S+) Hz, range \+-(\d+) \w+, ([\w-]+) mode/.exec(line);

		if (!match) {
			throw new Error("Unexpected reply to imu");
		}
		return { odr: match[1], range: match[2], mode: match[3] === "low-power" ? "low" : "high" };
	};

	return {
		accel: sensor("accel"),
		gyro: sensor("gyro"),
		saved: (lines.find((l) => l.startsWith("saved")) || "").includes("yes"),
	};
}

export function parseImuRead(lines) {
	const axes = (name) => {
		const line = lines.find((l) => l.startsWith(name)) || "";
		const match = /x=(-?[\d.]+) y=(-?[\d.]+) z=(-?[\d.]+)/.exec(line);

		if (!match) {
			throw new Error("Unexpected reply to imu read");
		}
		return match.slice(1).map(Number);
	};
	const temp = /^temp\s+(-?[\d.]+)/.exec(lines.find((l) => l.startsWith("temp")) || "");
	return { accel: axes("accel"), gyro: axes("gyro"), temp: temp ? Number(temp[1]) : null };
}

export function parseBonds(lines) {
	const summary = /^(\d+) of (\d+) bonds used/.exec(lines.at(-1) || "");

	if (!summary) {
		throw new Error("Unexpected reply to bonds");
	}

	const bonds = lines.slice(0, -1).map((line) => {
		// The name, in quotes, is absent if none was given and on earlier firmware.
		const match = /^(\d+)\s+(\S+ \(\w+\))(\s+\(connected\))?(?:\s+"(.*)")?$/.exec(line);

		if (!match) {
			throw new Error("Unexpected reply to bonds");
		}
		return {
			index: Number(match[1]),
			address: match[2],
			connected: Boolean(match[3]),
			name: match[4] || "",
		};
	});

	return {
		bonds,
		used: Number(summary[1]),
		max: Number(summary[2]),
	};
}

/**
 * The reply to "tap" (firmware 0.10.1): the gesture settings, the last
 * gesture, and each bond's Tapper settings:
 *   gap 400 ms, threshold 9
 *   last 2 taps -z +x, 5 s ago          (or: last none)
 *   1  80:A9:97:09:B1:31 (public)  on  1=click:left  2=key:enter  3=none  4=consumer:playpause
 */
export function parseTap(lines) {
	const head = /^gap (\d+) ms, threshold (\d+)$/.exec(lines[0] || "");
	const lastLine = /^last (?:none|(\d) taps? ((?:[+-][xyz?] ?)+), (\d+) s ago)$/.exec(lines[1] || "");

	if (!head || !lastLine) {
		throw new Error("Unexpected reply to tap");
	}
	const devices = lines.slice(2).map((line) => {
		const match = /^(\d+)\s+(\S+ \(\w+\))\s+(on|off)\s+1=(\S+)\s+2=(\S+)\s+3=(\S+)\s+4=(\S+)$/.exec(line);

		if (!match) {
			throw new Error("Unexpected reply to tap");
		}
		const action = (text) => {
			const [kind, ...rest] = text.split(":");

			return { kind, value: rest.join(":") };
		};

		return {
			index: Number(match[1]),
			address: match[2],
			on: match[3] === "on",
			actions: match.slice(4, 8).map(action),
		};
	});

	return {
		gapMs: Number(head[1]),
		threshold: Number(head[2]),
		last: lastLine[1] ? {
			count: Number(lastLine[1]),
			directions: lastLine[2].trim().split(/\s+/),
			agoSeconds: Number(lastLine[3]),
		} : null,
		devices,
	};
}

/**
 * The reply to "tap panel" (firmware 0.11.1): the Pointer tab's mouse
 * buttons, their timing, and the action pressed that has not finished yet:
 *   guard 1000 ms, idle 500 ms, focus off, hand right
 *   pending click:left waiting        (or: pending hold:left acting, pending none)
 *   pending click:left mods 02 waiting   (modifier keys held through it, in hex)
 */
export function parsePanel(lines) {
	const head = /^guard (\d+) ms, idle (\d+) ms, focus (on|off), hand (right|left)$/.exec(lines[0] || "");
	const pending = /^pending (?:none|(\S+)(?: mods ([0-9a-f]{2}))? (waiting|acting))$/.exec(lines[1] || "");

	if (!head || !pending) {
		throw new Error("Unexpected reply to tap panel");
	}
	return {
		guardMs: Number(head[1]),
		idleMs: Number(head[2]),
		focus: head[3] === "on",
		leftHanded: head[4] === "left",
		pending: pending[1]
			? { action: pending[1], modifiers: parseInt(pending[2] || "0", 16), phase: pending[3] }
			: null,
	};
}

/**
 * The reply to "bonds pair" (firmware 0.30.3): { state: "on" (any device may
 * connect), "closed" (only those of the profile in use), "open" (any, for a
 * while) or "waits" (none, until a backup is restored; firmware 0.33.4), left: the
 * seconds of the last two }. Null from earlier firmware, which lists the bonds.
 */
export function parsePairing(lines) {
	const match = lines.length === 1 && /^pairing (?:(on|closed)|(open|waits), (\d+) s left)$/.exec(lines[0]);

	return match ? { state: match[1] ?? match[2], left: Number(match[3] ?? 0) } : null;
}

/**
 * The reply to "bonds call" (firmware 0.30.4):
 *   4 of 4 connected
 *   4F:21:9C:0A:77:E3 (random)  unused 3605 s          the one used least recently first
 *   calling 1C:77:54:01:0B:22 (public), 28 s left      if one is
 * who: [{ address, unused }], calling: an address, or null. Null from earlier firmware, which lists the bonds.
 */
export function parseRoom(lines) {
	const head = /^(\d+) of (\d+) connected$/.exec(lines[0] || "");
	const calling = /^calling (\S+ \(\w+\)), \d+ s left$/.exec(lines.at(-1) || "");
	const who = lines.map((line) => /^(\S+ \(\w+\))  unused (\d+) s$/.exec(line)).filter(Boolean)
		.map(([, address, unused]) => ({ address, unused: Number(unused) }));

	return head ? { connected: Number(head[1]), most: Number(head[2]), who, calling: calling?.[1] ?? null } : null;
}

/**
 * The reply to "bonds broken" (firmware 0.9.3): devices whose pairing with
 * the board is gone though they still have theirs, so they keep trying to
 * connect, newest first, then the count:
 *   1  4F:21:9C:0A:77:E3 (random)  12 tries, last 5 s ago  "Office Mac"
 *   1 broken link
 */
export function parseBroken(lines) {
	const summary = /^(\d+) broken links?$/.exec(lines.at(-1) || "");

	if (!summary) {
		throw new Error("Unexpected reply to bonds broken");
	}
	return lines.slice(0, -1).map((line) => {
		const match = /^(\d+)\s+(\S+ \(\w+\))\s+(\d+) tr(?:y|ies), last (\d+) s ago(?:\s+"(.*)")?$/.exec(line);

		if (!match) {
			throw new Error("Unexpected reply to bonds broken");
		}
		return {
			index: Number(match[1]),
			address: match[2],
			tries: Number(match[3]),
			agoSeconds: Number(match[4]),
			name: match[5] || "",
		};
	});
}

/**
 * The reply to "control keys": the MyCato keys the board keeps, numbered as
 * listed, each with the first four bytes of its id (hex) and its label.
 */
export function parseControlKeys(lines) {
	const summary = /^(\d+) of (\d+) keys used/.exec(lines.at(-1) || "");

	if (!summary) {
		throw new Error("Unexpected reply to control keys");
	}
	// Firmware 0.16.6: the key that goes when one is set up with every place taken.
	const oldest = lines.map((line) => /^least recently used: (\d+)$/.exec(line)).find(Boolean);

	return {
		oldest: oldest ? Number(oldest[1]) : null,
		keys: lines.slice(0, -1).map((line) => /^(\d+)\s+([0-9a-f]{8})\s+"(.*)"$/.exec(line))
			.filter(Boolean)
			.map((match) => ({ index: Number(match[1]), id: match[2], label: match[3] })),
		used: Number(summary[1]),
		max: Number(summary[2]),
	};
}

export function parseHid(lines) {
	const find = (pattern) => lines.map((line) => pattern.exec(line)).find(Boolean);
	const list = (text) => (text.trim() === "none" ? [] : text.trim().split(" "));
	const enabled = find(/^enabled:(.*)$/);
	const hosts = find(/^hosts (\d+), listening to:(.*)$/);
	const rate = find(/^sensor rate (\d+) Hz$/);

	// The paired device the settings are for. Absent on firmware that had one
	// set of settings for every device.
	const peer = find(/^peer (\d+)\s+(\S+ \(\w+\))(?:\s+"(.*)")?, (own|default) settings$/);

	// Absent on firmware before 0.27.2, which had another name for it. Fields
	// newer firmware adds at the end of the line are let be, so that the Pointer
	// tab still shows.
	const pointer = find(
		/^pointer (on|off), speed (\d+) (\d+), accel (\d+) deg\/s, dead zone (\d+(?:\.\d)?) deg\/s, axes (?:auto|(\S+) (\S+)), forward ([+-][xyz])(?:, floor (\d+) counts\/s, ceiling (\d+) counts\/s)?(?:, smoothing (\d+))?(?:, .*)?$/);

	// The joystick: on when the pointer goes by tilt, and its settings.
	const joy = find(/^pointer joystick (on|off), speed (\d+) counts\/s per deg, dead zone (\d+(?:\.\d)?) deg, accel (\d+) deg, range (\d+) deg(?:, .*)?$/);
	// The bond whose pointer settings these follow, or off.
	const sync = find(/^pointer sync (off|\d+)$/);
	// Snoozing: the Cato sends nothing until moved (firmware 0.15.2).
	const snooze = find(/^snooze (on|off)$/);
	// The rest of its sync group, whose settings change with these.
	const syncedWith = find(/^pointer synced with (none|[\d ]+)$/);

	if (!enabled || !hosts || !rate) {
		throw new Error("Unexpected reply to hid");
	}
	return {
		peer: peer && {
			index: Number(peer[1]),
			address: peer[2],
			name: peer[3] || "",
			own: peer[4] === "own",
		},
		pointer: pointer && {
			on: pointer[1] === "on",
			speedX: Number(pointer[2]),
			speedY: Number(pointer[3]),
			accel: Number(pointer[4]),
			deadzone: Number(pointer[5]),
			auto: !pointer[6],
			axisX: pointer[6] || null,
			axisY: pointer[7] || null,
			forward: pointer[8],
			// Counts/s, 0 for none.
			floor: pointer[9] === undefined ? undefined : Number(pointer[9]),
			ceiling: pointer[10] === undefined ? undefined : Number(pointer[10]),
			// 0 (none) to 10.
			smooth: pointer[11] === undefined ? undefined : Number(pointer[11]),
			joystick: joy ? {
				on: joy[1] === "on",
				speed: Number(joy[2]),
				deadzone: Number(joy[3]),
				accel: Number(joy[4]),
				range: Number(joy[5]),
			} : undefined,
			// A bond's number; null: none.
			sync: sync ? (sync[1] === "off" ? null : Number(sync[1])) : undefined,
			// Bond numbers.
			syncedWith: syncedWith ? (syncedWith[1] === "none" ? [] : syncedWith[1].trim().split(/\s+/).map(Number)) : undefined,
		},
		// undefined: firmware without Snooze.
		snooze: snooze ? snooze[1] === "on" : undefined,
		enabled: list(enabled[1]),
		hosts: Number(hosts[1]),
		listening: list(hosts[2]),
		rate: Number(rate[1]),
	};
}
