# 24. What the Cato may drop when Bluetooth is busy

- **Status:** Accepted
- **Date:** 2026-12-08, changed 2026-12-09
- **Part:** firmware
- **Source:** README "Bluetooth: what goes out first"; commits 0ab694e,
  d1879f4 (PR #58), ebe4af8 (PR #64), 878633b (PR #72)

## Context

Six links share 8 send buffers. When they are all in use, a send fails at
once, and each kind of data needs its own answer.

## Decision

- **Reports to devices** go straight into the stack, with no queue of the
  firmware's own. Pointer movement (and Tapper's wheel) that finds no
  buffer is kept for the next report, for up to 250 ms, then let go so it
  does not land all at once. Sensor reports are dropped; the next sample
  follows. A 6D position change is retried every 20 ms until it goes.
- **Microphone frames** have at most three in flight; one with no room is
  dropped and counted, so audio never crowds out the mouse.
- **Admin Link frames** go one thread, in a fixed order, at most 4 in
  flight, so MyCato (an upgrade above all) can hold at most half the
  buffers. None is dropped: a frame waits for a buffer for as long as the
  link is up (before 0.16.1 a 2 s wait ended the session).
- **Weak links** (below −76 dBm) are sent to at +8 dBm and asked for
  1 Mbit, back to normal above −70 dBm. Only weak links pay the battery
  cost.
- `link buffers` counts what was dropped and what waited.

## Consequences

- The pointer stays smooth under load, at the cost of audio frames.
- A slow Admin Link slows MyCato but does not lose its session.
