# 135. Bluetooth is shut down before the Cato sleeps

- **Status:** Accepted
- **Date:** 2026-12-28
- **Part:** Firmware
- **Source:** firmware 0.28.1: src/sleep.c (`bluetooth_off()`, `power_off()`)

## Context

Asleep, the Cato's chip is off (System OFF), and only a pin or the reset button starts it again.
[Issue 192](https://github.com/aulitech/cato2/issues/192) logged a restart by the watchdog that had left no record of its
own. To find out how that comes about, a Cato was told to sleep about 150 times, each time at a chosen moment, and to wake
by itself:

| Told to sleep | As firmware 0.28.0 did it | With Bluetooth's controller shut down first |
| --- | --- | --- |
| while the radio was at work | hung 14 of 14 times | woke 32 of 32 times |
| just after that | hung 2 of 3 times | woke 6 of 6 times |
| at any moment | woke 6 of 6 times | woke 11 of 11 times |

Told to power down within a radio event, or just after one, the chip does not. It sits there, neither on nor off, until the
watchdog restarts it 4 s later. That restart looks just like the one logged. The radio is at work for a small share of the
time, so it happens now and then. [Others have met it](https://devzone.nordicsemi.com/f/nordic-q-a/102889/nrf52840-sometimes-won-t-wake-up/446839)
with the same chip.

A second fault showed on the way. The pin that wakes the Cato was armed up to a second before the chip was off. A Cato that
was to sleep until moved, and was moved in that second, hung for 12 s, and then the watchdog restarted it.

## Decision

- **The controller shuts itself down first,** by its own function (`sdc_disable()`), which takes less than half a
  millisecond. Its lock is kept, so that no other thread can call it again.
- **The pin that wakes the Cato is armed last,** with all interrupts off. If the Cato was moved by then, it wakes at once.
- **The half second for a message to reach the terminal comes before the motion chip is set,** not after. So the hand that
  pressed or tapped is still by the time the Cato listens for movement.

## Alternatives considered

- **Stopping the radio directly.** Tried first: the radio, its timers, what connects them, the encryption, the interrupts,
  the fast clock and the power mode, one by one and all together. The Cato hung each time, 58 times in all.
- **`bt_disable()`.** It ends each link in turn, with all that follows from it, such as settings stored and the light on
  again. It also waits for threads, one of which may be the one that asked for the sleep.
- **A restart first, and to sleep before Bluetooth starts.** It would work without knowing anything about the controller,
  but takes longer, and the light would come on once more.

## Consequences

- Why the chip hangs is not known. The watchdog stays the safety net, and such a restart now has a reason of its own in the
  crash log ([136](0136-the-cato-says-when-and-why-it-started.md)).
- It was tried with the Cato on USB only, where the chip's fast clock never stops. On the battery alone it could differ.
- To the Cato's devices a sleep looks as it did: the Cato is gone, and they notice after a few seconds.
