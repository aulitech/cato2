# 176. Power on the TV remote is in the corner, and asks first

- **Status:** Accepted
- **Date:** 2026-12-31
- **Part:** MyCato
- **Source:** MyCato 0.42.1: web/tv.js (`askPower()`), web/dialog.js (`settle`), web/index.html

## Context

Power sat beside Input, 10 px away. Pressed by mistake, it turns the TV off, and a TV that is off can't be turned back on from
MyCato. Whoever can't reach the TV or its own remote is then without a TV until somebody comes. The user asked for the button
as far up and left as possible, and for a question that warns of this.

## Decision

- **Power is by itself in the remote's top left corner,** upright and on its side, as far out as the rounded corner lets it be.
  The other keys are at least 10 px away, and further where there is room.
- **It asks "Turn off" and the TV's name,** and says that the TV can't be turned back on from here. Cancel has the focus, so
  Enter does not turn the TV off.
- **Nothing is sent before the answer.** Then it is one short press. Power can no longer be held down.
- **For 600 ms the question takes no press,** so a second press by mistake does not answer it.
- **The question goes away by itself** if the TV or the Cato disconnects, or the remote is for another TV. What is confirmed is
  sent only to the TV that was asked about.

## Alternatives considered

- **Holding Power down to confirm:** hard for a head mouse, and it does not say what cannot be undone.
- **Asking only once, or a setting to switch the question off:** the mistake costs as much the tenth time.
- **Asking for app buttons with Power among their steps too:** those steps were put there on purpose, so they run unasked.

## Consequences

- Turning the TV off takes two presses.
- [Decision 74](0074-tv-remote-drawn-as-a-remote.md) still holds: Power is round and red. Its place in
  [decision 171](0171-the-tv-remote-on-its-side.md), and its 600 ms in
  [decision 165](0165-a-second-press-on-the-tv-remote-by-mistake-is-none.md), are replaced by this.
