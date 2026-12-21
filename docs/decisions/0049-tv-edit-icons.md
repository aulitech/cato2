# 49. Icons around the chosen button; a press elsewhere finishes

- **Status:** Accepted; extended by [50](0050-tv-logo-choice-and-duplicate.md); the Edit button and the rows changed by [52](0052-tv-apps-grid-only.md)
- **Date:** 2026-12-21
- **Part:** MyCato
- **Source:** web app 0.24.6

## Context

Edit mode on the TV tab ([48](0048-tv-edit-mode.md)) put a bar under the row
with ◀ Move, Move ▶, Edit…, Cancel and Done. The bar was away from the button
being changed, so a head mouse went back and forth between them, and Done
and Cancel were two more targets to finish.

## Decision

- The chosen button is surrounded by round icon buttons, 44 px: an arrow on
  each side to move it left or right, a pencil above to open its editor, and
  a bin below to delete it. Delete asks first.
- Moves are kept as they are made. There is no Done or Cancel: a press
  anywhere outside the row (but not in an open dialog), the row's Edit
  button again, or Escape ends edit mode.
- After a move, the arrow pressed keeps the focus, so it can be pressed again.
- A one-line note under the row says which button is chosen and where, and
  how to finish.

## Consequences

- Everything for the chosen button is next to it.
- A move can't be undone in one press: move it back.
- A press elsewhere both ends edit mode and does whatever it presses.
