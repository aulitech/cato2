# 168. Lists of devices start on the one used last

- **Status:** Accepted; changes [164](0164-the-profile-is-chosen-on-each-tab.md)
- **Date:** 2026-12-30
- **Part:** MyCato
- **Source:** MyCato 0.39.6: web/recent.js, web/controls.js (`firstOf()`, `noteDevice()`), web/gestures.js, web/tv.js (`goToRecent()`)

## Context

Each tab chose its own device to start on: the first in the list, this computer, or what the Pointer tab had. After choosing a
device on one tab it had to be chosen again on the next, and after changing the profile a list could start on any. The user
asked that every device selector starts on the device used most recently, if it is in the profile.

## Decision

- **One order for each Cato, the last used first.** Choosing a device on Pointer, Tapper, Game controller, HID or in the window of
  a gesture or movement puts it at the front, and the other lists go to it.
- **A list starts on the first in that order that is in the profile in use.** Going back to a profile brings its device back.
- **Before any was used:** the Pointer tab's, this computer, or the first.
- **TVs have an order of their own.** Else choosing a TV for the remote would point the mouse buttons at the TV.
- **The TV tab goes to the profile's TV by itself** if the remote is for one outside the profile: the one used last, or the only one.
  This changes a setting on the Cato, so it is done only while the tab shows, once, and not during pairing, a held
  button or a helper session. Otherwise the tab says that the TV is outside the profile.
- **Kept in the browser as codes,** not addresses, and taken out when the Cato is forgotten or reset.

## Alternatives considered

- **Each tab remembers its own:** the same device has to be chosen on each.
- **Keeping it on the Cato:** a write to its memory at every choice, and another person's browser would move this one's lists.
- **Following other windows at once:** a list would change under the pointer.

## Consequences

- Taps can no longer be set for one device while the Pointer tab stays on another.
- Another browser has its own order.
