# 94. Cancel stands apart in dialogs

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web/index.html (web 0.31.2)

## Context

In MyCato's dialogs Cancel was 8 px from the button that goes ahead. With a
head mouse, or a hand that shakes, one is easily pressed for the other.

## Decision

- In every dialog the button that declines (Cancel, Decline, Not now) is at
  the left edge, and the one that goes ahead at the right edge.
- The buttons of such a row are at least 24 px apart, 20 px where they wrap.
- In a TV shortcut's dialog, Delete stands between the two, apart from both
  Cancel and Save.

## Consequences

- The helper page's buttons change sides: what goes ahead was on the left.
- A dialog with one button (Close, Done) stays as it was.
