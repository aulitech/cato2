// SPDX-License-Identifier: MIT
//
// The Profiles tab: named sets of paired devices, kept on the Cato (src/profile.c,
// firmware 0.29.1). One is in use, or none ("All devices"). A paired device
// that is not in the profile in use gets nothing from the Cato: no pointer,
// keys, taps, gestures, game controller, sensors or TV buttons.
//
// The one in use is chosen in the top bar, beside the Cato, on every tab. The
// Profiles tab makes, changes and deletes them: the one pressed is selected, in use
// or not, with its name and devices below it. The tab opens with the one in use
// selected (decision 180). "All devices" is first in the list, and can't be changed
// or deleted; each paired device has a bin there, to remove it from the Cato (decision 182). A change counts at once. The lists of
// devices on the other tabs have only those of the profile in use (inprofile.js).
//
// A profile can leave out the very computer that is worked with the Cato's
// pointer: that is asked about first, since what is under the pointer can't be
// pressed any more after it.

import { iconButton } from "./archiveparts.js";
import { ask } from "./dialog.js";
import { CHANGED } from "./links.js";
import { PROFILE_DEVICES, setProfileDevices } from "./inprofile.js";
import { cleanPersonName } from "./namefield.js";
import { Cancelled, isMissing, parseBonds, parseHid } from "./shell.js";
import { nameArgument } from "./start.js";
import { waitFor } from "./waiting.js";

const NAME_BYTES = 31; // as in src/profile.c
const ALL = "all";
const SETTLE_MS = 400; // after + or a profile, a second press by mistake is none
// The tabs with a list of devices, or of what each does: they go by the profile in use.
const PICKING = ["pointer", "tapper", "gestures", "movement", "gamepad", "tv", "hid"];

const $ = (id) => document.getElementById(id);

/** The reply to "profile": { inUse: <number>|"all", room, profiles: [{ number, name, devices: [<address>] }] }. */
export function parseProfiles(lines) {
	const inUse = /^in use (\d+|all)$/.exec(lines[0] || "");
	const room = /^room for (\d+)$/.exec(lines.at(-1) || "");

	if (!inUse || !room) {
		throw new Error("Unexpected reply to profile");
	}
	return {
		inUse: inUse[1] === ALL ? ALL : Number(inUse[1]),
		room: Number(room[1]),
		profiles: lines.slice(1, -1).map((line) => {
			const match = /^(\d+) {2}"(.*)"((?: {2}\S+ \(\w+\))+| {2}none)$/.exec(line);

			if (!match) {
				throw new Error("Unexpected reply to profile");
			}
			return { number: Number(match[1]), name: match[2], devices: match[3].match(/\S+ \(\w+\)/g) || [] };
		}),
	};
}

/**
 * shell:    app.js's ShellRunner
 * controls: controls.js's: eachPeer() runs a task for each paired device in turn, forgetDevice() removes one
 * cato:     () => the link to the Cato shown, or nothing
 */
