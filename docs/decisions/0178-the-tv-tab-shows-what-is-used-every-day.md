# 178. The TV tab shows what is used every day

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/index.html (the TV card), web/tv.js (`rowFor()`)

## Context

The TV tab showed two boxes for sending any key by its name or number, and below them where to find the Bluetooth menu of the
chosen TV. Few people need the boxes, and the instructions matter only while a TV is being paired. The user asked for the
boxes to show in Developer mode only, and for the instructions behind an (i) to the left of the pairing button. The cross at
each TV was to be a bin.

## Decision

- **Consumer control and Key show with Developer mode only,** as the other technical controls do
  ([decision 67](0067-technical-tabs-in-developer-mode.md)).
- **An (i) before "Pair a TV…" shows and hides the instructions,** right below the button. It starts shut, and stays as it was
  left.
- **While pairing is open the tab still says where to look,** as before: then it is needed.
- **A red bin takes a TV off the list,** the same one as at a backup. It still asks first, and the question says that the TV stays
  paired.
- **On the widest screens the tab has two columns without the boxes,** and three with them.

## Alternatives considered

- **Removing the boxes:** they are how a code is tried on a TV that the remote does not suit.
- **The instructions in the tab's own (i):** that explains the whole tab, and is further from the button.

## Consequences

- Whoever used the boxes has to turn on Developer mode.
- App buttons can still have any of these keys among their steps, without Developer mode.
