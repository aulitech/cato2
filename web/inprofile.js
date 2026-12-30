// SPDX-License-Identifier: MIT
//
// Which paired devices are in the profile in use, for the lists of devices on
// the other tabs. profiles.js reads it from the Cato shown, and says it here;
// the window's "profile-devices" event tells who shows such a list.

export const PROFILE_DEVICES = 4; // the most in a profile: as many as are connected at once (src/profile.c)

let addresses = null; // of the profile's devices; null: "All devices", or not known

/** Whether a paired device is in the profile in use, by its address as "bonds" has it. */
export const inProfile = (address) => !addresses || addresses.includes(address);

/** Whether no profile is in use, as far as is known. */
export const everyDevice = () => !addresses;

/** Whether a device paired now would not join the profile in use. */
export const profileFull = () => Boolean(addresses) && addresses.length >= PROFILE_DEVICES;

export function setProfileDevices(next) {
	if (JSON.stringify(next) !== JSON.stringify(addresses)) {
		addresses = next;
		window.dispatchEvent(new Event("profile-devices"));
	}
}
