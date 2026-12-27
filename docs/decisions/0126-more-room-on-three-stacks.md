# 126. More room on three stacks, and the crash record near the end of the RAM

- **Status:** Accepted
- **Date:** 2026-12-27
- **Part:** firmware
- **Source:** prj.conf, src/crash_record.ld, src/crash.c (firmware 0.27.1)

## Context

A stack that overflows restarts the Cato ([decision 20](0020-watchdog-and-crash-log.md)). Three came close in firmware
0.27.0, as measured on two Catos and worked out from the build:

- **Start-up** used 1,848 of its 2,048 bytes, 1.3 KB of them for the descriptions of the HID services. When it writes
  files as well, it needs up to 2.5 KB. It does so seldom: at the first start after an upgrade from firmware before
  0.18.3, for example, when it moves the names of removed devices to a file.
- **Bluetooth's receiving thread** used 1,988 of 2,240. MyCato's session keys are worked out on it.
- **The system work queue** needs up to 1.8 of its 2 KB when it saves a device's name in a file.

`kernel thread stacks` does not show the first of these, as its thread has ended by then.

There was no room for larger ones: a crash was recorded at a fixed place 624 bytes above the firmware's own memory.

## Decision

- Start-up gets 4 KB, the receiving thread 3.2 KB, and the work queue 3 KB: 4 KB more in all.
- A crash is recorded 16 KB below the end of the RAM. That is above everything the firmware, MCUboot and the UF2
  bootloader keep there, and below the stack of the last one, which comes down from the end.
- A build whose memory comes within 256 bytes of that place fails. The heap starts right after the firmware's memory, and
  its first bytes are written at every start before the record is read.

## Alternatives considered

- **The HID descriptions as constants in the flash.** It takes most of the load off start-up, but they would have to be
  written out by hand instead of with the library's macros. Worth it if RAM gets short.
- **The session keys on the Admin Link's own thread,** which has room. More to change than 1 KB is worth.
- **Room from stacks that are larger than they need to be.** Not needed while a quarter of the RAM is free.

## Consequences

- 61 of the 256 KB are free, 4 KB less than before.
- On a real Cato, start-up now uses 1,840 of 4,096 bytes, and a crash made on purpose was recorded and shown after the
  restart. That Cato has AULI's own UF2 bootloader. For the stock one, the place was chosen from its image and not tried.
