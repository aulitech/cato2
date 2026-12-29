// SPDX-License-Identifier: MIT
//
// The user guide's pictures, small pictures, icons and lights. guide.md names
// them in comments (guide.js reads those), so that the text reads as well
// without them, on GitHub and to Claude:
//
//   <!-- picture: cato | What it shows. -->   a picture with its caption
//   <!-- thumb: nod -->                       a small one, for a line of a list
//   <!-- icon: menu -->                       one of MyCato's own buttons
//   <!-- light: setup -->                     the Cato's light, blinking as it does
//
// A picture's comment has a line of its own. The others are at the end of a
// line, and show at its start.
//
// Loaded when the guide first opens. Everything a picture says is in the
// guide's text too: the pictures are hidden from screen readers.
//
// They are drawn here (SVG in the page's own colours, so they follow light and
// dark), or taken from the app itself: its buttons' icons, the Pointer tab's
// mouse, the controller of the Game controller tab, the Cato's 3D model. What
// the app shows changes, and the guide's picture with it.
//
// The Cato is drawn to scale, 10 units to a millimetre: its outline and the
// raised name are cato.stl's own.

import { ICONS as ARCHIVE_ICONS } from "./archiveparts.js";
import { BT } from "./catos.js";
import { GESTURE_ICONS } from "./gestures.js";
import { createModelView, parseStl } from "./model.js";
import { drawController } from "./padview.js";

const svg = (width, height, body, kind = "") =>
	`<svg viewBox="0 0 ${width} ${height}" class="${kind}" focusable="false">${body}</svg>`;

// ------------------------------------------------------- Drawing parts ---

const line = (d, kind = "gp-line") => `<path class="${kind}" d="${d}"/>`;
const box = (x, y, width, height, r = 6, kind = "gp-box") =>
	`<rect class="${kind}" x="${x}" y="${y}" width="${width}" height="${height}" rx="${r}"/>`;
const dot = (x, y, r, kind) => `<circle class="${kind}" cx="${x}" cy="${y}" r="${r}"/>`;
const say = (x, y, words, kind = "") => `<text x="${x}" y="${y}" class="${kind}">${words}</text>`;
const at = (x, y, body, turn = 0, scale = 1) =>
	`<g transform="translate(${x} ${y})${turn ? ` rotate(${turn})` : ""}${scale === 1 ? "" : ` scale(${scale})`}">${body}</g>`;

/** A number, as the list under the picture has it. */
const mark = (n, x, y) => `<g class="gp-mark"><circle cx="${x}" cy="${y}" r="13"/><text x="${x}" y="${y + 5}">${n}</text></g>`;

/** The number, and a line from it to what it is about. */
const pointTo = (n, x, y, toX, toY) => {
	const long = Math.hypot(toX - x, toY - y) || 1;
	const from = 13 / long;

	return `${line(`M${x + (toX - x) * from} ${y + (toY - y) * from}L${toX} ${toY}`, "gp-lead")}${dot(toX, toY, 3.5, "gp-on")}${mark(n, x, y)}`;
};

/** An arrow's head at (x, y), pointing along angle (degrees: 0 to the right, 90 down). */
function head(x, y, angle, size = 9) {
	const end = (turn) => {
		const a = (angle + turn) * Math.PI / 180;

		return `${(x + size * Math.cos(a)).toFixed(1)} ${(y + size * Math.sin(a)).toFixed(1)}`;
	};

	return `M${end(145)}L${x} ${y}L${end(-145)}`;
}

/** An arrow along a path: d, then where it ends and which way it goes there. */
const arrow = (d, x, y, angle, { size = 9, kind = "gp-go", back = null } = {}) =>
	line(`${d}${head(x, y, angle, size)}${back ? head(...back, size) : ""}`, kind);

/** A straight arrow. */
function straight(x1, y1, x2, y2, options = {}) {
	const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;

	return arrow(`M${x1} ${y1}L${x2} ${y2}`, x2, y2, angle,
	             { ...options, back: options.both ? [x1, y1, angle + 180] : null });
}

/** The mouse pointer, its tip at (x, y). */
const pointer = (x, y, kind = "gp-pointer") => line(`M${x} ${y}l0 17l4.5-4l3 7l3.2-1.4l-3-6.8h6z`, kind);

// ------------------------------------------------------------ The Cato ---

const CASE = "M56.6 130A60 60 0 0 0 94.3 116.7A150 150 0 1 0-94.3 116.7A60 60 0 0 0-56.6 130z";
const FACE = "M56.6 120A50 50 0 0 0 88 108.9A140 140 0 1 0-88 108.9A50 50 0 0 0-56.6 120z";
const NAME = "M-119 49l3 2h6h40h7l4-4l2-6v-19h-16v11l-1 2l-2 1h-29l-1-1v-3v-62l2-1h30l1 3v11h16v-21l-2-4l-3-2l-8-2h-40h-7l-3 4l-2 8v71v8z"
	+ "M-42 49l2 1l5 1h36h7l4-3l2-4l1-5v-48v-7l-4-5l-3-1l-6-1h-46v15h41l2 1v3v9h-34l-5 1l-3 2l-2 7v22v7z"
	+ "M55 51v-15h-11l-1-1l-1-3v-40h13v-15h-13v-24h-15v84v7l3 5l4 2z"
	+ "M124 49l3-4v-8v-48l-1-5l-2-4l-4-2l-6-1h-35l-6 1l-3 1l-3 5v7v48v5l2 4l4 3h8h35h4z"
	+ "M-2 36h-27l-1-3v-12l3-1h26v13zM83 36l-1-4v-36l1-3h2h25l1 3v36v3l-4 1z";
const BLUE = [76, -58];
const WHITE = [54, 92];
const LIGHT = [-58, 90];

