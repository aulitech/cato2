// SPDX-License-Identifier: MIT
//
// Files sent to a Cato and fetched from it (src/files.c), for whatever keeps
// some there: the Files tab (files.js) and the TV buttons (tvstore.js).
//
// What changes a file goes through the Cato's "files" commands; the contents
// travel by MCUmgr's file transfer, in pieces, several of them in flight at
// once. The Cato may be in use by others meanwhile (another MyCato, the USB
// console, the firmware itself), so nothing here trusts a transfer to have
// gone undisturbed:
//
//  - A file is sent under a temporary name. The Cato makes it the file only
//    once its size and CRC-32 are what was sent, and at a stroke: a transfer
//    that is cut short, or mixed up with another's, leaves the file as it was.
//  - A file is fetched against the size and CRC-32 the Cato gives for it
//    first. What arrives has to match, or it is fetched again, and failing
//    that not handed over.
//  - An upload that did not make it is discarded on the Cato, which also
//    clears such leftovers itself when it starts.

import { ShellError } from "./shell.js";
import * as smp from "./smp.js";
import { NO_STOP } from "./stop.js";

const MOUNT = "/lfs/";
const PART = ".part";
const DISCARD_TRIES = 4; // the Cato holds an interrupted upload for a few seconds
const DISCARD_WAIT_MS = 2500;
const COMMIT_TRIES = 6; // likewise an upload that fell out of step
const COMMIT_WAIT_MS = 1500;
const BLOCK = 4096; // of the flash: a file takes whole ones
const HEADROOM = 2 * BLOCK; // for the file system itself, while it stores one

/** The room that new files of these sizes need on the Cato, in bytes. */
export const roomFor = (sizes) => sizes.reduce((sum, size) => sum + Math.ceil(size / BLOCK) * BLOCK, HEADROOM);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
	let c = n;

	for (let k = 0; k < 8; k++) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	return c >>> 0;
});

