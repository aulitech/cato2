# 124. A factory reset erases everything, first thing at the next start

- **Status:** Accepted; changes [40](0040-remember-device-names-for-broken-links.md) and [121](0121-a-factory-reset-asks-what-becomes-of-the-backups.md); changed by [194](0194-a-reset-cato-waits-for-its-backup.md): it can wait for a backup
- **Date:** 2026-12-27
- **Part:** firmware, MyCato
- **Source:** src/reset.c (firmware 0.27.1), web/controls.js, web/helper.js (web app 0.35.2)

## Context

A factory reset erased the settings and left the files: the user's own, the TV buttons
([122](0122-tv-buttons-are-kept-on-the-cato.md)), and the names of the last 16 devices the Cato was
paired with ([40](0040-remember-device-names-for-broken-links.md)). Whoever had the Cato next had them too.
MyCato could delete files before a reset, but a reset made over USB, or by another program, would still
leave them.

## Decision

- A factory reset erases all settings and all files, the firmware's own among them, whoever asks for it and however.
  Only the firmware stays.
- `factory_reset confirm` erases nothing itself. It leaves a value in a register that a restart keeps, and
  restarts. Erasing is the first thing the Cato then does: before it reads its settings, mounts its files or
  switches Bluetooth on.
- Before it erases anything, it puts a mark on the QSPI flash, in the last page of the files. The mark goes last of
  all. A start that finds it does everything again, so a power cut leaves nothing half done.
- Each start that finds the mark first uses up one of its four tries. Whatever goes wrong, a Cato doesn't reset
  itself for ever.
- The mark has the Cato's own number in it, so no file sent to a Cato can pass for one.
- The settings go first, and they go even if the QSPI flash doesn't answer.
- MyCato's question names everything that goes. So does the one a user gets when a helper asks for a reset.

## Alternatives considered

- **MyCato deletes the files first.** It works only for resets made with MyCato. It also needed a question of its
  own for when a file could not be deleted.
- **Erasing in the command itself**, as before. A file arriving, or a setting being saved, could be written in between,
  and a power cut left some of it.
- **Keeping the names of earlier devices**, so that Broken links can name them after a reset. They say whose devices
  the Cato was used with.

## Consequences

- No online backup has the user's own files yet, so a reset deletes them for good. The guide says to download them first.
- After a reset, a computer that still tries to connect shows under Broken links without a name, unless it says its
  name itself. Many computers don't.
- If the power goes in the first moment of that start, before the mark is there, the Cato is not reset. It has to be
  reset again.
- Firmware 0.27.0 and earlier leaves the files. The guide says to upgrade a Cato before giving it away.
