# 114. Finding a Cato needs only a sign-in, and shows only one's own

- **Status:** Accepted
- **Date:** 2026-12-26
- **Part:** The site and MyCato
- **Source:** netlify/lib/archive.mjs (`find()`), web/archivefind.js, web/roles.js, [docs/archive.md](../archive.md#the-archive-tab)

## Context

A lost or broken Cato can't be connected. Its backups could be reached only with another
Cato connected, as every request to the site needed a Cato's message. Seeing whether there
is a backup at all, or deleting it, shouldn't need one.

The plan was an index of names on the site, to be searched there. The names are of
people: someone who sets up many Catos would see those of everyone they help.

## Decision

- For a sign-in alone, the site lists the Catos whose record notes that account, with the
  dates, names and firmware of their backups, and who else can find each. It answers
  nothing about any other Cato, to anyone.
- There is no index. The site follows the account's own notes
  ([110](0110-a-replacement-keeps-its-own-identity.md)) and reads the names from the backups.
- The page gets the whole list, and searches it itself, in the names of the Cato, the wearer
  and the helper, those in older backups too. What is typed is not sent.
- The Archive tab works with no Cato connected. The site is asked only when **Find a Cato** is
  pressed, as someone may be looking on.
- The site and the page name a Cato to each other by a keyed hash, not by its ID.
- At most 300 Catos are listed for one account.

## Alternatives considered

- **The planned index.** It would have to be kept in step with every backup, deletion and
  account taken off, and every search would go to the site. It is for finding one Cato
  among thousands, and nobody has that many of their own.
- **Listing them as soon as the tab opens.** One press fewer, and other people's names on
  the screen each time.
- **A search of all Catos for AULI's staff.** Turned down when the archive was planned.

## Consequences

- Whoever gets into someone's GitHub or Google account, or uses a browser where they are
  still signed in, can see those names. The guide says to sign out on a shared computer.
- A Cato that was only ever backed up with nobody signed in is found by nobody. It can
  still be connected.
- Every look reads each of the account's records. That is quick for tens of Catos, and has not
  been tried with hundreds.
- A page opened before this version can no longer list other Catos: it is told to load again.
