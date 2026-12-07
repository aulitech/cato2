// SPDX-License-Identifier: MIT
//
// Makes every logo and icon image MyCato and its sign-in use, all from one
// source: aulitech-logo.svg, the AULI mark copied unchanged from the mc5
// repository (src/assets/logo.svg). Run it again after that file changes:
//
//     cd tools/icons && npm install && npm run make
//
// The mark's paths are never redrawn or scaled: each SVG below only frames
// them with its own viewBox (and a background), and each PNG is that SVG
// rendered at its size. A framing is set by "reach": how far the mark's
// farthest point lies from the centre, as a fraction of the image's side.
// The mark reaches 0.537 of its own width (measured from its pixels), so
// a reach under 0.40 keeps it inside the circle that Android's maskable
// icons, and the round avatars of sign-in pages, always show.

import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { optimize } from "svgo";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const WEB_ICONS = join(ROOT, "web", "icons");
const BRAND = join(ROOT, "brand");

// The AULI colours, as mc5 uses them: the mark's yellow (its fill in
// logo.svg) and the deep navy of mc5's header and its installed icons.
const YELLOW = "#fcdd6b";
const NAVY = "#09141b";

const source = readFileSync(join(HERE, "aulitech-logo.svg"), "utf8");
const paths = [...source.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map((m) => m[1]);
const [, , vbW, vbH] = source.match(/viewBox="([^"]+)"/)[1].trim().split(/[\s,]+/).map(Number);

if (paths.length !== 4 || !vbW || !vbH) {
	throw new Error("aulitech-logo.svg no longer has the four paths and viewBox this script expects");
}

// How far the mark reaches from the centre of its viewBox, which it fills
// edge to edge: found once from a large rendering of it.
function measureReach() {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbW} ${vbH}">${paths.map((d) => `<path d="${d}"/>`).join("")}</svg>`;
	const image = new Resvg(svg, { fitTo: { mode: "width", value: 2000 } }).render();
	const { width, height, pixels } = image;
	const scale = vbW / width;
	let reach = 0;

	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (pixels[(y * width + x) * 4 + 3] > 0) {
				reach = Math.max(reach, Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2));
			}
		}
	}

	return reach * scale;
}

const REACH = measureReach();
const CX = vbW / 2;
const CY = vbH / 2;

/** An SVG of the mark, square, with the mark reaching `reach` of the side. */
function squareSvg({ reach, fill = YELLOW, background = null, radius = 0 }) {
	const side = REACH / reach;
	const x = CX - side / 2;
	const y = CY - side / 2;
	const backdrop = background
		? `<rect x="${x}" y="${y}" width="${side}" height="${side}"${radius ? ` rx="${side * radius}"` : ""} fill="${background}"/>`
		: "";

	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${side} ${side}">${backdrop}<g fill="${fill}">${paths.map((d) => `<path d="${d}"/>`).join("")}</g></svg>`;
}

/** The mark alone on nothing, framed tight (its own proportions). */
function tightSvg(fill) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbW} ${vbH}"><g fill="${fill}">${paths.map((d) => `<path d="${d}"/>`).join("")}</g></svg>`;
}

function minify(svg) {
	// Numbers to a tenth of a unit, where the mark is 1970 units wide: a
	// twentieth of a pixel even when it is drawn 1000 pixels across.
	return optimize(svg, {
		multipass: true,
		floatPrecision: 1,
		plugins: [{ name: "preset-default", params: { overrides: { removeViewBox: false } } }],
	}).data;
}

/** The SVG drawn `size` pixels square; `opaque` drops the alpha channel. */
async function png(svg, size, { opaque = false } = {}) {
	const rgba = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render();
	const raw = sharp(rgba.pixels, { raw: { width: rgba.width, height: rgba.height, channels: 4 } });

	// Two colours and the soft edges between them fit a palette with room to
	// spare, which makes the files a fraction of their full-colour size.
	return (opaque ? raw.removeAlpha() : raw)
		.png({ palette: true, quality: 100, dither: 0, effort: 10, compressionLevel: 9 })
		.toBuffer();
}

