# 95. Nothing is said when a change is saved

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web app 0.31.2

## Context

Settings save themselves as they are changed, and each said "Saved." or
"Applied and saved." under its tab: the same words, over and over, about
what is expected.

## Decision

- No message says that a change, or a file, was saved.
- What went wrong is always said, and the control shows what the Cato has.
- Still said, without "Saved": what a change did besides (the pointer turned
  off as the game controller goes on, a tuning that other gestures share,
  the reports turned on for a TV), and what is not kept yet (the IMU's
  settings, until Save).

## Consequences

- A screen reader no longer hears that a change went through, only that one
  did not.
