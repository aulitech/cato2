# 63. Pointer calibration from the Cato's recorded turns

- **Status:** Accepted (changed by [127](0127-the-pointer-has-one-name.md): nothing for older firmware)
- **Date:** 2026-12-22
- **Part:** Firmware and MyCato
- **Source:** firmware 0.20.1, web app 0.25.1

## Context

The user asked for a more robust calibration that sets the dead zone,
smoothing, speed, floor, ceiling and acceleration as accurately as possible.
The Calibrate tab's pointer step set only speed and acceleration. It
measured two moves from the orientation stream, whose times are when frames
arrive over Bluetooth, and some are dropped. Its acceleration left out the
dead zone, which the firmware subtracts twice.

## Decision

- **The Cato records** (`hid pointer record`): the pointer's turn rates exactly
  as the chosen device's pointer works them out (its axes, automatic or
  fixed, the zero offset removed), before smoothing, each the mean of two
  readings (52 a second, from the FIFO: see record 62), in a ring of about a
  minute. MyCato reads them back while the step goes on, by number, in
  base64. The pointer is not touched. Recording stops by itself once a
  ring's worth has gone by with nothing asking, so that the sensors do not
  run on if MyCato goes away part way.
- **Eight circles**: three moves across (far, middling and near apart),
  three up and down (far and near), the wearer keeping still on each. The
  move to the upper circle goes both ways and is not measured. When the
  wearer has kept still (as before, 3 s within 5°), MyCato takes the
  recording's count; each move is the recording from one count to the next,
  and its last two seconds are keeping still.
- **Worked out in MyCato** (`pointerfit.js`), on a copy of the firmware's
  pointer (smoothing, dead zone, curve, floor, ceiling), so each setting is
  judged by what the pointer would have done on those very turns:
  - smoothing: every level from 0 to 10 tried;
  - dead zone, for each level: 1.25 times what the smoothed rates reach
    while keeping still (98th percentile), 1 to 10 °/s;
  - speed: for each move, the turn over the dead zone against the circles'
    distance in pointer counts, fitted (geometric mean, the worst outlier of
    an axis left out if it is 50% off) under both curves the firmware has,
    quadratic and straight. Under acceleration only speed over acceleration
    counts: acceleration goes at the wearer's usual turning rate (Σs²/Σs),
    moved if a speed would be out of range;
  - the level and curve kept are those with the least cost: the landing
    error (RMS, counts) and the path's distance from the intended path (the
    same settings without smoothing, the tremor filtered from the positions
    both ways in time, at 4 Hz, so no lag), combined, plus a quarter of a
    second of what the dead zone takes from a slow, careful turn. Too little
    smoothing loses by jitter, too much by lag, and a dead zone used in place
    of smoothing by lost fine control;
  - floor: 25, 50, 100 and 200 counts/s tried, the speeds fitted again to
    each; kept only if it brings the cost down by a fifth;
  - ceiling: 1.5 times the fastest the pointer went on any move, rounded up
    to 100, so a deliberate turn is never held back and a sudden jerk is.
- **Robustness**: moves that did not turn at least 3° towards their circle,
  or turned more the other way, are left out; at least two each way are
  needed, or the step asks to try again. More than a tenth of the recording
  without directions (forward pointing up or down) also asks to try again.
  The report gives the expected landing error, with that of the settings
  before on the same turns, and suggests doing the step again if the moves
  differ by more than 25%.
- Every setting goes to every paired device (`setPointerAll`), as speed and
  acceleration did.
- **Older firmware** (no `hid pointer record`): the step works as before.

## Consequences

- One step sets all six settings, from what the wearer's head does, not
  from Bluetooth timing.
- Tried on simulated wearers (steady, tremor of 3 and 8 °/s, swaying; head
  turns in step with distance or not): smoothing rises with tremor,
  acceleration is chosen only where it fits better, floors only where they
  help, and the landing error falls from hundreds of counts with the
  defaults to tens. Not yet tried with a real wearer.
- Pointer counts are taken as the page's pixels (Mac) or device pixels, as
  before: the computer's own pointer acceleration, if on, is not measured.
- The ring takes 13 KB of RAM.
