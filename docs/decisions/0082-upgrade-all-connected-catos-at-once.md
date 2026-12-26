# 82. Upgrade all connected Catos at once, beside the current upgrade

- **Status:** Accepted; what it installs changed by [83](0083-upgrade-all-installs-the-chosen-build.md); uploads one at a time since [84](0084-upgrade-all-uploads-one-at-a-time.md); over USB where plugged in since [101](0101-upgrade-all-over-usb.md)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web/upgradeall.js, web/app.js, web/index.html (web 0.29.1)

## Context

MyCato stays connected to every Cato it knows, each over its own Admin Link,
but Upgrade over Bluetooth installs firmware only on the Cato shown. With
several Catos, each has to be shown and upgraded in turn, one to two minutes
each. The links are independent, so the uploads can run side by side. The
current upgrade is well tested and is asked to stay exactly as it is.

## Decision

- A new part of the Upgrade window, **All connected Catos**, shows while two
  or more Catos are connected. It lists each one, with the version it would
  move to or why it is left alone: version unreadable, a different build
  (choose one in Other versions), up to date, or a memory layout that needs
  an upgrade over USB.
- **Upgrade N Catos at once** uploads the same image to all of them at the
  same time, each over its own link, with its own SMP sequence numbers taken
  from MyCato's shared counter. Then, for each: check slot 1, mark it for a
  test boot, reset, wait for it to go and come back, and check that slot 0
  holds the new image, confirmed.
- It lives in its own module, web/upgradeall.js. It attaches to each link's
  SMP and shell handlers and passes anything that is not its own on to the
  previous handler; it puts them back only if they are still its own. The
  current upgrade's code is unchanged.
- While it runs: no changing Cato, the Files tab counts as busy, and Upgrade
  over Bluetooth and over USB say to wait.
- Each Cato's result is its own: one that fails, or goes out of reach, is
  reported on its line and does not stop the others.

## Consequences

- Several Catos take about as long as one.
- A Cato disconnected by hand during the run fails on its own line only.
- An SMP request MyCato makes itself to the shown Cato during the run may
  time out; nothing in MyCato makes one while the run blocks the rest.
- Builds other than the one chosen, and Catos that need a USB upgrade, are
  left for the regular upgrade.
