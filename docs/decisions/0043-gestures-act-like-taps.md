# 43. Gestures carry out the same actions as taps

- **Status:** Accepted; changed by [140](0140-icons-follow-a-gestures-name.md) (**Does…** and **Tune…** are icons),
  [141](0141-movements-have-a-tab-of-their-own.md) (movements have their own tab),
  [142](0142-tapper-alone-counts-taps.md) (no double tap) and [160](0160-every-gesture-starts-off.md) (each starts off)
- **Date:** 2026-12-20
- **Part:** firmware, MyCato
- **Source:** firmware 0.19.1, web app 0.24.1

## Context

The Cato recognised 14 gestures, but only to try them out on the Gestures
tab: nothing acted on them. Tapper already gives each paired device an
action for one to four taps.

## Decision

- All 14 gestures can act, each split by its way where it has one: 26
  triggers (flick-left, circle-clockwise...). Double tap, free fall, tilt,
  significant motion, steps, nod, double nod and shake have no way.
- Each paired device has its own action for each trigger, the same kinds
  as Tapper's, and each action is switched on or off on its own, keeping
  it while off: turning off one gesture leaves the others working. A gesture carries out every
  connected device's action at once, through Tapper's thread, so actions
  behave as they do for taps.
- Detection runs only while needed: the motion stream while a connected
  device has a head gesture set, the chip's gestures while one has a chip
  gesture set, besides watching on the Gestures tab.
- While a hold or the wheel is under way, gestures set nothing off.
- An action is on once set. MyCato's switch for a gesture covers all its
  ways; the shell can switch one way ("gesture off 2 flick-left").
- MyCato sets them on the Gestures tab: **Does…** in each box opens the
  choice for each paired device, a switch beside its name and Tapper's
  controls under it; each box says what
  its gesture does.

## Consequences

- Hands-free commands without tapping the Cato.
- Pointing can look like a gesture (look and hold, flicks), so some choices
  will set off actions by accident; the guide says so, and Tune… helps.
- A head gesture set keeps the sensors running while that device is
  connected, as the pointer does.
- Tapper's settings, the gesture tuning and Calibrate's steps were never
  loaded at start-up (the subtrees were left out of `own_subtrees`); they are
  now, with the gesture actions.
