// SPDX-License-Identifier: MIT
//
// Which way up the board is, from its IMU's 6D detection: which of its six
// axis directions points up, within 30 degrees, or none while it is between
// positions. The board notifies it the moment it changes (firmware 0.6.2 on),
// on a characteristic of the orientation service, and the IMU tab and the
// Orientation panel show it at once. Nothing is polled.

export const ORIENTATION_6D = "7c3b0003-5f1e-4c8a-9d2e-3a6b8f1c2d4e";
// The first byte's values (src/app.h, enum imu_face).
export const FACE_NAMES = ["Between", "+X up", "−X up", "+Y up", "−Y up", "+Z up", "−Z up"];

const RETRY_MS = 300;
const RETRIES = 5;
const SHOWN_IN = ["imu-face", "orientation-face"];

const $ = (id) => document.getElementById(id);

export function decodeFace(view) {
	return view.byteLength >= 1 && view.getUint8(0) < FACE_NAMES.length ? FACE_NAMES[view.getUint8(0)] : null;
}

/** @returns { setSource(service) }: the orientation service once connected, nothing after. */
export function initFace() {
	let characteristic = null;
	let current = null; // the connection shown: a late answer from an older one is dropped

	function show(text) {
		for (const id of SHOWN_IN) {
			$(id).textContent = text ?? "–";
		}
	}

	function onValue(event) {
		if (event.target === characteristic) {
			show(decodeFace(event.target.value));
		}
	}

	// Another Bluetooth operation may be under way: the browser then refuses
	// this one, so it is tried again a few times.
	async function attempt(operation, connection) {
		for (let tries = 0; ; tries++) {
			try {
				return await operation();
			} catch (err) {
				if (tries >= RETRIES || err.name === "NotFoundError" || current !== connection) {
					throw err;
				}
				await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
			}
		}
	}

	return {
		async setSource(service) {
			const connection = {};

			if (characteristic) {
				characteristic.removeEventListener("characteristicvaluechanged", onValue);
			}
			characteristic = null;
			current = connection;
			show(null);
			if (!service) {
				return;
			}
			try {
				const found = await attempt(() => service.getCharacteristic(ORIENTATION_6D), connection);

				if (current !== connection) {
					return;
				}
				characteristic = found;
				found.addEventListener("characteristicvaluechanged", onValue);
				// Subscribed before reading: a change in between is not missed,
				// and the read's answer comes after any notification sent before it.
				await attempt(() => found.startNotifications(), connection);

				const value = await attempt(() => found.readValue(), connection);

				if (current === connection) {
					show(decodeFace(value));
				}
			} catch {
				// Earlier firmware, or the link dropped: "–".
			}
		},
	};
}
