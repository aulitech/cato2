# 71. A device has the pointer or the game controller, not both

- **Status:** Accepted
- **Date:** 2026-12-22
- **Part:** Firmware and MyCato
- **Source:** firmware 0.20.3, web app 0.25.4
- **Changes:** [69](0069-game-controller.md) (the stick followed the tilt whether or not the pointer was on)

## Context

The user decided that the game controller and the pointer are mutually
exclusive on the same connection. Both go by the head's movement. With both
on, every tilt would move the stick and the pointer at once, which no game
or desktop wants.

## Decision

- **The firmware keeps them apart, for each device**, whatever sends the
  command (MyCato, a helper, the console):
  - `hid enable gamepad` turns that device's pointer off;
  - `hid pointer on` turns its game controller off;
  - each says so in a line of its own;
  - `hid enable all` leaves the game controller out, so it doesn't turn
    the pointer off unasked.
- **The pointer wins at run time.** A device that has both (set under
  firmware 0.20.2, never released) gets no game controller report, stick or
  buttons, while its pointer is on.
- **Other devices are unaffected.** One computer can have the pointer while
  another, or a console, has the game controller.
- **MyCato** says which one went off, with "only one of them can be on",
  and the Game controller tab says so up front.

## Consequences

- Turning one on is enough: nobody has to remember to turn the other off.
- To switch a device from pointer to game controller and back, press the
  other's Enable button.
