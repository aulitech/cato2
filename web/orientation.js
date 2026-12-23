// SPDX-License-Identifier: MIT
//
// Orientation viewer: draws the Cato in 3D, turning with the real one (its
// case from an STL model, see model.js; a plain slab if that cannot be drawn).
// The viewer is a translucent panel that floats over the page, shown from the
// app's top row. The board notifies its fused orientation as a quaternion 50
// times a second (see "orientation stream" in src/hid.c); it is only asked to
// while the panel is showing.
//
// Around the board is a screen: where the board believes the screen it points
// at to be, which the pointer (air mouse) needs to know. The user moves it to
// the side of the board the real screen is on.

import { createModelView, parseStl } from "./model.js";

export const ORIENTATION_SERVICE = "7c3b0001-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
export const ORIENTATION_VALUE = "7c3b0002-5f1e-4c8a-9d2e-3a6b8f1c2d4e";

const $ = (id) => document.getElementById(id);
const DEG = 180 / Math.PI;
const RETRY_MS = 300;
const RETRIES = 5;

/** Decodes a notification: x, y, z, w as int16, scaled by 10000. Null if malformed. */
export function decodeQuaternion(view) {
	if (view.byteLength < 8) {
		return null;
	}

	const q = [0, 2, 4, 6].map((offset) => view.getInt16(offset, true) / 10000);
	const norm = Math.hypot(...q);

	return norm > 0.5 ? q.map((value) => value / norm) : null;
}

