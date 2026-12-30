# 158. The Tapper tab is laid out as the Pointer tab

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.39.1: web/index.html (`#tap-layout`), web/controls.js (`drawTapper()`, `tapDevice()`, `tapNumber()`,
  `foldUnder()`)

## Context

The Tapper tab listed every paired device, each with a box to tick and four rows of actions, below two settings for how taps
count. With room for ten paired devices (decision 157) that is up to fifty rows, most of them for devices not in use. The Pointer
tab shows one device at a time, with one large button and the settings under a gear (decision 152). The user asked for the same
structure here.

## Decision

- **One device at a time,** chosen under Device. It starts as the Pointer tab's device, and follows that one until another is
  chosen here. Choosing one here only changes what is shown: nothing is sent to the Cato.
- **Enable taps / Disable taps,** a large button with a light, in place of the box to tick.
- **A gear beside it** opens and shuts the longest wait and the hardness. They are shut to begin with, and then as they were left
  in this browser, apart from the Pointer tab's. A role that only reads the tab can open them.
- **In view:** what one to four taps do for that device, beside the button, or below it where the tab is narrow.
- **A change goes to the device, not to its number.** The Cato numbers its paired devices, and the numbers shift when one is
  forgotten. MyCato looks the device up by its address just before each change, and sends nothing if it is gone.
- **The lists are only made again when something changed.** The tab is read again at every tap, which would shut an open list.

## Alternatives considered

- **All devices, each folded:** still a long list, and unlike the Pointer tab.
- **One choice of device shared by both tabs:** looking at another device's taps would move the Pointer tab, and the mouse on it,
  to that device.
- **The actions under the gear too:** they are what the tab is for.

## Consequences

- Two devices' taps can no longer be compared side by side.
- Each change asks the Cato one more question first.
- A device forgotten between that question and the change can still shift the numbers. The time for it is a fraction of a second.