/** The Cato's front, its USB end down. At scale 1 it is 300 wide. light: the class of its light. */
const cato = (x, y, scale, { light = "gp-light", turn = 0 } = {}) => at(x, y,
	`${line(CASE, "gp-case")}${line(FACE, "gp-face")}${line(NAME, "gp-name")}`
	+ `${dot(...BLUE, 23.5, "gp-hole")}${dot(...BLUE, 17.5, "gp-blue")}${dot(...WHITE, 23.5, "gp-hole")}${dot(...WHITE, 17.5, "gp-white")}`
	+ `<rect class="${light}" x="${LIGHT[0] - 10}" y="${LIGHT[1] - 15.5}" width="20" height="31" rx="3"/>`, turn, scale);

/** Where a part of the Cato is, once it is drawn at (x, y) at a scale. */
const part = ([px, py], x, y, scale) => [x + px * scale, y + py * scale];

/** A button being pressed: rings around it. */
const pressed = (x, y, r = 11) => `${dot(x, y, r, "gp-ring")}${dot(x, y, r + 7, "gp-ring gp-faint")}`;

/** A USB plug under (x, y), pointing up, its cable going down to bottom. */
const plug = (x, y, bottom, scale = 1) => at(x, y,
	`${line(`M0 70V${(bottom - y) / scale}`, "gp-cable")}${box(-30, 0, 60, 26, 5, "gp-metal")}${box(-39, 22, 78, 50, 10, "gp-dark")}`, 0, scale);

// ------------------------------------------------------- Other objects ---

/** A computer: its screen's box is x, y, width, height; what is on it is drawn over. */
const computer = (x, y, width, height, body = "") => `${box(x, y, width, height, 7)}`
	+ `${line(`M${x + width / 2 - 12} ${y + height}v10h24v-10M${x + width / 2 - 26} ${y + height + 10}h52`)}${body}`;
const laptop = (x, y, width, height, body = "") => `${box(x, y, width, height, 6)}`
	+ `${line(`M${x - 12} ${y + height + 6}h${width + 24}`, "gp-line gp-thick")}${body}`;
const phone = (x, y, width, height, body = "") => `${box(x, y, width, height, 8)}`
	+ `${line(`M${x + width / 2 - 5} ${y + height - 6}h10`)}${body}`;
const cloud = (x, y, scale = 1) => at(x, y, line("M-34 22a18 18 0 0 1-2-36a26 26 0 0 1 49-8a20 20 0 0 1 21 44z", "gp-box"), 0, scale);
const list = (x, y, widths, gap = 9) => widths.map((width, i) => box(x, y + i * gap, width, 4, 2, "gp-words")).join("");

/** A person from the front, wearing the Cato on a headband (or not). */
const person = (x, y, { turn = 0, wears = true } = {}) => at(x, y,
	`${line("M-30 50c2-13 14-17 30-17s28 4 30 17z", "gp-figure")}${line("M-7 20v14q7 5 14 0v-14z", "gp-figure")}`
	+ at(0, 0, `${dot(-20, 2, 4.5, "gp-figure")}${dot(20, 2, 4.5, "gp-figure")}<ellipse class="gp-figure" cx="0" cy="0" rx="20" ry="25"/>`
		+ (wears ? `${line("M-19.5-7.5Q0-15 19.5-7.5", "gp-band")}${at(15.5, -11, `${line(CASE, "gp-worn")}${dot(...BLUE, 25, "gp-blue")}${dot(...LIGHT, 22, "gp-light")}`, 0, 0.066)}` : "")
		+ `${dot(-7, 1, 1.9, "gp-eye")}${dot(7, 1, 1.9, "gp-eye")}${line("M-5.5 12.5Q0 16.5 5.5 12.5", "gp-smile")}`, turn));

const steps = (...all) => `<div class="gp-steps">${all.map(([art, words]) => `<div>${art}<p>${words}</p></div>`).join("")}</div>`;

// ----------------------------------------------------------- Pictures ---

/** The Pointer tab's own mouse, with nothing to press. */
function appMouse() {
	const mouse = document.querySelector("#mouse-panel .mouse")?.cloneNode(true);

	if (!mouse) {
		return "";
	}
	for (const key of mouse.querySelectorAll(".mouse-key")) {
		const still = document.createElement("span");

		still.className = `mouse-key${key.classList.contains("mouse-wheel") ? " mouse-wheel" : ""}`;
		still.append(...key.childNodes);
		key.replaceWith(still);
	}
	mouse.removeAttribute("id");
	for (const node of mouse.querySelectorAll("[id]")) {
		node.removeAttribute("id");
	}
	return mouse.outerHTML;
}

/** The Game controller tab's own drawing, at rest. */
function appController() {
	const drawn = document.createElementNS("http://www.w3.org/2000/svg", "svg");

	drawController(drawn);
	drawn.setAttribute("focusable", "false");
	// The tab's drawing is on the page too: this one's colours have names of their own.
	return `<div class="pad-view">${drawn.outerHTML.replace(/(id="|url\(#)pv-/g, "$1guide-pv-")}</div>`;
}

