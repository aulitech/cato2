# 152. The pointer's settings fold away under a gear

- **Status:** Accepted; extended by [184](0184-the-game-controllers-buttons-under-a-gear.md);
  changed by [185](0185-settings-open-right-below-their-gear.md)
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.38.1: web/index.html (`#pointer-side`, `#pointer-settings`), web/controls.js (`unfold()`, `showGear()`)

## Context

The Pointer tab showed every setting at once: a dozen for the pointer, and five more under the picture of the mouse. Once the
pointer is tuned few are touched again, but they stood between the button that turns it on and the mouse that is used all day.
The user asked for them under a settings gear, with a section for the pointer and one for the on-screen controls.

## Decision

- **A gear beside Enable pointer opens and shuts the settings,** below it, on the tab. They are shut to begin with, and then as
  they were left in this browser.
- **Two sections.** Pointer: Sync, Moves by, and how it moves. On-screen controls: Guard, Idle, Focus, Hand and Dwell.
- **What is used every day stays in view:** Device, Enable pointer (or Tune, before the first use), Center for the joystick, the
  mouse and its keys.
- **A role that only reads the tab can open them,** to see how the Cato is set.

## Alternatives considered

- **A dialog:** it would cover the mouse and the pointer's own button, which are what one tries a setting with.
- **A gear for each section:** two small targets, for settings that are seldom changed.
- **Device under the gear too:** it also chooses where the mouse's buttons act, so it is for every day.

## Consequences

- A setting is one press further away. The guide says so wherever it names one.
- Where the tab is one column, opening the settings moves the mouse down. Beside them, it stays where it is.
