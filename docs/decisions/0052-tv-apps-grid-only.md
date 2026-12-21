# 52. The TV tab's apps in a plain grid, with an edit panel; no Shortcuts row

- **Status:** Accepted
- **Date:** 2026-12-21
- **Part:** MyCato
- **Source:** web app 0.24.9

## Context

Under the remote, the TV tab had an Apps row and a Shortcuts row, each with
a heading, a line of explanation, an Edit button and an Add button, and Default
apps for the apps ([46](0046-tv-app-buttons.md), [49](0049-tv-edit-icons.md)).
Shortcuts and app buttons were the same thing (named steps), shown in two
places. The user asked for the apps alone, in a simple centred grid with no
borders and no text, an icon for Edit, and Add and Default apps moved into an
edit panel, and for the shortcuts to go.

## Decision

- Under the remote: only the app tiles, centred and wrapping, with no
  borders, heading or explanation. The group keeps "Apps" as its
  accessible name.
- Under them, a round pencil icon ("Edit apps") starts and ends edit mode.
  In edit mode a panel under it shows the note (which app is chosen, how to
  finish), **Add an app…** and **Default apps**. Presses in the panel don't
  end edit mode.
- No Shortcuts row. Shortcuts saved before this are kept, as app buttons
  after the others, shown by name (or a logo, if chosen). Anything a
  shortcut did, an app button's steps still do.
- **Default apps** now puts back only the default app buttons (their ids
  begin "app<n>") and keeps the apps added, after them. Before, it dropped
  added apps too.

## Consequences

- The remote and its apps take less room and read at a glance.
- Without borders, a tile whose colour is close to the page's (black ones in
  dark mode) has no visible edge.
- The how-to text now lives only in the user guide and the editor.
