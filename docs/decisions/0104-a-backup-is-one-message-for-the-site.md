# 104. A Cato's backup is one message that only the site can read

- **Status:** Accepted; extended by [123](0123-tv-buttons-go-beside-the-backup.md): the TV buttons go beside it
- **Date:** 2026-12-26
- **Part:** Firmware and the site
- **Source:** src/backup.c (firmware 0.25.1), netlify/lib/archive.mjs, [docs/archive.md](../archive.md)

## Context

The archive needs everything a Cato has stored, its pairings' keys included,
and has to know which Cato it comes from. All of it goes through MyCato's page,
or a helper's, which should not see the keys. The chip's ID says which Cato it
is, but proves nothing: a Cato gives it to anything that connects.

The plan was to have the Cato first prove itself, then be sent a key by the
site, encrypt only the pairings with it, and send the settings beside them.

## Decision

- The Cato puts everything in one message, encrypted for the site's public key,
  which is in the firmware: its ID, a secret of its own, and every stored
  setting. ECDH on P-256 with a key pair made for that message, HKDF-SHA-256,
  AES-128-GCM, as the Admin Link uses.
- The site's random number, good once and for a minute, is part of the key. So
  the message proves that a Cato made it just now.
- The Cato's secret is 16 random bytes, made at its first start and after each
  factory reset. It leaves the Cato only in this message. What the site keeps
  belongs to the ID and the secret together.
- MyCato's keys, and the Admin Link's own address, are left out.
- `backup` gives a mark: the hashes of all entries, added up. It says whether
  anything has changed since the last backup.

## Alternatives considered

- The plan above: more steps, and the settings beside the pairings could be
  changed by the page carrying them.
- A counter raised by each change: every part of the firmware that stores
  something would have to raise it, and so would the Bluetooth stack.
- A key on each Cato, set when it is made: there is no such step, and those
  already in use would have none.

## Consequences

- The site can read the pairings' keys for as long as it handles a backup. It
  could in the plan as well, as it made the key.
- Whoever knows a Cato's ID can send the site a made-up backup for it. It has
  another secret, so it is kept apart and never given to the real Cato.
- What MyCato shows of a backup, it has to ask the site for.
- A site's key can only be changed together with the firmware.
