# 172. A wide tab shows its parts in columns

- **Status:** Accepted; changes the width in [133](0133-a-tabs-content-is-a-centered-block.md);
  changed by [185](0185-settings-open-right-below-their-gear.md)
- **Date:** 2026-12-31
- **Part:** MyCato
- **Source:** web app 0.41.1: web/index.html (`.parts`), web/taborder.js

## Context

Every tab was at most 800 pixels wide ([133](0133-a-tabs-content-is-a-centered-block.md)),
so that the end of a row is not far from its start. On a computer more than half
of the window stayed empty, while the TV, Roles and Cato settings tabs had to be
scrolled. The user asked for all tabs to use a wide screen well, with several
columns wherever they fit.

## Decision

- **A tab is at most 1600 pixels wide,** centered as before. It is the columns
  that stay narrow, 600 pixels at most, not the tab.
- **Each tab's content is in parts** (`.part` in `.parts`), up to three. They
  are one under the other below 880 pixels, in two columns from there, and in
  three from 1360 where there are three. The third is under the first until then.
- **Lists fill the width:** Gestures, Movement and Cato settings take as many
  columns as fit.
- **What a gear opens is in a column of its own** on Pointer, Tapper and
  Profiles, and its room is kept. What is beside it doesn't move as it opens
  or closes. The Pointer tab's Tune button, below all of it, still does.
- **TV:** the remote stands beside the TVs, on its side or upright by the
  window's height ([171](0171-the-tv-remote-on-its-side.md)).
- **Roles:** from 1360 pixels the tabs are in two columns, read down one and
  then the other. A row is dragged into either.
- The order in the page is that of a narrow tab. The game controller's picture
  is the one exception: first there, and beside the settings in a wide tab.

## Alternatives considered

- **Wider rows, no columns.** Rejected in 133, for the same reason as now.
- **CSS columns for every tab.** Parts would jump from one column to another as
  a message or an explanation makes one longer.
- **Columns that go by the window.** The Catos' tabs, the console and Help take
  their part of it: it goes by the tab's own width, as in 133.

## Consequences

- A new part of a tab goes into one of its `.part`s, and must work from 278 to
  600 pixels.
- Making the window wider or narrower, or opening the console, can move things.
- The (i) of a tab is further from its content on a very wide screen.
- iOS 15 has no container queries: MyCato's app there has one column, as before.
