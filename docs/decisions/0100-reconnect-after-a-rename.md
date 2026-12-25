# 100. After a rename, the Cato's devices reconnect

- **Status:** Accepted
- **Date:** 2026-12-25
- **Part:** Firmware and MyCato
- **Source:** src/main.c (firmware 0.23.2), web/controls.js (web 0.31.3)

## Context

A computer went on showing a Cato's old name in its Bluetooth settings.
Measured on a Mac: renamed while connected, the old name stayed; about 9
seconds after the Cato had restarted and reconnected, the new one showed.
Bluetooth has no message that tells a computer the name has changed. The entry
in the Mac's list was MyCato's own link (the Admin Link), which a Mac lists
by name while MyCato is connected, not a paired device's: letting go of the
paired devices alone changed nothing there.

## Decision

- A second after its name changes, the Cato disconnects each paired device
  and MyCato. They reconnect by themselves, and read the name. The second is
  for the answer, and the new name, to reach MyCato first.
- Not while a file or an upgrade is being sent: once it is over.
- A device still pairing is left alone: its pairing would be lost.
- MyCato warns that the pointer will stop, and asks, before it sends a new
  name, a blank one or one put back. Cancel shows the old name again. The
  names of people are saved without asking: they disconnect nothing.
- A name set again to what it was disconnects nothing. Several renames within
  the second count as one.

## Consequences

- The pointer stops, and MyCato reconnects, at each rename. On a Mac, tried
  twice, the new name showed 6 seconds later; the pointer's link took about
  10 seconds or less once, longer than 9 the other time.
- A device that was still pairing during a rename may show the old name until
  it next connects.
- A Mac not connected to the Cato as a device keeps the name it last read, and
  shows that under Nearby Devices, though the Cato advertises the new one
  (seen: advertised "jjj-t", remembered "jjj"). Nothing the Cato sends without
  a connection changes that.
