# 133. A tab's content is a centered block, laid out by its own width

- **Status:** Accepted; adds to [66](0066-readable-line-length.md) and [77](0077-long-explanations-behind-info.md); its width changed by [172](0172-a-wide-tab-in-columns.md)
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.6: web/index.html (`#panels`), web/infotips.js

## Context

The user asked for a review of every tab, and for one responsive, centered container for all of their content. In a wide
window that content stood at the left, each kind of it with a width of its own, beside a half that was empty.

What the layout did in a narrow window went by the window's width. But the Catos' tabs and the console take their part of
that. With the console open, a window of 1000 pixels leaves a tab 278, and the Roles tab's names were then hidden under
its lists.

The review also found the explanations of eight whole tabs out of reach. Their (i) had been put in the tab's own heading
([77](0077-long-explanations-behind-info.md)), which the tabs hide.

## Decision

- **One container holds the content of every tab** (`#panels`). It is centered, at most 800 pixels wide, and below that as
  wide as there is room for. The welcome message is centered too.
- **The row of tabs lines up with it.** A row that is longer, as in Developer mode, is centered over it.
- **What is in it is laid out by the container's width,** with `@container tab` in index.html. The window's width no longer
  matters.
- **It keeps its place from tab to tab.** Where scroll bars take room, that room is kept on tabs that do not scroll.
- **The (i) for a whole tab is in the tab's top right corner,** at the same place on each, and its text shows right under it.
- **Small buttons are at least 28 pixels high,** as an (i) is. They were 23 to 26: hard to hit with a head mouse.

## Alternatives considered

- **Centered, but as wide as the window.** A row's end is then far from its start. A long way to go with a head mouse,
  and easy to end up on the wrong row.
- **As narrow as the text** ([66](0066-readable-line-length.md)). The lists, the game controller and two columns of
  settings need more.
- **Centered in the window, whatever is beside it.** The console would lie over it, or push it out of the middle all the
  same.

## Consequences

- With the console at the side, the middle is that of the part it leaves. The container moves when the console opens.
- A new part of a tab goes by `@container tab`, not `@media`, and must work from 278 pixels up.
- iOS 15 has no container queries. MyCato's app there shows some rows as a wide window has them. They all still fit.
