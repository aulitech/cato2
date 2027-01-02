# 196. Battery tests have a build of their own

- **Status:** Accepted
- **Date:** 2027-01-02
- **Part:** firmware
- **Source:** src/drain.c, variants/battery-test.conf (firmware 0.33.5)

## Context

From full to empty takes a connected Cato more than a day, so charging can't be tested often. And a test's readings came from
MyCato, which has to stay connected, or over USB, where the battery rests. The user asked for a mode that empties the battery
faster, and for it to be a variant.

## Decision

- **`drain` and its log are in the battery-test build alone.** Nobody can start it by mistake on a Cato in daily use.
- **It is not in `variants.json`,** so that it is never published, nor offered by MyCato.
- **`drain on` waits for the cable to be pulled.** So it is asked for over USB, and needs no connection after that.
- **The load is the processor, the flash, the light, the microphone and the radio, which listens.** Listening takes more
  than sending now and then, and doesn't get in the way of other devices. Nothing heard is kept or sent.
- **It ends at 3.5 V, on USB, after 12 hours, by command, and with a restart,** and is kept nowhere: it never starts by
  itself.
- **The Cato logs its battery in a file,** a line a minute, charging too.

## Consequences

- How much faster it empties a battery is not known until it is measured.
- It doesn't tell how long a Cato lasts in daily use: the load is another one.
- To go back to daily use, the standard firmware is installed again.
