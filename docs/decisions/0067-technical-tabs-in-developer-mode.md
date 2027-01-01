# 67. The IMU, HID, Mic and Files tabs show only in Developer mode

- **Status:** Accepted; extended by [186](0186-the-connections-tab-is-for-developer-mode.md)
- **Date:** 2026-12-22
- **Part:** MyCato
- **Source:** web app 0.25.2

## Context

The user asked for the IMU, HID, Mic and Files tabs to be hidden unless
Developer mode is on. They are technical. Everyday use goes through the
General, Pointer, Tapper, Gestures and TV tabs. Showing these four as well
made the row of tabs longer and harder to move along with a head mouse.

## Decision

- `DEVELOPER_TABS` in roles.js lists the Roles, IMU, HID, Mic and Files tabs
  (Roles was already hidden this way). Without Developer mode they are
  hidden whatever the role in use, Full access included. With it, the role
  decides, as before.
- Turning Developer mode off while one of them is showing moves to the first
  tab left.
- The user guide and the Developer mode note in Settings say so.

## Consequences

- A shorter row of tabs for everyday use.
- Turning the pointer on doesn't need the HID tab: **Enable pointer** on the
  Pointer tab switches on the Mouse report. The keyboard and other reports,
  and the sensor streams, need Developer mode.
- The Cato settings tab still shows these tabs' settings, read only.
- A role that gives one of these tabs no longer shows it until Developer
  mode is on.