function remote() {
	const key = (x, y, width, height, words, kind = "gp-key", print = "gp-print") => `${box(x, y + 2.5, width, height, 8, "gp-under")}${box(x, y, width, height, 8, kind)}`
		+ say(x + width / 2, y + height / 2 + 4, words, print);
	const round = (x, y, r, inside = "", kind = "gp-key") => `${dot(x, y + 2.5, r, "gp-under")}${dot(x, y, r, kind)}${inside}`;
	const sign = (d, x = 0, y = 0) => at(x, y, line(d, "gp-sign"));
	const cx = 130;
	const apps = Array.from({ length: 9 }, (_, i) => box(60 + (i % 3) * 49, 346 + Math.floor(i / 3) * 29, 42, 24, 6, `gp-app gp-app${i + 1}`));
	const media = ["M-4-4v8M4-4l-6 4l6 4z", "M0-4l-5 4l5 4zM6-4l-5 4l5 4z", "M-5-4l6 4l-6 4zM4-4v8", "M-6-4l5 4l-5 4zM0-4l5 4l-5 4z", "M-4-4l6 4l-6 4zM4-4v8", "M-4-4h8v8h-8z"];

	return svg(290, 494, [
		box(44, 8, 172, 478, 34, "gp-remote"),
		round(74, 39, 13, sign("M-4.5-4a6.5 6.5 0 1 0 9 0M0-7v6", 74, 39), "gp-key gp-power"),
		key(94, 28, 42, 23, "Input"), key(142, 28, 58, 23, "Settings"),
		key(58, 62, 44, 23, "Back"), key(108, 62, 46, 23, "Home"), key(160, 62, 42, 23, "Menu"),
		dot(cx, 143, 48, "gp-under"), dot(cx, 140, 48, "gp-key gp-pad"), round(cx, 140, 18, say(cx, 144, "OK", "gp-print")),
		sign("M130 102l5 6h-10zM130 178l5-6h-10zM92 140l6-5v10zM168 140l-6-5v10z"),
		box(66, 202, 30, 62, 15, "gp-under"), box(69, 205, 24, 22, 9, "gp-key"), box(69, 239, 24, 22, 9, "gp-key"), say(81, 237, "VOL", "gp-print gp-small"),
		sign("M77 216h8M81 212v8M77 250h8"),
		key(109, 221, 42, 23, "Mute"),
		box(164, 202, 30, 62, 15, "gp-under"), box(167, 205, 24, 22, 9, "gp-key"), box(167, 239, 24, 22, 9, "gp-key"), say(179, 237, "CH", "gp-print gp-small"),
		sign("M175 216h8M179 212v8M175 250h8"),
		...media.map((d, i) => round(65 + i * 26, 284, 10.5, sign(d, 65 + i * 26, 284))),
		key(54, 304, 43, 23, "Search", "gp-key", "gp-print gp-small"), key(100, 304, 36, 23, "Voice", "gp-key", "gp-print gp-small"),
		key(139, 304, 28, 23, "Info", "gp-key", "gp-print gp-small"), key(170, 304, 36, 23, "Guide", "gp-key", "gp-print gp-small"),
		line("M58 336h144", "gp-rule"),
		...apps,
		round(cx, 448, 12, sign("M-4.5 4.5l1-3.5l6-6l2.5 2.5l-6 6z", cx, 448)),
		say(cx, 476, "CATO", "gp-print gp-small gp-wide"),
		...[[40, 202], [74, 204], [140, 180], [233, 196], [284, 208], [316, 209], [387, 202], [448, 144]].map(([y, x], i) => pointTo(i + 1, 262, y, x, y)),
	].join(""), "gp-tall");
}

/** What MyCato's page looks like: on a computer, and on a phone. */
function page() {
	const icons = (x, y, count, step) => Array.from({ length: count }, (_, i) => box(x + i * step, y, 13, 13, 3, "gp-soft")).join("");
	const tab = (x, y, width, on) => `${box(x, y, width, 24, 6, on ? "gp-chosen" : "gp-soft")}${at(x + 11, y + 12, line("M-3-3.5l6 6l-3 3v-11l3 3l-6 6", on ? "gp-bt" : "gp-bt gp-away"))}`
		+ `${box(x + 20, y + 10, width - 46, 4, 2, "gp-words")}${[0, 1, 2].map((i) => box(x + width - 20 + i * 5, y + 7, 3, 10, 1.5, `gp-bar${i + 1}`)).join("")}`;
	const plus = (x, y) => `${box(x, y, 24, 24, 6, "gp-soft")}${line(`M${x + 12} ${y + 7}v10M${x + 7} ${y + 12}h10`)}`;
	const names = (x, y, widths) => {
		let left = x;

		return widths.map((width, i) => {
			const made = `${box(left, y, width, 4, 2, i ? "gp-words" : "gp-words gp-lit")}${i ? "" : box(left - 3, y + 10, width + 6, 2, 1, "gp-on")}`;

			left += width + 15;
			return made;
		}).join("");
	};
	const wide = svg(360, 236, [
		box(3, 3, 354, 230, 10),
		dot(20, 21, 6, "gp-brand"), say(32, 26, "MyCato", "gp-start"), icons(241, 14, 5, 21),
		line("M3 38h354", "gp-rule"),
		tab(12, 50, 88, true), tab(12, 80, 88, false), plus(12, 110),
		names(120, 54, [28, 34, 26, 30, 28]),
		box(112, 68, 236, 92, 5, "gp-soft"), list(124, 82, [120, 150, 90]), box(124, 118, 62, 20, 5, "gp-box"), list(134, 126, [42]),
		box(112, 168, 236, 56, 5, "gp-console"), line("M122 182l5 4l-5 4M132 190h40M122 200l5 4l-5 4M132 208h74", "gp-prompt"),
		mark(1, 56, 77), mark(2, 54, 122), mark(3, 224, 21), mark(4, 334, 56), mark(5, 322, 114), mark(6, 322, 196),
	].join(""));
	const narrow = svg(150, 236, [
		box(8, 3, 134, 230, 16),
		dot(24, 24, 5, "gp-brand"), icons(92, 18, 2, 19), line("M8 40h134", "gp-rule"),
		tab(16, 50, 74, true), plus(96, 50),
		names(20, 92, [22, 28, 22]), line("M8 104h134", "gp-rule"),
		list(20, 118, [84, 100, 60]), box(20, 152, 56, 20, 5, "gp-box"), list(29, 160, [38]), list(20, 186, [92, 70]),
		mark(3, 72, 24), mark(1, 52, 66), mark(2, 134, 62), mark(4, 126, 92), mark(5, 122, 162),
	].join(""));

	return `<div class="gp-side"><div class="gp-wide-one">${wide}<p>On a computer</p></div><div class="gp-narrow-one">${narrow}<p>On a phone</p></div></div>`;
}

