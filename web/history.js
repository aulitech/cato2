// SPDX-License-Identifier: MIT
//
// The History tab: the firmware catalog, from which a build is chosen for the
// Upgrade tab to install.
//
// The catalog is the repository's GitHub releases. The firmware workflow
// makes one for every firmware version from main ("firmware-v0.7.0") and a
// rolling prerelease from preview ("firmware-preview"), each with a build of
// every variant (variants/ in the repository: standard, remote, core...), and
// describes them in the release notes, in a "cato-catalog" HTML comment.
// This page lists the releases through the GitHub API, which a page on
// another site may read. Their files it may not, so it takes them from the
// copy the catalog workflow keeps on the "firmware" branch
// (catalog/<tag>/<commit>/). A release too old to be kept there is listed
// with a link to download its files from GitHub instead. If the API cannot
// be reached (it allows 60 requests an hour from one address), the branch's
// own list, catalog/index.json, stands in.
//
// The board tells which build it runs ("build <name>: <parts>" in "version",
// firmware with the catalog on); firmware from before it was standard.

import { renderNotes } from "./notes.js";

const $ = (id) => document.getElementById(id);
// Arrows to the corners: show larger.
const EXPAND_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" ' +
	'stroke-linejoin="round"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9"/></svg>';

const PREVIEW_KEY = "cato-history-preview";
const PREVIEW_TAG = "firmware-preview"; // the preview release, replaced on every push to preview
const OLD_PREVIEW_KEY = "cato-builds-preview"; // before the tab was renamed
const BLOCK = /<!--\s*cato-catalog\s*([\s\S]*?)-->/;
const FEATURES = { mic: "Microphone", tv: "TV remote" };

/** "0.6.4", "0.6.4.0" and "0.6.4+0" are all 0.6.4. */
const sameVersion = (a, b) => Boolean(a && b) &&
	String(a).split(/[.+]/).slice(0, 3).join(".") === String(b).split(/[.+]/).slice(0, 3).join(".");

const kb = (bytes) => `${Math.round(bytes / 1024)} kB`;

