# 18. Change notices say which topics changed, not the new values

- **Status:** Accepted
- **Date:** 2026-12-05
- **Part:** firmware, MyCato
- **Source:** commit 6e7b591 (PR #26)

## Context

Settings change from many places: the USB console, a device pairing, a
broken link, a helper. MyCato showed stale values until reloaded, and
polling cost radio time.

## Decision

- Each module calls `control_changed()` with its topic. The Admin Link
  sends a 4-byte frame saying which topics changed, never their values.
- Changes within 250 ms go as one frame, at most one frame a second, none
  during an upgrade or file transfer, after everything else waiting.
- MyCato re-reads only what is in view, with the command the tab already
  uses: at once if shown, else when the tab next shows. One read at a time,
  one more if told again meanwhile.

## Consequences

- One small frame instead of a protocol for every value; the tabs keep a
  single way of reading.
- Helper sessions forward the same notices to the helper's page.
