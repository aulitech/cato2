# 16. One MyCato at a time; a second takes over only by consent

- **Status:** Accepted; a new browser waits for the other MyCato: [117](0117-a-new-browser-waits-and-is-told-why.md)
- **Date:** 2026-12-02
- **Part:** firmware, MyCato
- **Source:** commits 9bbb63f, b0bb18a (PR #48), c92dc09 (PR #21)

## Context

Two MyCato pages (two browsers, or two people) changing one Cato at once
would interleave commands and transfers.

## Decision

- The Admin Link serves one MyCato. A second one is told "busy", with the
  first one's name, and takes over only if its user agrees: the first is
  sent a sealed "taken" and disconnected.
- A page taken over says who took it and does not come back by itself.
  Reconnecting by itself never takes over, and backs off for a minute after
  "busy".
- A connection that opens no session within 20 s (75 s while a key waits
  for a shake) is let go, so a page that vanished mid-handshake cannot hold
  the Cato.
- Pressing the Bluetooth button during an automatic reconnect cancels that
  attempt first, so the two cannot cut each other off.

## Consequences

- Six connections in all: four devices, one MyCato, one taking over.
- Remote help does not use a second MyCato on the Cato: the helper's
  page goes through the user's page ([28](0028-helper-sessions.md)).
