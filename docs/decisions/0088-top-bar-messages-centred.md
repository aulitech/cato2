# 88. The top bar's messages are centred in it

- **Status:** Accepted; when they get a row changed by [89](0089-message-row-only-when-crowded.md)
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web/index.html (web 0.30.1)
- **Changes:** [78](0078-reconnect-countdown-in-top-bar.md), [80](0080-warn-when-mycato-is-open-twice.md)

## Context

The top bar's messages (Reconnecting, and MyCato open twice: decisions 78
and 80) sat beside the Cato's name, and with several Catos, whose names are
in the tabs, straight after the MyCato logo: easy to miss at the left edge.

## Decision

- The messages have a place of their own in the top bar, centred both ways:
  across the whole bar, not only the free space, and in its height. Two at
  once stack, each centred.
- They take at most 40% of the bar's width, so they stay clear of the name
  on the left and the buttons on the right.
- In a window narrower than 1000 px, where they might reach the buttons, they
  are a centred row of their own under the rest of the bar. With no message,
  that row is not there.

## Consequences

- The messages are where the eye goes first.
- In a narrow window the bar grows by a row while a message shows.
