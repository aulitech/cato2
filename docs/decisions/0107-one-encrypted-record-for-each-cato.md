# 107. One encrypted record for each Cato's backups

- **Status:** Accepted (changed by [115](0115-without-the-cato-a-deletion-can-be-undone.md): without the Cato, a deletion hides the backups for 30 days first; extended by [123](0123-tv-buttons-go-beside-the-backup.md))
- **Date:** 2026-12-26
- **Part:** The site
- **Source:** netlify/lib/archive.mjs, netlify/functions/archive.mjs, [docs/archive.md](../archive.md)

## Context

The site has to keep a Cato's last 20 backups, and which accounts made them.
Several pages may save at the same moment, or one may save while another
deletes. The store, Netlify Blobs, has no locks and no transactions: only a
write that is refused if the record has changed since it was read.

## Decision

- Everything kept for one Cato since its last factory reset is one record,
  encrypted whole. Its name is two keyed hashes, of the ID and of the ID with
  the Cato's secret.
- A save reads the record, adds to it and writes it back only if it is still
  as it was read. Otherwise it starts again.
- A deletion leaves the time it was made, and nothing else. A save whose number
  was given before then is refused.
- A save needs no sign-in, and the site cannot tell a made-up Cato from a new one.
  So requests are limited, 100 a minute from one address.

## Alternatives considered

- **One record for each backup.** Two saves could then never collide, but keeping
  only the last 20, and deleting them all while another page saves, would each
  take several writes that can stop half way.
- **Deleting the record outright.** A save already under way would bring it back,
  after its owner was told it was gone.
- **Requiring a sign-in to save.** It would stop made-up Catos, but many people
  who use MyCato have no account, and backup would not be there for them.
- **A list of real Catos' IDs.** There is none: the ID is made with the chip.

## Consequences

- Every save writes all 20 backups again: about 20 KB.
- The time of a deletion stays, under a name that says nothing about the Cato.
- Someone determined can still fill the store with made-up Catos, slowly. They
  cannot reach or change anyone else's backups by it.
- Netlify limits only a function that names its own path, so this one does.
