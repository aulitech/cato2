# 160. Every gesture and movement starts off

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** Firmware, MyCato
- **Source:** firmware 0.30.1: src/gesture.c (`ALL_OFF`, `peer_from_on()`); web app 0.39.2: web/gestures.js (`parseActs()`, `actsFor()`)

## Context

A gesture can be switched on and off for each device, and until firmware 0.30.0 it was on from the start, with no action. Its
window therefore opened with **Disable Nod** and the light on, for a gesture that did nothing, and an action worked from the
moment it was chosen. Taps have always started off. The user asked that every action start off.

## Decision

- **Every gesture and movement starts off, for every device.** An action can be chosen first, or the gesture enabled first; it
  acts once both are done.
- **The Cato decides this, not MyCato,** so that every browser, helper and shell sees the same.
- **What is in use stays on.** On a Cato upgraded from 0.30.0 or before, a gesture that has an action stays as it was, with all
  its ways. One without an action becomes off. The saved record's `used` tells old from new: 1 until 0.30.0, 2 since.
- **`gesture acts` leaves out what is off with no action,** as each starts, and lists what is on without one.
- **While a gesture is off its window says so,** below the actions, and names the button to press.

## Alternatives considered

- **Switching everything off at the upgrade:** gestures people rely on would stop without a word.
- **MyCato sending "off" before the first action:** another MyCato, or the shell, would still start with it on.
- **Judging each way by itself at the upgrade:** with only a flick to the left set, the others would be off while the button
  says that Flick is on, and an action chosen for one of them would do nothing.

## Consequences

- One more press for each new gesture.
- On firmware 0.30.0 or before, Enable shows no change until an action is chosen, which then acts at once.