/** CRC-32 (IEEE), as the Cato computes it. */
export function crc32(bytes) {
	let crc = 0xffffffff;

	for (let i = 0; i < bytes.length; i++) {
		crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** ...and as it writes it: 8 hexadecimal digits. */
export const crcText = (bytes) => crc32(bytes).toString(16).padStart(8, "0");

/** The reply to "files": { files: [{ name, size }], free, total }. */
export function parseList(lines) {
	const summary = /^(\d+) files, (\d+) of (\d+) bytes free$/.exec(lines.at(-1) || "");

	if (!summary) {
		throw new Error("Unexpected reply to files");
	}
	return {
		files: lines.slice(0, -1).map((line) => {
			const match = /^(\d+)\s+(\S+)$/.exec(line);

			if (!match) {
				throw new Error("Unexpected reply to files");
			}
			return { name: match[2], size: Number(match[1]) };
		}),
		free: Number(summary[2]),
		total: Number(summary[3]),
	};
}

/** The reply to "files crc": { size, crc } (crc as 8 hexadecimal digits). */
export function parseCrc(lines) {
	const match = /^(\d+) bytes, crc32 ([0-9a-f]{8})$/.exec(lines.at(-1) || "");

	if (!match) {
		throw new Error("Unexpected reply to files crc");
	}
	return { size: Number(match[1]), crc: match[2] };
}

/** A request's response, or null for one the Cato passed over. */
function answer(response) {
	return response.catch((err) => {
		if (err.lost) {
			return null;
		}
		throw err;
	});
}

/**
 * Where the Cato says an upload has got to: after a piece it took, the
 * end of that piece; after one it refused as out of place, the size of
 * what it holds. Null if it said neither.
 */
function uploadPosition(reply) {
	if (smp.responseError(reply)) {
		return typeof reply.len === "number" ? reply.len : null;
	}
	return typeof reply.off === "number" ? reply.off : null;
}

/**
 * @param run        (command, { quiet }) => Promise<lines>: on the Cato
 * @param pipeline   (task) => runs a transfer that keeps several requests in
 *                   flight on it, see pipeline() in app.js
 * @param connected  () => whether it is still there, to tidy up on
 * @returns { store(name, bytes, { progress, checking, stop }), fetch(name, { progress, stop }) }:
 *          progress(done, total, started) as it goes, checking() once all is
 *          sent; stop: its Cancel (stop.js), until then. fetch gives the file's bytes, or null if it kept changing.
 */
export function transfers({ run, pipeline, connected }) {
	/*
	 * Several pieces are in flight at once, so that the next arrives while
	 * the Cato stores the last. The first goes alone: it starts the upload.
	 * The Cato takes a piece only where the last one ended. If one goes
	 * astray it refuses those sent after it, saying how much it holds (which
	 * it only says in version 2 of the protocol), and sending carries on from
	 * there.
	 */
	function send(name, bytes, progress, stop) {
		const path = MOUNT + name + PART;

		return pipeline(async ({ packetSize, depth, send: sendRequest }) => {
			const started = performance.now();
			const ends = new Set([0]); // where pieces sent so far began and ended
			const flight = []; // { end, response }, in the order sent
			let next = 0; // where the next piece starts
			let done = 0; // how far the Cato has said it has got
			let stalled = 0;

			while (done < bytes.length) {
				stop.check();
				while (flight.length < (done === 0 ? 1 : depth) && next < bytes.length) {
					const fields = { off: next, name: path };

					if (next === 0) {
						fields.len = bytes.length;
					}

					// As much as fits in one packet beside the other fields.
					const room = packetSize - smp.HEADER_SIZE -
						smp.cborEncode({ data: new Uint8Array(0), ...fields }).length - 2;
					const data = bytes.subarray(next, next + room);

					flight.push({
						end: next + data.length,
						response: sendRequest(smp.OP_WRITE, smp.GROUP_FS, smp.FS_FILE,
								      { data, ...fields }, smp.VERSION_2),
					});
					next += data.length;
					ends.add(next);
				}

				const { end, response } = flight.shift();
				const reply = await stop.race(answer(response));
				let position = reply ? uploadPosition(reply) : null;

				if (reply && position === null) {
					const rc = smp.responseError(reply);

					// The file commands' own codes are not the general ones.
					throw new Error(reply.err ? `The Cato could not store the upload (file error ${rc}).`
						: rc ? `The Cato refused the request: ${smp.describeError(rc)}`
						: "The Cato sent an unexpected reply to the upload");
				}
				if (!reply || smp.responseError(reply) || position !== end) {
					// Out of step. The answers still to come say where the
					// Cato ends up.
					for (const later of flight.splice(0)) {
						const after = await stop.race(answer(later.response));

						position = (after && uploadPosition(after)) ?? position;
					}
					if (position === null) {
						throw new Error("No response from the Cato");
					}
					// Anywhere but between two pieces sent here means this is
					// not the only transfer writing the file: stop, rather
					// than carry on into a mix.
					if (!ends.has(position)) {
						throw new Error("The upload was disturbed by another transfer and was abandoned.");
					}
					stalled = position <= done ? stalled + 1 : 0;
					if (stalled > 3) {
						throw new Error("The upload is not making progress.");
					}
					next = position;
				}
				done = position;
				progress(Math.min(done, bytes.length), bytes.length, started);
			}
		});
	}

	/**
	 * Has the Cato check the upload and put it in place. After an upload
	 * that fell out of step the Cato keeps it open for a few seconds more,
	 * and says it has not finished: asked again until it has.
	 */
	async function commit(name, size, crc) {
		for (let tries = 0; ; tries++) {
			try {
				return await run(`files commit ${name} ${size} ${crc}`, {});
			} catch (err) {
				if (!(err instanceof ShellError) || !/has not finished/.test(err.message) ||
				    tries >= COMMIT_TRIES - 1) {
					throw err;
				}
				await sleep(COMMIT_WAIT_MS);
			}
		}
	}

	/** Best effort: the Cato also clears leftovers when it starts. */
	async function discard(name) {
		for (let tries = 0; connected() && tries < DISCARD_TRIES; tries++) {
			try {
				await run(`files discard ${name}`, { quiet: true });
				return;
			} catch {
				// Still held by the Cato as arriving: it lets go shortly.
				await sleep(DISCARD_WAIT_MS);
			}
		}
	}

	async function fetchOnce(name, progress, stop) {
		const { size, crc } = parseCrc(await stop.race(run(`files crc ${name}`, { quiet: true })));
		const bytes = new Uint8Array(size);

		if (size === 0) {
			return crc === "00000000" ? bytes : null;
		}

		/*
		 * Each piece is asked for by where it starts. The first is asked for
		 * alone, and shows how large the Cato's pieces are; after it several
		 * requests are in flight at once. A piece that is refused, or is not
		 * the one asked for or as long as it should be (shorter, longer or
		 * elsewhere than it was a moment ago), ends the attempt.
		 */
		const whole = await pipeline(async ({ depth, send: sendRequest }) => {
			const started = performance.now();
			const flight = []; // { off, response }, in the order sent
			let pieceSize = 0;
			let next = 0;
			let done = 0;

			while (done < size) {
				stop.check();
				while (flight.length < (pieceSize ? depth : 1) && next < size) {
					flight.push({
						off: next,
						response: sendRequest(smp.OP_READ, smp.GROUP_FS, smp.FS_FILE,
								      { off: next, name: MOUNT + name }),
					});
					next += pieceSize; // 0 until the first piece has shown it
				}

				const { off, response } = flight.shift();
				const piece = await stop.race(answer(response));

				if (!piece) {
					return false; // passed over by the Cato
				}

				const rc = smp.responseError(piece);

				if (rc) {
					throw new Error(`The Cato refused the request: ${smp.describeError(rc)}`);
				}
				if (!(piece.data instanceof Uint8Array) || piece.off !== off || !piece.data.length) {
					return false;
				}
				if (off === 0) {
					if (piece.len !== size) {
						return false;
					}
					pieceSize = piece.data.length;
					next = pieceSize;
				}
				if (piece.data.length !== Math.min(pieceSize, size - off)) {
					return false;
				}
				bytes.set(piece.data, off);
				done = off + piece.data.length;
				progress(done, size, started);
			}
			return true;
		});

		return whole && crcText(bytes) === crc ? bytes : null;
	}

	return {
		async store(name, bytes, { progress = () => {}, checking = () => {}, stop = NO_STOP } = {}) {
			try {
				await send(name, bytes, progress, stop);
				stop.check();
				stop.can(false); // the Cato checks it and puts it in place, at a stroke
				checking();
				// The Cato compares, and only then puts the file in place.
				await commit(name, bytes.length, crcText(bytes));
			} catch (err) {
				await discard(name);
				throw err;
			}
		},
		async fetch(name, { progress = () => {}, stop = NO_STOP } = {}) {
			// A file replaced while it was on its way does not match the
			// checksum taken first: one more go, from the start.
			return await fetchOnce(name, progress, stop) || await fetchOnce(name, progress, stop);
		},
	};
}
