# 147. The user guide opens where it was left, for a day

- **Status:** Accepted; adds to [130](0130-the-user-guide-a-section-at-a-time.md)
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.38.1: web/guide.js (`placeKept()`, `notePlace()`, `showPlace()`, `initUnfold()`)

## Context

The user guide started afresh each time it was opened: at the Overview in a wide window, with every section folded in a narrow
one. Someone who follows its steps goes back and forth between it and MyCato, and had to find their place each time. The user
asked for it to open at the Overview, then to remember its position, and for that memory to expire after 24 hours.

## Decision

- **The guide opens at the Overview,** in a narrow window too, where that section is then unfolded.
- **After that it opens where it was left:** the section, how far down, and which of its parts were unfolded.
- **The 24 hours go from when it was last read,** not from when it was first opened. Reading it starts them again.
- **What is older is taken out of the browser** the next time MyCato starts.
- **The place is a heading and how far past it.** The text is of another length in another window, so a number of pixels from the
  top would lead somewhere else.
- **A link to a section, from Help or from elsewhere, goes there** all the same, and that is then the place. **Open the user
  guide** in Help is one: it goes to the section about the tab that shows ([148](0148-help-floats-over-the-page.md)).
- **What only a search had opened folds again,** and the search box starts empty.
- **A row unfolded by hand that runs past the end of the view goes to the top of it,** as the user asked, so that as much as
  fits can be read. One that fits does not move, and neither does anything with **Open all**. A second press within half a
  second does nothing: another row may be under the pointer by then.
- Before anyone has agreed to anything, the place is not kept in the browser, only for as long as the page is open.

## Consequences

- Someone who opens the guide again within a day does not see the Overview. In a wide window it is the first in the list beside
  the text; in a narrow one it is above, folded.
- If a heading has been renamed since, the guide opens at the section's start, or at the Overview.
