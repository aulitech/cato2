# 39. Refuse a broken link without pausing advertising

- **Status:** Accepted
- **Date:** 2026-12-20
- **Part:** firmware
- **Source:** firmware 0.18.3
- **Supersedes:** [19](0019-back-off-from-broken-links.md)

## Context

Record 19 paused the usual identity's advertising, for 30 s up to 5
minutes, while a device whose pairing was gone kept trying to connect. On
Cato_CB2E, after an upgrade that cleared its pairings, a device it had been
paired with kept trying from the moment the Cato started. No other device
could find the Cato to pair with it, so the safeguard blocked exactly what
had to happen next.

## Decision

- Each try from such a device is refused, as before: it fails to encrypt
  with its old key and is dropped.
- Advertising goes on all the same. Nothing pauses it but four devices
  connected.
- Each failure is still logged with the device's address and name, and
  listed for `bonds broken` (MyCato's Broken links).
- Only an old key is refused, never the address: once the Cato is forgotten
  on that device, it pairs as new.

## Consequences

- Other devices can pair while one keeps trying.
- The device that keeps trying still takes a connection and radio time
  about twice a second until the Cato is forgotten on it. Upgrades and file
  transfers are slower meanwhile; Broken links says which device to fix.
