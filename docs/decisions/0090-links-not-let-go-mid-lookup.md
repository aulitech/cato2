# 90. A link is never let go in the middle of Chrome's service lookup

- **Status:** Accepted
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web/links.js, web/app.js, web/upgradeall.js (web 0.30.3)

## Context

After an Upgrade all, Catos did not reconnect: they had their new firmware
and were advertising, the Mac connected to them, but no hello ever came, and
MyCato gave up after 15 s, again and again. CoreBluetooth outside Chrome
found the channel on the same Catos at the same time.

It is a fault in Chrome on a Mac. BluetoothLowEnergyDeviceMac counts the
service lookups under way (discovery_pending_count_) and does not reset the
count when the link drops during one. It then never comes back to zero, so
getPrimaryService() never answers for that device again, on any connection,
until Chrome is quit. Reproduced with a new Chrome on CB2E and F9A4: one link
dropped as soon as it was up, and every later lookup hung.

MyCato caused such drops itself: when a tab or mark was pressed while it was
connecting, for one. In an Upgrade all, a Cato back from its restart was
connected to while the next one's upload kept the radio busy, when a new
link is most likely to drop.

## Decision

- MyCato lets a link go only once the lookup has ended (or 5 s later). The
  page does not wait for it; only the next connection to that same Cato does.
- A connection that fails is always let go, not left up with no session.
- During an Upgrade all, an upload takes the turn that connections take
  (decision 87): a Cato back from its restart is connected to between
  uploads.
- A lookup with no answer in 15 s on a Mac counts as stuck. From the second
  in a row, the top bar names the Cato and says to quit Chrome, the only cure
  known, and MyCato tries that Cato once a minute, so that the others get
  their turns.

## Consequences

- On CB2E, with the real link code: after 5 of 5 connections given up during
  the lookup the next one reached the Cato; before, 0 of 2 did.
- A link that drops by itself in that second or two, or a page reloaded or
  closed in it, can still leave Chrome stuck. Only Chrome can mend that.
- In an Upgrade all, a Cato can wait for one upload before it is back.
