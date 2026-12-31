// SPDX-License-Identifier: MIT
//
// The Mic tab: records the board's microphone, plays a recording back, saves
// it to the computer as a WAV file and loads one, and shows its waveform.
//
// The board (firmware 0.6.3 on, src/mic.c) streams 16 kHz mono as IMA ADPCM,
// one 20 ms frame per notification, while this page is subscribed. Each frame
// says where it falls (a sequence number), so a frame the link could not
// carry is put back as silence of its length and the recording keeps time.
// Gain is the microphone's own, set on the board with "mic gain" and kept
// there. Playing, saving and loading need no board.

import { ask } from "./dialog.js";
import { Cancelled } from "./shell.js";
import { waitFor } from "./waiting.js";

export const AUDIO_SERVICE = "7c3b0010-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
const AUDIO_STREAM = "7c3b0011-5f1e-4c8a-9d2e-3a6b8f1c2d4e";

const RATE = 16000;
const FRAME_SAMPLES = 320;
const HEADER = 6;
const FRAME_LEN = HEADER + FRAME_SAMPLES / 2;
const FLAG_START = 1;
// Frames missing in a row that are put back as silence; more is a new start.
const MAX_GAP_FRAMES = 50;
const MAX_SECONDS = 15 * 60;
const MAX_SAMPLES = MAX_SECONDS * RATE;
const PEAK_BLOCK = 160; // samples to a waveform peak: 10 ms
const MIN_VIEW_SECONDS = 5; // the waveform's width while recording begins
// The waveform is drawn to the loudest peak, so that a quiet recording shows,
// but no closer than this: silence stays flat.
const MIN_VIEW_PEAK = 256;
// Listening while recording: how far behind the board it plays, and how far
// it may fall behind (the two clocks drift) before it skips ahead.
const LISTEN_LEAD_S = 0.12;
const LISTEN_MAX_LAG_S = 0.5;
const RETRY_MS = 300;
const RETRIES = 5;

const STEPS = [
	7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
	50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230,
	253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
	1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327,
	3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
	12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const INDEX_STEP = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];

const $ = (id) => document.getElementById(id);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Decodes one frame's samples into out at offset. False if it is not a frame. */
export function decodeFrame(view, out, offset) {
	if (view.byteLength !== FRAME_LEN || view.getUint8(4) >= STEPS.length) {
		return false;
	}
	let predictor = view.getInt16(2, true);
	let index = view.getUint8(4);

	for (let i = 0; i < FRAME_SAMPLES / 2; i++) {
		const byte = view.getUint8(HEADER + i);

		for (const code of [byte & 15, byte >> 4]) {
			const step = STEPS[index];
			let delta = step >> 3;

			if (code & 4) delta += step;
			if (code & 2) delta += step >> 1;
			if (code & 1) delta += step >> 2;
			predictor = clamp(code & 8 ? predictor - delta : predictor + delta, -32768, 32767);
			index = clamp(index + INDEX_STEP[code], 0, STEPS.length - 1);
			out[offset++] = predictor;
		}
	}
	return true;
}

/** 16-bit mono PCM as a WAV file. */
export function encodeWav(samples, rate = RATE) {
	const bytes = new ArrayBuffer(44 + samples.length * 2);
	const view = new DataView(bytes);
	const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));

	text(0, "RIFF");
	view.setUint32(4, 36 + samples.length * 2, true);
	text(8, "WAVE");
	text(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, "data");
	view.setUint32(40, samples.length * 2, true);
	new Int16Array(bytes, 44).set(samples);
	return new Blob([bytes], { type: "audio/wav" });
}

/** Any audio file the browser can read, as 16 kHz mono 16-bit samples. */
async function decodeFile(file) {
	const data = await file.arrayBuffer();
	const decoded = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
	const length = Math.min(decoded.length, MAX_SAMPLES);
	const samples = new Int16Array(length);
	const channels = [...Array(decoded.numberOfChannels).keys()].map((c) => decoded.getChannelData(c));

	for (let i = 0; i < length; i++) {
		let sum = 0;

		for (const channel of channels) {
			sum += channel[i];
		}
		samples[i] = clamp(Math.round((sum / channels.length) * 32767), -32768, 32767);
	}
	return { samples, cut: decoded.length > length };
}

function formatTime(samples) {
	const tenths = Math.floor((samples / RATE) * 10);
	const minutes = Math.floor(tenths / 600);
	const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");

	return `${minutes}:${seconds}`;
}