const PICTURES = {
	// The front, with its parts.
	cato() {
		const place = [180, 116, 0.72];

		return svg(360, 290, [
			plug(180, 222, 290, 0.72),
			cato(...place),
			pointTo(1, 30, 196, ...part([LIGHT[0] - 14, LIGHT[1]], ...place)),
			pointTo(2, 330, 190, ...part([WHITE[0] + 23, WHITE[1]], ...place)),
			pointTo(3, 330, 62, ...part([BLUE[0] + 23, BLUE[1] - 4], ...place)),
			pointTo(4, 30, 252, 158, 231),
		].join(""));
	},

	page,

	// Connecting, first time.
	connect: () => steps(
		[svg(170, 130, `${cato(85, 62, 0.4)}${pressed(...part(WHITE, 85, 62, 0.4), 10)}${straight(152, 122, 122, 107)}`),
		 "Press the white button, to wake the Cato"],
		[svg(170, 130, [box(10, 8, 150, 114, 8), list(22, 22, [74]), box(20, 38, 130, 22, 5, "gp-chosen"), say(28, 53, "Cato_F9A4", "gp-start"),
			list(28, 74, [58]), box(46, 94, 56, 21, 5, "gp-soft"), say(74, 109, "Cancel", "gp-print-dark"), box(108, 94, 42, 21, 5, "gp-on"), say(129, 109, "Pair", "gp-print-on")].join("")),
		 "Choose it in the browser's list, then Pair"],
		[svg(170, 130, [cato(46, 58, 0.24, { light: "gp-light gp-glow" }), ...["y", "c", "m", "w"].map((hue, i) => box(100 + i * 15, 44, 8, 26, 4, `gp-${hue} gp-swatch`)),
			...["r", "g", "b", "y", "c", "m", "w"].map((hue, i) => dot(19 + i * 22, 112, 8.5, `gp-${hue} gp-swatch`))].join("")),
		 "Enter the colours its light shows"]),

	// The light's own colours, twice through.
	blink: () => svg(360, 74, [
		...[0, 1].map((round) => ["r", "b", "y"].map((hue, i) => box(6 + round * 175 + i * 35, 12, 33, 34, 5, `gp-${hue} gp-swatch`)).join("")
			+ box(6 + round * 175 + 105, 12, 68, 34, 5, "gp-unlit")),
		...["1 s", "1 s", "1 s"].map((words, i) => say(22 + i * 35, 66, words, "gp-note")), say(145, 66, "2 s dark", "gp-note"),
		say(234, 66, "and again", "gp-note"),
	].join("")),

	// The Cato's name with its colours, and the buttons that set them.
	colours: () => svg(360, 128, [
		box(30, 4, 170, 36, 7), say(44, 27, "Cato_F9A4", "gp-start"),
		...["r", "b", "y"].map((hue, i) => box(126 + i * 10, 13, 6, 18, 3, `gp-${hue} gp-swatch`)),
		line("M160 22H224", "gp-lead"), dot(160, 22, 3, "gp-on"), say(230, 27, "Its blink pattern", "gp-start gp-note"),
		box(30, 60, 274, 40, 7), ...["r", "g", "b", "y", "c", "m", "w"].map((hue, i) => dot(52 + i * 31, 80, 11, `gp-${hue} gp-swatch`)),
		at(264, 69, line("M9 2h17a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9L1 11zM13 7l8 8M21 7l-8 8")),
		say(118, 120, "Press a colour to add it", "gp-note"), say(279, 120, "Delete the last", "gp-note"),
	].join("")),

	// The Cato's own directions, seen from its front.
	axes: () => svg(360, 224, [
		cato(130, 116, 0.36),
		straight(130, 54, 130, 24), say(130, 14, "+X"),
		straight(130, 172, 130, 200), say(130, 219, "−X"), say(148, 219, "the USB end", "gp-start gp-note"),
		straight(68, 116, 38, 116), say(18, 121, "+Y"), straight(192, 116, 222, 116), say(242, 121, "−Y"),
		dot(286, 62, 10, "gp-ring"), dot(286, 62, 3.5, "gp-on"), say(318, 67, "+Z"), say(357, 87, "towards you", "gp-end gp-note"),
		dot(286, 152, 10, "gp-ring"), line("M279 145l14 14M293 145l-14 14", "gp-ring gp-fine"), say(318, 157, "−Z"), say(357, 177, "away from you", "gp-end gp-note"),
	].join("")),

	// A report, from your words to the team.
	report: () => steps(
		[svg(110, 84, [box(10, 8, 90, 68, 7), box(45, 18, 20, 30, 10, "gp-soft"), line("M37 38a18 18 0 0 0 36 0M55 56v9M46 65h18", "gp-go")].join("")), "Say or type what happened"],
		[svg(110, 84, [box(24, 6, 62, 72, 6), list(34, 18, [42, 34, 42, 26]), line("M34 60l5 5l9-11", "gp-go")].join("")), "Claude writes a draft: check it"],
		[svg(110, 84, [...[0, 1, 2].map((i) => `${box(16, 12 + i * 22, 15, 15, 4, i < 2 ? "gp-chosen" : "gp-box")}${i < 2 ? line(`M${19.5} ${19.5 + i * 22}l3 3.5l5-6.5`, "gp-go gp-fine") : ""}`), list(42, 17, [52, 40, 46], 22)].join("")), "Choose what goes with it"],
		[svg(110, 84, [line("M12 42L98 10L70 74L50 50zM50 50L98 10", "gp-box"), straight(20, 72, 40, 58, { size: 7 })].join("")), "Send it"]),

	// The gauge's chart.
	battery: () => svg(360, 170, [
		box(214, 16, 58, 120, 0, "gp-shade"), line("M44 16v120h304", "gp-rule"),
		say(36, 26, "100%", "gp-end gp-note"), say(36, 138, "0%", "gp-end gp-note"),
		line("M44 34L92 62L118 76M150 92L176 106L214 122L272 28L308 40L348 60", "gp-go"),
		line("M118 76L150 92", "gp-line gp-dash"),
		say(104, 120, "Not connected", "gp-note"), line("M118 107L131 90", "gp-line gp-thin"), say(243, 154, "Charging", "gp-note"), say(348, 154, "Days", "gp-end gp-note"),
	].join("")),

	// Tune's screens. The circles are where Tune puts them.
	tune() {
		const screen = (...spots) => svg(170, 124, computer(10, 6, 150, 96, spots.map(([x, y, lit]) => dot(10 + 1.5 * x, 6 + 0.96 * y, 6, lit ? "gp-on" : "gp-ring")).join("")));

		return steps(
			[screen([50, 36, true]), "Step 2: one circle. Look at it; shake and nod a little; look again"],
			[screen([50, 36, true], [50, 64, false]), "Step 3: two circles. Look at the upper one, then the lower"],
			[screen([28, 50, true], [72, 50, false], [42.7, 50, false], [57.3, 50, false], [50, 36, false], [50, 64, false]),
			 "Step 4: circles light one after another. Look at each"]);
	},

	// Turning, and the joystick.
	moves: () => steps(
		[svg(170, 124, [person(40, 62), arrow("M14 26Q40 8 66 26", 66, 26, 38), computer(88, 24, 76, 52, `${line("M100 54h34", "gp-line gp-dash")}${pointer(100, 46, "gp-pointer gp-faint")}${pointer(136, 46)}`)].join("")),
		 "Turning: the pointer goes as far as you turn, and stops when you stop"],
		[svg(170, 124, [person(40, 62, { turn: 16 }), arrow("M38 22Q56 22 68 34", 68, 34, 48), computer(88, 24, 76, 52, `${straight(98, 54, 156, 54, { kind: "gp-go" })}${pointer(118, 40)}`)].join("")),
		 "Joystick: the pointer goes on as long as you tilt"]),

	// How the settings shape the pointer's speed.
	speed: () => svg(360, 222, [
		line("M44 12v180h304", "gp-rule"),
		box(44, 12, 42, 180, 0, "gp-shade"),
		line("M44 192H86V166H130Q200 150 252 50H348", "gp-go"),
		line("M86 166H348M44 50H252", "gp-line gp-dash"),
		say(65, 104, "Dead", "gp-note"), say(65, 120, "zone", "gp-note"),
		say(322, 159, "Floor", "gp-note"), say(120, 42, "Ceiling", "gp-note"), say(262, 122, "Acceleration", "gp-note"),
		say(196, 214, "How fast you turn"), at(24, 104, say(0, 0, "How fast it moves"), -90),
		say(62, 214, "slow", "gp-note"), say(332, 214, "fast", "gp-note"),
	].join("")),

	mouse: appMouse,

	// From pressing a mouse button to its click.
	guard: () => svg(360, 138, [
		box(24, 48, 176, 34, 6, "gp-soft"), box(200, 48, 104, 34, 6, "gp-shade gp-edge"),
		say(112, 70, "Guard: move there"), say(252, 70, "Idle: still"),
		dot(24, 65, 9, "gp-on"), line("M24 40V28", "gp-lead"), say(4, 20, "You press a button", "gp-start"),
		straight(304, 28, 304, 44), say(356, 20, "It acts", "gp-end"),
		line("M24 104Q80 92 120 112T200 104", "gp-line gp-dash"), pointer(24, 100, "gp-pointer gp-faint"), pointer(252, 100),
		line("M200 104H252", "gp-line gp-dash"),
	].join("")),

	// Counting taps.
	taps: () => svg(360, 104, [
		line("M20 56h320", "gp-rule"),
		...[52, 104].map((x) => `${dot(x, 56, 8, "gp-on")}${line(`M${x - 12} 34l5 7M${x} 30v9M${x + 12} 34l-5 7`)}`),
		say(52, 16, "Tap"), say(104, 16, "Tap"),
		box(104, 52, 142, 8, 0, "gp-shade gp-edge"), say(176, 82, "Longest wait", "gp-note"), say(176, 98, "between taps", "gp-note"),
		straight(246, 28, 246, 46), say(262, 16, "2 taps: it acts"),
	].join("")),

	controller: appController,
	remote,

	// Pairing a TV.
	tv: () => steps(
		[svg(170, 124, `${box(28, 18, 114, 34, 7, "gp-soft")}${say(85, 40, "Pair a TV…")}${pointer(118, 40)}${cato(85, 88, 0.2)}`), "In MyCato, press Pair a TV…"],
		[svg(170, 124, `${computer(14, 8, 142, 88, `${say(85, 28, "Bluetooth", "gp-note")}${box(28, 38, 114, 20, 4, "gp-chosen")}${say(85, 53, "Cato_F9A4")}${list(34, 68, [70, 52])}`)}`), "On the TV, choose the Cato in its Bluetooth menu"],
		[svg(170, 124, [box(10, 30, 62, 42, 5), line("M30 82h22"), at(128, 58, `${box(-17, -46, 34, 92, 12, "gp-remote")}${dot(0, -18, 11, "gp-key")}${[0, 1, 2].map((i) => [-8, 8].map((x) => dot(x, 6 + i * 14, 4, "gp-key")).join("")).join("")}`),
			line("M104 44q-8 14 0 28M94 38q-12 20 0 40", "gp-go")].join("")), "Use the remote on the TV tab"]),

	// Upgrade over USB, with no Cato connected.
	usb: () => steps(
		[svg(170, 130, `${laptop(18, 20, 78, 52)}${cato(134, 46, 0.2)}${line("M134 78v14q0 12-12 12H57q-12 0-12-12v-10", "gp-cable gp-slim")}`), "Plug the Cato into this computer"],
		[svg(170, 130, `${cato(85, 62, 0.4)}${pressed(...part(WHITE, 85, 62, 0.4), 10)}${straight(152, 122, 122, 107)}${say(18, 116, "2 ×")}`), "Press the white button twice, quickly"],
		[svg(170, 130, `${laptop(20, 14, 130, 84, `${box(68, 26, 34, 24, 4, "gp-soft")}${dot(94, 43, 2.5, "gp-on")}${say(85, 70, "AULI-UPDAT")}`)}${pointer(112, 78)}`), "Choose the drive that appears"]),

	// Online backups.
	archive: () => steps(
		[svg(170, 112, `${cato(34, 58, 0.2)}${cloud(127, 56, 0.62)}${straight(70, 58, 90, 58)}`), "Back up: by itself, after you change something"],
		[svg(170, 112, `${cato(34, 58, 0.2)}${cloud(127, 56, 0.62)}${straight(90, 58, 70, 58)}`), "Restore: the same Cato, after a reset"],
		[svg(170, 112, `${cato(34, 29, 0.17, { light: "gp-off" })}${line("M10 5l48 46M58 5L10 51", "gp-cross")}${cato(34, 84, 0.17)}${cloud(127, 56, 0.62)}${arrow("M100 74Q88 86 66 86", 66, 86, 180)}`), "Or another Cato, in place of a lost or broken one"]),

	// Up to four connected, five remembered, MyCato beside them.
	links: () => svg(360, 272, [
		line("M180 134L84 76M180 134L276 74M180 134L66 166M180 134L294 168", "gp-go"),
		line("M180 134L128 210", "gp-line gp-dash"), line("M180 134L240 212", "gp-lead gp-thick"),
		cato(180, 134, 0.26),
		say(66, 16, "Computer"), laptop(32, 24, 68, 40),
		say(292, 16, "TV"), box(258, 24, 68, 42, 5), line("M280 72h24"),
		phone(36, 138, 30, 54), say(51, 211, "Phone"),
		phone(294, 140, 46, 56), say(317, 215, "Tablet"),
		`<g class="gp-faint">${laptop(88, 212, 56, 32)}</g>`, say(116, 268, "Remembered", "gp-note"),
		box(212, 212, 68, 31, 8, "gp-chosen"), say(246, 232, "MyCato"),
	].join("")),

	// A phone or tablet runs MyCato, or is what the Cato is used with.
	mobile: () => {
		const link = (x) => at(x, 70, line("M-6-7l12 12l-6 6v-22l6 6l-12 12", "gp-bt"));
		// MyCato's page: its top row, a Cato's tab, the tabs' names and what is on one.
		const app = (x, y, width) => `${dot(x + 10, y + 11, 3.5, "gp-brand")}${line(`M${x} ${y + 21}h${width}`, "gp-rule")}${box(x + 7, y + 27, width * 0.45, 11, 3, "gp-chosen")}`
			+ list(x + 7, y + 47, [width * 0.7, width * 0.5]);
		const icons = (x, y, across, down) => Array.from({ length: across * down }, (_, i) => box(x + (i % across) * 15, y + Math.floor(i / across) * 15, 10, 10, 3, "gp-soft")).join("");

		return svg(360, 188, [
			phone(20, 18, 74, 104, app(20, 18, 74)), phone(78, 56, 40, 76, app(78, 56, 40)),
			phone(266, 18, 74, 104, `${icons(277, 30, 4, 3)}${pointer(300, 72)}`), phone(242, 56, 40, 76, `${icons(250, 67, 2, 2)}${pointer(258, 98)}`),
			cato(180, 98, 0.21), link(134), link(226),
			straight(124, 98, 144, 98, { both: true }), straight(216, 98, 236, 98),
			mark(1, 16, 14), mark(2, 344, 14),
			say(68, 160, "Runs MyCato,"), say(68, 178, "to set the Cato up", "gp-note"), say(292, 160, "Used with the Cato,"), say(292, 178, "as with a mouse", "gp-note"),
		].join(""));
	},

	// A helper session.
	helper: () => svg(360, 152, [
		person(52, 34), laptop(94, 14, 62, 42, `${list(104, 26, [42, 30, 36])}`),
		person(308, 34, { wears: false }), laptop(204, 14, 62, 42, `${list(214, 26, [42, 30, 36])}`),
		straight(162, 36, 198, 36, { both: true }),
		say(52, 102, "You, with"), say(52, 119, "the Cato"), say(308, 102, "Your helper,"), say(308, 119, "anywhere"),
		box(120, 84, 120, 28, 14, "gp-chosen"), say(180, 103, "Control"),
		say(180, 131, "one of you at a time,", "gp-note"), say(180, 147, "you can always take it back", "gp-note"),
	].join("")),
};

