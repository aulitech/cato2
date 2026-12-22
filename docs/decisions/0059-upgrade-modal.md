# 59. Upgrade in a modal dialog, not closed while an upgrade runs

- **Status:** Accepted
- **Date:** 2026-12-22
- **Part:** MyCato
- **Source:** web app 0.24.15

## Context

Upgrade opened inline under its button on the General tab, with the rest of
MyCato usable around it: another tab, another Cato's tab (58), or the
console could be used while firmware was being sent. The user asked for the
upgrade process to be modal.

## Decision

- Upgrade is a modal dialog (`#upgrade-dialog`), named for the Cato shown
  ("Upgrade Cato_F9A4"), as the top row no longer names it. The General
  tab's **Upgrade** button opens it; it opens by itself, as the section did,
  when an upgrade begins (a helper may start one) or when a Cato in update
  mode or plugged in over USB is found.
- It closes with **Close**, the × (44 px) or Escape, but not by a click
  outside it, so that a head mouse's stray click doesn't close it.
- While an upgrade runs (`state.busy`) its close buttons are off, Escape is
  refused, and should the browser close it all the same (it may, after a
  second Escape), it opens again at once.
- Its contents are as before; being outside the General card, the card's
  own enabling (controls.js) no longer touches them, as `data-own-state` had
  ensured.

## Consequences

- Nothing else in MyCato can be used while an upgrade runs, nor while the
  dialog is open; dialogs it opens (a question, release notes, the drive
  picker) open over it.
- The helper bar is behind it while it is open: close it to use the bar.
