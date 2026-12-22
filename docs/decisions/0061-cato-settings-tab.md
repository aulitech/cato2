# 61. A Cato settings tab: every setting, read only, to copy or save

- **Status:** Accepted
- **Date:** 2026-12-22
- **Part:** MyCato
- **Source:** web app 0.24.17

## Context

A Cato's settings are spread over a dozen tabs, several of them kept for
each paired device and shown one device at a time. The user asked for a tab
showing them all for the Cato shown, easy to read, with copy and save.

## Decision

- A **Cato settings** tab (`data-card="cato-settings"`, `settings.js`),
  named so as not to be confused with MyCato's own Settings in the menu.
- It reads with the Cato's own commands, none of which changes anything:
  `name`, `version`, `start`, `blink`, `bonds`, `hid` (for each paired
  device in turn, with `hid peer`, in the same turn as the other tabs that
  choose one: controls.js's `eachPeer`, which chooses back the device they
  were showing), `tap panel`, `tap`, `gesture`, `gesture acts`, `imu`,
  `mic`, `tv` and `control keys`. A part the firmware does not have is left
  out; one that fails says so, and the rest still shows.
- Laid out in words, as the other tabs word them (actions by
  `describeAction`, gestures and their tuning by their names, axes as the
  Pointer tab gives them), a box for each part, side by side where there is
  room.
- Read when the tab is shown, and a second after the Cato last says
  something changed while it is in view (taps and gestures seen say so as
  well), one read at a time; laid out again only if something changed, so
  that a head mouse resting on it is not disturbed.
- **Copy** and **Save** (icons in the tab's header, usable also when a role
  makes the tab read only) give the same as plain text, headed by the
  Cato's name, the time and MyCato's version. Save uses the browser's file
  chooser where there is one, else a download.
- The Standard role has it; Limited does not.

## Consequences

- Reading takes about 15 commands, more with more paired devices: a few
  seconds over Bluetooth.
- For each paired device the Cato is told in turn which one the `hid`
  commands are about; a helper whose role cannot change the HID or Pointer
  tabs cannot do that, and sees "Could not read" for the pointer part.
- Not shown: what is not a setting (battery, the crash log, files) and the
  keys themselves, only the browsers' names.
