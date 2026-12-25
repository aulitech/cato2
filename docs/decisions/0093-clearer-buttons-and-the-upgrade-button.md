# 93. Clearer buttons; Upgrade shows whether there is one

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web/index.html, web/app.js (web 0.31.2)

## Context

Buttons had the background of the card they are on and a faint edge, so
they were easy to miss. On General, Restart, Upgrade and Reset to factory
defaults took a line each, and Upgrade had its state in words beside it.

## Decision

- Every plain button has a background of its own and an edge with a contrast
  of 3:1 to the card (WCAG 1.4.11), in both themes, and lightens or darkens
  under the pointer. Buttons with a look of their own (tabs, icons, the
  remote's keys) keep it.
- On General the three buttons stand side by side, and wrap when they do not
  fit.
- **Upgrade**'s word is dim when the Cato has nothing to install, its edge and
  background as the other buttons'; it has the
  General tab's dot when an upgrade is on offer. Dim is not disabled: it
  still opens, to choose another version.
- The words for those two are kept for screen readers and as the button's
  tip. The less usual states (a build chosen, a Cato in update mode) still
  show beside it.

## Consequences

- Reset to factory defaults is nearer the others. It stays red and asks
  before it does anything.
