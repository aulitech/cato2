# 42. Say mouse; keyboard only while a TV pairs

- **Status:** Accepted
- **Date:** 2026-12-20
- **Part:** firmware
- **Source:** firmware 0.18.4

## Context

The Cato said it was a keyboard (appearance 961), the kind every TV's
pairing menu lists. It asks every host for an 11.25 ms connection interval;
a Mac refuses and keeps its own, 15 ms for a keyboard. A test build that
said mouse (962) was given 7.5 ms by a Mac, with the same latency (44):
pointer movement and sensor reports go out twice as often.

## Decision

- The Cato says mouse: in its advertising and in its GAP Appearance.
- While pairing is open for a TV (`tv pair`), it says keyboard instead, in
  the advertising packet, the scan response and the GAP Appearance, and
  goes back to mouse once pairing closes.
- The appearance changes at run time
  (`CONFIG_BT_DEVICE_APPEARANCE_DYNAMIC`), and is set only when it changes,
  as Bluetooth's settings store it. Hosts cannot write it.
- The HID report map is unchanged: hosts still get a keyboard, consumer
  control and sensors as well as the mouse.

## Consequences

- A Mac moves the pointer and takes reports at 7.5 ms instead of 15 ms.
- A device paired before may keep its record of a keyboard until it pairs
  again.
- Measured on a Mac only. Whether iPad, Windows, Android or a TV treat a
  mouse differently (an on-screen keyboard shown, or an interval given)
  is still to be seen.