// ------------------------------------------------------- The 3D model ---

const PERSPECTIVE = 900;
const SIZE = 1.3; // of the orientation panel's model
const DRAG = 0.6; // degrees a pixel
// Turns about the screen's own axes, in degrees: [up and down, round, in its plane].
const VIEWS = [
	["Front", [0, 0, 0]], ["Back", [0, 180, 0]], ["Left", [0, 90, 0]], ["Right", [0, -90, 0]],
	["USB end", [90, 0, 0]], ["Far end", [-90, 0, 0]],
];
const START = [24, -32, 0];

const times = (a, b) => a.map((row) => b[0].map((_, j) => row.reduce((sum, value, k) => sum + value * b[k][j], 0)));
const turnX = (degrees) => {
	const [c, s] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];

	return [[1, 0, 0], [0, c, -s], [0, s, c]];
};
const turnY = (degrees) => {
	const [c, s] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];

	return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
};
// The Cato's front to the viewer, its USB end down: from its own axes (X away
// from the USB socket, Y to the light's side, Z out of the front) to the page's.
const FRONT = [[0, -1, 0], [-1, 0, 0], [0, 0, 1]];

/**
 * The Cato's 3D model, turned by dragging it or with a button for each side.
 * Its buttons and light are discs over the drawing, turned with it.
 */
