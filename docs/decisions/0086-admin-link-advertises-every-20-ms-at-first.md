# 86. The Admin Link advertises every 20 ms at first, and after a button press

- **Status:** Accepted
- **Date:** 2026-12-23
- **Part:** firmware
- **Source:** src/control.c, src/button.c (firmware 0.22.1)

## Context

Connecting MyCato to a Cato took 7 to 22 s. Timing each step (decision 85)
and the same connection made with CoreBluetooth, without Chrome, showed
where: after the Mac had heard the Cato, catching one of its advertisements
to connect took 2 to 7 s (middle 3.8 s), up to 26 s while the Mac was busy
with other Catos' links (middle 7.5 s). The session after that takes about
1 s, and finding the services 1.1 to 2.2 s whether one or all are read. The
Cato was advertising every 100 to 150 ms, its fast rate. A Mac listens for a
connection in short bursts; more advertisements give each burst more chances.

## Decision

- The Admin Link advertises every 20 ms (20 to 25 ms) for the first 30 s
  of its fast period: after start-up and after each connection object is
  freed (MyCato disconnecting, among others). Then fast as before, every 100
  to 150 ms, until 2 minutes, then every 211.25 ms.
- A press of button 1 while no MyCato is connected starts the 30 s again:
  someone at the Cato may be about to connect.
- The three rates are scheduled through one function that cancels the
  others, under a lock, so only one is ever pending.

## Consequences

- Measured on CB2E with the other Catos disconnected: connecting took 0.8
  to 4.1 s, middle 1.0 s (was 3.8 s), and the Cato was heard within 0.1 s.
- About 0.5 mA more for those 30 s, estimated, not measured.
- With F9A4 connected to MyCato as well: 14 connections during the 20 ms
  period took 0.6 to 4.9 s, middle about 1.5 s (was 7.5 s with three
  Catos connected, at 100 to 150 ms).
- A Cato idle for over 2 minutes, at 211.25 ms, still took 8.9 and 14.0 s:
  the case at page load, or for a Cato that was away. A press of its button
  is the shortcut; a faster idle rate would cost battery all the time and
  is left for a decision of its own.
- The services the Admin Link shows were not cut down: reading only its own
  service saved nothing.
