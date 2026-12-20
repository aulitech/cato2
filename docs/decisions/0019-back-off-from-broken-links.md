# 19. Back off from devices whose pairing is gone

- **Status:** Superseded by [39](0039-refuse-broken-links-without-pausing.md)
- **Date:** 2026-12-05
- **Part:** firmware, MyCato
- **Source:** commit 2b8e228 (PR #25)

## Context

After a factory reset, or a bond removed on the Cato, a device that still
has its half of the pairing connects, fails to encrypt and retries twice a
second, tying up a connection and radio time.

## Decision

- Each failure is logged with the device's address and name (the last ten
  removed bonds' names are remembered for this).
- Three failures in ten seconds pause the usual identity's advertising for
  30 s, doubling while it goes on, up to 5 minutes. The Admin Link and
  connected devices carry on.
- `bonds broken` lists such devices; MyCato's Connections tab shows them
  as Broken links, with what to do.

## Consequences

- A stale device cannot starve the others. New devices may wait up to 5
  minutes to find the Cato while one keeps trying; the user is told which
  device to unpair.
