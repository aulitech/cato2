# 7. Guard every race, and say which are left open

- **Status:** Accepted (standing rule)
- **Date:** 2026-11-28
- **Part:** firmware, MyCato
- **Source:** set when the files store was designed (commit 9bc9668)

## Context

Several actors can touch the same thing at once: threads, the USB and
Bluetooth shells, several Bluetooth connections, two MyCato pages, a
transfer against the running app. The people who use a Cato cannot debug a
corrupted one.

## Decision

Wherever a race can happen, use every safeguard that applies, not the least
that works:

- a lock around any multi-step sequence;
- atomic replacement: write under a temporary name, check, then rename;
- integrity checks at both ends (size, CRC-32);
- refuse a second request rather than interleave it;
- clean up half-done work after a power cut or a dropped link;
- time limits on every wait, so nothing waits for ever.

Every change that touches shared state says, in its pull request, which
races were closed and which were left open.

## Consequences

- More code at each shared resource, and some requests refused with "busy"
  where they could have been queued.
- Records [6](0006-hid-settings-per-paired-device.md),
  [9](0009-files-on-the-qspi-flash.md),
  [16](0016-one-mycato-at-a-time.md),
  [26](0026-flash-layout-3-upgrade-slot-on-qspi.md) and
  [30](0030-helper-control-and-approvals.md) apply it.
