# 110. A replacement takes a backup and keeps its own identity

- **Status:** Accepted
- **Date:** 2026-12-26
- **Part:** The site and MyCato
- **Source:** netlify/lib/archive.mjs, web/archive.js, [docs/archive.md](../archive.md#restoring)

## Context

A lost or broken Cato can't prove itself to the site, so its backups have to be
found another way. They hold pairings: whoever restores them has a Cato that
can type on those computers. Afterwards two Catos can have the same pairings
and the same Bluetooth address, and take connections from each other.

## Decision

- Only someone signed in can do it, and only if their account is noted in the original's
  record: they had it connected when a backup was made.
- For each account, the site keeps a small note of each such record. It is
  encrypted with the site's secret, under names that give neither the account nor the
  Cato. The record itself still decides who may.
- The site seals the backup for the replacement: with the replacement's own ID and
  secret, and the original's settings and pairings. The Cato takes it like one of its own
  backups, so the firmware is unchanged. Its online backups stay its own.
- The original's record is marked as replaced before the backup is given out. When
  the original next connects, MyCato says so, and offers to reset it or to
  keep using it.
- The reset is a factory reset, not a clearing of its pairings.

## Alternatives considered

- **Giving the replacement the original's ID or secret.** The two would then share
  one record, and each would back up over the other.
- **A list of Catos in one record for each account.** Saves of several Catos at
  once would have to wait for each other. Separate notes don't.
- **Clearing only the original's pairings**, as first planned. It would keep the
  same Bluetooth address as the replacement, so devices would still try it, and be refused.
- **Marking the original once the restore has worked.** If the page closed in between,
  nobody would be told.

## Consequences

- Backups made while nobody was signed in can't go onto another Cato. MyCato says so.
- An original that never connects to MyCato again, or whose backup is off and
  whose Archive tab is not opened, is not told.
- A restore that is given out and then fails, or is undone, still marks the original.
  **Keep using this one** clears it.
- A backup can be put on several Catos. MyCato warns from the second one on.
- MyCato asks the site for a Cato's backups once each time it connects, if its
  backup is on.
