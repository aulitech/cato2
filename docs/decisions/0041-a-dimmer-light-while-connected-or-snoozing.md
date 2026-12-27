# 41. A dimmer light while connected or snoozing

- **Status:** Accepted; changed by [119](0119-setup-colours-always-bright.md)
- **Date:** 2026-12-20
- **Part:** firmware, MyCato
- **Source:** firmware 0.18.3, web app 0.23.4

## Context

The light shows the Cato's colours at half brightness for as long as it
advertises, which it does with devices connected too, and the other signals
at full brightness. A Cato in use is worn or sits near the user's face
for hours, and a snoozing one is meant to be left alone.

## Decision

- While a computer, phone or TV is connected, its link encrypted, nothing
  shows brighter than 25%. MyCato's Admin Link does not count, nor a device
  whose old pairing is refused, so its tries do not flicker the light.
- While the Cato snoozes, nothing shows brighter than 10%.
- The four blue blinks (four devices connected) are scaled to that, so
  they still rise.
- The light reads the snooze's state itself, and counts encrypted links on
  each connection change, rather than being told a state: changes in any
  order leave it right.
- MyCato's legend has a row for the dim light, and the guide says so.

## Consequences

- The colours are harder to see across a room while a device is connected,
  and far harder while snoozing. Unconnected, as when pairing or finding the
  Cato in MyCato, the light is as bright as before.
- MCUboot's yellow pulse while installing is MCUboot's own and stays as it
  is; a restart ends a snooze anyway.
