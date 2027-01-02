# 165. A second press on the TV remote by mistake is none

- **Status:** Accepted; Power changed by [176](0176-power-on-the-tv-remote-asks-first.md), holding by
  [190](0190-tv-remote-repeats-and-ok-by-resting.md)
- **Date:** 2026-12-30
- **Part:** MyCato
- **Source:** MyCato 0.39.6: web/debounce.js, web/tv.js, web/tvshortcuts.js

## Context

A hand that shakes, a switch that bounces or a head mouse that clicks twice presses a button of the remote twice. The TV
then moves two places, or goes on and off again. An app button pressed twice ran twice, or was stopped at once. The user
asked to debounce the TV remote.

## Decision

- **A second press on the same button does nothing within 250 ms** of when the first was let go. That still lets someone press an
  arrow or the volume about three times a second.
- **For power, mute, play/pause and the app buttons it is 600 ms,** as a second press there undoes the first. That is longer than
  a double-click.
- **Another button counts at once,** and so does the same one for another TV. Holding one down is as before.
- **The time is that of the press itself,** so a page that is slow to answer makes no difference.

## Alternatives considered

- **One time for all buttons:** short enough for the volume is too short for power.
- **In the firmware:** taps and gestures have their own pause already, and the Cato can't tell a mistake from a shortcut's steps.
- **A setting:** one more thing to find and understand. It can be added if these times suit someone badly.

## Consequences

- Pressing faster than that on purpose loses presses. Holding the button down repeats on the TV instead.
