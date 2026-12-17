# 27. The Start tab walks a new user through setup

- **Status:** Accepted (changed by [35](0035-upgrade-and-names-on-the-general-tab.md): now Calibrate, the names on General)
- **Date:** 2026-12-11
- **Part:** firmware, MyCato
- **Source:** commit df6dd7f (PR #85)

## Context

A new Cato user, often with someone assisting, needs the Cato quiet while it
is fitted, then facing the right way, then a pointer speed that suits them.
The settings for each of these are spread over several tabs.

## Decision

- A Start tab, always first, in the Standard and Limited roles too, with
  five steps: names (the user's and the person assisting's), quiet (every
  report off but orientation, for every paired device), fit (the Cato stays
  put through a small shake and nod), screen (a nod finds which way the
  Cato faces the screen) and pointer (turns between circles give the
  speeds and acceleration).
- The names and which steps are done are kept on the Cato (`start`), so any
  MyCato shows them.
- Steps 3 to 5 use only the orientation stream, with countdowns and
  stillness that tolerates drift.
- Per-device HID commands are serialised in the page, so a `hid peer`
  choice is never interleaved.

## Open

- Whether step 2 should leave TVs alone.
