# 103. MyCato sets the Cato's clock

- **Status:** Accepted
- **Date:** 2026-12-26
- **Part:** Firmware and MyCato
- **Source:** src/clock.c, src/crash.c (firmware 0.24.1), web/app.js (web 0.32.2)

## Context

The Cato did not know the date or time, so a crash log said only how long the
Cato had been running. It has no clock that runs without power. Bluetooth has
a service for reading a device's time (the Current Time Service), and the Cato
could ask each device it is paired with. Asked over their encrypted, paired
connections, a MacBook Pro and a Samsung TV had no such service. iPhones and
iPads are said to have it; none was tried.

## Decision

- MyCato tells each Cato the time once on each connection (`clock set`), also
  those not shown; again after 12 hours, when the computer's time zone
  changes, and when an upgrade ends. The Cato counts on from there.
- It is kept in UTC, with the time zone beside it, and forgotten at a restart.
- The crash log has the time of the crash, in UTC. MyCato shows it in the
  computer's own time.
- The GitHub issue made of a crash ([45](0045-crash-logs-filed-as-issues.md))
  does not have it: the issue is public, and the same crash must read the same
  each time to find its issue.
- A helper's page never sets it: the time is that of the Cato's user.

## Alternatives considered

- The Current Time Service alone: neither device tried has it. It could be
  added beside this, for a Cato used with an iPhone and no MyCato.
- Keeping the time over a restart, in memory that survives one: how long the
  restart took is not known, and MyCato is usually back within seconds.

## Consequences

- A Cato that has not met MyCato since it started has no time. A crash then is
  logged without one, as before.
- The time is right to a second or so when set, and drifts by a few seconds a
  day at most. It is as right as the clock of the computer MyCato is on.
- A crash log kept by earlier firmware is still shown, with no time.