function model() {
	const made = document.createElement("div");
	const scene = document.createElement("div");
	const canvas = document.createElement("canvas");
	const parts = document.createElement("div");
	const buttons = document.createElement("div");
	const px = (tenths) => tenths / 10 * 5 * SIZE; // model.js draws 5 pixels to a millimetre

	made.className = "gp-model";
	scene.className = "gp-scene";
	parts.className = "gp-parts";
	buttons.className = "gp-views";
	for (const [kind, [x, y], width, height] of [["gp-disc gp-disc-blue", BLUE, 35, 35], ["gp-disc gp-disc-white", WHITE, 35, 35], ["gp-disc gp-disc-light", LIGHT, 20, 31]]) {
		const disc = document.createElement("span");

		disc.className = kind;
		disc.style.cssText = `width: ${px(width)}px; height: ${px(height)}px; margin: ${-px(height) / 2}px 0 0 ${-px(width) / 2}px; `
			+ `transform: translate3d(${px(x)}px, ${px(y)}px, ${px(61)}px);`;
		parts.append(disc);
	}
	const name = document.createElement("span");

	name.className = "gp-disc-name";
	name.innerHTML = `<svg viewBox="-150 -150 300 300">${line(NAME, "gp-name")}</svg>`;
	name.style.cssText = `width: ${px(300)}px; height: ${px(300)}px; margin: ${-px(150)}px 0 0 ${-px(150)}px; transform: translateZ(${px(64)}px);`;
	parts.append(name);
	const socket = document.createElement("span");

	socket.className = "gp-disc gp-disc-usb";
	socket.style.cssText = `width: ${px(90)}px; height: ${px(33)}px; margin: ${-px(33) / 2}px 0 0 ${-px(90) / 2}px; `
		+ `transform: translate3d(0, ${px(131)}px, 0) rotateX(-90deg);`;
	parts.append(socket);
	scene.append(canvas, parts);
	made.append(scene, buttons);

	const view = createModelView(canvas, { perspective: PERSPECTIVE });
	let angles = [...START];
	let frame = 0;

	if (!view) {
		return null;
	}

	function draw() {
		const turned = times(turnX(angles[0]), turnY(angles[1]));
		const m = turned;

		view.draw(times(turned, FRONT).map((row) => row.map((value) => value * SIZE)));
		parts.style.transform = `matrix3d(${m[0][0]},${m[1][0]},${m[2][0]},0,${m[0][1]},${m[1][1]},${m[2][1]},0,${m[0][2]},${m[1][2]},${m[2][2]},0,0,0,0,1)`;
	}

	// To a side, the short way round; at once where movement is not wanted.
	function turnTo(to) {
		const from = [...angles];
		const by = to.map((value, i) => ((value - from[i]) % 360 + 540) % 360 - 180);
		const start = performance.now();
		const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

		cancelAnimationFrame(frame);
		const step = (now) => {
			const t = reduced ? 1 : Math.min(1, (now - start) / 450);
			const eased = 1 - (1 - t) ** 3;

			angles = from.map((value, i) => value + by[i] * eased);
			draw();
			if (t < 1) {
				frame = requestAnimationFrame(step);
			}
		};
		step(start);
	}

	for (const [name, to] of VIEWS) {
		const button = document.createElement("button");

		button.type = "button";
		button.textContent = name;
		button.addEventListener("click", () => turnTo(to));
		buttons.append(button);
	}
	scene.addEventListener("pointerdown", (event) => {
		let [x, y] = [event.clientX, event.clientY];
		const move = (e) => {
			angles = [Math.max(-90, Math.min(90, angles[0] - (e.clientY - y) * DRAG)), angles[1] + (e.clientX - x) * DRAG, 0];
			[x, y] = [e.clientX, e.clientY];
			draw();
		};
		const stop = () => {
			scene.removeEventListener("pointermove", move);
			scene.removeEventListener("lostpointercapture", stop);
		};

		event.preventDefault();
		cancelAnimationFrame(frame);
		scene.setPointerCapture(event.pointerId);
		scene.addEventListener("pointermove", move);
		scene.addEventListener("lostpointercapture", stop);
	});

	view.setColours([0.9, 0.9, 0.88], [0.36, 0.37, 0.39]);
	fetch("cato.stl")
		.then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
		.then((buffer) => {
			view.setGeometry(parseStl(buffer));
			draw();
			made.classList.add("ready");
		})
		.catch((err) => {
			console.warn("The guide's 3D model:", err.message);
			made.closest("figure")?.remove();
		});
	return made;
}

