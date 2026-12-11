# 15. Confirming a new browser: shake the Cato or enter its colours

- **Status:** Accepted
- **Date:** 2026-12-02, changed 2026-12-07 and 2026-12-10
- **Part:** firmware, MyCato
- **Source:** commits 8e58065, 44df755 (PR #41), b0c5fdc (PR #76),
  c13b4b5 (PR #82)

## Context

Anyone in Bluetooth range can ask a Cato for an Admin Link key. Whoever
gets one controls the Cato, so a key setup must show that the person is
with the Cato.

## Decision

1. **First (0.7.3):** the LED blinked four colours and MyCato showed the
   same, to compare by eye. Dropped: a Yes always passed, so it proved
   nothing.
2. **Then (0.12.2):** the Cato keeps a new key only once it has been turned
   quickly one way and back, twice (a head shake or nod when worn). The
   first browser on a Cato with no keys is let in at once.
3. **Now also (0.16.5):** the LED shows four colours chosen at random for
   this setup; entering them in MyCato, in order, confirms it as a shake
   does. The answer is proved with the new key (HKDF) and never sent.
   After three wrong answers each next try waits, 30 s doubling up to an
   hour. This serves someone who cannot shake the Cato.
4. **Keys:** a Cato keeps keys for 8 browsers. With all 8 taken, a new key
   replaces the least recently used one, decided under the keys lock when
   the key is kept. MyCato says before the setup that one will go.

## Consequences

- Setting up a browser needs the Cato in hand, or within sight of its LED.
- A ninth browser is never turned away, but an old one may lose access
  silently; the Connections tab marks the key that would go.
