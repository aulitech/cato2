# 136. The Cato says when and why it last started

- **Status:** Accepted; adds to [20](0020-watchdog-and-crash-log.md)
- **Date:** 2026-12-28
- **Part:** Firmware, MyCato
- **Source:** firmware 0.28.1: src/crash.c (`uptime`), src/crash_record.ld; web app 0.36.8: web/controls.js (Last start)

## Context

Two crash reports of one Cato were looked into ([issue 192](https://github.com/aulitech/cato2/issues/192)). The crash log
holds the last crash alone. Nothing said when the Cato had last started, or why. So a press of the reset button could not
be told from a crash that left no trace, and a sleep that had failed was logged only as "the watchdog", without a time.

## Decision

- **A new command, `uptime`,** says how long the Cato has run, since when, what started it and, where known, how the run
  before it ended: its firmware, how long it ran, and until when.
- **The Cato keeps a note of the run under way** in RAM that survives a restart: its version, how long it has run, the
  time, and whether it was told to sleep. It is brought up to date each second.
- **A restart by the watchdog that could not be recorded takes its time from that note.** One that came as the Cato was
  going to sleep has a reason of its own: "told to sleep, the Cato did not power down".
- **MyCato shows it** as "Last start", above the crash log in Developer mode. Problem reports and remote diagnostics have
  it too, and a helper may read it without having control.

## Alternatives considered

- **A note in flash,** which would survive a sleep. It would wear the flash and make each start slower, for something
  that is needed only now and then.
- **RAM that stays powered during sleep.** It would cost battery the whole time that the Cato sleeps.

## Consequences

- After a sleep, or without power, the run before is not known. What woke the Cato is.
- The time is there only once MyCato has told it to the Cato.
