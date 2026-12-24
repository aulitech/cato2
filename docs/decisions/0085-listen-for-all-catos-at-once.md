# 85. Listen for all away Catos at once, and time each connection

- **Status:** Accepted
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web/app.js, web/links.js (web 0.29.4)
- **Changes:** [58](0058-several-catos.md)

## Context

MyCato reconnected the Catos behind one at a time: every 10 s it went
through the list, listening up to 5 s for each one that was away before
trying the next. With two or three Catos away (off, asleep, in a drawer), a
Cato that came back waited 15 to 25 s before MyCato even listened for it.
The Catos' own logs show that the part after the radio connection, the
Admin Link session, takes about 1 s; how long the rest takes (hearing the
Cato, the browser connecting, finding the channel) was not measured.

## Decision

- The Catos behind that are away are listened for all at once. Each one is
  connected to as soon as it is heard, one connection at a time, in the
  order heard.
- A look that listened its whole time is followed by the next after 1 s,
  so a Cato that comes back is heard within a few seconds. With none to
  look for, nothing is listened for and the list is checked every 2 s. A
  look that ended at once (a browser that cannot listen) still waits 10 s.
- Each connection to a Cato is timed, step by step: how long MyCato
  listened before hearing it, the browser's Bluetooth connection, finding
  the Admin Link's channel, the hello and the session; or the step it
  failed at. The last 40 go in a report's console log, under Connections,
  which remote diagnostics also reads.

## Consequences

- A returning Cato is reconnected within seconds, not after its turn.
- While any Cato is away, MyCato is listening nearly all the time, as it
  already did for the Cato shown. Before, with two away, it listened about
  half the time.
- The connection times show where connecting is slow on a given computer,
  for the next change.