export function initProfiles({ shell, controls, cato }) {
	const ui = {
		body: $("profiles-body"),
		none: $("profiles-none"),
		list: $("profiles-list"),
		add: $("profile-add"),
		message: $("profiles-message"),
		edit: $("profile-edit"),
		name: $("profile-name"),
		remove: $("profile-delete"),
		nameMessage: $("profile-name-message"),
		devices: $("profile-devices"),
		full: $("profile-full"),
		fixed: $("profile-fixed"),
		empty: $("profiles-empty"),
		choice: $("profile-choice"),
		now: $("profile-now"),
		says: $("profile-says"),
	};
	let available = false;
	let generation = 0; // counts the Catos: a reply for the last one is not shown
	let state = null; // { inUse, room, profiles, bonds }
	let missing = false; // the Cato's firmware has no profiles
	let open = null; // the number of the profile selected; none: the one in use is, once drawn
	let busy = false; // a press is being carried out, or asked about
	let loading = null;
	let again = false;
	let pressedAt = -Infinity;
	let nameHeld = false; // the name typed was refused: it stays, to be put right

	const showing = () => document.querySelector("#panels > .card.open")?.dataset.card;
	const wanted = () => ["profiles", ...PICKING].includes(showing());
	const profileAt = (number) => state?.profiles.find((profile) => profile.number === number);
	/** As profileAt(), with "All devices" too, which the Cato keeps no list for. */
	const shownAt = (number) => state && number === ALL
		? { number: ALL, name: "All devices", devices: state.bonds.map((bond) => bond.address) } : profileAt(number);

	function say(text = "", isError = false, where = ui.message) {
		where.textContent = text;
		where.classList.toggle("error", isError);
	}

	const deviceName = (bond) => bond.name || `Device ${bond.index}`;
	const list = (names) => names.length < 2 ? names.join("")
		: `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

	/** Its paired devices, in the order of the Connections tab. */
	const devicesOf = (profile) => state.bonds.filter((bond) => profile.devices.includes(bond.address));
	/** Whom a profile leaves out: none for "All devices". */
	const leftOut = (profile) => profile ? state.bonds.filter((bond) => !profile.devices.includes(bond.address)) : [];

	// ----------------------------------------------------------- showing ---

	/** One line of the list: made once, then kept, so that it stays under the pointer. */
	function rowFor(number) {
		const have = ui.list.querySelector(`:scope > [data-number="${number}"]`);

		if (have) {
			return have;
		}
		const row = document.createElement("div");
		const pick = document.createElement("button");
		const words = document.createElement("span");

		row.className = "profile";
		row.dataset.number = number;
		pick.type = "button";
		pick.className = "profile-pick";
		pick.dataset.read = ""; // to look at in a role that only reads the tab
		words.className = "profile-words";
		words.append(document.createElement("strong"), Object.assign(document.createElement("span"), { className: "note" }));
		pick.append(words);
		pick.addEventListener("click", () => select(number));
		row.append(pick);
		return row;
	}

	function draw() {
		ui.none.hidden = !missing;
		ui.body.hidden = missing || !state;
		if (state) {
			const rows = [ALL, ...state.profiles.map((profile) => profile.number)].map(rowFor);

			for (const row of [...ui.list.querySelectorAll(":scope > .profile")]) {
				if (!rows.includes(row)) {
					row.remove();
				}
			}
			if (!shownAt(open)) {
				open = profileAt(state.inUse) ? state.inUse : ALL;
			}
			// In their order, moving only what is not in its place.
			let at = ui.list.firstElementChild;

			for (const row of rows) {
				for (const part of row.dataset.number === String(open) ? [row, ui.edit] : [row]) {
					if (part === at) {
						at = at.nextElementSibling;
					} else {
						ui.list.insertBefore(part, at);
					}
				}
				drawRow(row);
			}
			ui.edit.hidden = false;
			ui.empty.hidden = state.profiles.length > 0;
			drawEdit();
			ui.add.disabled = !available || state.profiles.length >= state.room;
			ui.add.dataset.tip = state.profiles.length >= state.room ? `The Cato has room for ${state.room}` : "Add a profile";
		}
		drawChoice();
		// The lists of devices on the other tabs go by it.
		setProfileDevices(state && profileAt(state.inUse) ? [...profileAt(state.inUse).devices] : null);
	}

	function drawRow(row) {
		const all = row.dataset.number === ALL;
		const profile = shownAt(all ? ALL : Number(row.dataset.number));
		const [name, devices] = row.querySelectorAll(".profile-words > *");
		const pick = row.querySelector(".profile-pick");
		const inUse = state.inUse === profile.number;
		const on = profile.number === open;

		name.textContent = `${profile.name}${inUse ? " (active)" : ""}`;
		devices.textContent = all ? "Every paired device" : devicesOf(profile).map(deviceName).join(", ") || "No devices yet";
		row.classList.toggle("in-use", inUse);
		row.classList.toggle("selected", on);
		pick.setAttribute("aria-current", String(inUse));
		pick.setAttribute("aria-pressed", String(on));
	}

	function drawEdit() {
		const profile = shownAt(open);
		const all = open === ALL;

		// The one whose name was being typed is gone: what is typed on is not this one's.
		if (ui.name.dataset.number !== String(open) && document.activeElement === ui.name) {
			ui.name.blur();
		}
		// Not under someone typing, nor what is to be put right.
		if (ui.name.dataset.number !== String(open) || (document.activeElement !== ui.name && !nameHeld)) {
			ui.name.value = profile.name;
			nameHeld = false;
			say("", false, ui.nameMessage);
		}
		ui.name.dataset.number = open;
		ui.name.disabled = ui.remove.disabled = all || !available;
		ui.remove.hidden = all;
		ui.fixed.hidden = true;
		if (all) {
			ui.full.hidden = true;
			ui.fixed.hidden = !state.bonds.length;
			show(state.bonds.map(pairedRow));
			return;
		}
		const full = profile.devices.length >= PROFILE_DEVICES;
		const boxes = new Map([...ui.devices.querySelectorAll("input")].map((box) => [box.value, box]));
		const labels = state.bonds.map((bond) => {
			let box = boxes.get(bond.address);

			if (!box) {
				const label = document.createElement("label");

				box = Object.assign(document.createElement("input"), { type: "checkbox", value: bond.address });
				box.addEventListener("change", () => include(bond.address, box.checked));
				label.className = "profile-device";
				label.append(box, document.createElement("span"));
			}
			box.checked = profile.devices.includes(bond.address);
			box.disabled = !available || (full && !box.checked);
			box.nextElementSibling.textContent = deviceName(bond);
			return box.parentElement;
		});

		ui.full.hidden = !full || state.bonds.length <= profile.devices.length;
		show(labels);
	}

	/** One of "All devices": its name, and a bin. Made once, then kept, so that it stays under the pointer. */
	function pairedRow(bond) {
		let row = [...ui.devices.querySelectorAll(":scope > [data-address]")].find((one) => one.dataset.address === bond.address);

		if (!row) {
			row = document.createElement("div");
			row.className = "profile-paired";
			row.dataset.address = bond.address;
			row.append(document.createElement("span"),
				iconButton("delete", "Remove…", "", () => forget(bond.address), "danger"));
		}
		const [name, bin] = row.children;

		name.textContent = deviceName(bond);
		bin.setAttribute("aria-label", `Remove ${deviceName(bond)} from the Cato…`);
		bin.disabled = !available;
		return row;
	}

	/** Puts these lines in the list of devices, if it has others. */
	function show(lines) {
		const now = [...ui.devices.children];

		if (lines.length !== now.length || lines.some((line, i) => line !== now[i])) {
			ui.devices.replaceChildren(...lines.length ? lines
				: [Object.assign(document.createElement("p"), { className: "note", textContent: "No device is paired yet." })]);
		}
	}

	/** In the top bar: the profile in use, and the others to choose. Nothing before there is one. */
	function drawChoice() {
		const profile = state && profileAt(state.inUse);
		const none = Boolean(profile && state.bonds.length && !devicesOf(profile).length);
		const options = state ? [[ALL, "All devices"], ...state.profiles.map(({ number, name }) => [String(number), name])] : [];

		// Not while it is open for nothing: it would close.
		if (JSON.stringify(options) !== ui.now.dataset.drawn) {
			ui.now.dataset.drawn = JSON.stringify(options);
			ui.now.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
		}
		ui.choice.hidden = options.length < 2;
		ui.now.value = String(state?.inUse ?? ALL);
		// The Profiles tab may be the user's, and not the helper's or the role's.
		ui.now.disabled = !available || document.querySelector('.card[data-card="profiles"]').dataset.access !== "write";
		for (const tab of PICKING) {
			// The TV tab stays: a TV can be paired there, and joins.
			document.querySelector(`.card[data-card="${tab}"]`).classList.toggle("profile-empty", none && tab !== "tv");
		}
		if (!ui.says.classList.contains("error")) {
			ui.says.textContent = none && PICKING.includes(showing()) ? "This profile has no devices yet: add them on the Profiles tab." : "";
		}
	}

	ui.now.addEventListener("change", () => use(ui.now.value === ALL ? ALL : Number(ui.now.value)));

	// ----------------------------------------------------------- reading ---

	/** Reads the profiles, and shows them. Rejects if that failed. */
	async function read() {
		const mine = generation;

		try {
			const profiles = parseProfiles(await shell.run("profile", { quiet: true }));
			const { bonds } = parseBonds(await shell.run("bonds", { quiet: true }));

			if (mine === generation) {
				// Another is in use now: that one is selected, unless a name is being typed.
				if (state && state.inUse !== profiles.inUse && document.activeElement !== ui.name && !nameHeld) {
					open = profiles.inUse;
				}
				state = { ...profiles, bonds };
				missing = false;
			}
		} catch (err) {
			if (mine !== generation) {
				return;
			}
			if (!isMissing(err)) {
				throw err;
			}
			state = null;
			missing = true;
		}
		if (mine === generation) {
			draw();
		}
	}

	function load() {
		if (!available || document.hidden || busy || (missing && !state)) {
			drawChoice();
			return;
		}
		if (loading) {
			again = true;
			return;
		}
		const mine = generation;

		loading = read().catch((err) => {
			if (mine === generation) {
				say(`Could not read the profiles: ${err.message}`, true);
			}
		}).finally(() => {
			loading = null;
			if (again) {
				again = false;
				load();
			}
		});
	}

	// ---------------------------------------------------------- changing ---

	/**
	 * One press at a time: work() is given send(command), which reaches only
	 * the Cato that was shown at the press. Then the list is read again: it shows what
	 * the Cato has, whether that worked or not.
	 */
	async function act(work, { where = ui.message, bar = false } = {}) {
		const mine = generation;
		const link = cato();
		const same = () => mine === generation && cato() === link;

		if (busy || !available || !state) {
			draw(); // the press is undone on the screen
			return;
		}
		busy = true;
		say("", false, where);
		try {
			await waitFor(async () => {
				await loading;
				await work((command) => shell.run(command, { quiet: true, when: same }), same);
			}, bar ? { text: "Changing the profile…", also: document.querySelector("#panels > .card.open") } : { card: showing() });
		} catch (err) {
			if (same() && !(err instanceof Cancelled)) {
				say(err.message, true, where);
			}
		}
		busy = false;
		if (same()) {
			await read().catch((err) => say(`Could not read the profiles: ${err.message}`, true, where));
		}
	}

	/**
	 * Before some devices are left out: true if none of them, connected now,
	 * has the Cato's pointer on, or the user goes on all the same.
	 */
	async function mayLeaveOut(bonds, { title, action, same }) {
		const pointers = await pointersOn(bonds, same);

		return !pointers.length || !same() ? same() : ask(`${title}\n\n` +
			`The Cato's pointer stops on ${list(pointers)} at once. To change it back there, you need another mouse, ` +
			"or MyCato on another device.", { action, danger: true, still: same });
	}

	/** Those of these devices, by name, that are connected now and have the Cato's pointer on. */
	async function pointersOn(bonds, same) {
		const now = parseBonds(await shell.run("bonds", { quiet: true, when: same })).bonds;
		const connected = now.filter((bond) => bond.connected && bonds.some((one) => one.address === bond.address));

		if (!connected.length) {
			return [];
		}
		return (await controls.eachPeer(async () => parseHid(await shell.run("hid", { quiet: true, when: same }))))
			.filter(({ bond, value }) => bond && connected.some((one) => one.address === bond.address) &&
				value.pointer?.on && value.enabled.includes("mouse"))
			.map(({ bond }) => deviceName(bond));
	}

	/** The bin of a paired device, in "All devices": the Cato forgets it. */
	function forget(address) {
		const link = cato();

		act(async (send, same) => {
			// Read again: whether it is connected is asked about.
			const bond = parseBonds(await shell.run("bonds", { quiet: true, when: same })).bonds
				.find((one) => one.address === address);

			if (!bond) {
				return;
			}
			const pointer = (await pointersOn([bond], same)).length
				? "\n\nThe Cato's pointer stops there at once: to point on it, you need another mouse." : "";

			if (same() && await ask(controls.forgetQuestion(bond) + pointer, { action: "Remove", danger: true, still: same })) {
				await controls.forgetDevice(address, link);
			}
		});
	}

	/** Chosen in the top bar: what goes wrong is said right below it. */
	function use(number) {
		const profile = profileAt(number);

		act(async (send, same) => {
			const before = leftOut(profileAt(state.inUse)).map((bond) => bond.address);
			const newly = leftOut(profile).filter((bond) => !before.includes(bond.address));

			if (await mayLeaveOut(newly, { title: `Use the profile ${profile?.name}?`, action: "Use it", same })) {
				await send(`profile use ${number}`);
			}
		}, { where: ui.says, bar: true });
	}

	function include(address, on) {
		const number = open;
		const command = `profile ${on ? "with" : "without"} ${number} ${address.replace(/[()]/g, "")}`;

		act(async (send, same) => {
			const bond = state.bonds.find((one) => one.address === address);

			if (on || number !== state.inUse || await mayLeaveOut([bond], {
				title: `Take ${deviceName(bond)} out of the profile in use?`, action: "Take it out", same,
			})) {
				await send(command);
			}
		});
	}

	function select(number) {
		if (performance.now() - pressedAt < SETTLE_MS) {
			return;
		}
		pressedAt = performance.now();
		open = number;
		draw();
	}

	/** A new profile's name, ready to be typed over. */
	function askName() {
		if (open !== null && /^New profile/.test(ui.name.value) && showing() === "profiles") {
			ui.name.focus({ preventScroll: true });
			ui.name.select();
			ui.edit.scrollIntoView({ block: "nearest" });
		}
	}

	ui.add.addEventListener("click", () => {
		if (performance.now() - pressedAt < SETTLE_MS) {
			askName(); // a second press by mistake: on with the name
			return;
		}
		pressedAt = performance.now();
		act(async (send) => {
			let name = "New profile";

			for (let n = 2; state.profiles.some((profile) => profile.name === name); n++) {
				name = `New profile ${n}`;
			}
			const added = /^added (\d+)$/.exec((await send(`profile add "${name}"`)).at(-1) || "");

			open = added ? Number(added[1]) : open;
		}).then(askName);
	});

	const refuse = (why) => {
		nameHeld = true;
		say(why, true, ui.nameMessage);
	};

	ui.name.addEventListener("change", () => {
		const number = Number(ui.name.dataset.number);
		const name = cleanPersonName(ui.name.value, NAME_BYTES, NAME_BYTES);
		const profile = profileAt(number);

		nameHeld = false;
		if (!profile || name === profile.name) {
			ui.name.value = profile?.name ?? "";
			say("", false, ui.nameMessage);
			return;
		}
		// What was typed stays, to be put right; the profile keeps the name it had.
		if (!name) {
			refuse("Give the profile a name.");
			return;
		}
		if (state.profiles.some((one) => one !== profile && one.name === name)) {
			refuse(`There is already a profile called ${name}.`);
			return;
		}
		ui.name.value = name;
		act((send) => send(`profile name ${number} "${nameArgument(name)}"`).catch((err) => refuse(err.message)));
	});

	ui.remove.addEventListener("click", () => {
		const profile = profileAt(open);

		if (!profile) {
			return;
		}
		act(async (send, same) => {
			if (await ask(`Delete the profile ${profile.name}?` + (profile.number === state.inUse
				? "\n\nIt is the one in use: all devices take its place." : ""), { action: "Delete", danger: true, still: same })) {
				await send(`profile remove ${profile.number}`);
			}
		});
	});

	window.addEventListener("tab-shown", () => {
		say("");
		say("", false, ui.says);
		if (showing() === "profiles") {
			open = null; // the one in use
			draw();
		}
		drawChoice();
		if (wanted()) {
			load();
		}
	});
	document.addEventListener("visibilitychange", load);
	window.addEventListener("roles-applied", drawChoice);
	draw();

	return {
		/** The Cato says these topics changed (a mask of links.CHANGED). */
		changed(mask) {
			if (mask & (CHANGED.PROFILES | CHANGED.BONDS)) {
				load();
			}
		},
		/** Whether the link may be used: connected, and not busy with an upgrade. */
		setAvailable(connected, blocked) {
			const was = available;

			available = connected && !blocked;
			if (!connected && (state || missing || was)) {
				// Another Cato, or none: nothing read from the last one stays.
				generation++;
				state = null;
				missing = false;
				open = null;
				again = false;
				say("");
				say("", false, ui.says);
			}
			if (was !== available) {
				draw();
				load();
			}
		},
	};
}
