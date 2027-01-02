# 171. The TV remote lies on its side where the upright one does not fit

- **Status:** Accepted; Power changed by [176](0176-power-on-the-tv-remote-asks-first.md), the order by
  [193](0193-search-to-guide-above-the-arrows.md)
- **Date:** 2026-12-31
- **Part:** MyCato
- **Source:** web app 0.41.1

## Context

The TV tab's remote ([74](0074-tv-remote-drawn-as-a-remote.md)) is drawn
upright: 316 px wide and, with nine app buttons, about 900 px tall. On most
computers, and on a tablet or phone held sideways, it needs scrolling between
the arrows and the apps while there is empty room on both sides. The user asked
for a horizontal version for screens where that fits better.

## Decision

- The same remote on its side, 680 px wide at most and about half as tall:
  the ring in the middle, Power to Menu on its left, volume and channels on its
  right. In the row below, Search to Guide in the middle of the left half and the
  playing keys in the middle of the right one, at the user's request. Then the apps.
- It is shown when the window is at most 1000 px tall and the tab at least
  630 px wide. Otherwise the remote stands upright. There is no setting.
- It is the same buttons laid out by styles alone, not a second remote: holding
  a key, the brands' button lists, the app buttons' steps and their editing are
  one piece of code. A key held while the window changes stays held.
- The keys keep their sizes, and the Tab key and screen readers go through them in
  the upright remote's order: there the playing keys come before Search to Guide.
- The pencil sits beside the apps, at the top right. It stays there when the
  apps become more or are being edited.

## Alternatives considered

- **A button to turn it.** One more thing to press, and to remember for each
  screen. It can be added if someone wants the other form.
- **Going by the screen's orientation.** A tall computer window is often wider
  than it is high and still has room for the upright remote.
- **Smaller keys upright.** They would be harder to hit with a head mouse.

## Consequences

- Making the window lower or wider can move the keys. Nothing else does.
- On a small phone held sideways the remote is still taller than the screen.
- The user guide's picture shows the upright one. The text tells of the other.
