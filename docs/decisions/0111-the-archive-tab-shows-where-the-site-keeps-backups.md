# 111. The Archive tab shows wherever the site keeps backups

- **Status:** Accepted
- **Date:** 2026-12-26
- **Part:** MyCato and the site
- **Source:** web/archive.js (`setOffered()`), web/roles.js (`offer()`), netlify/functions/report-config.mjs, [docs/archive.md](../archive.md)

## Context

The Archive tab needed Developer mode until restoring had been tried on more than
one Cato, and onto a replacement. Both have been. But not every MyCato can
keep backups: that takes a server, with a key that the firmware knows. A copy
without them would offer something that can't work.

## Decision

- The tab no longer needs Developer mode. It shows where the site says, when the page
  opens, that it keeps backups: it has an `ARCHIVE_KEY`, and firmware knows it.
- MyCato remembers the answer in the browser, and goes by it until the site
  answers again. So the tab doesn't come and go as the page loads, or without the internet.
- Setting or removing a site's key turns the archive on or off there, with no
  new version of MyCato.
- The Standard role has the tab. In a role that hides it, a Cato whose backup is on
  is still backed up: that was chosen for the Cato, not for the browser.
- Before a factory reset, the question of
  [109](0109-a-factory-reset-is-asked-with-its-backups.md) is asked wherever the site
  keeps backups. If backup is off, it says that the settings can't be brought back,
  and still offers to make a backup first.

## Alternatives considered

- **Always showing the tab,** and saying in it that the site has no backups. People
  would be offered something they can't have.
- **A setting in the code for each site.** Turning the archive on or off would then
  need a release.
- **Asking about backups before a reset only where backup is on.** The people with
  the most to lose would not be told.

## Consequences

- Each Cato with firmware 0.25.1 or later puts a dot on the tab until someone chooses
  **Turn on** or **Not now**.
- The first time a browser opens this version, the tab appears a moment after
  the others.
