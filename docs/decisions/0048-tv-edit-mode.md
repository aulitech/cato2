# 48. One Edit button per TV row, with a mode to choose, move and change

- **Status:** Accepted; the bar, Done and Cancel changed by [49](0049-tv-edit-icons.md); one row only (apps) since [52](0052-tv-apps-grid-only.md)
- **Date:** 2026-12-21
- **Part:** MyCato
- **Source:** web app 0.24.5

## Context

Every app button and shortcut on the TV tab had its own Edit button beside
it ([46](0046-tv-app-buttons.md)). Nine apps meant nine Edit buttons: a busy
row, and a small target next to each big one for a head mouse to miss. There
was also no way to change the order of the buttons.

## Decision

- The Apps row and the Shortcuts row each have one **Edit** button, beside
  their Add button.
- Edit puts that row in edit mode. Pressing a button there chooses it (an
  outline) instead of running it. A bar under the row says which one is
  chosen and where, with **◀ Move** and **Move ▶** (one place at a time),
  **Edit…** (the editor, which also deletes), **Cancel** and **Done**.
- Moves are saved as they are made. **Done** keeps them; **Cancel** puts back
  the order the row had when Edit was pressed. Changes made in the editor are
  kept either way. Buttons added meanwhile go last on Cancel.
- Only one row is in edit mode at a time, and nothing runs while it is.

## Consequences

- Fewer, bigger targets, and the order of apps and shortcuts can be set.
- Changing a button takes two presses more than before (Edit, choose).
