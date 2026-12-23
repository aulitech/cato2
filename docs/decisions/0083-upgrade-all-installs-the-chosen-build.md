# 83. Upgrade all installs the build chosen in Other versions

- **Status:** Accepted
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web/upgradeall.js, web/app.js (web 0.29.2)
- **Changes:** [82](0082-upgrade-all-connected-catos-at-once.md)

## Context

All connected Catos (decision 82) always installed the latest firmware, and
only on Catos running an older version of the same build. After choosing an
older build, or another build, in Other versions, it offered nothing: every
Cato was "up to date". Upgrade over Bluetooth installs the chosen build on
the Cato shown, so the two disagreed.

## Decision

- All connected Catos installs what Upgrade installs: the latest firmware,
  or the build chosen in Other versions.
- With the latest firmware, nothing changes: a Cato gets it if it runs an
  older version of the same build.
- With a chosen build, every connected Cato gets it unless it already runs
  that very image (the hash of its running image, read over its link), as
  Upgrade does for the Cato shown. An older version or another build is
  installed when chosen.
- Either way, a Cato whose flash layout the build does not fit is left for
  an upgrade over USB.
- The list is read again when a build is chosen or the choice is undone; a
  choice made while it is being read is read once more after. No build can
  be chosen while all connected Catos are being upgraded.
- Each Cato's result goes in Upgrade's log too, with the step a failure
  came at, how far its upload got, and the request sizes, so that a report
  from the Help tab says why.

## Consequences

- Choosing a build and pressing Upgrade N Catos at once installs it on all
  of them, also to go back to an older version.
- Reading the list with a chosen build asks each Cato for its images, a
  little more traffic each time the Upgrade window opens.
