# 70. The game controller has a tab of its own

- **Status:** Accepted
- **Date:** 2026-12-22
- **Part:** MyCato
- **Source:** web app 0.25.4
- **Changes:** [69](0069-game-controller.md) (its controls were on the Pointer tab)

## Context

The game controller (record 69) arrived with its controls at the end of the
Pointer tab, which was already long. The user asked for it to have a tab of
its own. It isn't the pointer: it is a separate device to the computer, and
it works with the pointer on or off.

## Decision

- **A Game controller tab** (`data-card="gamepad"`), after Gestures, with:
  - the device choice, shared with the Pointer and HID tabs;
  - **Enable game controller**;
  - **Dead zone**;
  - **Full stick at**;
  - **Center**;
  - a line on pressing its buttons with taps and gestures;
  - the note on pairing again.
  With firmware before 0.20.2 the tab says the firmware has no game
  controller.
- **The dead zone shows on both tabs.** The firmware has one joystick dead
  zone for the pointer and the stick, so the Pointer tab (in joystick mode)
  and this tab show and change the same setting, and each says so.
- **Roles:** the Standard role gets the tab (read and write), and Limited
  doesn't. A helper may change the game controller, the joystick settings
  and Center with a role that can change either the Pointer tab or this tab.

## Consequences

- The Pointer tab is back to the pointer alone.
- A tab order saved earlier gets the new tab after the rest, as with any
  tab added.
