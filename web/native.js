// SPDX-License-Identifier: MIT
//
// MyCato in the iOS app (mobile/). Elsewhere this does nothing: NATIVE is
// false and SITE empty, so the server is this site, as always.
//
// In the app the page comes from capacitor://localhost, in a web view with no
// Web Bluetooth. This gives it the part of Web Bluetooth MyCato uses, on top
// of the app's own Bluetooth (mobile/ios/App/App/CatoBle.swift):
// navigator.bluetooth with requestDevice() (a list of the Catos nearby, in
// the app's own dialog), getDevices() (the Catos chosen before) and
// getAvailability(); a device with gatt.connect() and disconnect() and
// "gattserverdisconnected"; and the characteristic with notifications,
// writes without a reply, and reads. The server's calls go to SITE, and
// sign-in opens in Apple's sign-in sheet (signInNative()).
//
// app.js imports this first, so navigator.bluetooth is there before
// anything looks for it.

import { ask } from "./dialog.js";

export const NATIVE = Boolean(window.Capacitor?.isNativePlatform?.());

// Where the app's server calls go: the released site, or, for trying a
// preview of the server, the one set under this key.
const SITE_KEY = "cato-app-site";
const SITE_DEFAULT = "https://cng.auli.tech";

function storedSite() {
	try {
		const site = localStorage.getItem(SITE_KEY);

		return site && /^https:\/\/[a-z0-9.-]+$/i.test(site) ? site : null;
	} catch {
		return null;
	}
}

export const SITE = NATIVE ? storedSite() || SITE_DEFAULT : "";

// The Catos chosen in this app, newest first: what getDevices() gives.
const KNOWN_KEY = "cato-app-devices";
const KNOWN_MAX = 10;

let ble = null;
let auth = null;

const toBase64 = (bytes) => {
	const view = bytes instanceof DataView ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
		: ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
			: new Uint8Array(bytes);
	let text = "";

	for (const byte of view) {
		text += String.fromCharCode(byte);
	}
	return btoa(text);
};

const fromBase64 = (text) => {
	const raw = atob(text);
	const bytes = new Uint8Array(raw.length);

	for (let i = 0; i < raw.length; i++) {
		bytes[i] = raw.charCodeAt(i);
	}
	return new DataView(bytes.buffer);
};

const DOM_NAMES = new Set(["NotFoundError", "NetworkError", "AbortError", "TypeError", "NotSupportedError"]);

/** A plugin call, failing as Web Bluetooth does: with a DOMException of the same name. */
async function native(promise) {
	try {
		return await promise;
	} catch (err) {
		throw new DOMException(err.message, DOM_NAMES.has(err.code) ? err.code : "NetworkError");
	}
}

const uuid = (value) => String(value).toLowerCase();

const devices = new Map(); // id -> NativeDevice: one for each Cato, as Web Bluetooth has
const characteristics = new Map(); // "id|service|characteristic" -> NativeCharacteristic

function deviceFor(id, name) {
	let device = devices.get(id);

	if (!device) {
		device = new NativeDevice(id, name);
		devices.set(id, device);
	} else if (name) {
		device.name = name;
	}
	return device;
}

class NativeBluetooth extends EventTarget {
	constructor() {
		super();
		ble.addListener("value", ({ id, service, characteristic, value }) => {
			characteristics.get(`${id}|${service}|${characteristic}`)?.push(fromBase64(value));
		});
		ble.addListener("disconnected", ({ id }) => devices.get(id)?.gatt.lost());
	}

	async getAvailability() {
		return (await ble.available()).value;
	}

	async getDevices() {
		const known = readKnown();

		if (!known.length) {
			return [];
		}
		const { devices: found } = await native(ble.known({ ids: known.map((entry) => entry.id) }));

		return found.map(({ id, name }) => deviceFor(id, known.find((entry) => entry.id === id)?.name || name));
	}

	/** The Catos nearby, in the app's own dialog: the one chosen, or NotFoundError if none. */
	async requestDevice({ filters = [] } = {}) {
		const services = filters.flatMap((filter) => filter.services || []).map(uuid);
		const power = await ble.available();

		if (!power.value) {
			throw new DOMException(power.reason || "Bluetooth is not available.", "NotFoundError");
		}
		const list = document.createElement("div");
		const empty = document.createElement("p");
		const seen = new Map(); // id -> button
		let choose;
		const chosen = new Promise((resolve) => {
			choose = resolve;
		});

		list.className = "native-picker";
		empty.className = "note";
		empty.textContent = "Looking for Catos… Keep the Cato close by and awake.";
		list.append(empty);
		const listener = await ble.addListener("found", ({ id, name }) => {
			let button = seen.get(id);

			if (!button) {
				button = document.createElement("button");
				button.type = "button";
				button.addEventListener("click", () => choose({ id, name: button.dataset.name }));
				seen.set(id, button);
				empty.remove();
				list.append(button);
			}
			button.dataset.name = name || button.dataset.name || "";
			// As boardNameOf() in links.js: older firmware's Admin Link ended in " CC".
			button.textContent = button.dataset.name.replace(/\s+(CC|Control)$/, "") || "A Cato with no name";
		});

		try {
			await native(ble.scan({ services }));
			const answer = await ask("Choose your Cato\n\nThe Catos nearby that MyCato can connect to.", {
				action: null, nodes: [list], until: chosen,
			});

			if (!answer) {
				throw new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError");
			}
			rememberKnown(answer);
			return deviceFor(answer.id, answer.name);
		} finally {
			listener.remove();
			ble.stopScan().catch(() => {});
		}
	}
}