/** Heading: the turn about the vertical, in radians. */
export function yawOf([x, y, z, w]) {
	return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

/** The same orientation seen from a heading turned by -yaw about the vertical. */
export function withoutYaw([x, y, z, w], yaw) {
	const c = Math.cos(-yaw / 2);
	const s = Math.sin(-yaw / 2);

	// (0, 0, s, c) * q
	return [c * x - s * y, c * y + s * x, c * z + s * w, c * w - s * z];
}

/** Rotation matrix (rows), board axes to room axes with Z up. */
export function rotationMatrix([x, y, z, w]) {
	return [
		[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
		[2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
		[2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
	];
}

/** Roll, pitch and yaw in degrees (rotations about the board's X, Y and the vertical). */
export function eulerDegrees(q) {
	const [x, y, z, w] = q;
	const sinPitch = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));

	return {
		roll: Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * DEG,
		pitch: Math.asin(sinPitch) * DEG,
		yaw: yawOf(q) * DEG,
	};
}

/**
 * CSS transform for a rotation. The screen's axes are X right, Y down and Z
 * towards the viewer; the room is drawn with X right, Y into the screen and Z
 * up, so the matrix is the rotation with its Y and Z axes swapped and negated.
 */
export function cssAxes(r) {
	return [
		[r[0][0], -r[0][2], -r[0][1]],
		[-r[2][0], r[2][2], r[2][1]],
		[-r[1][0], r[1][2], r[1][1]],
	];
}

const boardToCss = (r) => [r[0], r[2].map((v) => -v), r[1].map((v) => -v)];

export function cssMatrix(r) {
	const m = cssAxes(r);

	// matrix3d() takes its values column by column.
	return `matrix3d(${m[0][0]},${m[1][0]},${m[2][0]},0,` +
		`${m[0][1]},${m[1][1]},${m[2][1]},0,` +
		`${m[0][2]},${m[1][2]},${m[2][2]},0,0,0,0,1)`;
}

/**
 * The inverse of cssMatrix(r) followed by the inverse of the camera's tilt:
 * a child of the model with this transform faces the viewer squarely.
 */
export function cssFacingViewer(r, cameraTilt) {
	const m = [
		[r[0][0], -r[0][2], -r[0][1]],
		[-r[2][0], r[2][2], r[2][1]],
		[-r[1][0], r[1][2], r[1][1]],
	];

	// The transpose of a rotation is its inverse.
	return `matrix3d(${m[0][0]},${m[0][1]},${m[0][2]},0,` +
		`${m[1][0]},${m[1][1]},${m[1][2]},0,` +
		`${m[2][0]},${m[2][1]},${m[2][2]},0,0,0,0,1) rotateX(${-cameraTilt}deg)`;
}

const CAMERA_TILT = -24; // degrees, as in the stylesheet
const PERSPECTIVE = 700; // pixels, as in the stylesheet

/** The scene's axes as the tilted camera sees them: CSS rotateX(CAMERA_TILT). */
function tilted(m) {
	const c = Math.cos(CAMERA_TILT * Math.PI / 180);
	const s = Math.sin(CAMERA_TILT * Math.PI / 180);

	return [
		m[0],
		m[1].map((value, i) => c * value - s * m[2][i]),
		m[1].map((value, i) => s * value + c * m[2][i]),
	];
}
const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

// Where the screen is drawn for each board axis that can point at it, in the
// model's own space (X right, Y down, Z towards the viewer; see cssMatrix).
const SCREEN_SPOTS = {
	"+x": [120, 0, 0],
	"-x": [-120, 0, 0],
	"+y": [0, 0, -115],
	"-y": [0, 0, 115],
	"+z": [0, -70, 0],
	"-z": [0, 70, 0],
};

/**
 * The viewer itself. It is told what to draw: it has no link to the board.
 *
 * @param setForward  (axis) => void, asks for the screen to be moved to the
 *                    side of the board that axis points out of
 * @returns { sample(q), setState({ live, supported, forward }), setNote(text) }
 */
function initOrientationView({ setForward }) {
	const model = $("orientation-model");
	const note = $("orientation-note");
	let live = false; // connected to a board whose firmware has the stream
	let supported = true;
	let latest = null;
	let zeroYaw = null;
	let frame = 0;
	let count = 0;
	let countSince = performance.now();
	let forward = null; // the axis pointing at the screen, once the board has said
	const spots = {};

	// The case, drawn on a canvas under the screen and its dots. Until (and
	// unless) it is there, the slab of plain faces stands in.
	const scene = $("orientation-scene");
	const view = createModelView($("orientation-canvas"), { perspective: PERSPECTIVE });
	let shown = IDENTITY;

	if (view) {
		view.setColours([0.88, 0.89, 0.9], [0.42, 0.44, 0.46]);
		fetch("cato.stl")
			.then((response) => (response.ok
				? response.arrayBuffer()
				: Promise.reject(new Error(`cato.stl: ${response.status}`))))
			.then((buffer) => {
				view.setGeometry(parseStl(buffer));
				view.draw(tilted(boardToCss(shown)));
				scene.classList.add("has-model");
			})
			.catch((err) => console.warn("No 3D model, drawing a slab:", err.message));
	}

	function placeSpots(rotation) {
		const facing = cssFacingViewer(rotation, CAMERA_TILT);

		for (const [axis, [x, y, z]] of Object.entries(SCREEN_SPOTS)) {
			spots[axis].style.transform = `translate3d(${x}px,${y}px,${z}px) ${facing}`;
		}
	}

	function showSpots() {
		for (const [axis, spot] of Object.entries(spots)) {
			spot.hidden = !forward;
			spot.setAttribute("aria-pressed", String(axis === forward));
			spot.textContent = axis === forward ? "screen" : "";
		}
		$("orientation-screen-note").hidden = !forward;
	}

	for (const axis of Object.keys(SCREEN_SPOTS)) {
		const spot = document.createElement("button");
		const side = `${axis[0] === "+" ? "" : "−"}${axis[1].toUpperCase()}`;

		spot.className = "screen-spot";
		spot.type = "button";
		spot.title = `The screen is on the Cato's ${side} side`;
		spot.setAttribute("aria-label", spot.title);
		spot.addEventListener("click", () => {
			if (axis === forward) {
				return;
			}
			// Moved at once, and put back if the board does not take it.
			forward = axis;
			showSpots();
			setForward(axis);
		});
		model.append(spot);
		spots[axis] = spot;
	}
	placeSpots(IDENTITY);
	showSpots();

	function draw() {
		frame = 0;
		if (!latest) {
			return;
		}
		if (zeroYaw === null) {
			zeroYaw = yawOf(latest);
		}

		const q = withoutYaw(latest, zeroYaw);
		const { roll, pitch, yaw } = eulerDegrees(q);

		const rotation = rotationMatrix(q);

		model.style.transform = cssMatrix(rotation);
		placeSpots(rotation);
		shown = rotation;
		if (view) {
			view.draw(tilted(boardToCss(rotation)));
		}
		$("orientation-roll").textContent = `${roll.toFixed(0)}°`;
		$("orientation-pitch").textContent = `${pitch.toFixed(0)}°`;
		$("orientation-yaw").textContent = `${yaw.toFixed(0)}°`;
	}

	function showNote() {
		note.textContent = !supported
			? "This Cato's firmware has no orientation stream. Upgrade it to use the viewer."
			: !live
				? "Connect to see the Cato's orientation."
				: "Heading has no fixed reference: it starts from where the Cato was " +
				  "and drifts slowly. Face forward sets it back to straight ahead.";
	}

	$("orientation-zero").addEventListener("click", () => {
		zeroYaw = null;
		if (latest && !frame) {
			frame = requestAnimationFrame(draw);
		}
	});

	showNote();

	return {
		/** Call with each orientation the board sends: a quaternion x, y, z, w. */
		sample(q) {
			const now = performance.now();

			latest = q;
			count++;
			if (now - countSince >= 1000) {
				$("orientation-rate").textContent = `${Math.round(count * 1000 / (now - countSince))} Hz`;
				count = 0;
				countSince = now;
			}
			// At most one redraw per screen frame, however fast the samples arrive.
			if (!frame) {
				frame = requestAnimationFrame(draw);
			}
		},
		/**
		 * Call when any of these changes: whether a board with the stream is
		 * connected, whether the connected board's firmware has it, and the
		 * board axis that points at the screen (null when not known).
		 */
		setState(state) {
			if (Boolean(state.live) !== live) {
				latest = null;
				zeroYaw = null;
				count = 0;
				countSince = performance.now();
				$("orientation-rate").textContent = "";
			}
			live = Boolean(state.live);
			supported = state.supported !== false;
			forward = state.forward in SCREEN_SPOTS ? state.forward : null;
			$("orientation-zero").disabled = !live;
			showSpots();
			showNote();
		},
		/** Shows a message in place of the usual note, until the state changes. */
		setNote(text) {
			note.textContent = text;
		},
	};
}

const STORE_KEY = "cato-orientation";
const EDGE = 8; // pixels kept between the panel and the edge of the page

/**
 * The app's side of the viewer: shows and hides its panel from the Orientation
 * button in the top row, lets the user move and size it, and has the board
 * stream its orientation while the panel is showing.
 *
 * @param setForward  async (axis) => void, tells the board which of its axes
 *                    points at the screen
 */
export function initOrientation({ setForward }) {
	const toggle = $("orientation-toggle");
	const panel = $("orientation-panel");
	const head = $("orientation-head");
	let open = false;
	let reopen = false; // closed by a disconnection, not by the user
	let source = null; // the characteristic, while connected to firmware that has it
	let supported = true;
	let streaming = false;
	let forward = null; // the axis pointing at the screen, once the board has said
	let place = {}; // left, top, width, height: what the user chose, if anything
	// Others reading the orientation (Calibrate): the stream runs while
	// there is one, as it does while the panel shows.
	const listeners = new Set();

	try {
		place = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
	} catch {
		// Where it opens by default, then.
	}

	const view = initOrientationView({ setForward: (axis) => moveScreen(axis) });
	const showState = () => view.setState({ live: Boolean(source), supported, forward });

	function remember() {
		try {
			localStorage.setItem(STORE_KEY, JSON.stringify(place));
		} catch {
			// Private windows may refuse: it then lasts until reload.
		}
	}

	// Puts the panel where the user left it (by default the top right corner,
	// under the top row), moved as far as it takes to be wholly on the page.
	function position() {
		const maxLeft = Math.max(EDGE, window.innerWidth - panel.offsetWidth - EDGE);
		const maxTop = Math.max(EDGE, window.innerHeight - panel.offsetHeight - EDGE);
		const under = document.querySelector("header").getBoundingClientRect().bottom + EDGE;
		const left = Number.isFinite(place.left) ? place.left : maxLeft;
		const top = Number.isFinite(place.top) ? place.top : under;

		panel.style.left = `${Math.min(Math.max(left, EDGE), maxLeft)}px`;
		panel.style.top = `${Math.min(Math.max(top, EDGE), maxTop)}px`;
	}

	function onValue(event) {
		const q = decodeQuaternion(event.target.value);

		if (q && open) {
			view.sample(q);
		}
		if (q) {
			for (const listener of listeners) {
				// The whole frame too: the game controller follows (padview.js).
				listener(q, event.target.value);
			}
		}
	}

	// Another Bluetooth operation, such as a console command, may be under way:
	// the browser then refuses this one, so it is tried again a few times.
	async function attempt(operation) {
		for (let tries = 0; ; tries++) {
			try {
				return await operation();
			} catch (err) {
				if (tries >= RETRIES) {
					throw err;
				}
				await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
			}
		}
	}

	let syncing = Promise.resolve();

	// Starts or stops the stream to match: wanted while the panel is showing
	// or someone listens. One at a time, each deciding afresh, so quick
	// opening and closing ends with the stream as the panel is.
	function sync() {
		syncing = syncing.then(async () => {
			const target = source;
			const wanted = open || listeners.size > 0;

			if (!target || streaming === wanted) {
				return;
			}
			try {
				if (wanted) {
					await attempt(() => target.startNotifications());
				} else {
					await attempt(() => target.stopNotifications());
				}
				if (source === target) {
					streaming = wanted;
				}
			} catch (err) {
				if (source === target) {
					view.setNote(`Could not ${wanted ? "start" : "stop"} the stream: ${err.message}`);
				}
			}
		});
		return syncing;
	}

	async function moveScreen(axis) {
		const before = forward;

		if (!(axis in SCREEN_SPOTS) || axis === forward) {
			return;
		}
		forward = axis;
		try {
			await setForward(axis);
		} catch (err) {
			// Put it back, unless it has been moved again or the board has said
			// where it is since.
			if (forward === axis) {
				forward = before;
				showState();
			}
			view.setNote(`Could not move the screen: ${err.message}`);
		}
	}

	// The panel is in the browser's top layer, over everything else on the
	// page. What enters that layer later is drawn over it, so it is put in
	// again whenever a dialog opens.
	function raise() {
		if (!panel.showPopover) {
			return; // an older browser: its z-index keeps it over the page
		}
		try {
			if (panel.matches(":popover-open")) {
				panel.hidePopover();
			}
			panel.showPopover();
		} catch {
			// Its z-index, then.
		}
	}

	function setOpen(value) {
		open = value;
		panel.classList.toggle("open", open);
		toggle.setAttribute("aria-pressed", String(open));
		toggle.dataset.tip = open ? "Hide the orientation panel" : "Show the Cato's orientation in 3D";
		if (open) {
			raise();
			position();
		} else if (panel.hidePopover && panel.matches(":popover-open")) {
			panel.hidePopover();
		}
		sync();
	}

	toggle.addEventListener("click", () => setOpen(!open));
	$("orientation-close").addEventListener("click", () => setOpen(false));
	panel.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			setOpen(false);
			toggle.focus();
		}
	});

	// Dragged by its heading.
	head.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 || event.target.closest("button")) {
			return;
		}

		const box = panel.getBoundingClientRect();
		const dx = event.clientX - box.left;
		const dy = event.clientY - box.top;
		const move = (moved) => {
			place.left = moved.clientX - dx;
			place.top = moved.clientY - dy;
			position();
		};
		const end = () => {
			head.removeEventListener("pointermove", move);
			head.removeEventListener("pointerup", end);
			head.removeEventListener("pointercancel", end);
			// Where it ended up, not where the pointer went beyond the page.
			place.left = panel.offsetLeft;
			place.top = panel.offsetTop;
			remember();
		};

		head.setPointerCapture(event.pointerId);
		head.addEventListener("pointermove", move);
		head.addEventListener("pointerup", end);
		head.addEventListener("pointercancel", end);
		event.preventDefault();
	});

	// Sized by its corner: the browser writes the size chosen into its style.
	if (Number.isFinite(place.width) && Number.isFinite(place.height)) {
		panel.style.width = `${place.width}px`;
		panel.style.height = `${place.height}px`;
	}
	new ResizeObserver(() => {
		const width = parseFloat(panel.style.width);
		const height = parseFloat(panel.style.height);

		if (!open) {
			return;
		}
		if (Number.isFinite(width) && Number.isFinite(height) &&
		    (width !== place.width || height !== place.height)) {
			place.width = width;
			place.height = height;
			remember();
		}
		position();
	}).observe(panel);
	window.addEventListener("resize", () => {
		if (open) {
			position();
		}
	});

	const dialogs = new MutationObserver((changes) => {
		if (open && changes.some((change) => change.target.open)) {
			raise();
		}
	});

	for (const dialog of document.querySelectorAll("dialog")) {
		dialogs.observe(dialog, { attributes: true, attributeFilter: ["open"] });
	}

	showState();

	return {
		/**
		 * Has listener([x, y, z, w], frame) called with each orientation the
		 * board sends, and the frame it came in (a DataView), the stream
		 * running meanwhile. Returns what stops it.
		 */
		listen(listener) {
			listeners.add(listener);
			sync();
			return () => {
				if (listeners.delete(listener)) {
					sync();
				}
			};
		},
		/** Whether the connected Cato's firmware has the orientation stream. */
		get streams() {
			return Boolean(source);
		},
		/**
		 * Call with the board axis that points at the screen, as the board
		 * reports it; null when it is not known (disconnected, old firmware).
		 */
		showForward(axis) {
			forward = axis in SCREEN_SPOTS ? axis : null;
			showState();
		},
		/**
		 * Call with the orientation characteristic after connecting (null if
		 * the firmware has none), and with nothing after disconnecting.
		 */
		setSource(characteristic, connected = Boolean(characteristic)) {
			if (source) {
				source.removeEventListener("characteristicvaluechanged", onValue);
			}
			source = characteristic || null;
			supported = !connected || Boolean(characteristic);
			streaming = false;
			if (!connected) {
				forward = null;
			}
			// The button, and with it the panel, is only there with a board:
			// a panel that was showing comes back when the board does.
			toggle.hidden = !connected;
			if (!connected && open) {
				reopen = true;
				setOpen(false);
			} else if (connected && reopen) {
				reopen = false;
				setOpen(true);
			}
			showState();
			if (source) {
				source.addEventListener("characteristicvaluechanged", onValue);
				sync();
			}
		},
	};
}
