# 105. One secret of its own for each site's archive

- **Status:** Accepted
- **Date:** 2026-12-26
- **Part:** The site and firmware
- **Source:** src/backup.c (firmware 0.25.1), [docs/archive.md](../archive.md)

## Context

The site needs a private key to open the Catos' backups
([104](0104-a-backup-is-one-message-for-the-site.md)), and a key to encrypt what it
stores. There were secrets already that could do either.

## Decision

- One new secret for each site: the private half of a P-256 key pair. The key
  for what is stored is derived from it.
- `main` and `preview` have different ones. Firmware has both public halves, and
  MyCato says which site it is on.

## Alternatives considered

- **The firmware signing key.** It is the same kind of key, but it would then be
  on a web server all the time. Whoever got it there could sign firmware that
  every Cato accepts, and changing it means reflashing every Cato over USB.
- **`SESSION_SECRET`.** It must be free to change: that only signs people out. Here
  it would make every backup unreadable, and need new firmware.
- **Two secrets, one for each job.** They would be kept in the same place, for the
  same time, and both would be needed.
- **One for both sites.** Preview runs code still being tried, which could then
  expose what real users keep.

## Consequences

- Losing a site's secret loses its backups: a copy is kept offline, as for the
  signing key.
- Changing one needs new firmware on every Cato before it can be backed up again,
  and what is stored encrypted again.
