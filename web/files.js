// SPDX-License-Identifier: MIT
//
// The Files tab: the files on the Cato's flash (see src/files.c), listed,
// sent, fetched and removed over Bluetooth (transfer.js).
//
// One thing at a time: a transfer reserves the link with the page's other
// work (firmware upgrades included); the Cato refuses what would collide with
// someone else's, and that is reported, not retried blindly.

import { ask } from "./dialog.js";
import { Cancelled, isMissing } from "./shell.js";
import { Stop } from "./stop.js";
import { parseList, roomFor, transfers } from "./transfer.js";
import { waitFor } from "./waiting.js";

const $ = (id) => document.getElementById(id);

const NAME_MAX = 40; // as in src/files.c

/** A question answered with No: nothing was begun, so nothing is said. */
class Declined extends Cancelled {}

/** Whether the board takes this as a file's name. */
export function nameValid(name) {
	return name.length <= NAME_MAX && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) &&
		!/\.(part|tmp)$/.test(name);
}

/** The nearest name the board takes: its other characters become "_". */
export function boardName(name) {
	let base = name.normalize("NFKD").replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[^A-Za-z0-9]+/, "");
	const dot = base.lastIndexOf(".");
	const extension = dot > 0 && base.length - dot <= 8 ? base.slice(dot) : "";

	// Too long: shortened ahead of the extension, which says what the file is.
	if (base.length > NAME_MAX) {
		base = base.slice(0, NAME_MAX - extension.length).replace(/\.+$/, "") + extension;
	}
	if (/\.(part|tmp)$/.test(base)) {
		base = `${base.slice(0, NAME_MAX - 1)}_`;
	}
	return base || "file";
}

