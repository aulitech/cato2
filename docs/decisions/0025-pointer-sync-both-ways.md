# 25. Synced pointer settings change both ways

- **Status:** Accepted
- **Date:** 2026-12-09
- **Part:** firmware, MyCato
- **Source:** commit cced1e6 (PR #68)

## Context

A user who moves between a laptop and a tablet wants the same pointer feel
on both. At first one device followed another, and changing the follower
broke the link.

## Decision

- Devices synced with `hid pointer sync <bond>` form a group: a change on any
  of them changes them all (all but on and off).
- Leaving a group, or removing a bond, takes one device out; the rest stay
  synced. Choosing a new device leaves the old group first, so no circle
  can form.
- MyCato's Pointer tab names, in amber, the devices a change also changes.

## Consequences

- Simpler to explain than following, and no change is ever lost.
