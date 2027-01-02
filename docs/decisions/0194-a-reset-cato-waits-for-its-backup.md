# 194. After a reset, the Cato answers no device until its backup is restored

- **Status:** Accepted; changes [121](0121-a-factory-reset-asks-what-becomes-of-the-backups.md) and
  [124](0124-a-factory-reset-erases-everything.md)
- **Date:** 2027-01-01
- **Part:** firmware, MyCato
- **Source:** src/reset.c, src/profile.c, src/main.c, src/backup.c (firmware 0.33.4); web/controls.js, web/archive.js,
  web/shell.js (MyCato 0.42.6)

## Context

A backup holds the pairings, so after a factory reset and a restore every device should connect again by itself. A Samsung
TV did not: it had to be connected by hand, and made a new pairing then. Between the reset and the restore, three minutes,
the Cato had answered devices it no longer knew. It is most likely that the TV found its pairing refused then, and dropped
it. Nothing the Cato restores later brings that half back.

## Decision

- **`factory_reset confirm wait` resets as before, and then no paired device is answered:** the Cato doesn't advertise on its
  usual identity. To a TV it is switched off or out of reach, which is no reason to drop a pairing. The Admin Link, and so
  MyCato, works as always.
- **The wait ends** with the restore, when pairing is opened (`bonds pair start`, `tv pair`), or after 15 minutes. So a Cato
  can't stay silent if nobody restores.
- **It is kept over a restart** as the setting `app/wait`, which starts the 15 minutes anew. It is in no backup, and a restore
  deletes it. The mark of a reset that a power cut interrupts ([124](0124-a-factory-reset-erases-everything.md)) holds it too.
- **MyCato asks for it only if a backup is kept that the one signed in can restore.** Otherwise, and with earlier firmware,
  which refuses the extra word and does nothing, it resets as before.
- **The General and Archive tabs say that the Cato waits,** and for how long, with a button that lets the devices connect now.
  It asks first, as a device may drop its pairing then.

## Alternatives considered

- **Keep the pairings through the reset.** A factory reset has to erase them: the Cato may be for someone else.
- **Answer only devices that are in no pairing yet.** After the reset the Cato can't tell which those are.
- **Wait with no end.** A Cato reset and then put aside would seem broken to whoever takes it next.

## Consequences

- Devices don't connect between the reset and the restore. Before, they tried, and failed.
- A device that drops a pairing just because the Cato is away for some minutes is not helped. None is known.
- If power is lost in the first moment of the reset, before its mark is written, the wish to wait is lost with it.
- Not yet tried on a Cato with a TV: the cause was read from a log, not reproduced.