// ------------------------------------------------------ Small pictures ---

const small = (body) => svg(110, 100, body, "gp-thumb");
const twice = (x = 92, y = 24) => say(x, y, "2 ×");
/** Staying there: a hand's worth of time, as a clock. */
const stay = (x, y) => `${dot(x, y, 9, "gp-box")}${line(`M${x} ${y - 5}v5h4`)}`;

const THUMBS = {
	"free-fall": () => small(`${line("M37 6v14M55 2v14M73 6v14")}${cato(55, 48, 0.19)}${line("M14 90q10-10 20 0t20 0t20 0t20 0", "gp-go")}`),
	"tilt": () => small(`<g class="gp-faint">${line(CASE, "gp-line").replace("<path", '<path transform="translate(50 54) scale(0.22)"')}</g>${cato(50, 54, 0.22, { turn: 35 })}${arrow("M52 10Q80 12 92 36", 92, 36, 68)}`),
	"significant-motion": () => small(`${cato(36, 64, 0.17)}${arrow("M58 40Q74 16 98 30", 98, 30, 28)}${line("M10 90h52")}`),
	"step": () => small([[20, 74], [44, 46], [70, 66], [94, 38]].map(([x, y], i) => at(x, y, `<ellipse class="${i === 3 ? "gp-on" : "gp-foot"}" cx="0" cy="-5" rx="6.5" ry="10"/><ellipse class="${i === 3 ? "gp-on" : "gp-foot"}" cx="0" cy="13" rx="5" ry="6"/>`, 18)).join("")),
	"nod": () => small(`${person(46, 44)}${straight(92, 26, 92, 66, { both: true })}`),
	"shake": () => small(`${person(55, 50)}${straight(28, 12, 82, 12, { both: true })}`),
	"head-tilt": () => small(`${person(50, 48, { turn: 20 })}${arrow("M52 10Q78 12 90 34", 90, 34, 62, { back: [52, 10, 184] })}`),
	"flick": () => small(`${person(40, 50)}${straight(66, 38, 102, 38)}${straight(102, 52, 72, 52, { kind: "gp-line", size: 7 })}`),
	"look-hold": () => small(`${person(40, 50)}${straight(66, 38, 96, 38)}${stay(86, 64)}`),
	"double-nod": () => small(`${person(46, 44)}${straight(92, 34, 92, 74, { both: true })}${twice(92, 20)}`),
	"double-flick": () => small(`${person(40, 50)}${straight(66, 42, 102, 42)}${straight(102, 56, 72, 56, { kind: "gp-line", size: 7 })}${twice(92, 26)}`),
	"circle": () => small(`${person(55, 46)}${arrow("M74 24A34 34 0 1 0 88 50", 88, 50, 272)}`),
	"roll-hold": () => small(`${person(46, 48, { turn: 20 })}${arrow("M48 10Q74 12 86 34", 86, 34, 62)}${stay(94, 60)}`),
};

