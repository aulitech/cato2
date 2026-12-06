// SPDX-License-Identifier: MIT
//
// The Pointer tab's graph: how fast the pointer moves (counts a second) for
// how fast the Cato turns (degrees a second), sideways (X) and up and down
// (Y), worked out as the firmware does (src/hid.c, air_update()). For a turn
// along one axis at r deg/s, with that axis's speed s (counts per degree),
// the dead zone dz and the acceleration a (deg/s, 0 for none):
//
//   r <= dz          nothing
//   without a        v = s * (r - dz)
//   with a           v = s * (r - dz) * (r - dz) / a
//
// and then, past the dead zone, at least the floor and at most the ceiling
// (counts/s, 0 for none). With acceleration the pointer goes at the plain
// speed where r = dz + a, slower below and faster above. A turn across both
// axes at once is held to the floor and ceiling as a whole, each axis its
// share.
//
// The axes fit the lines. Handles change the settings:
// - the dead zone's, on the bottom, moves sideways;
// - X's, at r = dz + a, and Y's, further along at r = dz + 1.6 a (so that the
//   two are apart when the speeds are the same), move up and down for that
//   axis's speed and sideways for the acceleration (one for both axes).
//   Without acceleration they sit at REF_DPS (and 1.6 times that) past the
//   dead zone and move up and down only. They sit on the line as it would be
//   without floor and ceiling, drawn faintly where those change it;
// - the floor's and the ceiling's, squares on the right edge (away from the
//   dead zone's), move up and down. The ceiling's at the top is none; the
//   floor's at the bottom.
// Dragging changes the boxes above as it goes and the Cato once let go; the
// keyboard works them too (arrows; with Shift, ten steps).

const NS = "http://www.w3.org/2000/svg";
const W = 520;
const H = 250;
const PAD = { left: 56, right: 24, top: 14, bottom: 38 };
const REF_DPS = 60; // where the speed handles sit without acceleration
const ALONG = { x: 1, y: 1.6 }; // each speed handle, in accelerations past the dead zone
const LIMITS = {
	dz: [0, 20], // deg/s, in tenths
	speed: [1, 200], // counts per degree
	accel: [0, 250], // deg/s, 0 for none
	floor: [0, 2000], // counts/s, 0 for none
	ceiling: [100, 30000], // counts/s, or 0 for none
};
const NONE_SNAP = 0.03; // a limit dragged this near its end of the graph (a share of it) is none
const COMMIT_KEYS_MS = 600; // after the last key, the Cato is told

/** The line without floor or ceiling: v for a turn of r deg/s along an axis of speed s. */
function plainSpeed(r, s, dz, accel) {
	if (r <= dz) {
		return 0;
	}
	const over = r - dz;

	return s * over * (accel ? over / accel : 1);
}

/** v for a turn of r deg/s along an axis of speed s, as the firmware has it. */
export function pointerSpeed(r, s, dz, accel, floor = 0, ceiling = 0) {
	const v = plainSpeed(r, s, dz, accel);

	return v > 0 ? Math.min(Math.max(v, floor), ceiling || Infinity) : 0;
}

const clamp = (value, [lo, hi]) => Math.min(hi, Math.max(lo, value));

/** A round number at least value, from 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 times a power of ten. */
function niceCeil(value) {
	const power = 10 ** Math.floor(Math.log10(Math.max(value, 1e-9)));

	return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * power).find((n) => n >= value - 1e-9);
}

/** Ticks from 0 to max, about count of them, at round steps (1, 2 or 5 times a power of ten). */
function ticks(max, count) {
	const raw = max / count;
	const power = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 5, 10].map((m) => m * power).find((n) => n >= raw);
	const out = [];

	for (let at = 0; at <= max + 1e-9; at += step) {
		out.push(at);
	}
	return out;
}

function el(name, attrs = {}, parent = null) {
	const node = document.createElementNS(NS, name);

	for (const [key, value] of Object.entries(attrs)) {
		node.setAttribute(key, value);
	}
	parent?.append(node);
	return node;
}

