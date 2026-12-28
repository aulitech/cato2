# 142. The double tap gesture is gone: Tapper alone counts taps

- **Status:** Accepted; changes [43](0043-gestures-act-like-taps.md)
- **Date:** 2026-12-28
- **Part:** Firmware, MyCato
- **Source:** firmware 0.28.1: src/gesture.c, src/imu.c, src/pad.c; web app 0.36.8: web/gestures.js

## Context

A double tap could be told in two ways. Tapper counts one to four taps itself, from the motion chip's single ones. The chip's
own double tap was one of the gestures, with a time of its own to set. With both on, two taps did two things. The user asked
for the gesture to go.

## Decision

- **It is gone everywhere:** its box, its action, its setting (`doubletap`), and as a choice for a game controller's button.
  Two taps are set on the Tapper tab.
- **The firmware no longer turns on the chip's tap detection for gestures.** It is on for Tapper only, and always for single
  taps.
- **One tap is counted once.** The chip goes on telling of a tap for the 10 ms of stillness after it, and the firmware read
  that every millisecond and counted each: one push of the chip's self-test came out as nine taps. Reports within 50 ms of the
  last are now the same tap, sooner than any two by hand. Firmware 0.28.0 reads and counts in the same way. A fall
  has the same guard.
- **Its place in the saved settings stays, empty.** Gestures, their values and a game controller's buttons are saved by their
  place, so the others keep theirs, and an earlier backup can still be restored.
- **An action it had is dropped as the settings are read.** A game controller button that it pressed has nothing to press it.
  The rest of a device's gestures and buttons stays.
- **With older firmware MyCato shows it nowhere** but on the Cato settings tab, by the firmware's name for it, if it still has
  an action.

## Alternatives considered

- **Moving its action to Tapper's two taps.** Tapper waits for a third and fourth tap, and is on or off for a device as a
  whole. Turning it on by itself could make taps do more than was asked for.
- **Closing the gap in the numbering.** Every saved setting, and every backup, would have to be converted, and one missed would
  give an action to the wrong gesture.

## Consequences

- Opening the Gestures tab no longer changes how the chip finds taps.
- A Cato that had an action for it needs that set again on the Tapper tab.
