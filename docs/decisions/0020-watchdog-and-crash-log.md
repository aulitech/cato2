# 20. A watchdog, and one crash log

- **Status:** Accepted
- **Date:** 2026-12-06
- **Part:** firmware
- **Source:** commits 9f1c9d9, cfa7ae6 (PR #40)

## Context

A Cato that hangs is useless to someone who cannot reach its reset button.

## Decision

- A fatal error records itself and restarts, rather than halting.
- A hardware watchdog restarts the Cato 4 s after it was last fed. It is fed
  only while the system work queue has run within 8 s and the
  lowest-priority thread within 60 s.
- The latest crash or watchdog reset is kept (`crash`), cleared before a
  new one is written. MyCato shows it in Developer mode.

## Consequences

- A hang costs a few seconds and a reconnect, and leaves a trace for a
  report.