function when(text) {
	const date = new Date(text);

	return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** A release's catalog block, or null if it has none or a broken one. */
function catalogOf(body) {
	const match = BLOCK.exec(body || "");

	if (!match) {
		return null;
	}
	try {
		const catalog = JSON.parse(match[1]);

		return catalog.schema === 1 && Array.isArray(catalog.variants) && catalog.commit ? catalog : null;
	} catch {
		return null;
	}
}

/**
 * @param repo          "owner/name"
 * @param mirror        the firmware branch's raw URL, ending in /
 * @param loadFirmware  (name, bytes) => firmware, as smp.loadFirmware
 * @param chooseBuild   (build or null) => void: what the Upgrade tab installs
 * @param installing    () => the key of the build chosen now, or null
 * @param openUpgrade   () => void: shows the Upgrade tab
 * @returns { setBoard(build, version) }
 */
export function initHistory({ repo, mirror, loadFirmware, chooseBuild, installing, openUpgrade }) {
	const ui = {
		board: $("history-board"),
		preview: $("history-preview"),
		refresh: $("history-refresh"),
		list: $("history-list"),
		chosen: $("history-chosen"),
		chosenText: $("history-chosen-text"),
		toUpgrade: $("history-to-upgrade"),
		unchoose: $("history-unchoose"),
		message: $("history-message"),
		viewer: $("notes-viewer"),
		viewerTitle: $("notes-viewer-title"),
		viewerBody: $("notes-viewer-body"),
	};

	let releases = null; // [{ tag, name, prerelease, published, url, catalog, assets, mirrored }]
	let board = null; // { build: { name, features, assumed }, version }
	let loading = null;
	// Releases shown open, by tag and commit; at first only the topmost one.
	const opened = new Set();
	let firstShown = false;
	let choosing = 0; // counts choices, so that an overtaken download is dropped

	try {
		ui.preview.checked = (localStorage.getItem(PREVIEW_KEY) ?? localStorage.getItem(OLD_PREVIEW_KEY)) === "1";
	} catch {
		// not remembered
	}

	function message(text = "", isError = false) {
		ui.message.textContent = text;
		ui.message.classList.toggle("error", isError);
	}

	// ------------------------------------------------------------ catalog ---

	async function fromApi() {
		const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=50`, {
			headers: { Accept: "application/vnd.github+json" },
			cache: "no-cache",
		});

		if (!response.ok) {
			throw new Error(`GitHub answered ${response.status}`);
		}
		const index = await fromMirror().catch(() => []);
		const list = await response.json();

		// GitHub's list has been seen to leave out the preview release for a
		// while after it is made again, when it can still be had by its tag.
		if (!list.some((release) => release.tag_name === PREVIEW_TAG)) {
			const preview = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${PREVIEW_TAG}`, {
				headers: { Accept: "application/vnd.github+json" },
				cache: "no-cache",
			}).then((answer) => (answer.ok ? answer.json() : null), () => null);

			if (preview) {
				list.push(preview);
			}
		}

		return list
			.filter((release) => !release.draft)
			.map((release) => {
				const catalog = catalogOf(release.body);
				const copy = index.find((entry) => entry.tag === release.tag_name &&
							entry.catalog.commit === catalog?.commit);

				return catalog && {
					tag: release.tag_name,
					name: release.name || release.tag_name,
					prerelease: release.prerelease,
					published: release.published_at,
					url: release.html_url,
					notes: release.body || "",
					catalog,
					assets: Object.fromEntries(release.assets.map((asset) =>
						[asset.name, { size: asset.size, url: asset.browser_download_url }])),
					// Where its files are mirrored: the folder is named after the
					// commit, so a rebuilt preview is never mixed with the last one.
					mirrored: copy ? copy.path : null,
				};
			})
			.filter(Boolean);
	}

	async function fromMirror() {
		const response = await fetch(`${mirror}catalog/index.json`, { cache: "no-cache" });

		if (!response.ok) {
			throw new Error(`The catalog could not be read (${response.status})`);
		}
		return response.json();
	}

	async function load() {
		message("Reading the catalog…");
		try {
			try {
				releases = await fromApi();
			} catch {
				releases = (await fromMirror()).map((entry) => ({
					...entry,
					assets: {},
					mirrored: entry.path,
				}));
			}
			// Newest build first: a preview rebuilt today goes above last week's release.
			const time = (release) => String(release.catalog.built || release.published || "");

			releases.sort((a, b) => time(b).localeCompare(time(a)) ||
				String(b.published).localeCompare(String(a.published)));
			message(releases.length ? "" : "No builds have been published yet.");
		} catch (err) {
			releases = releases || [];
			message(`The catalog could not be read: ${err.message}. Check the internet connection, then Refresh.`, true);
		}
		render();
	}

	function refresh() {
		loading ??= load().finally(() => {
			loading = null;
		});
		return loading;
	}

	// -------------------------------------------------------------- show ---

	function onBoard(release, variant) {
		return Boolean(board && board.version && board.build) &&
			sameVersion(board.version, release.catalog.version) && board.build.name === variant.id;
	}

	function showBoard() {
		if (!board || !board.build) {
			ui.board.textContent = "";
			return;
		}
		const parts = board.build.features.map((f) => FEATURES[f] || f);

		ui.board.textContent = `On the board: ${board.build.name}` +
			(board.version ? ` ${board.version}` : "") +
			(parts.length ? ` (${parts.join(", ")})` : " (core only)");
	}

	function render() {
		const showPreview = ui.preview.checked;
		const chosen = installing();

		showBoard();
		ui.list.replaceChildren();
		for (const release of releases || []) {
			if (release.prerelease && !showPreview) {
				continue;
			}
			const group = document.createElement("details");
			const head = document.createElement("summary");
			const key = `${release.tag}/${release.catalog.commit}`;
			const title = document.createElement("strong");
			const meta = document.createElement("span");

			group.className = "build-release";
			head.className = "row spread build-summary";
			title.textContent = `${release.prerelease ? "Preview " : ""}${release.catalog.version}`;
			meta.className = "note";
			meta.textContent = [when(release.catalog.built || release.published),
					    String(release.catalog.commit).slice(0, 7)].filter(Boolean).join(" · ");
			const left = document.createElement("div");

			left.className = "row";
			left.append(title, meta);
			if (release.prerelease) {
				const badge = document.createElement("span");

				badge.className = "build-badge";
				badge.textContent = "Preview";
				left.append(badge);
			}
			head.append(left);
			group.append(head, notesPanel(release));

			for (const variant of release.catalog.variants) {
				group.append(variantRow(release, variant, chosen));
			}
			if (!firstShown) {
				firstShown = true;
				opened.add(key);
			}
			if (opened.has(key)) {
				// Opened here, not by the user: no scrolling for it.
				group.dataset.quiet = "1";
				group.open = true;
			}
			group.addEventListener("toggle", () => {
				if (group.dataset.quiet) {
					delete group.dataset.quiet;
					return;
				}
				if (group.open) {
					opened.add(key);
					group.scrollIntoView({ block: "start", behavior: "smooth" });
				} else {
					opened.delete(key);
				}
			});
			ui.list.append(group);
		}
		if (releases && !ui.list.children.length) {
			const empty = document.createElement("p");

			empty.className = "note";
			empty.textContent = releases.length ? "Only preview builds are published: tick Show preview builds."
				: "No builds yet.";
			ui.list.append(empty);
		}
		ui.chosen.hidden = !chosen;
	}

	/** The release's notes, in a panel of their own that scrolls, and larger in the viewer. */
	function notesPanel(release) {
		const panel = document.createElement("div");
		const head = document.createElement("div");
		const label = document.createElement("span");
		const expand = document.createElement("button");
		const body = document.createElement("div");
		const title = `${release.prerelease ? "Preview " : ""}${release.catalog.version} release notes`;
		// Made from escaped text, see notes.js.
		const html = renderNotes(release.notes);

		panel.className = "build-notes";
		head.className = "row build-notes-head";
		label.className = "grow";
		label.textContent = "Release notes";
		expand.type = "button";
		expand.className = "icon";
		expand.title = "Show larger";
		expand.setAttribute("aria-label", `Show the ${title} larger`);
		expand.innerHTML = EXPAND_ICON;
		expand.addEventListener("click", () => {
			ui.viewerTitle.textContent = title;
			ui.viewerBody.innerHTML = html;
			ui.viewerBody.scrollTop = 0;
			ui.viewer.showModal();
		});
		head.append(label, expand);
		body.className = "build-notes-body";
		body.tabIndex = 0; // scrolls from the keyboard
		body.setAttribute("aria-label", title);
		body.innerHTML = html;
		panel.append(head, body);
		return panel;
	}

	function variantRow(release, variant, chosen) {
		const row = document.createElement("div");
		const text = document.createElement("div");
		const name = document.createElement("div");
		const about = document.createElement("div");
		const action = document.createElement("div");
		const key = `${release.tag}/${release.catalog.commit}/${variant.id}`;
		const size = release.assets[variant.dfu]?.size;

		row.className = "build-variant";
		text.className = "grow";
		name.className = "build-name";
		name.textContent = variant.title || variant.id;
		for (const feature of variant.features || []) {
			const chip = document.createElement("span");

			chip.className = "build-chip";
			chip.textContent = FEATURES[feature] || feature;
			name.append(" ", chip);
		}
		about.className = "note";
		about.textContent = (variant.description || "") + (size ? ` Upgrade ${kb(size)}.` : "");
		text.append(name, about);

		action.className = "row";
		if (onBoard(release, variant)) {
			const here = document.createElement("span");

			here.className = "note build-here";
			here.textContent = "On the board";
			action.append(here);
		}
		if (release.mirrored) {
			const choose = document.createElement("button");

			choose.textContent = key === chosen ? "Chosen" : "Choose";
			choose.disabled = key === chosen;
			choose.className = key === chosen ? "small" : "small primary";
			choose.addEventListener("click", () => choose_(release, variant, key));
			action.append(choose);
		} else if (release.assets[variant.usb]) {
			// Not on the mirror: its USB file can still be downloaded by hand.
			const download = document.createElement("a");

			download.href = release.assets[variant.usb].url;
			download.textContent = "Download for USB";
			download.className = "note";
			action.append(download);
		}
		row.append(text, action);
		return row;
	}

	// ------------------------------------------------------------ choose ---

	async function choose_(release, variant, key) {
		const attempt = ++choosing;
		const base = `${mirror}${release.mirrored}/`;
		const label = `${variant.title || variant.id} ${release.catalog.version}${release.prerelease ? " (preview)" : ""}`;

		message(`Downloading ${label}…`);
		try {
			const response = await fetch(base + variant.dfu, { cache: "no-cache" });

			if (!response.ok) {
				throw new Error(response.status === 404
					? "its files are still being copied to the catalog; try again in a few minutes"
					: `download failed (${response.status})`);
			}
			const firmware = await loadFirmware(variant.dfu, new Uint8Array(await response.arrayBuffer()));

			if (attempt !== choosing) {
				return;
			}
			if (!sameVersion(firmware.version, release.catalog.version)) {
				throw new Error(`the file holds version ${firmware.version}, not ${release.catalog.version}`);
			}
			chooseBuild({
				info: {
					version: release.catalog.version,
					commit: release.catalog.commit,
					built: release.catalog.built,
					dfu: variant.dfu,
					usb: variant.usb,
				},
				firmware,
				base,
				download: release.assets[variant.usb]?.url || base + variant.usb,
				chosen: { key, label, features: variant.features || [] },
			});
			ui.chosenText.textContent = `Chosen: ${label}. ${warnings(variant).join(" ")}`.trim();
			message();
			render();
		} catch (err) {
			if (attempt === choosing) {
				message(`${label} could not be chosen: ${err.message}.`, true);
			}
		}
	}

	/** What changes for the board with this build, beyond its version. */
	function warnings(variant) {
		const out = [];
		const features = variant.features || [];

		if (board && board.build) {
			const lost = board.build.features.filter((f) => !features.includes(f));

			if (lost.length) {
				out.push(`It leaves out what the board has now: ${lost.map((f) => FEATURES[f] || f).join(", ")}.`);
			}
		}
		return out;
	}

	ui.toUpgrade.addEventListener("click", openUpgrade);
	ui.unchoose.addEventListener("click", () => {
		choosing++;
		try {
			chooseBuild(null);
			message("The Upgrade tab installs the latest firmware again.");
		} catch (err) {
			message(err.message, true);
		}
		render();
	});
	ui.refresh.addEventListener("click", refresh);
	ui.preview.addEventListener("change", () => {
		try {
			localStorage.setItem(PREVIEW_KEY, ui.preview.checked ? "1" : "0");
		} catch {
			// for this visit only
		}
		render();
	});

	// The catalog is read once the tab is first shown, not on every page load.
	new IntersectionObserver((entries, observer) => {
		if (entries.some((entry) => entry.isIntersecting)) {
			observer.disconnect();
			refresh();
		}
	}).observe(ui.list);

	return {
		/** The connected board's build ({ name, features }) and version, or null. */
		setBoard(build, version) {
			board = build ? { build, version } : null;
			if (releases) {
				render();
			} else {
				showBoard();
			}
		},
	};
}
