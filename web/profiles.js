// SPDX-License-Identifier: MIT
//
// The Profiles tab: named sets of paired devices, kept on the Cato (src/profile.c,
// firmware 0.29.1). One is in use, or none ("All devices"). A paired device
// that is not in the profile in use gets nothing from the Cato: no pointer,
// keys, taps, gestures, game controller, sensors or TV buttons.
//
// A radio button puts a profile in use; the gear beside it opens its name and
// its devices below it, in use or not. A change counts at once. The tabs with
// a list of devices have the profile at their top too, in a list, and only its
// devices in theirs (inprofile.js).
//
// A profile can leave out the very computer that is worked with the Cato's
// pointer: that is asked about first, since what is under the pointer can't be
// pressed any more after it.

import { ask } from "./dialog.js";
import { CHANGED } from "./links.js";
import { GESTURE_ICONS } from "./gestures.js";
import { PROFILE_DEVICES, setProfileDevices } from "./inprofile.js";
import { cleanPersonName } from "./namefield.js";
import { Cancelled, isMissing, parseBonds, parseHid } from "./shell.js";
import { nameArgument } from "./start.js";
import { waitFor } from "./waiting.js";

const NAME_BYTES = 31; // as in src/profile.c
const ALL = "all";
const SETTLE_MS = 400; // after + or a gear, a second press by mistake is none
// The tabs with a list of devices, or of what each does: the profile is chosen at their top too.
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
 * eachPeer: controls.js's: runs a task for each paired device in turn
 * cato:     () => the link to the Cato shown, or nothing
 */
