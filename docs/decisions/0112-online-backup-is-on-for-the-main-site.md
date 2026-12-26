# 112. Online backup is on for the main site

- **Status:** Accepted
- **Date:** 2026-12-26
- **Part:** The site
- **Source:** `ARCHIVE_KEY` on Netlify, for Production (no code); [docs/archive.md](../archive.md)

## Context

MyCato 0.34.0 and firmware 0.26.0 brought the Archive tab to cng.auli.tech, but it did
not show: a site offers online backup only once it has its key
([111](0111-the-archive-tab-shows-where-the-site-keeps-backups.md)), and only preview
had one. There, backing up, restoring and replacing a Cato had been tried on two Catos.

## Decision

- cng.auli.tech has its own key, and offers online backup to everyone who uses it.
- As before, nothing is kept of a Cato until someone turns backup on for it, or presses
  **Back up now**.
- The backups made on preview stay there. They are not copied to the main site.

## Alternatives considered

- **Waiting, with the tab hidden.** Meanwhile nobody on the main site could get a lost
  Cato's settings back.
- **Copying preview's backups over.** They are encrypted with preview's key, and a Cato
  whose backup is on makes a new one by itself.

## Consequences

- The choice to back up is kept on the Cato, not on a site. A Cato whose backup was
  turned on from preview is backed up on the main site as well, from the first time it
  connects to MyCato there.
- Each site lists only its own backups.
- Without the key, the tab goes and no backups are made. Those already there are kept,
  and can be read again once the same key is back. If the key is lost, so are they
  ([105](0105-one-archive-secret-per-site.md)).
- What should be in place before people outside AULI use it is under
  [Risks](../archive.md#risks).
