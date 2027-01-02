# 191. The Cato repeats keys itself, at speeds that can be set

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** Firmware, MyCato
- **Source:** firmware 0.33.3: src/repeat.c, src/tv.c (`tv repeat`); MyCato 0.42.3: web/tv.js (`repeat()`, `setSpeeds()`)

## Context

While a button of the TV remote repeats ([decision 190](0190-tv-remote-repeats-and-ok-by-resting.md)), MyCato first sent each
press itself, and the next once the Cato had answered. How fast that went depended on the connection to MyCato, and ten a
second was close to the limit. The user asked for a general auto-repeat in the firmware, with an acceleration that can be set.

## Decision

- **The timing is a part of its own, src/repeat.c.** It knows nothing of TVs or keys: it says when to press and when to let
  go, and whoever uses it does that. The TV remote is the first to use it, for any key or consumer control.
- **A speed is three numbers:** presses a second at first, presses a second at the end, and the time from the one to the
  other, which goes evenly. The end may be the slower one.
- **There is one for arrows, one for volume and one for channel,** kept on the Cato, and so in its backups: 3 to 10 a second
  over 5 s, and twice 2.5 to 5 over 3 s. `repeat` shows and changes them. In MyCato they are under the gear beside the TV's brand.
- **`tv repeat` starts it and keeps it going.** It stops 1.5 s after it was last asked for, with `tv release`, with anything
  else pressed, when another TV is chosen, after as many presses as were asked for, or if the TV can't be reached. Asked again
  after it is over, it says so, and does not start anew.
- **Each press lasts 40 ms,** or half the time to the next if that is less, and is always let go before the next. A press that
  finds no free buffer is late, not lost; those missed are not made up for.
- **With older firmware MyCato still sends each press itself,** five a second at most, and shows no speeds.

## Alternatives considered

- **The speeds with each command, kept in the browser:** another browser, or a helper, would have others.
- **Speeds for each TV:** they suit the person more than the TV. It can be added if that turns out wrong.
- **Going on until `tv release`, however long:** if MyCato goes away with the volume going up, nobody can stop it.
- **A thread for it:** the system work queue does it with no memory of its own. Another task there can make a press a little
  late.

## Consequences

- If the connection to MyCato stalls, a repeat goes on for up to 1.5 s: 15 presses at ten a second.
- Presses go at an even pace however slow that connection is.
- Keys sent to computers, taps and gestures do not use it yet.