function formatSize(bytes) {
	if (bytes < 1024) {
		return `${bytes} B`;
	}
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} kB`;
	}
	return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/**
 * @param shell      runs the board's commands
 * @param exclusive  (task) => runs an async task with the link reserved for
 *                   it, or throws if something else has it
 * @param pipeline   (task) => runs a transfer that keeps several requests in
 *                   flight, see pipeline() in app.js
 * @param busy       () => whether something has the link reserved
 */
export function initFiles({ shell, exclusive, pipeline, busy }) {
	const list = $("files-list");
	const message = $("files-message");
	const progress = $("files-progress");
	const picker = $("files-pick");
	let listing = null; // the board's files as last read, null when not known
	let connected = false;
	const transfer = transfers({ run: (command, options) => shell.run(command, options), pipeline, connected: () => connected });

	function say(text = "", isError = false) {
		message.textContent = text;
		message.classList.toggle("error", isError);
	}

	function showProgress(fraction, text) {
		progress.hidden = fraction === null;
		if (fraction !== null) {
			$("files-progress-bar").value = fraction;
			$("files-progress-text").textContent = text;
		}
	}

	function transferProgress(what, done, total, started) {
		const seconds = Math.max((performance.now() - started) / 1000, 0.1);

		showProgress(done / total, `${what} · ${Math.round((done / total) * 100)}% · ` +
					   `${(done / 1024 / seconds).toFixed(1)} kB/s`);
	}

	/** A transfer, with Cancel beside its progress until task(stop) has it off. */
	async function withCancel(what, name, task) {
		const stop = new Stop($("files-cancel"));

		showProgress(0, `${what} ${name}…`);
		stop.onCancel(() => showProgress($("files-progress-bar").value, "Cancelling…"));
		try {
			return await task(stop);
		} catch (err) {
			throw stop.given ? new Cancelled() : err;
		} finally {
			stop.end();
		}
	}

	/** What went wrong, in the user's terms. */
	function explain(err) {
		if (/\(rc 10\)/.test(err.message)) {
			return "The Cato is busy with another file transfer. Try again in a moment.";
		}
		if (/\(rc 11\)/.test(err.message)) {
			return "The Cato does not allow that file to be transferred.";
		}
		if (isMissing(err)) {
			return "This Cato's firmware has no file storage. Upgrade it to use Files.";
		}
		return err.message;
	}

	function render() {
		list.replaceChildren();
		$("files-space").textContent = listing
			? `${formatSize(listing.free)} free of ${formatSize(listing.total)}`
			: "";

		if (!listing || !listing.files.length) {
			const cell = list.insertRow().insertCell();

			cell.colSpan = 3;
			cell.textContent = !connected ? "Connect to see the Cato's files."
				: listing ? "No files yet." : "";
			return;
		}

		for (const file of [...listing.files].sort((a, b) => a.name.localeCompare(b.name))) {
			const row = list.insertRow();
			const actions = document.createElement("span");
			const download = document.createElement("button");
			const remove = document.createElement("button");

			row.insertCell().textContent = file.name;
			row.insertCell().textContent = formatSize(file.size);
			download.className = "small";
			download.textContent = "Download";
			download.dataset.read = ""; // fetching changes nothing: see roles.js
			download.addEventListener("click", () => downloadFile(file.name));
			remove.className = "small danger";
			remove.textContent = "Delete";
			remove.addEventListener("click", () => removeFile(file.name));
			actions.className = "row";
			actions.append(download, remove);
			row.insertCell().append(actions);
		}
	}

	async function load() {
		listing = parseList(await shell.run("files"));
		render();
	}

	/** Runs one of the tab's actions with the link reserved, and reports how it went. */
	async function act(task, done = "", cancelled = "") {
		say();
		try {
			await exclusive(async () => {
				try {
					await task();
				} finally {
					showProgress(null);
					// Whatever happened, show the board as it now is.
					await load().catch(() => {});
				}
			});
			say(done);
		} catch (err) {
			if (err instanceof Cancelled) {
				say(connected && !(err instanceof Declined) ? cancelled : "");
			} else if (connected) {
				say(explain(err), true);
			} else {
				say("The connection was lost. Nothing is left half done on the Cato: " +
				    "check the list after reconnecting.", true);
			}
		}
	}

	// ------------------------------------------------------------- send ---

	async function uploadFile(file) {
		const name = boardName(file.name);

		if (!file.size) {
			say(`${file.name} is empty: there is nothing to send.`, true);
			return;
		}

		await act(async () => {
			// The board as it is now, not as it was when the list was drawn.
			await load();

			const existing = listing.files.find((entry) => entry.name === name);

			if (roomFor([file.size]) > listing.free) {
				throw new Error(`Not enough room: ${file.name} is ${formatSize(file.size)} and ` +
						`the Cato has ${formatSize(listing.free)} free.`);
			}
			if (existing || name !== file.name) {
				const question = existing ? `Replace ${name} on the Cato?` : `Send ${file.name}?`;
				const details = [
					name !== file.name
						? `The Cato's file names are plain: it will be stored as ${name}.` : "",
					existing ? `The file there now (${formatSize(existing.size)}) will be lost.` : "",
				].filter(Boolean).join(" ");

				if (!await ask(`${question}\n\n${details}`,
					       { action: existing ? "Replace" : "Send", danger: Boolean(existing) })) {
					throw new Declined();
				}
			}

			const bytes = new Uint8Array(await file.arrayBuffer());

			await withCancel("Sending", name, (stop) => transfer.store(name, bytes, {
				progress: (...at) => stop.given || transferProgress(`Sending ${name}`, ...at),
				checking: () => showProgress(1, `Checking ${name}…`),
				stop,
			}));
		}, `${name} is on the Cato.`, "Cancelled. The Cato's files are as they were.");
	}

	// ------------------------------------------------------------ fetch ---

	async function downloadFile(name) {
		await act(async () => {
			const bytes = await withCancel("Fetching", name, (stop) => transfer.fetch(name,
				{ progress: (...at) => stop.given || transferProgress(`Fetching ${name}`, ...at), stop }));

			if (!bytes) {
				throw new Error(`${name} kept changing on the Cato while it was being ` +
						"fetched, so it was not saved. Try again.");
			}

			const link = document.createElement("a");

			link.href = URL.createObjectURL(new Blob([bytes]));
			link.download = name;
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 60000);
		}, `${name} was downloaded.`, "Cancelled. Nothing was downloaded.");
	}

	// ----------------------------------------------------------- remove ---

	async function removeFile(name) {
		if (!await ask(`Delete ${name} from the Cato?\n\nIt cannot be brought back.`,
			       { action: "Delete", danger: true })) {
			return;
		}
		await act(() => waitFor(() => shell.run(`files rm ${name}`), { card: "files" }), `${name} was deleted.`,
			"Cancelled. The list shows what the Cato has.");
	}

	// --------------------------------------------------------------- UI ---

	$("files-upload").addEventListener("click", () => picker.click());
	picker.addEventListener("change", async () => {
		const file = picker.files[0];

		picker.value = ""; // the same file can be picked again
		if (file) {
			await uploadFile(file);
		}
	});
	// The list is read again each time the tab is shown (no Refresh button
	// since web app 0.23.1), unless the link is busy: a transfer reads it after.
	window.addEventListener("tab-shown", ({ detail }) => {
		if (detail === "files" && connected && !busy()) {
			load().catch((err) => say(explain(err), true));
		}
	});

	render();

	return {
		/** Call when the board connects and when it disconnects. */
		setConnected(value) {
			if (value === connected) {
				return;
			}
			connected = value;
			if (connected) {
				say();
				load().catch((err) => say(explain(err), true));
			} else {
				listing = null;
				render();
			}
		},
	};
}
