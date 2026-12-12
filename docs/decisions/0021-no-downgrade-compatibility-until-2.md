# 21. Stored settings: no downgrades until 2.0.0

- **Status:** Accepted
- **Date:** 2026-12-06
- **Part:** firmware
- **Source:** decided when the pointer dead zone moved to tenths of a degree
  (commit f3593b3); CONTRIBUTING.md

## Context

Keeping every stored format readable by older firmware (after a downgrade
through Other versions) would freeze settings layouts early.

## Decision

- Until firmware 2.0.0, stored formats may change freely (grow structs,
  change units) without older firmware being able to read them.
- Settings are always carried forward on upgrade from released versions,
  converting old units on load, because Catos in the field upgrade.

## Consequences

- A Cato downgraded to older firmware may lose or misread some settings; a
  factory reset clears that.
