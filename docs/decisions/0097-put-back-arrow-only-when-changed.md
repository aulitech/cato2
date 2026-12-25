# 97. A name's put-back arrow shows only once the name is changed

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web/namefield.js (web 0.31.2)
- **Changes:** [35](0035-upgrade-and-names-on-the-general-tab.md)

## Context

The arrow beside each name on General was always there, grey when there was
nothing to put back. It also kept the name to put back when another Cato was
chosen with General showing: pressed then, it gave one Cato the other's name.

## Decision

- The arrow shows only when the field differs from what it was when General
  was opened: from the first letter typed, not only once saved.
- Its room is kept, so nothing moves as it comes and goes.
- What it puts back belongs to one Cato, and is forgotten when another is
  shown. A name on its way to one Cato is not sent to another.

## Consequences

- After a switch to another Cato and back, the first Cato's change can no
  longer be put back.
