// SPDX-License-Identifier: MIT
//
// Calibrate's pointer step, worked out: from the turns the Cato
// recorded while the wearer looked from circle to circle ("hid air record",
// firmware 0.20.1), the pointer settings that would have brought the pointer
// onto each circle most closely, smoothly and promptly.
//
// The Cato records its pointer's turn rates exactly as the pointer works them
// out (its axes, the zero offset removed), before smoothing. Here they go
// through a copy of the firmware's pointer (src/hid.c: smooth_rates() and
// air_update()), so each setting is judged by what the pointer would really
// have done:
//
//  - Smoothing: each level from 0 to 10 is tried; the one whose pointer path
//    stays closest to the intended path wins. The intended path is the same
//    turn without tremor and without lag (the turn rates smoothed both ways in
//    time, which no live filter can do), so too little smoothing loses by
//    jitter and too much by lag.
//  - Dead zone: just above what the smoothed turn rates reach while the
//    wearer keeps still on a circle (the last two seconds of each), so the
//    pointer stays put then. Never below 1 °/s, the gyroscope's own drift.
//  - Speed and acceleration: for each move, the turn as the pointer would take
//    it over the dead zone, against the distance between the circles in
//    pointer counts. Both curves the firmware has, quadratic (acceleration)
//    and straight (none), are fitted, and the one under which the moves of
//    different sizes agree best is kept. Under acceleration only speed over
//    acceleration counts: acceleration is put at the wearer's usual turning
//    rate, as before, and speed follows.
//  - Floor: tried at a few values, and kept only if it brings the pointer
//    onto the circles clearly better (a floor makes the pointer start with a
//    jump past the dead zone).
//  - Ceiling: half as fast again as the fastest the pointer went on any
//    move, so no deliberate turn is held back, and a sudden jerk is.
//
// No DOM here, so that it can be tried outside a browser.

/** As the firmware has them (src/hid.c). */
export const FW = {
	SMOOTH_HZ: 10,
	SMOOTH_HZ_PER_DPS: 0.1,
	SMOOTH_SPEED_HZ: 5,
	SMOOTH_MAX: 10,
	SPEED_MIN: 1,
	SPEED_MAX: 200,
	ACCEL_MAX: 250,
	DEADZONE_MAX: 20,
	FLOOR_MAX: 2000,
	CEILING_MIN: 100,
	CEILING_MAX: 30000,
	RECORD_DIV: 2, // readings to an entry
	RECORD_GAP: -32768,
};

const DEADZONE_MIN = 1; // °/s: below it, the gyroscope's drift moves the pointer by itself
const DEADZONE_FIT_MAX = 10; // °/s: more would leave slow turns no room
const DEADZONE_MARGIN = 1.25; // over what keeping still reaches
const STILL_SHARE = 0.98; // of keeping still: what it reaches, but for the odd blip
const REST_S = 2; // the end of each phase that is kept still
const ACCEL_MIN = 10;
const MOVING_DPS = 5; // turning slower than this is not moving between circles
const INTENDED_HZ = 4; // voluntary head movement lies mostly below this; tremor above
const MIN_TURN_DEG = 3; // a move turns at least this far
const OUTLIER = 0.4; // a move this far from the rest (log ratio, about 50%) is left out
const FLOORS = [25, 50, 100, 200];
const FLOOR_GAIN = 0.8; // a floor must bring the cost down to this share, or none
const CEILING_MARGIN = 1.5;
const FINE_S = 0.25; // a slow, careful turn: how long, for what the dead zone costs it

/** "record on, 1234 entries at 52.0 Hz" → { on, count, hz }. */
export function parseRecord(lines) {
	const match = lines.map((line) => /^record (on|off), (\d+) entries at (\d+(?:\.\d)?) Hz$/.exec(line)).find(Boolean);

	if (!match) {
		throw new Error("Unexpected reply to hid air record");
	}
	return { on: match[1] === "on", count: Number(match[2]), hz: Number(match[3]) };
}

/**
 * The lines of "hid air record dump": entries as [across, down] in °/s, or
 * null where there were no directions. Returns { entries, end }.
 */
