# 156. Several TVs, and one remote for the one chosen

- **Status:** Accepted; adds to [139](0139-each-tv-keeps-its-own-brand.md); its cross replaced by a bin in [178](0178-the-tv-tab-shows-what-is-used-every-day.md)
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.38.2: web/tv.js (`tvs()`, `choose()`, `leaveOut()`, `keepListed()`), web/controls.js (`setTvs()`)

## Context

The user asked for several TVs to be paired. The Cato could do that already: **Pair a TV…** pressed again paired another, and
each kept its brand ([139](0139-each-tv-keeps-its-own-brand.md)). But the TV tab did not show it. Its list had every paired
device, computers too, with nothing to say which were TVs, and only the one chosen counted as a TV elsewhere. A second TV that
was connected was taken for the computer in use on the Connections tab and in the lists of devices.

## Decision

- **The TV tab lists the TVs,** one line each with its name, its brand and whether it is connected, and a radio button. The
  remote is for the one chosen. The buttons stay in sight, so another TV is one press away.
- **A paired device that has a brand is a TV,** and so is the one the Cato has as its TV. Nothing new is kept, the firmware
  stays as it is, and every browser and a helper's page show the same list.
- **A TV with no brand of its own gets the one shown for it** when another is chosen or paired, or it would leave the list.
- **Pair another TV…** adds one, and a list beside it takes a device that is paired already. The cross at a TV says that it is
  not one, after a question: its brand goes, and it stays paired.
- **Every TV is marked as one on the other tabs,** and none is taken for the computer in use.

## Alternatives considered

- **A list of TVs kept by the firmware.** A second record of nearly what the brands say, and a new firmware for it.
- **The menu there was, with the TVs only.** Two presses instead of one, and it hides that there can be several.
- **One remote for all TVs at once.** Most keys would do something else on each, and one TV in another room would go unseen.

## Consequences

- With firmware before 0.28.1, which keeps no brands, the list has the chosen TV only. The others are in the list beside it.
- TVs, computers and phones share the pairings there are ([157](0157-ten-paired-devices-four-at-once.md)).
- A TV given the brand that went for the whole Cato no longer follows that one when it changes.
