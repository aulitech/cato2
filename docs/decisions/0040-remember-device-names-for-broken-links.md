# 40. Remember device names for broken links, across a factory reset

- **Status:** Accepted; a factory reset erases the names too since [124](0124-a-factory-reset-erases-everything.md)
- **Date:** 2026-12-20
- **Part:** firmware, MyCato
- **Source:** firmware 0.18.3, web app 0.23.4

## Context

A device whose pairing with the Cato is gone keeps trying to connect, and
Broken links lists it so it can be found and the Cato forgotten there. Many
devices, a Mac among them, keep their name to themselves when they cannot
encrypt, so the Cato named them only from bonds removed on the Cato itself
(record 19), kept in the settings. A factory reset, the usual reason links
break, erased those names too: Cato_CB2E's broken link showed only an
address.

## Decision

- Once a link is encrypted, the Cato saves the device's address and name:
  the name given on the Connections tab, else the one the device gives.
  Also when a bond is named. It writes only a new device or a new name.
- The last 16 are kept, most recently linked first, in `.links`, a file of
  the firmware's own on the QSPI flash. Files starting with `.` are not
  listed, and Bluetooth and the shell cannot read, replace or remove them.
- A factory reset erases the settings only, so the names outlast it.
- Private (changing) addresses are not kept: they are never seen again.
- The names of removed bonds in the settings (`app/removed`, firmware
  before 0.18.3) are moved into the file once, then deleted.

## Consequences

- Computers and TVs with a broken link are named, after a factory reset
  too. Phones still show without a name.
- A factory reset no longer forgets every trace of the devices a Cato was
  paired with: the last 16 names stay until newer ones push them out.
