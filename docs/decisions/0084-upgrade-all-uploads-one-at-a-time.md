# 84. Upgrade all uploads to one Cato at a time

- **Status:** Accepted; a Cato back from its restart is connected to and checked between uploads since [90](0090-links-not-let-go-mid-lookup.md); those on USB go beside the uploads since [101](0101-upgrade-all-over-usb.md)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web/upgradeall.js, web/index.html (web 0.29.3)
- **Changes:** [82](0082-upgrade-all-connected-catos-at-once.md)

## Context

All connected Catos (decision 82) uploaded to every Cato at the same time.
On a Mac with four Catos (eight connections: each Cato's own and its Admin
Link), all four uploads stopped between 1% and 3%, each with "No response
from the Cato"; the Catos had received only the first few requests, and
their links were ended from the Mac's side. The same upload to one Cato
works. The computer has one radio, so uploads side by side are no faster in
all; what parallel runs save is each Cato's restart and install, about 40 s.

## Decision

- The uploads take turns, in the order listed (the Cato shown first). Each
  Cato restarts, installs and is checked while the next one receives the
  firmware.
- A Cato waiting for its turn says so on its line.
- When a Cato's link closes during its upload, the requests in flight fail
  at once ("The link closed"), not after the 10 s time-out.
- An upload whose link dropped is tried once more when the Cato is back
  (within 60 s), from where the Cato says it got to. The log says it was
  tried again.
- The button says **Upgrade all N Catos**, not "at once".

## Consequences

- N Catos take about N uploads plus one restart, instead of N whole
  upgrades by hand.
- A Cato that does not come back within 60 s after its link drops fails on
  its own line; the next one's turn starts.