// --------------------------------------------------- Icons and lights ---

// Where the app has the button whose icon it is.
const FROM_PAGE = {
	"add": "#cato-add", "sleep": "#sleep-toggle", "orientation": "#orientation-toggle", "console": "#console-toggle", "menu": "#menu-button", "help": "#help-toggle", "help-window": "#help-popout",
	"guide-list": "#guide-toc-toggle", "settings-copy": "#cato-settings-copy", "settings-save": "#cato-settings-save",
	"backup": "#archive-now", "backup-auto": "#archive-toggle", "backup-erase": "#archive-erase", "backup-undo": "#archive-undo",
	"dock-left": '#console [data-dock="left"]', "dock-bottom": '#console [data-dock="bottom"]', "dock-right": '#console [data-dock="right"]',
	"dock-window": '#console [data-dock="popout"]', "memory": "#console-free", "console-hide": "#console-close", "apps-edit": "#tv-app-edit", "pointer-settings": "#pointer-gear",
};
const INFO = '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.3"/>'
	+ '<path d="M8 7.3v3.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="5" r="0.9" fill="currentColor"/></svg>';
const ICONS = {
	"info": () => INFO,
	"restore": () => ARCHIVE_ICONS.restore,
	"delete": () => ARCHIVE_ICONS.delete,
	"open": () => ARCHIVE_ICONS.open,
	"take-off": () => ARCHIVE_ICONS.takeOff,
	"gesture-does": () => GESTURE_ICONS.does,
	"gesture-tune": () => GESTURE_ICONS.tune,
	"gesture-pause": () => GESTURE_ICONS.pause,
	"gesture-start": () => GESTURE_ICONS.start,
	"gesture-reset": () => GESTURE_ICONS.reset,
};
const MARKS = { "connected": "gp-bt-on", "connecting": "gp-bt-wait", "away": "gp-bt-off" };
const LIGHTS = { "full": "led-full", "setup": "led-setup", "green": "led-green", "snooze": "led-snooze", "sleep": "led-sleep",
	"upgrade": "led-upgrade", "install": "led-install", "transfer": "led-transfer" };

const HIDDEN = 'aria-hidden="true"';

/** Markup for a small thing in the text (thumb, icon or light) by its name; "" if there is none. */
export function inlinePicture(kind, name) {
	if (kind === "thumb" && Object.hasOwn(THUMBS, name)) {
		return `<span class="guide-thumb" ${HIDDEN}>${THUMBS[name]()}</span>`;
	}
	if (kind === "light" && Object.hasOwn(LIGHTS, name)) {
		return `<span class="led ${LIGHTS[name]}" ${HIDDEN}></span>`;
	}
	if (kind === "icon" && Object.hasOwn(MARKS, name)) {
		return `<span class="guide-icon ${MARKS[name]}" ${HIDDEN}>${BT}</span>`;
	}
	if (kind === "icon") {
		const found = Object.hasOwn(ICONS, name) ? ICONS[name]()
			: Object.hasOwn(FROM_PAGE, name) ? document.querySelector(`${FROM_PAGE[name]} svg`)?.outerHTML : "";

		return found ? `<span class="guide-icon" ${HIDDEN}>${found}</span>` : "";
	}
	return "";
}

/** A picture by its name, as an element; null if there is none, or the browser can't draw it. */
export function picture(name) {
	if (name === "model") {
		return model();
	}
	if (!Object.hasOwn(PICTURES, name)) {
		return null;
	}
	const art = document.createElement("div");

	art.ariaHidden = "true";
	art.innerHTML = PICTURES[name]();
	return art;
}