function stamp() {
	const d = new Date();
	const two = (n) => String(n).padStart(2, "0");

	return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-` +
		`${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

/**
 * @param shell    ShellRunner, for the gain
 * @param enqueue  runs a Bluetooth operation in turn with the app's others
 * @returns { setSource(server), setAvailable(connected, busy) }
 */
export function initMic({ shell, enqueue }) {
	const ui = {
		state: $("mic-state"),
		gain: $("mic-gain"),
		gainValue: $("mic-gain-value"),
		wave: $("mic-wave"),
		record: $("mic-record"),
		play: $("mic-play"),
		listen: $("mic-listen"),
		time: $("mic-time"),
		save: $("mic-save"),
		load: $("mic-load"),
		file: $("mic-file"),
		message: $("mic-message"),
	};

	// The recording: whole samples once done, growing chunks while recording.
	let samples = new Int16Array(0);
	let chunks = [];
	let length = 0;
	let peaks = { min: new Int16Array(1024), max: new Int16Array(1024), count: 0, loudest: 0 };
	let unsaved = false;
	let name = null; // of the file it was loaded from or saved as

	// The board.
	let connection = null; // a token: answers for an older connection are dropped
	let stream = null; // the audio characteristic, once found
	let available = false; // connected, and the link not needed for an upgrade
	let gainKnown = false;

	// What is going on.
	let recording = null; // { lastSeq, lost, connection }
	let playing = null; // { source, startedAt, from }
	let position = 0; // play position, in samples
	let audio = null; // AudioContext, made on the first press (browsers want a gesture)
	let listenAt = 0;
	let drawQueued = false;

	function message(text = "", isError = false) {
		ui.message.textContent = text;
		ui.message.classList.toggle("error", isError);
	}

	function context() {
		audio ??= new AudioContext();
		if (audio.state === "suspended") {
			audio.resume();
		}
		return audio;
	}

	// ------------------------------------------------------------- peaks ---

	function addPeaks(from, to, source, sourceOffset) {
		// Peaks cover whole blocks; the block in progress is redone as it fills.
		for (let block = Math.floor(from / PEAK_BLOCK); block * PEAK_BLOCK < to; block++) {
			const start = Math.max(block * PEAK_BLOCK, from);
			const end = Math.min((block + 1) * PEAK_BLOCK, to);
			let lo = start === block * PEAK_BLOCK ? 32767 : peaks.min[block];
			let hi = start === block * PEAK_BLOCK ? -32768 : peaks.max[block];

			for (let i = start; i < end; i++) {
				const s = source[i - from + sourceOffset];

				lo = Math.min(lo, s);
				hi = Math.max(hi, s);
			}
			if (block >= peaks.min.length) {
				const grow = (old) => {
					const next = new Int16Array(old.length * 2);

					next.set(old);
					return next;
				};
				peaks.min = grow(peaks.min);
				peaks.max = grow(peaks.max);
			}
			peaks.min[block] = lo;
			peaks.max[block] = hi;
			peaks.loudest = Math.max(peaks.loudest, -lo, hi);
			peaks.count = block + 1;
		}
	}

	function resetPeaks() {
		peaks = { min: new Int16Array(1024), max: new Int16Array(1024), count: 0, loudest: 0 };
	}

	// -------------------------------------------------------------- draw ---

	function queueDraw() {
		if (!drawQueued) {
			drawQueued = true;
			requestAnimationFrame(draw);
		}
	}

	function draw() {
		drawQueued = false;
		const canvas = ui.wave;
		const ratio = window.devicePixelRatio || 1;
		const width = Math.round(canvas.clientWidth * ratio);
		const height = Math.round(canvas.clientHeight * ratio);

		if (!width || !height) {
			return;
		}
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}

		const style = getComputedStyle(canvas);
		const g = canvas.getContext("2d");
		const mid = height / 2;
		const span = recording ? Math.max(length, MIN_VIEW_SECONDS * RATE) : length;
		const blocks = span / PEAK_BLOCK;
		const scale = Math.max(peaks.loudest, MIN_VIEW_PEAK);

		g.clearRect(0, 0, width, height);
		g.fillStyle = style.getPropertyValue("--border");
		g.fillRect(0, Math.floor(mid), width, Math.max(1, Math.round(ratio)));

		if (span > 0 && peaks.count > 0) {
			g.fillStyle = style.getPropertyValue("--accent");
			for (let x = 0; x < width; x++) {
				const first = Math.floor((x * blocks) / width);
				const last = Math.min(peaks.count, Math.max(first + 1, Math.floor(((x + 1) * blocks) / width)));

				if (first >= peaks.count) {
					break;
				}
				let lo = 32767;
				let hi = -32768;

				for (let b = first; b < last; b++) {
					lo = Math.min(lo, peaks.min[b]);
					hi = Math.max(hi, peaks.max[b]);
				}
				const top = mid - (hi / scale) * mid;
				const bottom = mid - (lo / scale) * mid;

				g.fillRect(x, top, 1, Math.max(1, bottom - top));
			}
		}

		if (!recording && length > 0) {
			const at = playing ? currentPosition() : position;
			const x = Math.round((at / length) * (width - 1));

			g.fillStyle = style.getPropertyValue("--text");
			g.fillRect(x, 0, Math.max(1, Math.round(ratio)), height);
		}

		showTime();
		if (playing) {
			queueDraw();
		}
	}

	function showTime() {
		if (recording) {
			ui.time.textContent = `● ${formatTime(length)}`;
		} else if (length) {
			ui.time.textContent = `${formatTime(playing ? currentPosition() : position)} / ${formatTime(length)}`;
		} else {
			ui.time.textContent = "0:00.0";
		}
	}

	new ResizeObserver(queueDraw).observe(ui.wave);
	// The colours follow the theme: chosen in Settings, or the system's.
	new MutationObserver(queueDraw).observe(document.documentElement, { attributeFilter: ["data-theme"] });
	matchMedia("(prefers-color-scheme: dark)").addEventListener("change", queueDraw);

	// ---------------------------------------------------------- controls ---

	function update() {
		ui.record.textContent = recording ? "Stop" : "Record";
		ui.record.classList.toggle("danger", Boolean(recording));
		ui.record.classList.toggle("primary", !recording);
		ui.record.disabled = !recording && !(available && stream);
		ui.play.textContent = playing ? "Stop" : "Play";
		ui.play.disabled = Boolean(recording) || length === 0;
		ui.save.disabled = Boolean(recording) || length === 0;
		ui.load.disabled = Boolean(recording);
		ui.gain.disabled = !available || !gainKnown;
		ui.state.textContent = recording ? "Recording" : playing ? "Playing" : "";
		showTime();
	}

	function setClip(next, clipName) {
		stopPlaying();
		samples = next;
		chunks = [];
		length = next.length;
		position = 0;
		name = clipName;
		resetPeaks();
		addPeaks(0, length, samples, 0);
		queueDraw();
		update();
	}

	/** Asks before a recording not saved yet is replaced. */
	async function mayReplace(what) {
		return !unsaved || ask(`${what}?\n\nThe recording on the tab has not been saved and will be lost.`,
				       { action: what.split(" ")[0], danger: true });
	}

	window.addEventListener("beforeunload", (event) => {
		if (unsaved || recording) {
			event.preventDefault();
		}
	});

	// -------------------------------------------------------------- gain ---

	function showGain(db) {
		ui.gainValue.textContent = `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
	}

	async function readGain(token) {
		try {
			const lines = await shell.run("mic", { quiet: true });
			const line = lines.map((l) => /^gain\s+([+-]?\d+(?:\.\d)?) dB/.exec(l)).find(Boolean);

			if (connection !== token || !line) {
				return;
			}
			ui.gain.value = line[1];
			showGain(Number(line[1]));
			gainKnown = true;
			update();
		} catch {
			// Earlier firmware: said when the stream is looked for.
		}
	}

	ui.gain.addEventListener("input", () => showGain(Number(ui.gain.value)));
	ui.gain.addEventListener("change", async () => {
		const db = Number(ui.gain.value);

		message();
		try {
			await waitFor(() => shell.run(`mic gain ${db}`), { card: "mic" });
		} catch (err) {
			if (err instanceof Cancelled) {
				readGain(connection); // as the Cato has it
			} else {
				message(err.message, true);
			}
		}
	});

	// --------------------------------------------------------- recording ---

	// Another Bluetooth operation may be under way: the browser then refuses
	// this one, so it is tried again a few times.
	async function attempt(operation, token) {
		for (let tries = 0; ; tries++) {
			try {
				return await enqueue(operation);
			} catch (err) {
				if (tries >= RETRIES || err.name === "NotFoundError" || connection !== token) {
					throw err;
				}
				await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
			}
		}
	}

	function append(block) {
		addPeaks(length, length + block.length, block, 0);
		chunks.push(block);
		length += block.length;
	}

	function onFrame(event) {
		if (!recording || event.target !== stream) {
			return;
		}
		const view = event.target.value;
		const block = new Int16Array(FRAME_SAMPLES);

		if (!decodeFrame(view, block, 0)) {
			return;
		}
		const seq = view.getUint16(0, true);

		if (recording.lastSeq !== null) {
			const gap = (seq - recording.lastSeq - 1) & 0xffff;

			if (gap === 0xffff) {
				return; // sent twice
			}
			if (gap > 0) {
				recording.lost += gap;
				// Put back as silence, unless the board started afresh.
				if (gap <= MAX_GAP_FRAMES && !(view.getUint8(5) & FLAG_START)) {
					append(new Int16Array(gap * FRAME_SAMPLES));
				}
			}
		}
		recording.lastSeq = seq;
		append(block);
		listen(block);
		queueDraw();
		if (length >= MAX_SAMPLES) {
			stopRecording(`Stopped at the longest recording, ${MAX_SECONDS / 60} minutes.`);
		}
	}

	function listen(block) {
		if (!ui.listen.checked || !audio) {
			return;
		}
		const now = audio.currentTime;

		if (listenAt < now || listenAt > now + LISTEN_MAX_LAG_S) {
			listenAt = now + LISTEN_LEAD_S;
		}
		const buffer = audio.createBuffer(1, block.length, RATE);
		const data = buffer.getChannelData(0);

		for (let i = 0; i < block.length; i++) {
			data[i] = block[i] / 32768;
		}
		const source = audio.createBufferSource();

		source.buffer = buffer;
		source.connect(audio.destination);
		source.start(listenAt);
		listenAt += block.length / RATE;
	}

	async function startRecording() {
		if (!(await mayReplace("Record a new one"))) {
			return;
		}
		const token = connection;

		if (!stream || !available || token !== connection) {
			return;
		}
		stopPlaying();
		context();
		listenAt = 0;
		samples = new Int16Array(0);
		chunks = [];
		length = 0;
		position = 0;
		name = null;
		unsaved = false;
		resetPeaks();
		recording = { lastSeq: null, lost: 0, connection: token };
		message();
		update();
		queueDraw();
		try {
			await attempt(() => stream.startNotifications(), token);
		} catch (err) {
			if (recording?.connection === token) {
				recording = null;
				update();
			}
			message(`Could not start the microphone: ${err.message}`, true);
		}
	}

	function stopRecording(note = "", isError = false) {
		if (!recording) {
			return;
		}
		const { lost, connection: token } = recording;
		const characteristic = stream;

		recording = null;
		samples = new Int16Array(length);
		let at = 0;

		for (const chunk of chunks) {
			samples.set(chunk, at);
			at += chunk.length;
		}
		chunks = [];
		unsaved = length > 0;
		position = 0;
		if (characteristic && token === connection) {
			// Not waited for: the board stops when this page unsubscribes or goes.
			attempt(() => characteristic.stopNotifications(), token).catch(() => {});
		}
		const lostNote = lost ? `${lost} frame${lost === 1 ? "" : "s"} (${lost * 20} ms) did not arrive.` : "";

		message([note, lostNote].filter(Boolean).join(" "), isError);
		queueDraw();
		update();
	}

	ui.record.addEventListener("click", () => {
		if (recording) {
			stopRecording();
		} else {
			startRecording();
		}
	});

	// ---------------------------------------------------------- playback ---

	function currentPosition() {
		if (!playing) {
			return position;
		}
		return Math.min(length, playing.from + Math.round((audio.currentTime - playing.startedAt) * RATE));
	}

	function stopPlaying() {
		if (!playing) {
			return;
		}
		const { source } = playing;

		position = currentPosition();
		if (position >= length) {
			position = 0;
		}
		playing = null;
		source.onended = null;
		try {
			source.stop();
		} catch {
			// already ended
		}
		queueDraw();
		update();
	}

	function play(from = position) {
		const ctx = context();
		const buffer = ctx.createBuffer(1, length, RATE);
		const data = buffer.getChannelData(0);

		for (let i = 0; i < length; i++) {
			data[i] = samples[i] / 32768;
		}
		const source = ctx.createBufferSource();

		source.buffer = buffer;
		source.connect(ctx.destination);
		source.onended = () => {
			if (playing?.source === source) {
				playing = null;
				position = 0;
				queueDraw();
				update();
			}
		};
		source.start(0, from / RATE);
		playing = { source, startedAt: ctx.currentTime, from };
		queueDraw();
		update();
	}

	ui.play.addEventListener("click", () => {
		if (playing) {
			stopPlaying();
		} else if (length) {
			play();
		}
	});

	ui.wave.addEventListener("pointerdown", (event) => {
		if (recording || !length) {
			return;
		}
		const rect = ui.wave.getBoundingClientRect();
		const at = Math.round(clamp((event.clientX - rect.left) / rect.width, 0, 1) * length);
		const wasPlaying = Boolean(playing);

		stopPlaying();
		position = at >= length ? 0 : at;
		if (wasPlaying) {
			play(position);
		}
		queueDraw();
	});

	// ----------------------------------------------------- save and load ---

	ui.save.addEventListener("click", async () => {
		const blob = encodeWav(samples);
		const suggested = name || `cato-${stamp()}.wav`;

		message();
		try {
			if (window.showSaveFilePicker) {
				const handle = await window.showSaveFilePicker({
					suggestedName: suggested,
					types: [{ description: "WAV audio", accept: { "audio/wav": [".wav"] } }],
				});
				const writable = await handle.createWritable();

				await writable.write(blob);
				await writable.close();
				name = handle.name;
			} else {
				const link = document.createElement("a");

				link.href = URL.createObjectURL(blob);
				link.download = suggested;
				link.click();
				setTimeout(() => URL.revokeObjectURL(link.href), 10000);
				name = suggested;
			}
			unsaved = false;
			message("");
		} catch (err) {
			if (err.name !== "AbortError") {
				message(`Could not save: ${err.message}`, true);
			}
		}
	});

	ui.load.addEventListener("click", async () => {
		if (await mayReplace("Load another")) {
			ui.file.value = "";
			ui.file.click();
		}
	});

	ui.file.addEventListener("change", async () => {
		const file = ui.file.files[0];

		if (!file) {
			return;
		}
		message(`Reading ${file.name}…`);
		try {
			const { samples: loaded, cut } = await decodeFile(file);

			if (recording) {
				return;
			}
			setClip(loaded, file.name.replace(/\.[^.]*$/, "") + ".wav");
			unsaved = false;
			message(cut ? `Loaded the first ${MAX_SECONDS / 60} minutes of ${file.name}.` : `Loaded ${file.name}.`);
		} catch {
			message(`${file.name} is not audio this browser can read.`, true);
		}
	});

	// ------------------------------------------------------------- board ---

	update();
	queueDraw();

	return {
		/** The board says the gain changed (from the console, or another MyCato). */
		refreshGain() {
			if (connection) {
				readGain(connection);
			}
		},
		/** The board's GATT server once connected, null after. Not awaited. */
		async setSource(server) {
			const token = server ? {} : null;

			if (recording) {
				stopRecording(server ? "" : "Stopped: the Cato disconnected.", !server);
			}
			if (stream) {
				stream.removeEventListener("characteristicvaluechanged", onFrame);
			}
			connection = token;
			stream = null;
			gainKnown = false;
			ui.gainValue.textContent = "–";
			update();
			if (!server) {
				return;
			}
			try {
				const service = await attempt(() => server.getPrimaryService(AUDIO_SERVICE), token);
				const found = await attempt(() => service.getCharacteristic(AUDIO_STREAM), token);

				if (connection !== token) {
					return;
				}
				stream = found;
				stream.addEventListener("characteristicvaluechanged", onFrame);
				update();
				await readGain(token);
			} catch (err) {
				if (connection !== token) {
					return;
				}
				// Only a service or stream the Cato does not have means a build
				// without the microphone; anything else is said as it is.
				message(err.name === "SecurityError"
					? "To record, press the Bluetooth mark beside the Cato's name, then Disconnect. Then choose Add a Cato, and this Cato again: " +
					  "the browser has to be allowed to use its microphone service."
					: err.name === "NotFoundError"
						? "This Cato's firmware has no microphone stream. Install a build with the " +
						  "microphone (General tab, Upgrade, Select different version) to record."
						: `Could not open the microphone stream (${err.message}). Disconnect and connect again to retry.`);
			}
		},

		/**
		 * Whether the link may be used: connected, and not busy with an
		 * upgrade or a file transfer, which want all of it.
		 */
		setAvailable(connected, busy) {
			available = connected && !busy;
			if (busy && recording) {
				stopRecording("Stopped: the connection is needed for an upgrade or a file transfer.", true);
			}
			update();
		},
	};
}