export function decodeDump(lines, from) {
	const entries = [];
	let end = null;

	for (const line of lines) {
		const data = /^d (\d+) ([A-Za-z0-9+/=]+)$/.exec(line);
		const last = /^end (\d+)$/.exec(line);

		if (last) {
			end = Number(last[1]);
		}
		if (!data) {
			continue;
		}
		if (Number(data[1]) !== from + entries.length) {
			throw new Error("The recording came back out of order");
		}
		const bytes = Uint8Array.from(atob(data[2]), (c) => c.charCodeAt(0));
		const view = new DataView(bytes.buffer);

		for (let i = 0; i + 3 < bytes.length; i += 4) {
			const across = view.getInt16(i, true);
			const down = view.getInt16(i + 2, true);

			entries.push(across === FW.RECORD_GAP ? null : [across / 100, down / 100]);
		}
	}
	if (end === null || end !== from + entries.length) {
		throw new Error("The recording came back incomplete");
	}
	return { entries, end };
}

/** Each entry as the readings it was made from (the firmware works reading by reading). */
export function expand(entries, div = FW.RECORD_DIV) {
	const readings = [];

	for (const entry of entries) {
		for (let k = 0; k < div; k++) {
			readings.push(entry);
		}
	}
	return readings;
}

/** The share of the way a first-order low-pass filter at hz goes in dt (as hid.c's low_pass()). */
export function lowPass(hz, dt) {
	const tau = 1 / (2 * Math.PI * hz);

	return dt / (dt + tau);
}

/** The turn rates smoothed at level, as the firmware's smooth_rates() does them. */
export function smoothed(rates, level, dt) {
	const out = new Array(rates.length);
	let primed = false;
	let sx = 0;
	let sy = 0;
	let speed = 0;

	for (let i = 0; i < rates.length; i++) {
		const rate = rates[i];

		if (!rate) {
			primed = false; // no directions: the firmware starts afresh after
			out[i] = null;
			continue;
		}
		if (level === 0) {
			out[i] = rate;
			continue;
		}
		const raw = Math.hypot(rate[0], rate[1]);

		if (!primed) {
			[sx, sy] = rate;
			speed = raw;
			primed = true;
		} else {
			speed += (raw - speed) * lowPass(FW.SMOOTH_SPEED_HZ, dt);
			const share = lowPass(FW.SMOOTH_HZ / level + FW.SMOOTH_HZ_PER_DPS * speed, dt);

			sx += (rate[0] - sx) * share;
			sy += (rate[1] - sy) * share;
		}
		out[i] = [sx, sy];
	}
	return out;
}

/**
 * The pointer's path, in counts, from smoothed turn rates, as the firmware's
 * air_update() moves it with settings p: { speedX, speedY, accel, deadzone,
 * floor, ceiling }. Returns { x, y, pace } (pace in counts/s), one per reading.
 */
export function movement(rates, dt, p) {
	const n = rates.length;
	const x = new Float64Array(n);
	const y = new Float64Array(n);
	const pace = new Float64Array(n);
	let px = 0;
	let py = 0;

	for (let i = 0; i < n; i++) {
		const rate = rates[i];
		let vx = 0;
		let vy = 0;

		if (rate) {
			const speed = Math.hypot(rate[0], rate[1]);

			if (speed > p.deadzone) {
				let gain = (speed - p.deadzone) / speed;

				if (p.accel) {
					gain *= (speed - p.deadzone) / p.accel;
				}
				vx = rate[0] * gain * p.speedX;
				vy = rate[1] * gain * p.speedY;
				const was = Math.hypot(vx, vy);

				if (was > 0) {
					let limited = Math.max(was, p.floor || 0);

					if (p.ceiling) {
						limited = Math.min(limited, p.ceiling);
					}
					vx *= limited / was;
					vy *= limited / was;
				}
			}
		}
		px += vx * dt;
		py += vy * dt;
		x[i] = px;
		y[i] = py;
		pace[i] = Math.hypot(vx, vy);
	}
	return { x, y, pace };
}

/**
 * A track filtered forward and back in time (zero phase): the path as meant,
 * without tremor and without lag, which no live filter can give. Where the
 * pointer comes to rest is kept, since it stays there a while.
 */
export function intended(track, dt) {
	const share = lowPass(INTENDED_HZ, dt);
	const out = Float64Array.from(track);

	for (let i = 1; i < out.length; i++) {
		out[i] = out[i - 1] + (out[i] - out[i - 1]) * share;
	}
	for (let i = out.length - 2; i >= 0; i--) {
		out[i] = out[i + 1] + (out[i] - out[i + 1]) * share;
	}
	return out;
}