function readKnown() {
	try {
		const known = JSON.parse(localStorage.getItem(KNOWN_KEY));

		return Array.isArray(known) ? known.filter((entry) => typeof entry?.id === "string") : [];
	} catch {
		return [];
	}
}

function rememberKnown({ id, name }) {
	const known = [{ id, name: name || "" }, ...readKnown().filter((entry) => entry.id !== id)].slice(0, KNOWN_MAX);

	try {
		localStorage.setItem(KNOWN_KEY, JSON.stringify(known));
	} catch {
		// for this visit only
	}
}

class NativeDevice extends EventTarget {
	constructor(id, name) {
		super();
		this.id = id;
		this.name = name || null;
		this.gatt = new NativeGatt(this);
	}
}

class NativeGatt {
	constructor(device) {
		this.device = device;
		this.connected = false;
		// Each connect() gets its own number: a lost() from an earlier one is not this one's.
		this.generation = 0;
	}

	get where() {
		return { id: this.device.id };
	}

	async connect() {
		const generation = ++this.generation;

		await native(ble.connect(this.where));
		if (generation !== this.generation) {
			throw new DOMException("Disconnected while connecting.", "NetworkError");
		}
		this.connected = true;
		return this;
	}

	disconnect() {
		// As in Web Bluetooth: at once, and "gattserverdisconnected" if it was connected.
		this.generation++;
		ble.disconnect(this.where).catch(() => {});
		this.lost();
	}

	/** The connection is gone (by disconnect(), or the app's "disconnected"). */
	lost() {
		if (!this.connected) {
			return;
		}
		this.connected = false;
		for (const [key, characteristic] of characteristics) {
			if (key.startsWith(`${this.device.id}|`)) {
				characteristics.delete(key);
				characteristic.oncharacteristicvaluechanged = null;
			}
		}
		setTimeout(() => this.device.dispatchEvent(new Event("gattserverdisconnected")));
	}

	async getPrimaryService(service) {
		if (!this.connected) {
			throw new DOMException("GATT Server is disconnected.", "NetworkError");
		}
		await native(ble.discover({ ...this.where, service: uuid(service) }));
		return new NativeService(this, uuid(service));
	}
}

class NativeService {
	constructor(gatt, service) {
		this.gatt = gatt;
		this.device = gatt.device;
		this.uuid = service;
	}

	async getCharacteristic(characteristic) {
		const where = { ...this.gatt.where, service: this.uuid, characteristic: uuid(characteristic) };
		const { properties } = await native(ble.discover(where));
		const made = new NativeCharacteristic(this, where, properties);

		characteristics.set(`${where.id}|${where.service}|${where.characteristic}`, made);
		return made;
	}
}

class NativeCharacteristic extends EventTarget {
	constructor(service, where, properties) {
		super();
		this.service = service;
		this.uuid = where.characteristic;
		this.properties = properties;
		this.where = where;
		this.value = null;
		this.oncharacteristicvaluechanged = null;
		this.addEventListener("characteristicvaluechanged", (event) => this.oncharacteristicvaluechanged?.(event));
	}

	push(view) {
		this.value = view;
		this.dispatchEvent(new Event("characteristicvaluechanged"));
	}

	async startNotifications() {
		await native(ble.notifications({ ...this.where, on: true }));
		return this;
	}

	async stopNotifications() {
		await native(ble.notifications({ ...this.where, on: false }));
		return this;
	}

	/** Answered once iOS has room for it (CatoBle.swift): the next one waits till then. */
	async writeValueWithoutResponse(bytes) {
		await native(ble.write({ ...this.where, value: toBase64(bytes) }));
	}

	async readValue() {
		const { value } = await native(ble.read(this.where));

		this.value = fromBase64(value);
		return this.value;
	}
}

/**
 * Sign-in in Apple's sign-in sheet: path is the site's start of it
 * (/api/auth-start or /api/auth-google-start). Answers what the sign-in
 * window answers on the web: { type: "cato-account", account } or { ..., error }.
 */
export async function signInNative(path) {
	try {
		const { url } = await auth.signIn({ url: `${SITE}${path}?app=1` });
		const answer = new URLSearchParams(new URL(url).hash.slice(1));

		return { type: "cato-account", account: answer.get("account"), error: answer.get("error") };
	} catch (err) {
		return { type: "cato-account", cancelled: err.code === "AbortError", error: err.message };
	}
}

// Last: the classes above must be defined first.
if (NATIVE) {
	// Capacitor's own script, which talks to the app's plugins.
	await new Promise((resolve, reject) => {
		const script = document.createElement("script");

		script.src = "vendor/capacitor.js";
		script.onload = resolve;
		script.onerror = () => reject(new Error("vendor/capacitor.js did not load"));
		document.head.append(script);
	});
	const { registerPlugin } = window.capacitorExports;

	ble = registerPlugin("CatoBle");
	auth = registerPlugin("CatoAuth");
	document.documentElement.dataset.app = "ios";
	// Pages of the site open in Safari: this app's own copy has nowhere to show them.
	for (const link of document.querySelectorAll('a[href="privacy.html"]')) {
		link.href = `${SITE}/privacy.html`;
	}
	Object.defineProperty(navigator, "bluetooth", { value: new NativeBluetooth(), configurable: true });
}
