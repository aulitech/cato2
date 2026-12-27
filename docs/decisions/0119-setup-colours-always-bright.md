# 119. A key setup's colours are always at full brightness, and nothing starts them over

- **Status:** Accepted; changes [41](0041-a-dimmer-light-while-connected-or-snoozing.md)
- **Date:** 2026-12-27
- **Part:** firmware
- **Source:** firmware 0.26.1: src/blink.c (`blink_code()`, `beneath_changed()`)

## Context

Record 41 dims the light to 25% while a device is connected, and to 10% while the Cato snoozes. It took a
Cato being set up to have nothing else connected. That is seldom so: a second browser, such as a phone's, is
mostly set up while the computer and the TV are connected. The 4 colours to be read off the light
([15](0015-confirming-a-new-browser.md)) were dim then, though MyCato called them bright.

They also started over from the first one whenever something changed what the light would otherwise have
shown: a device connecting or leaving, another MyCato trying to connect, the Admin Link's advertising going from
fast to slow, a snooze beginning or ending. Four colours, cut short and begun again, could look like seven.

## Decision

- A key setup's colours, and the green that follows them, show at full brightness, whatever is connected and
  also while the Cato snoozes.
- All else keeps to record 41's limits. That includes the magenta warning before Button 1's sleep, which is shown the same way.
- Whatever happens while such colours show, they carry on undisturbed. What the light shows otherwise is
  brought up to date once they are done.

## Alternatives considered

- **The sleep warning at full brightness too.** It has only to be noticed, not read, and the Cato may be close to
  the user's eyes.
- **Dimmed, but less.** One more level to choose and explain, for the few minutes in which the light is looked at on purpose.

## Consequences

- While a setup waits, a little over 3 minutes at most, the light is as bright as it gets, also on a Cato that is being
  worn.
- A device that connects meanwhile shows on the light only once the setup is over.
- Catos with older firmware still dim these colours, so MyCato's question no longer calls them bright.