function percentile(values, share) {
	if (!values.length) {
		return 0;
	}
	const sorted = [...values].sort((a, b) => a - b);

	return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** A move's main axis: 0 across, 1 down. */
const axisOf = (target) => (Math.abs(target[0]) >= Math.abs(target[1]) ? 0 : 1);

/**
 * The turn a move made over the dead zone, along its axis, under each curve:
 * Σ rate · (s − d)/s · dt (straight) and Σ rate · (s − d)²/s · dt (quadratic).
 */
function overDeadzone(rates, move, deadzone, dt) {
	let straight = 0;
	let quadratic = 0;
	const axis = axisOf(move.target);

	for (let i = move.from; i < move.to; i++) {
		const rate = rates[i];

		if (!rate) {
			continue;
		}
		const speed = Math.hypot(rate[0], rate[1]);

		if (speed > deadzone) {
			const over = (speed - deadzone) / speed;

			straight += rate[axis] * over * dt;
			quadratic += rate[axis] * over * (speed - deadzone) * dt;
		}
	}
	return { straight, quadratic };
}

/**
 * Pointer counts per unit of turn for each axis, from the moves' ratios of
 * distance to turn (geometric mean, the worst outlier of an axis with three
 * or more left out), and how well the moves agree (spread of the log ratios).
 */
function gains(ratios) {
	const result = { c: [null, null], spread: Infinity, dropped: [] };
	const logs = [];

	for (const axis of [0, 1]) {
		let mine = ratios.filter((r) => r.axis === axis && r.ratio > 0 && Number.isFinite(r.ratio));

		if (mine.length < 2) {
			return result;
		}
		const centre = () => mean(mine.map((r) => Math.log(r.ratio)));

		if (mine.length >= 3) {
			const c = centre();
			const worst = mine.reduce((a, b) => (Math.abs(Math.log(b.ratio) - c) > Math.abs(Math.log(a.ratio) - c) ? b : a));

			if (Math.abs(Math.log(worst.ratio) - c) > OUTLIER) {
				mine = mine.filter((r) => r !== worst);
				result.dropped.push(worst.move);
			}
		}
		const c = centre();

		result.c[axis] = Math.exp(c);
		logs.push(...mine.map((r) => Math.log(r.ratio) - c));
	}
	result.spread = Math.sqrt(mean(logs.map((v) => v * v)));
	return result;
}

/** Speeds and acceleration for counts per unit c (per axis) under a curve, within the firmware's ranges. */
function settingsFor(c, quadratic, usual) {
	if (!quadratic) {
		return {
			speedX: Math.round(clamp(c[0], FW.SPEED_MIN, FW.SPEED_MAX)),
			speedY: Math.round(clamp(c[1], FW.SPEED_MIN, FW.SPEED_MAX)),
			accel: 0,
		};
	}
	// Only speed over acceleration counts: acceleration at the usual rate, moved if a speed would be out of range.
	let accel = clamp(usual, ACCEL_MIN, FW.ACCEL_MAX);
	const high = Math.max(c[0], c[1]) * accel;
	const low = Math.min(c[0], c[1]) * accel;

	if (high > FW.SPEED_MAX) {
		accel = clamp(accel * FW.SPEED_MAX / high, ACCEL_MIN, FW.ACCEL_MAX);
	} else if (low < FW.SPEED_MIN) {
		accel = clamp(accel * FW.SPEED_MIN / low, ACCEL_MIN, FW.ACCEL_MAX);
	}
	accel = Math.round(accel);
	return {
		speedX: Math.round(clamp(c[0] * accel, FW.SPEED_MIN, FW.SPEED_MAX)),
		speedY: Math.round(clamp(c[1] * accel, FW.SPEED_MIN, FW.SPEED_MAX)),
		accel,
	};
}

/** The turning rate weighted by itself, Σ s² dt / Σ s dt, over the moves, above the dead zone. */
function usualRate(rates, moves, deadzone) {
	let turned = 0;
	let weighted = 0;

	for (const move of moves) {
		for (let i = move.from; i < move.to; i++) {
			const rate = rates[i];
			const speed = rate ? Math.hypot(rate[0], rate[1]) : 0;

			if (speed > Math.max(deadzone, MOVING_DPS)) {
				turned += speed;
				weighted += speed * speed;
			}
		}
	}
	return turned > 0 ? weighted / turned : null;
}

/** Counts/s a turn at the dead zone's pace would move the pointer with the least dead zone. */
function fineLost(p) {
	const over = Math.max(0, p.deadzone - DEADZONE_MIN);
	const speed = (p.speedX + p.speedY) / 2;

	return p.accel ? speed * over * over / p.accel : speed * over;
}

/**
 * How settings p fare on the moves: landing errors (counts, the pointer's
 * place at the end of each phase against the circle's), and the path's
 * distance from the intended path: the same settings' path without smoothing
 * (or floor), its tremor filtered out without lag. cost combines the two
 * (RMS, counts).
 */
function judge(rates, raw, moves, dt, p) {
	const path = movement(rates, dt, p);
	const unsmoothed = movement(raw, dt, { ...p, floor: 0 });
	const meant = { x: intended(unsmoothed.x, dt), y: intended(unsmoothed.y, dt) };
	const landings = [];
	let off = 0;
	let samples = 0;

	for (const move of moves) {
		const end = move.to - 1;
		const start = move.from - 1;
		const at = (track, i) => (i < 0 ? 0 : track[i]);

		landings.push(Math.hypot(at(path.x, end) - at(path.x, start) - move.target[0],
					 at(path.y, end) - at(path.y, start) - move.target[1]));
		for (let i = move.from; i < move.to; i++) {
			const dx = (path.x[i] - at(path.x, start)) - (meant.x[i] - at(meant.x, start));
			const dy = (path.y[i] - at(path.y, start)) - (meant.y[i] - at(meant.y, start));

			off += dx * dx + dy * dy;
			samples++;
		}
	}
	const landing = Math.sqrt(mean(landings.map((v) => v * v)));
	const wander = Math.sqrt(off / Math.max(1, samples));

	// And what the dead zone costs fine control: how far a slow, careful turn at
	// its pace would have gone with the least dead zone, and goes no way.
	const cost = Math.sqrt(landing * landing + wander * wander) + FINE_S * fineLost(p);

	return { landings, landing, wander, cost, path };
}

/**
 * Works out the pointer settings.
 *
 * entries: [across, down] °/s or null, as recorded, hz entries a second.
 * phases:  [{ from, to, target }]: entry numbers (to excluded) of each phase
 *          of the step, looking from one circle to the next and keeping still
 *          there; target [dx, dy] in pointer counts, or null for none (the
 *          first circle, or a move not to be measured).
 * current: the pointer settings now, to compare with.
 * levels:  the smoothing levels to try (just [0] for firmware without it).
 *
 * Returns { settings, report } or throws an Error saying what to do.
 */
export function fitPointer({ entries, hz, phases, current = null, levels = null }) {
	const div = FW.RECORD_DIV;
	const dt = 1 / (hz * div);
	const rates = expand(entries, div);
	const restLength = Math.round(REST_S * hz * div);
	const warnings = [];
	const tryLevels = levels ?? [...Array(FW.SMOOTH_MAX + 1).keys()];

	const gaps = entries.filter((e) => !e).length;

	if (gaps > entries.length * 0.1) {
		throw new Error("For part of the time the Cato could not tell which way it pointed: check that " +
			"it faces the screen (the Screen step), and try again.");
	}

	const spans = phases.map((p) => ({ ...p, from: p.from * div, to: p.to * div }));
	const rests = spans.map((p) => ({ from: Math.max(p.from, p.to - restLength), to: p.to }));

	// The moves to measure by: far enough, the right way, and mostly along their axis.
	const moves = [];

	for (const span of spans.filter((p) => p.target)) {
		let turn = [0, 0];

		// The move itself, before keeping still: sway there adds up to nothing useful.
		for (let i = span.from; i < Math.max(span.from + 1, span.to - restLength); i++) {
			if (rates[i]) {
				turn = [turn[0] + rates[i][0] * dt, turn[1] + rates[i][1] * dt];
			}
		}
		const axis = axisOf(span.target);
		const along = turn[axis];

		if (Math.abs(along) < MIN_TURN_DEG || Math.sign(along) !== Math.sign(span.target[axis]) ||
		    Math.abs(turn[1 - axis]) > Math.abs(along)) {
			warnings.push(`A move ${axis ? "up or down" : "across"} was left out: the head did not turn towards the circle.`);
			continue;
		}
		moves.push({ ...span, axis, turn });
	}
	for (const axis of [0, 1]) {
		if (moves.filter((m) => m.axis === axis).length < 2) {
			throw new Error(`Too few of the moves ${axis ? "up and down" : "across"} could be measured. ` +
				"Look right at each circle as it lights, and try again.");
		}
	}

	const reference = rates; // unsmoothed, for judge()
	let best = null;

	for (const level of tryLevels) {
		const smooth = smoothed(rates, level, dt);
		const still = [];

		for (const rest of rests) {
			for (let i = rest.from; i < rest.to; i++) {
				if (smooth[i]) {
					still.push(Math.hypot(smooth[i][0], smooth[i][1]));
				}
			}
		}
		const deadzone = Math.round(clamp(DEADZONE_MARGIN * percentile(still, STILL_SHARE), DEADZONE_MIN, DEADZONE_FIT_MAX) * 10) / 10;
		const turns = moves.map((move) => ({ move, ...overDeadzone(smooth, move, deadzone, dt) }));
		const usual = usualRate(smooth, moves, deadzone) ?? 60;

		for (const quadratic of [true, false]) {
			const fit = gains(turns.map((t) => ({
				move: t.move,
				axis: t.move.axis,
				ratio: t.move.target[t.move.axis] / (quadratic ? t.quadratic : t.straight),
			})));

			if (!fit.c[0] || !fit.c[1]) {
				continue;
			}
			const settings = { ...settingsFor(fit.c, quadratic, usual), deadzone, smooth: level, floor: 0, ceiling: 0 };
			const kept = moves.filter((m) => !fit.dropped.includes(m));
			const verdict = judge(smooth, reference, kept, dt, settings);

			if (!best || verdict.cost < best.verdict.cost) {
				best = { settings, verdict, rates: smooth, kept, fit, c: fit.c, quadratic };
			}
		}
	}
	if (!best) {
		throw new Error("The moves did not fit together. Look at each circle at your usual pace, and try again.");
	}

	// Floor: only if it clearly helps. Each floor with the gains fitted again to it.
	let { settings, verdict } = best;

	for (const floor of FLOORS) {
		const c = [...best.c];
		const scale = settings.accel || 1; // speed over acceleration is what c gives, under acceleration
		const trialWith = () => ({
			...settings,
			speedX: Math.round(clamp(c[0] * scale, FW.SPEED_MIN, FW.SPEED_MAX)),
			speedY: Math.round(clamp(c[1] * scale, FW.SPEED_MIN, FW.SPEED_MAX)),
			floor,
		});

		for (let round = 0; round < 4; round++) {
			const path = movement(best.rates, dt, trialWith());

			for (const axis of [0, 1]) {
				const track = axis ? path.y : path.x;
				const logs = best.kept.filter((m) => m.axis === axis).map((m) => {
					const moved = track[m.to - 1] - (m.from > 0 ? track[m.from - 1] : 0);

					return moved * m.target[axis] > 0 ? Math.log(m.target[axis] / moved) : 0;
				});

				c[axis] *= Math.exp(mean(logs));
			}
		}
		const trial = trialWith();
		const tried = judge(best.rates, reference, best.kept, dt, trial);

		if (tried.cost < verdict.cost * FLOOR_GAIN) {
			settings = trial;
			verdict = tried;
		}
	}

	// Ceiling: half as fast again as the fastest any move went.
	let fastest = 0;

	for (const move of best.kept) {
		for (let i = move.from; i < move.to; i++) {
			fastest = Math.max(fastest, verdict.path.pace[i]);
		}
	}
	settings.ceiling = Math.round(clamp(Math.ceil(CEILING_MARGIN * fastest / 100) * 100,
		Math.max(FW.CEILING_MIN, settings.floor + 100), FW.CEILING_MAX));
	verdict = judge(best.rates, reference, best.kept, dt, settings);

	if (best.fit.dropped.length) {
		warnings.push(`${best.fit.dropped.length === 1 ? "One move was" : `${best.fit.dropped.length} moves were`} ` +
			"left out for not fitting with the rest.");
	}

	// The same moves with the settings there were, for comparison.
	let before = null;

	if (current) {
		const level = current.smooth ?? 0;

		before = judge(smoothed(rates, level, dt), reference, best.kept, dt, {
			...current, floor: current.floor ?? 0, ceiling: current.ceiling ?? 0,
		});
	}

	return {
		settings,
		report: {
			landing: verdict.landing, // RMS, counts
			wander: verdict.wander,
			before: before && { landing: before.landing, wander: before.wander },
			agreement: Math.exp(best.fit.spread) - 1, // the moves' typical difference from one another
			quadratic: best.quadratic,
			moves: best.kept.length,
			warnings,
		},
	};
}
