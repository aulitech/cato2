// SPDX-License-Identifier: MIT
//
// Four devices at most are connected to a Cato at once. When one that isn't is
// chosen in a list while all four places are taken, this asks which of the four is
// to make room, and has the Cato call the chosen one ("bonds call", firmware
// 0.30.4). With "All devices" only: for a profile's devices the Cato makes room by
// itself.
//
// They are listed as the Cato ranks them, as it knows when it last sent each
// something: the one used least recently first, and chosen. The one that is chosen
// as the question is answered, and no other, is disconnected.

import { ask } from "./dialog.js";
import { everyDevice } from "./inprofile.js";
import { Cancelled, isMissing, parseBonds, parseRoom } from "./shell.js";
import { waitFor } from "./waiting.js";

const LOOK_MS = 2000; // whether the one called has come

/** How long a device has had nothing from the Cato, in words. It counts from connecting, too. */
function unusedFor(seconds) {
	const [count, unit] = seconds < 60 ? [0] : seconds < 3600 ? [seconds / 60, "minute"]
		: seconds < 86400 ? [seconds / 3600, "hour"] : [seconds / 86400, "day"];
	const whole = Math.floor(count);

	return whole ? `Not used for ${whole} ${unit}${whole === 1 ? "" : "s"}` : "Used or connected just now";
}

/** cato(): the connection to the Cato shown, or null. */
export function initRoom({ shell, cato }) {
	const without = new WeakSet(); // connections to Catos whose firmware can't do this
	let turn = 0; // the last device chosen: what was said and awaited for another is over
	let ended = () => {};

	/**
	 * A device was chosen in a list, by its address as "bonds" has it.
	 * note: the line under the list, for what comes of it; card: the tab it is on.
	 */
	return async function makeRoom(address, { note, card }) {
		const mine = ++turn;
		const link = cato();
		const same = () => mine === turn && cato() === link;
		const run = (command) => shell.run(command, { quiet: true, when: same });
		let said = "";
		const say = (text = "", isError = false) => {
			// What another has said there since stays.
			if (said ? note.textContent === said : text) {
				note.textContent = text;
				note.classList.toggle("error", isError);
			}
			said = text;
		};

		ended(); // the one before: its line goes
		ended = () => say();
		if (!link || !address || without.has(link) || !everyDevice()) {
			return;
		}
		try {
			const named = (bonds, of) => {
				const bond = bonds.find((one) => one.address === of);

				return bond?.name || (bond ? `Device ${bond.index}` : "the device");
			};
			const { bonds } = parseBonds(await run("bonds"));
			const bond = bonds.find((one) => one.address === address);

			if (!bond || bond.connected) {
				return;
			}
			const room = parseRoom(await run("bonds call").catch((err) => {
				if (isMissing(err)) {
					without.add(link);
				}
				throw err;
			}));

			if (!room) {
				without.add(link); // earlier firmware lists the bonds
				return;
			}
			if (room.connected < room.most || !room.who.length) {
				return; // it can connect by itself
			}
			const name = named(bonds, address);
			const goes = await ask(`Connect ${name}?\n\n${room.most === 4 ? "Four" : room.most} devices are connected, the most at once. ` +
				"Choose the one to disconnect. The Cato's pointer and buttons stop working on it.", {
				choices: {
					title: "Least recently used first",
					options: room.who.map((one) => ({
						value: one.address, label: named(bonds, one.address), about: unusedFor(one.unused),
						action: `Disconnect ${named(bonds, one.address)}`,
					})),
				},
				still: () => same() && everyDevice(),
				more: `If ${name} doesn't connect within half a minute, the Cato calls the disconnected one back.\n\n` +
					`Cancel leaves the connections as they are. You can still change the settings for ${name}.`,
			});

			if (!goes || !same() || !everyDevice()) {
				return;
			}
			const plain = (one) => one.replace(/[()]/g, "");

			say(`Waiting for ${name} to connect…`);
			await waitFor(() => run(`bonds call ${plain(address)} ${plain(goes)}`), { card });
			while (same()) {
				await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
				if (parseRoom(await run("bonds call"))?.calling !== address) {
					break;
				}
			}
			if (same()) {
				const now = parseBonds(await run("bonds")).bonds;

				say(now.find((one) => one.address === address)?.connected ? ""
					: `${name} did not connect. Is it on, and near? In its Bluetooth settings, connect to the Cato.`);
			}
		} catch (err) {
			// Refused: it says why. Read by itself, or given up: nothing to say.
			const refused = said && same() && !(err instanceof Cancelled);

			say(refused ? err.message : "", refused);
		}
	};
}
