# 60. A blink pattern of 1 to 6 colours

- **Status:** Accepted
- **Date:** 2026-12-22
- **Part:** Firmware and MyCato
- **Source:** firmware 0.19.3, web app 0.24.16

## Context

Since firmware 0.16.5 a Cato's blink pattern has been 3 to 6 colours, so
that patterns are unlikely to repeat between Catos. The user asked for 1 to
6 on the LED tab: a single colour, or two, is easier to recognise at a
glance.

## Decision

- The firmware takes 1 to 6 colours (`PATTERN_MIN_LEN` 1 in `src/blink.c`),
  from the "blink pattern" command and from storage.
- MyCato's LED tab takes 1 to 6 (`PATTERN_MIN` 1 in `web/colours.js`).
- A new Cato, or one reset to factory defaults, still starts with 4
  colours chosen at random.
- Confirming a key setup still asks for the colours chosen for it, however
  many those are.

## Consequences

- Two Catos are more likely to share a short pattern; a longer one stays the
  way to tell them apart.
- A Cato on firmware before 0.19.3 refuses 1 or 2 colours with its own
  message ("Pattern must be 3 to 6 …"); older firmware is not otherwise
  handled (until 2.0.0).