export function initProfiles({ shell, eachPeer, cato }) {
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
	};
	let available = false;
	let generation = 0; // counts the Catos: a reply for the last one is not shown
	let state = null; // { inUse, room, profiles, bonds }
	let missing = false; // the Cato's firmware has no profiles
	let open = null; // the number of the profile whose settings are open
	let busy = false; // a press is being carried out, or asked about
	let loading = null;
	let again = false;
	let pressedAt = -Infinity;
	let nameHeld = false; // the name typed was refused: it stays, to be put right

	const showing = () => document.querySelector("#panels > .card.open")?.dataset.card;
	const wanted = () => ["profiles", ...PICKING].includes(showing());
	const profileAt = (number) => state?.profiles.find((profile) => profile.number === number);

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
		const label = document.createElement("label");
		const radio = Object.assign(document.createElement("input"), { type: "radio", name: "profile-in-use", value: String(number) });
		const words = document.createElement("span");

		row.className = "profile";
		row.dataset.number = number;
		label.className = "profile-pick";
		words.className = "profile-words";
		words.append(document.createElement("strong"), Object.assign(document.createElement("span"), { className: "note" }));
		label.append(radio, words);
		row.append(label);
		radio.addEventListener("change", () => use(number));
		if (number !== ALL) {
			const gear = document.createElement("button");

			gear.type = "button";
			gear.className = "icon-button profile-gear";
			gear.dataset.read = ""; // to look at in a role that only reads the tab
			gear.setAttribute("aria-controls", "profile-edit");
			gear.innerHTML = GESTURE_ICONS.tune;
			gear.addEventListener("click", () => unfold(number));
			row.append(gear);
		}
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
			if (!profileAt(open)) {
				open = null;
			}
			// In their order, moving only what is not in its place.
			let at = ui.list.firstElementChild;

			for (const row of rows) {
				for (const part of Number(row.dataset.number) === open ? [row, ui.edit] : [row]) {
					if (part === at) {
						at = at.nextElementSibling;
					} else {
						ui.list.insertBefore(part, at);
					}
				}
				drawRow(row);
			}
			ui.edit.hidden = open === null;
			drawEdit();
			ui.add.disabled = !available || state.profiles.length >= state.room;
			ui.add.dataset.tip = state.profiles.length >= state.room ? `The Cato has room for ${state.room}` : "Add a profile";
		}
		drawChoices();
		// The lists of devices on the other tabs go by it.
		setProfileDevices(state && profileAt(state.inUse) ? [...profileAt(state.inUse).devices] : null);
	}

	function drawRow(row) {
		const profile = profileAt(Number(row.dataset.number));
		const [name, devices] = row.querySelectorAll(".profile-words > *");
		const radio = row.querySelector("input");
		const gear = row.querySelector(".profile-gear");
		const title = profile ? profile.name : "All devices";

		name.textContent = title;
		devices.textContent = !profile ? "Every paired device"
			: devicesOf(profile).map(deviceName).join(", ") || "No devices yet";
		radio.checked = state.inUse === (profile ? profile.number : ALL);
		radio.disabled = !available;
		row.classList.toggle("in-use", radio.checked);
		if (gear) {
			const on = profile.number === open;

			gear.setAttribute("aria-expanded", String(on));
			gear.setAttribute("aria-label", `Settings of ${title}`);
			gear.dataset.tip = on ? "Close" : "Name and devices";
		}
	}

	function drawEdit() {
		const profile = profileAt(open);

		if (!profile) {
			return;
		}
		// Not under someone typing, nor what is to be put right.
		if (ui.name.dataset.number !== String(open) || (document.activeElement !== ui.name && !nameHeld)) {
			ui.name.value = profile.name;
			nameHeld = false;
			say("", false, ui.nameMessage);
		}
		ui.name.dataset.number = open;
		ui.name.disabled = ui.remove.disabled = !available;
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
		const now = [...ui.devices.children];

		ui.full.hidden = !full || state.bonds.length <= profile.devices.length;

		if (labels.length !== now.length || labels.some((label, i) => label !== now[i])) {
			ui.devices.replaceChildren(...labels.length ? labels
				: [Object.assign(document.createElement("p"), { className: "note", textContent: "No device is paired yet." })]);
		}
	}

	/** At the top of each tab with a list of devices: the profile in use, and another to choose. Nothing before there is one. */
	function drawChoices() {
		const profile = state && profileAt(state.inUse);
		const none = Boolean(profile && state.bonds.length && !devicesOf(profile).length);
		// The Profiles tab may be the user's, and not the helper's or the role's.
		const may = available && document.querySelector('.card[data-card="profiles"]').dataset.access === "write";

		for (const { card, row, select, says } of choices) {
			const options = state ? [[ALL, "All devices"], ...state.profiles.map(({ number, name }) => [String(number), name])] : [];

			// Not while it is open for nothing: it would close.
			if (JSON.stringify(options) !== select.dataset.drawn) {
				select.dataset.drawn = JSON.stringify(options);
				select.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
			}
			row.hidden = options.length < 2;
			select.value = String(state?.inUse ?? ALL);
			select.disabled = !may || card.dataset.access !== "write";
			// The TV tab stays: a TV can be paired there, and joins.
			card.classList.toggle("profile-empty", none && card.dataset.card !== "tv");
			if (!says.classList.contains("error")) {
				says.textContent = none ? "This profile has no devices yet: add them on the Profiles tab." : "";
			}
		}
	}

	const choices = PICKING.map((tab) => {
		const card = document.querySelector(`.card[data-card="${tab}"]`);
		const row = Object.assign(document.createElement("div"), { className: "profile-choice", hidden: true });
		const select = Object.assign(document.createElement("select"), { id: `profile-of-${tab}`, disabled: true });
		const label = Object.assign(document.createElement("label"), { htmlFor: select.id, textContent: "Profile" });
		const says = Object.assign(document.createElement("p"), { className: "profile-says" });

		row.dataset.ownState = ""; // controls.js leaves it alone
		says.setAttribute("role", "status");
		select.addEventListener("change", () => use(select.value === ALL ? ALL : Number(select.value), says));
		row.append(label, select);
		card.querySelector(":scope > .card-head").prepend(row);
		card.querySelector(":scope > .card-head").after(says);
		return { card, row, select, says };
	});

	// ----------------------------------------------------------- reading ---

	/** Reads the profiles, and shows them. Rejects if that failed. */
	async function read() {
		const mine = generation;

		try {
			const profiles = parseProfiles(await shell.run("profile", { quiet: true }));
			const { bonds } = parseBonds(await shell.run("bonds", { quiet: true }));

			if (mine === generation) {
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
			drawChoices();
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
	async function act(work, where = ui.message) {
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
			}, { card: showing() });
		} catch (err) {
			if (same() && !(err instanceof Cancelled)) {
				say(err.message, true, where);
			}
		}
		busy = false;
		if (same()) {
			await read().catch((err) => say(`Could not read the profiles: ${err.message}`, true));
		}
	}

	/**
	 * Before some devices are left out: true if none of them, connected now,
	 * has the Cato's pointer on, or the user goes on all the same.
	 */
	async function mayLeaveOut(bonds, { title, action, same }) {
		const now = parseBonds(await shell.run("bonds", { quiet: true, when: same })).bonds;
		const connected = now.filter((bond) => bond.connected && bonds.some((one) => one.address === bond.address));

		if (!connected.length) {
			return true;
		}
		const pointers = (await eachPeer(async () => parseHid(await shell.run("hid", { quiet: true, when: same }))))
			.filter(({ bond, value }) => bond && connected.some((one) => one.address === bond.address) &&
				value.pointer?.on && value.enabled.includes("mouse"))
			.map(({ bond }) => deviceName(bond));

		return !pointers.length || !same() ? same() : ask(`${title}\n\n` +
			`The Cato's pointer stops on ${list(pointers)} at once. To change it back there, you need another mouse, ` +
			"or MyCato on another device.", { action, danger: true, still: same });
	}

	/** says: where to tell what went wrong. */
	function use(number, says) {
		const profile = profileAt(number);

		act(async (send, same) => {
			const before = leftOut(profileAt(state.inUse)).map((bond) => bond.address);
			const newly = leftOut(profile).filter((bond) => !before.includes(bond.address));

			if (await mayLeaveOut(newly, { title: `Use the profile ${profile?.name}?`, action: "Use it", same })) {
				await send(`profile use ${number}`);
			}
		}, says);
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

	function unfold(number) {
		if (performance.now() - pressedAt < SETTLE_MS) {
			return;
		}
		pressedAt = performance.now();
		open = open === number ? null : number;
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
		for (const { says } of choices) {
			say("", false, says);
		}
		drawChoices();
		if (wanted()) {
			load();
		}
	});
	document.addEventListener("visibilitychange", load);
	window.addEventListener("roles-applied", drawChoices);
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
			}
			if (was !== available) {
				draw();
				load();
			}
		},
	};
}