const short = (v) => (v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${+v.toFixed(1)}`);

/**
 * Draws the graph into svg. onInput(values) as a handle moves; onCommit(values,
 * changed) once let go, changed naming what did: "dz", "speed", "accel",
 * "floor", "ceiling". limits: whether the Cato has a floor and ceiling.
 */
export function initCurve(svg, { onInput, onCommit }) {
	let values = { dz: 2, speedX: 20, speedY: 20, accel: 60, floor: 0, ceiling: 0 };
	let limits = true;
	let scale = null; // { xMax, yMax }, kept while a handle moves
	let dragging = null; // { name, start }
	let keyTimer = null;
	let keyStart = null;

	svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
	const grid = el("g", { class: "curve-grid" }, svg);
	const zone = el("rect", { class: "curve-deadzone" }, svg);
	// The lines end at the plot's edge.
	const clipId = `curve-clip-${Math.random().toString(36).slice(2)}`;
	const clip = el("rect", {}, el("clipPath", { id: clipId }, el("defs", {}, svg)));
	const lines = el("g", { "clip-path": `url(#${clipId})` }, svg);
	const plainX = el("path", { class: "curve-plain curve-plain-x" }, lines);
	const plainY = el("path", { class: "curve-plain curve-plain-y" }, lines);
	const limitLines = el("path", { class: "curve-limit" }, lines);
	const lineX = el("path", { class: "curve-x" }, lines);
	const lineY = el("path", { class: "curve-y" }, lines);
	const guide = el("path", { class: "curve-guide" }, svg);

	function handle(name, label) {
		const g = el("g", {
			class: `curve-handle curve-handle-${name}`, tabindex: "0", role: "slider", "aria-label": label,
		}, svg);

		el("circle", { class: "curve-hit", r: 16 }, g);
		el(name === "floor" || name === "ceiling" ? "rect" : "circle",
			name === "floor" || name === "ceiling"
				? { class: "curve-dot", x: -6, y: -6, width: 12, height: 12, rx: 2 }
				: { class: "curve-dot", r: 7 }, g);
		g.dataset.name = name;
		return g;
	}

	const handles = {
		dz: handle("dz", "Dead zone: left and right"),
		x: handle("x", "X speed: up and down; acceleration: left and right"),
		y: handle("y", "Y speed: up and down; acceleration: left and right"),
		floor: handle("floor", "Floor: up and down"),
		ceiling: handle("ceiling", "Ceiling: up and down"),
	};

	const plot = { w: W - PAD.left - PAD.right, h: H - PAD.top - PAD.bottom };
	const px = (r) => PAD.left + (r / scale.xMax) * plot.w;
	const py = (v) => PAD.top + plot.h - (Math.min(v, scale.yMax * 4) / scale.yMax) * plot.h;
	const fromX = (x) => ((x - PAD.left) / plot.w) * scale.xMax;
	const fromY = (y) => ((PAD.top + plot.h - y) / plot.h) * scale.yMax;
	const handleRate = (name = "x", v = values) => v.dz + ALONG[name] * (v.accel || REF_DPS);
	const speedOf = (name, v = values) => (name === "x" ? v.speedX : v.speedY);
	// Not connected, or a role that may only read the tab.
	const locked = () => svg.dataset.disabled === "true" || Boolean(svg.closest("[inert], [data-access='read']"));

	// The axes fit the lines: along, past the handles and to where the faster
	// line meets the ceiling; up, to the top of the lines there.
	function rescale() {
		const { dz, accel, ceiling } = values;
		const fastest = Math.max(values.speedX, values.speedY);
		let along = Math.max(120, handleRate("y") * 1.25);

		if (ceiling) {
			// Where the faster line reaches the ceiling, and a little past.
			const over = accel ? Math.sqrt((ceiling * accel) / fastest) : ceiling / fastest;

			along = Math.max(along, (dz + over) * 1.15);
		}
		const xMax = niceCeil(Math.min(along, 2000));
		const tops = ["x", "y"].flatMap((name) => [
			pointerSpeed(xMax, speedOf(name), dz, accel, values.floor, ceiling),
			plainSpeed(handleRate(name), speedOf(name), dz, accel),
		]);

		scale = { xMax, yMax: niceCeil(Math.max(...tops, values.floor * 1.25, ceiling * 1.05, 10)) };
	}

	function drawGrid() {
		grid.replaceChildren();
		for (const r of ticks(scale.xMax, 6)) {
			el("line", { x1: px(r), x2: px(r), y1: PAD.top, y2: PAD.top + plot.h }, grid);
			el("text", { x: px(r), y: H - PAD.bottom + 16, "text-anchor": "middle" }, grid).textContent = short(r);
		}
		for (const v of ticks(scale.yMax, 4)) {
			el("line", { x1: PAD.left, x2: PAD.left + plot.w, y1: py(v), y2: py(v) }, grid);
			el("text", { x: PAD.left - 6, y: py(v) + 4, "text-anchor": "end" }, grid).textContent = short(v);
		}
		el("text", { x: PAD.left + plot.w / 2, y: H - 4, "text-anchor": "middle", class: "curve-title" }, grid)
			.textContent = "Cato turning, degrees a second";
		el("text", {
			x: 12, y: PAD.top + plot.h / 2, "text-anchor": "middle", class: "curve-title",
			transform: `rotate(-90 12 ${PAD.top + plot.h / 2})`,
		}, grid).textContent = "pointer, counts a second";
	}

	function path(speed) {
		const points = [];
		const steps = 160;

		for (let i = 0; i <= steps; i++) {
			const r = (scale.xMax * i) / steps;

			points.push(`${i ? "L" : "M"}${px(r).toFixed(1)},${py(speed(r)).toFixed(1)}`);
		}
		return points.join("");
	}

	function draw() {
		const { dz, accel, floor, ceiling } = values;
		const r = handleRate("x");
		const top = PAD.top + plot.h;

		for (const [key, value] of Object.entries({ x: PAD.left - 2, y: PAD.top - 2, width: plot.w + 4, height: plot.h + 4 })) {
			clip.setAttribute(key, value);
		}
		zone.setAttribute("x", PAD.left);
		zone.setAttribute("y", PAD.top);
		zone.setAttribute("width", Math.max(0, px(dz) - PAD.left));
		zone.setAttribute("height", plot.h);
		const limited = limits && (floor || ceiling);

		plainX.setAttribute("d", limited ? path((r2) => plainSpeed(r2, values.speedX, dz, accel)) : "");
		plainY.setAttribute("d", limited ? path((r2) => plainSpeed(r2, values.speedY, dz, accel)) : "");
		lineX.setAttribute("d", path((r2) => pointerSpeed(r2, values.speedX, dz, accel, floor, ceiling)));
		lineY.setAttribute("d", path((r2) => pointerSpeed(r2, values.speedY, dz, accel, floor, ceiling)));
		limitLines.setAttribute("d", [
			floor ? `M${px(dz)},${py(floor)}H${PAD.left + plot.w}` : "",
			ceiling ? `M${PAD.left},${py(ceiling)}H${PAD.left + plot.w}` : "",
		].join(""));
		// Where acceleration gives the plain speed: up from the bottom.
		guide.setAttribute("d", accel ? `M${px(r)},${top}V${py(plainSpeed(r, values.speedX, dz, accel))}` : "");
		handles.dz.setAttribute("transform", `translate(${px(dz)},${top})`);
		for (const name of ["x", "y"]) {
			const at = handleRate(name);

			handles[name].setAttribute("transform",
				`translate(${px(at)},${py(plainSpeed(at, speedOf(name), dz, accel))})`);
			handles[name].setAttribute("aria-valuetext",
				`speed ${speedOf(name)}, acceleration ${accel ? `${accel} degrees a second` : "off"}`);
		}
		handles.floor.style.display = limits ? "" : "none";
		handles.ceiling.style.display = limits ? "" : "none";
		handles.floor.setAttribute("transform", `translate(${PAD.left + plot.w},${py(floor)})`);
		handles.ceiling.setAttribute("transform", `translate(${PAD.left + plot.w},${ceiling ? py(ceiling) : PAD.top})`);
		handles.ceiling.classList.toggle("curve-none", !ceiling);
		handles.floor.classList.toggle("curve-none", !floor);
		handles.dz.setAttribute("aria-valuetext", `dead zone ${dz.toFixed(1)} degrees a second`);
		handles.floor.setAttribute("aria-valuetext", floor ? `floor ${floor} counts a second` : "no floor");
		handles.ceiling.setAttribute("aria-valuetext", ceiling ? `ceiling ${ceiling} counts a second` : "no ceiling");
	}

	function redraw(again = true) {
		if (again || !scale) {
			rescale();
		}
		drawGrid();
		draw();
	}

	// The floor below the ceiling, the ceiling above the floor.
	function limitsApart(next, moved) {
		if (next.ceiling && next.floor >= next.ceiling) {
			if (moved === "floor") {
				next.floor = Math.max(0, next.ceiling - 10);
			} else {
				next.ceiling = Math.max(LIMITS.ceiling[0], next.floor + 10);
			}
		}
		return next;
	}

	// One handle moved to (r, v) in the graph's numbers.
	function moveTo(name, r, v, start) {
		const next = { ...values };

		if (name === "dz") {
			next.dz = Math.round(clamp(r, LIMITS.dz) * 10) / 10;
		} else if (name === "floor") {
			next.floor = v < scale.yMax * NONE_SNAP ? 0 : Math.round(clamp(v, LIMITS.floor) / 10) * 10;
			limitsApart(next, "floor");
		} else if (name === "ceiling") {
			next.ceiling = v > scale.yMax * (1 - NONE_SNAP) ? 0
				: Math.round(clamp(v, LIMITS.ceiling) / 10) * 10;
			limitsApart(next, "ceiling");
		} else {
			if (start.accel) {
				// Sideways: the acceleration, the handle that far along. Not to 0 (off) by dragging.
				next.accel = Math.round(clamp((r - next.dz) / ALONG[name], [1, LIMITS.accel[1]]));
			}
			// Up and down: the speed that puts the plain line through the handle there.
			const s = Math.round(clamp(v / plainSpeed(handleRate(name, next), 1, next.dz, next.accel),
				LIMITS.speed));

			next[name === "x" ? "speedX" : "speedY"] = s;
		}
		return next;
	}

	function changedFrom(start) {
		return [
			...(start.dz !== values.dz ? ["dz"] : []),
			...(start.speedX !== values.speedX || start.speedY !== values.speedY ? ["speed"] : []),
			...(start.accel !== values.accel ? ["accel"] : []),
			...(start.floor !== values.floor ? ["floor"] : []),
			...(start.ceiling !== values.ceiling ? ["ceiling"] : []),
		];
	}

	// From the keyboard: one step of the handle, Shift for ten.
	function keyStep(name, key, step) {
		const next = { ...values };

		if (name === "dz" && (key === "ArrowLeft" || key === "ArrowRight")) {
			next.dz = Math.round(clamp(next.dz + (key === "ArrowRight" ? 0.1 : -0.1) * step, LIMITS.dz) * 10) / 10;
		} else if ((name === "floor" || name === "ceiling") && (key === "ArrowUp" || key === "ArrowDown")) {
			const by = (key === "ArrowUp" ? 10 : -10) * step;

			if (name === "floor") {
				next.floor = clamp(next.floor + by, LIMITS.floor);
			} else {
				// From none, down starts at the top of the graph; below the least, none again.
				const from = next.ceiling || Math.round(scale.yMax / 10) * 10;
				const to = from + by;

				next.ceiling = to < LIMITS.ceiling[0] || (!next.ceiling && by > 0) ? 0 : clamp(to, LIMITS.ceiling);
			}
			limitsApart(next, name);
		} else if ((name === "x" || name === "y") && (key === "ArrowUp" || key === "ArrowDown")) {
			const field = name === "x" ? "speedX" : "speedY";

			next[field] = clamp(next[field] + (key === "ArrowUp" ? step : -step), LIMITS.speed);
		} else if ((name === "x" || name === "y") && (key === "ArrowLeft" || key === "ArrowRight")) {
			next.accel = clamp(next.accel + (key === "ArrowRight" ? step : -step), LIMITS.accel);
		} else {
			return null;
		}
		return next;
	}

	for (const g of Object.values(handles)) {
		g.addEventListener("pointerdown", (event) => {
			if (locked()) {
				return;
			}
			event.preventDefault();
			g.setPointerCapture(event.pointerId);
			g.focus();
			dragging = { name: g.dataset.name, start: { ...values } };
			g.classList.add("dragging");
		});
		g.addEventListener("pointermove", (event) => {
			if (!dragging || dragging.name !== g.dataset.name) {
				return;
			}
			const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());

			values = moveTo(dragging.name, fromX(at.x), fromY(at.y), dragging.start);
			draw();
			onInput({ ...values });
		});
		const end = () => {
			if (!dragging) {
				return;
			}
			const changed = changedFrom(dragging.start);

			g.classList.remove("dragging");
			dragging = null;
			redraw();
			if (changed.length) {
				onCommit({ ...values }, changed);
			}
		};

		g.addEventListener("pointerup", end);
		g.addEventListener("pointercancel", end);
		g.addEventListener("keydown", (event) => {
			if (locked()) {
				return;
			}
			const next = keyStep(g.dataset.name, event.key, event.shiftKey ? 10 : 1);

			if (!next) {
				return;
			}
			event.preventDefault();
			keyStart ??= { ...values };
			values = next;
			redraw(false);
			onInput({ ...values });
			clearTimeout(keyTimer);
			keyTimer = setTimeout(() => {
				const changed = changedFrom(keyStart);

				keyStart = null;
				redraw();
				if (changed.length) {
					onCommit({ ...values }, changed);
				}
			}, COMMIT_KEYS_MS);
		});
	}

	return {
		/**
		 * The settings as the Cato has them; ignored while a handle is moving.
		 * Without floor and ceiling (firmware from before them), no handles for them.
		 */
		set(next) {
			if (dragging || keyStart) {
				return;
			}
			limits = next.floor !== undefined;
			values = { floor: 0, ceiling: 0, ...next };
			values.floor ??= 0;
			values.ceiling ??= 0;
			redraw();
		},
		/** Read only, or not connected: the handles do nothing. */
		setDisabled(disabled) {
			svg.dataset.disabled = String(disabled);
			for (const g of Object.values(handles)) {
				g.setAttribute("tabindex", disabled ? "-1" : "0");
				g.setAttribute("aria-disabled", String(disabled));
			}
		},
	};
}
