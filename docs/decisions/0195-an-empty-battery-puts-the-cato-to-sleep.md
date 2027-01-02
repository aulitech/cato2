# 195. An empty battery puts the Cato to sleep

- **Status:** Accepted
- **Date:** 2027-01-02
- **Part:** firmware
- **Source:** src/battery.c (`cutoff_check()`, firmware 0.33.5)

## Context

The firmware measured the battery and did nothing about a low one. A Cato ran on until the battery's own protection stopped
it, if it has any. A lithium battery emptied that far loses capacity, and may not charge again.

## Decision

- **Off USB, six readings in a row at 3.3 V or below, 20 s apart, power the Cato down.** That is the level shown as 0 %.
  Two minutes, so that a moment's load doesn't count.
- **USB power starts it again,** which the chip does by itself. The reset button does too, and gives two minutes more.
- **A reading below 2.5 V doesn't count:** no battery that low runs a Cato, so it is not the battery's.

## Alternatives considered

- **Wake by motion or button 1 too.** Each needs current while asleep, or starts a Cato that has nothing left.
- **A higher level, to keep something back.** The time between 3.5 V and 3.3 V is the user's, who may have no charger near.

## Consequences

- The pointer stops when the battery is empty, a little sooner than before. MyCato, and a computer or phone that shows the
  Cato's battery, show it coming.
- Asleep, the Cato still draws a little: left for weeks, the battery goes down further.
- Not yet tried on a Cato with an empty battery.