// A .ico of PNG images, which every browser and Windows since Vista read.
function ico(images) {
	const header = Buffer.alloc(6 + 16 * images.length);
	let offset = header.length;

	header.writeUInt16LE(0, 0);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(images.length, 4);
	images.forEach(({ size, data }, i) => {
		const entry = 6 + 16 * i;
		header.writeUInt8(size >= 256 ? 0 : size, entry);
		header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
		header.writeUInt16LE(1, entry + 4); // colour planes
		header.writeUInt16LE(32, entry + 6); // bits per pixel
		header.writeUInt32LE(data.length, entry + 8);
		header.writeUInt32LE(offset, entry + 12);
		offset += data.length;
	});

	return Buffer.concat([header, ...images.map((image) => image.data)]);
}

function write(path, data) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, data);
	console.log(`${relative(ROOT, path).padEnd(36)} ${String(data.length).padStart(7)} bytes`);
}

const OPAQUE = { opaque: true };

// The framings.
const TILE = { reach: 0.37, background: NAVY, radius: 0.225 }; // installed app icon: a rounded tile
const FAVICON = { reach: 0.43, background: NAVY, radius: 0.2 }; // the tab icon: as big as it can be
const SQUARE = { reach: 0.38, background: NAVY }; // full bleed, the system rounds it (iOS)
const MASKABLE = { reach: 0.35, background: NAVY }; // inside the 80% circle, with a margin
const ALONE = { reach: 0.48 }; // transparent, square, a sliver of room

const favicon = minify(squareSvg(FAVICON));
const tile = squareSvg(TILE);
const square = squareSvg(SQUARE);
const maskable = squareSvg(MASKABLE);

// Served with the web app.
write(join(WEB_ICONS, "favicon.svg"), favicon);
write(join(WEB_ICONS, "logo-on-dark.svg"), minify(tightSvg(YELLOW)));
write(join(WEB_ICONS, "logo-on-light.svg"), minify(tightSvg(NAVY)));
write(join(WEB_ICONS, "icon-192.png"), await png(tile, 192));
write(join(WEB_ICONS, "icon-512.png"), await png(tile, 512));
write(join(WEB_ICONS, "maskable-192.png"), await png(maskable, 192, OPAQUE));
write(join(WEB_ICONS, "maskable-512.png"), await png(maskable, 512, OPAQUE));
write(join(WEB_ICONS, "apple-touch-icon.png"), await png(square, 180, OPAQUE));
write(join(ROOT, "web", "favicon.ico"), ico(await Promise.all(
	[16, 32, 48].map(async (size) => ({ size, data: await png(favicon, size) })))));

// Not served: for uploading elsewhere (the sign-in providers) and for
// anything else that needs the mark.
write(join(BRAND, "aulitech-logo.svg"), minify(tightSvg(YELLOW)));
write(join(BRAND, "aulitech-logo-navy.svg"), minify(tightSvg(NAVY)));
write(join(BRAND, "aulitech-tile.svg"), minify(tile));
write(join(BRAND, "aulitech-square.svg"), minify(square));
write(join(BRAND, "sign-in-logo-120.png"), await png(maskable, 120, OPAQUE)); // Google's consent screen: 120x120
write(join(BRAND, "sign-in-logo-512.png"), await png(maskable, 512, OPAQUE)); // GitHub's OAuth app
write(join(BRAND, "aulitech-logo-1024.png"), await png(squareSvg(ALONE), 1024));
write(join(BRAND, "aulitech-logo-navy-1024.png"), await png(squareSvg({ ...ALONE, fill: NAVY }), 1024));
write(join(BRAND, "aulitech-tile-1024.png"), await png(tile, 1024));
write(join(BRAND, "aulitech-square-1024.png"), await png(square, 1024, OPAQUE));

// The iOS app's icon (mobile/): one opaque 1024 px square, as the Apple touch icon; iOS rounds it.
write(join(ROOT, "mobile", "ios", "App", "App", "Assets.xcassets", "AppIcon.appiconset", "AppIcon-512@2x.png"),
	await png(square, 1024, OPAQUE));
