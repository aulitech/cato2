# 78. A countdown in the top bar while MyCato reconnects

- **Status:** Accepted; its place changed by [88](0088-top-bar-messages-centred.md)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web app 0.28.3

## Context

While MyCato reconnected to a Cato by itself, only the tab's pulsing
Bluetooth mark said so. The user asked for a short countdown message in the
top bar while it tries.

## Decision

- Beside MyCato's name in the top bar, in the warning colour:
  "Reconnecting…" while MyCato listens for the Cato, and "Reconnecting in
  2s", counting down, while it waits before the next look. It waits only
  after a look that ended at once; otherwise it listens all the time
  (decision 79).
- It shows only while MyCato reconnects by itself (the connection dropped, or
  after a reload). It goes at once when the Cato is back or reconnecting is
  stopped, and is not shown while an upgrade waits for the Cato to restart,
  as the upgrade's dialog says what is happening.
- Screen readers don't hear it count: it is hidden from them, and the
  status they hear stays "Trying to reconnect", said once.

## Consequences

- It updates four times a second while it shows, and not at all otherwise.
