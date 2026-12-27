// SPDX-License-Identifier: MIT
//
// The keys of the Control channel (links.js, ControlLink), one for each Cato
// this browser has set one up with, kept in IndexedDB under the browser's id
// for the Cato's Admin Link. Chrome makes new ids each time it starts, unless
// one of its flags is on: the key is then found by asking the Cato (links.js,
// recall), and kept under the new one. The key itself is a WebCrypto key the
// page can use but never read out (not extractable).

const DB = "mycato";
const STORE = "control-keys";

let opening = null;

function db() {
	opening ??= new Promise((resolve, reject) => {
		const request = indexedDB.open(DB, 1);

		request.onupgradeneeded = () => {
			request.result.createObjectStore(STORE, { keyPath: "deviceId" });
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => {
			opening = null;
			reject(request.error);
		};
	});
	return opening;
}

async function run(mode, action) {
	const store = (await db()).transaction(STORE, mode).objectStore(STORE);

	return new Promise((resolve, reject) => {
		const request = action(store);

		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

/** { deviceId, keyId: Uint8Array, ltk: CryptoKey, name, created }, or null. */
export async function get(deviceId) {
	try {
		return (await run("readonly", (store) => store.get(deviceId))) ?? null;
	} catch {
		return null;
	}
}

/** Every key kept, as get() gives one. */
export async function all() {
	try {
		return await run("readonly", (store) => store.getAll());
	} catch {
		return [];
	}
}

export function put(record) {
	return run("readwrite", (store) => store.put(record));
}

export async function remove(deviceId) {
	try {
		await run("readwrite", (store) => store.delete(deviceId));
	} catch {
		// Nothing to remove, or storage closed to this page.
	}
}
