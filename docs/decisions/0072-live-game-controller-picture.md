# 72. A live picture of the game controller, from the orientation stream

- **Status:** Accepted; its look changed by [75](0075-game-controller-picture-in-remote-style.md)
- **Date:** 2026-12-22
- **Part:** Firmware and MyCato
- **Source:** firmware 0.20.4, web app 0.25.5

## Context

The user asked for a skeuomorphic controller on the Game controller tab
that tracks the HID reports. Browsers keep web pages away from HID, so MyCato
can't read the reports a computer gets. It needs the Cato to tell it.

## Decision

- **The orientation stream carries it.** Each frame on the Control channel's
  orientation channel gains 7 bytes after the quaternion and 6D position:
  - flags: on for a connected device, a device listens to it, snoozing;
  - the report as `pad_send()` makes it: 16 buttons, then the stick X and Y.

  The stream already runs 50 times a second while MyCato asks. A second
  stream, or polling a shell command, would cost more and lag.
- **What it would send, not only what was sent.** The stick and buttons are
  the values the report is made from, so the picture moves even before a
  device subscribes. The note under it says which.
- **Short presses aren't missed.** A Tapper or gesture press can be shorter
  than a frame. Buttons pressed since the last frame count as down in it,
  and MyCato keeps a press lit for at least 150 ms.
- **One device shown.** It's the device the sensor thread last found with
  the game controller on (normally the only one).
- **MyCato** draws a controller in SVG: the stick's cap moves with the stick,
  and each button lights when down, numbered as the Tapper and Gestures tabs
  number them, placed where the usual gamepad layout has them. The second
  stick doesn't move: the Cato has one. The stream runs only while the tab
  shows. Older firmware's shorter frames get an upgrade note.

## Consequences

- People can see the game controller working without a game open, and
  helpers see it too, since they relay the whole frame.
- Older MyCato reads only the first 8 bytes, so the longer frame breaks
  nothing.
- With the game controller on for two devices at once, only one is shown.
