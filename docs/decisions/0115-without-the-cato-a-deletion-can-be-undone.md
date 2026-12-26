# 115. Without the Cato, a deletion can be undone for 30 days

- **Status:** Accepted; changes [107](0107-one-encrypted-record-for-each-cato.md)
- **Date:** 2026-12-26
- **Part:** The site and MyCato
- **Source:** netlify/lib/archive.mjs (`hide()`, `bringBack()`, `takeOff()`), web/archivefind.js, web/archive.js, [docs/archive.md](../archive.md#the-archive-tab)

## Context

Someone who finds a Cato by signing in ([114](0114-finding-a-cato-needs-only-a-sign-in.md)) had
it connected once. They may be its wearer, whose Cato is lost and who wants its backups
gone. They may also be a helper from years ago. The site can't tell which: it only knows that
an account was there. If a Cato is lost, its backups are all that is left of its set-up.

## Decision

- With a sign-in alone, deleting a Cato's backups hides them from everyone at once. For 30 days,
  anyone who could find them can bring them back, and so can anyone who has the Cato
  connected. Then they are deleted for good.
- The Archive tab of that Cato, when it is connected, says who deleted them and until when they
  can come back, with **Bring them back** and **Delete them for good**.
- Automatic backup stays as it was chosen on the Cato. If it is on, the Cato is backed up
  again when it next connects, beside what is hidden. The question before deleting says so.
- With a sign-in alone, one can take only oneself off those who can find a Cato.
- With the Cato connected, as before, everything is done at once, by anyone: deleting, and also
  taking others off.
- Nothing on the site runs by itself. What is due is deleted when a Cato's backup, or anything
  else that needs a number, is next asked for.

## Alternatives considered

- **Deleting at once.** One wrong press, or a helper who has fallen out with the wearer,
  could destroy the only copy.
- **Not without the Cato.** People whose Cato is lost could then never remove what is kept of them.
- **Turning automatic backup off as well**, as first planned, so that nothing comes back. The choice
  is on the Cato ([111](0111-the-archive-tab-shows-where-the-site-keeps-backups.md)), and someone
  far away could then stop another person's backups without their knowing.
- **Letting only the wearer delete.** The wearer's name is a text that anyone can type. It is not
  an account.
- **A scheduled task to clear out.** One more thing that can fail unnoticed, for backups that
  nobody can reach by then anyway.

## Consequences

- After such a deletion the backups are still stored, encrypted, for 30 days, and after that
  until the site is next used. The privacy page says so.
- Deleting again within the 30 days puts everything hidden so far under the later date.
- To stop a Cato from being backed up, it has to be connected.
- If the last person takes themselves off, only the Cato gives access to its backups. MyCato says so
  before.
- Someone who was taken off is noted again by the next backup made while they are signed in and
  connected to the Cato.
