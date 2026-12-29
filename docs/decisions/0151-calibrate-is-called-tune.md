# 151. Calibrate is called Tune

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** MyCato, docs
- **Source:** web app 0.38.1: web/start.js, web/index.html (`#tune`), web/guide.md

## Context

Calibrate, on the Pointer tab, sets the Cato up for how the person who wears it moves. The user asked for it to be called Tune
everywhere.

## Decision

- **Tune is its one name:** on the buttons and its window, in what MyCato says, in the user guide and the README, and in the code.
- **Records from before keep the old name,** as they say what was decided then. In them, Calibrate is what is now Tune.
- **The firmware is not released again for a word.** The console's help for `hid pointer record` says "for calibration" until the
  firmware next changes.

## Consequences

- A link from elsewhere to the user guide's section on Calibrate no longer finds it: it is `#tune` now.
- The gestures' settings, behind the gear beside each, are tuned too, in the everyday sense. Only the pointer has a Tune button.
