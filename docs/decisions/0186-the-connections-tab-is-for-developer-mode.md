# 186. The Connections tab shows only in Developer mode

- **Status:** Accepted; extends [67](0067-technical-tabs-in-developer-mode.md)
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/roles.js (`DEVELOPER_TABS`)

## Context

The Connections tab lists the paired devices, broken links and the browsers' keys. A device is paired in its own Bluetooth
settings, and chosen in the lists on the other tabs. The user asked for the tab to be under Developer mode.

## Decision

- **Connections is one of the technical tabs,** with Roles, IMU, HID, Files and Mic: hidden without Developer mode, whatever the
  role.
- **What sent people to the tab to pair a device now says how:** choose the Cato in the device's Bluetooth settings.
- **While a profile keeps the last place for its devices,** a new one is paired after choosing "All devices" at the top. Pair a
  new device, on the tab, stays for who wants it in the profile at once.

## Alternatives considered

- **Keeping a part of the tab, such as Pair a new device, for everyone:** it is needed only while a profile is in use and one of
  its devices is missing, and "All devices" does the same.

## Consequences

- Naming a device, removing a browser's key and seeing broken links need Developer mode. Removing a device does not: it has a bin
  on the Profiles tab ([decision 182](0182-all-devices-is-in-the-list-of-profiles.md)).
