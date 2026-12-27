# 62. Readings from the IMU's FIFO, and pointer smoothing

- **Status:** Accepted
- **Date:** 2026-12-22
- **Part:** Firmware and MyCato
- **Source:** firmware 0.20.1, web app 0.25.1

## Context

The user found the pointer jumpy. The sensor thread polled the IMU 100 times
a second while the chip makes 104 readings a second, so about one in 25 was
never seen and now and then one was read twice. Each was paired with the
time the thread happened to run, to the millisecond. The turn rate went
straight into the pointer's quadratic gain, unsmoothed, so every jolt and
tremor above the dead zone was magnified, more so at the higher speeds the
Calibrate tab often sets.

## Decision

- **FIFO.** While anything wants the readings, the chip keeps each one,
  gyroscope then accelerometer, in its FIFO at the slower of their rates,
  104 Hz at most, in continuous mode. The FIFO threshold, one whole reading,
  raises INT1, and the sensor thread reads every reading waiting, each with
  the chip's own spacing (1/104 s).
- **INT1 is shared.** The XIAO wires only INT1, which the 6D position, taps
  and the chip's gestures already use, latched and taken as a level. While
  streaming, the interrupt wakes the sensor thread instead of the 6D read.
  After reading the FIFO the thread looks at INT1: still high means an event
  is latched (or the next reading came already), and the 6D read runs, which
  reads the events and turns the interrupt on again; low, and the interrupt
  goes on at once. The changes are made with the 6D lock held, so the sleep
  commands' hold on INT1 is never undone.
- **One report a batch.** Readings read together each go through the zero
  offset, orientation, gestures and the rest, but their pointer movement is
  sent as one report, so a batch does not arrive as a burst. As a rule a
  batch is one reading.
- **Falling behind.** More than 32 readings waiting (about 0.3 s), an
  overrun, or a sensor's rate changed: the FIFO starts afresh, rather than
  land a late lump of movement, as the polling did by not catching up.
- **Fallback.** If the FIFO cannot start (a sensor off, the IMU not up), the
  readings are polled as before, and the FIFO is tried again each second.
  No reading for five periods: the FIFO is started again, in case the chip
  was reset from the shell.
- **Not saved.** `imu save` stores the FIFO off and the data signals off
  INT1, and they are applied so at boot: the FIFO is streaming's alone, and
  running from boot with nothing reading it would hold INT1 high.
- **Smoothing** (`hid pointer smooth <0-10>`, the Pointer tab's **Smoothing**):
  a low-pass filter on the pointer's turn rates whose cut-off rises with the
  turning speed, after the 1€ filter (Casiez, Roussel and Vogel, CHI 2012).
  The cut-off when nearly still is 10 Hz divided by the level; each deg/s of
  turning adds 0.1 Hz; the speed that sets it is itself smoothed at 5 Hz, so
  that a jolt does not open it at once. It comes before the dead zone, so a
  jolt smoothed below the dead zone does not move the pointer. Kept for each
  paired device with the other pointer settings and synced with them.
- **Default 5**: 2 Hz when nearly still, 4 Hz at 20 °/s. Simulated with a
  5 Hz tremor, it leaves about 40% of the tremor in a slow turn and two thirds
  at 30 °/s, and a turn of 10 °/s reaches 63% of its pace in about 60 ms. Devices with settings from earlier firmware get 5 too, as
  the change is meant to reach the pointer that is jumpy now. Settings format
  3; format 2 records, one byte shorter, are read with the default.

## Consequences

- The pointer is smoother in slow turns, with a little lag; fast turns are
  much as before. A wearer who wants the old feel sets Smoothing to 0.
- The processor wakes on the chip's readings rather than its own timer,
  about as often as before.
- A 6D, tap or gesture event can wait for the sensor thread to read the FIFO
  first: a few milliseconds as a rule.
- The Calibrate tab still works out acceleration without the dead zone
  (`usualRate` in start.js); that is unchanged here.
