# 98. On General, a message shows just under what it is about

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web/index.html, web/controls.js (web 0.31.2)

## Context

General's messages showed where there was room: one line for both people's
names, the blink pattern's under its long explanation, and the buttons' and
the crash log's at the foot of the tab, out of sight.

## Decision

- Each name, the blink pattern, the row of buttons and the crash log has a
  message line of its own, directly under it, and in line with the field.
- An empty one takes no room. It stays in the page, so that a screen reader
  announces what comes.
- Messages are about the Cato shown: they go when another one is shown, and an
  answer that comes late from the earlier one is not shown.

## Consequences

- What is below moves down one line while a message shows.
