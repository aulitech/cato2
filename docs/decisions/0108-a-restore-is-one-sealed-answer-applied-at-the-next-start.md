# 108. A restore is one sealed answer, applied at the Cato's next start

- **Status:** Accepted; extended by [123](0123-tv-buttons-go-beside-the-backup.md): the TV buttons are put in place right before that start
- **Date:** 2026-12-26
- **Part:** The site, firmware and MyCato
- **Source:** src/backup.c (firmware 0.26.0), netlify/lib/archive.mjs, web/archive.js, [docs/archive.md](../archive.md)

## Context

A backup holds the keys of a Cato's pairings. To put one back, it has to pass
through MyCato's page, which must not be able to read or change it. Pairings
written while Bluetooth runs can be deleted by the Bluetooth stack within
seconds ([tried](../archive.md#pairings-can-be-restored)). Power can be lost at
any moment, and a Cato left half restored may be out of its wearer's reach.

## Decision

- The site gives a backup as the answer to a message the Cato has just made
  ([104](0104-a-backup-is-one-message-for-the-site.md)), encrypted with a second
  key from the same agreement. Only that Cato can open it, once, for 3 minutes.
- The Cato checks all of it before it changes anything: whole, its own ID, no
  newer firmware than its own, and only settings that a backup holds.
- It then keeps two files of its own, each encrypted with a key held in the settings:
  the backup, and all it has now, for undo. It marks what is to be done, and restarts.
- At that start, before Bluetooth, it makes its settings the same as the
  backup, deletes the mark and restarts again. Until the mark is gone, a start
  does it all over, three times at most.
- MyCato says it worked only after the site has compared the Cato with the backup.

## Alternatives considered

- **A key made from the Cato's secret alone.** An old answer could then be sent
  again later, and bring back pairings that had been removed.
- **Writing the settings at once, then restarting.** Tried: the Mac's key was
  deleted in two of three trials.
- **Undo by an online backup made just before.** It would send a backup of a Cato
  whose backup may be off, and could not be undone without the site.
- **MyCato sending each setting as a command.** The page would see the keys, and
  a lost connection would leave the Cato half restored.

## Consequences

- The Cato restarts twice; it is back in about 5 seconds, and its devices follow.
- There is one undo, until the next restore or a factory reset. Undoing uses it up.
- A backup with a setting that this firmware does not know is taken all the same:
  it is stored, and not used.
- If all three tries fail, the Cato starts with what it has by then. The undo is
  still there, and MyCato says what differs.
