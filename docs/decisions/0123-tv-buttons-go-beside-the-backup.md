# 123. TV buttons go into an online backup beside the Cato's message

- **Status:** Accepted; extends [104](0104-a-backup-is-one-message-for-the-site.md), [107](0107-one-encrypted-record-for-each-cato.md) and [108](0108-a-restore-is-one-sealed-answer-applied-at-the-next-start.md)
- **Date:** 2026-12-27
- **Part:** The site and MyCato
- **Source:** netlify/lib/archive.mjs (`tvOf()`, `withFiles()`), web/archive.js, web/tvstore.js (`forBackup()`, `putBack()`, `undoPut()`), [docs/archive.md](../archive.md)

## Context

The TV buttons are now on the Cato ([122](0122-tv-buttons-are-kept-on-the-cato.md)), in files. The message in which
the Cato seals its settings for the site holds 6 kB, and is made in memory. The buttons with their pictures can
take 256 kB.

## Decision

- MyCato sends them beside the Cato's message, in the same request. It may see them: it shows them on the TV tab.
  They are not sealed by the Cato, and the privacy page says so.
- The site checks sizes and checksums, and keeps each list and each picture once per Cato, by its checksum, in
  the Cato's encrypted record. It drops one as soon as no backup has it, those that can still be brought back
  ([115](0115-without-the-cato-a-deletion-can-be-undone.md)) included.
- A change of the TV buttons alone makes a new backup, as a change of a setting does.
- MyCato can read files only from the Cato that is shown. For another, it uses its copy if the
  Cato's checksum is still the same. Otherwise the backup keeps the buttons of the one before, and they follow when
  that Cato is shown.
- A restore puts them on the Cato right before the restart in which it applies the settings, in one step. If the
  Cato refuses the settings, or does not restart, MyCato puts back what was there.
- What was there before a restore stays on the Cato as `tv-undo.json`, for **Undo**, with the pictures it needs.
- Restoring a backup from before this leaves the TV buttons as they are.

## Alternatives considered

- **Having the Cato seal them too.** It would take new firmware that seals a file in pieces, to hide from
  MyCato's page what the page shows.
- **Each backup with its own pictures.** The last 20 backups mostly have the same ones.
- **As part of backing up files**, which is off until it is turned on. The TV buttons are part of the set-up,
  as a tap or a gesture is.

## Consequences

- A request to the site can be 384 KB, before 32 KB. So made-up Catos can fill the store twelve times as
  fast as before, still within 100 requests a minute from one address.
- MyCato's page could send other TV buttons than those on the Cato. It could already change the Cato's settings.
- During a restore the Cato has to stay shown for a few seconds. If another is shown meanwhile, MyCato stops, and says
  that nothing was changed.
- If the connection is lost between putting the TV buttons in place and the Cato accepting the settings, the Cato has
  the backup's buttons and its own settings. MyCato says what still differs. Restoring again completes it, and
  **Undo** then still brings back the buttons from before the first try.
