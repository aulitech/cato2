# 9. Files on the QSPI flash, stored only when checked

- **Status:** Accepted (area reduced by layout 3)
- **Date:** 2026-11-28
- **Part:** firmware, MyCato
- **Source:** commits 9bc9668, edadd67

## Context

The Cato has 2 MB of QSPI flash. Recordings, models and settings files need
a place, and transfers over Bluetooth can be cut off at any point.

## Decision

- LittleFS on the QSPI flash, reached by the firmware, the `files` shell
  command and MCUmgr file transfer.
- One lock, and one transfer at a time.
- An upload goes under a temporary name and is renamed into place only when
  its size and CRC-32 match. A download is checked against the CRC-32 the
  Cato gives first.
- Files in use are left alone. Leftovers are removed at start.

## Consequences

- A cut transfer never leaves a half-written file under the real name.
- Since layout 3 the files have 1148 KB, and moving to layout 3 erased
  them ([26](0026-flash-layout-3-upgrade-slot-on-qspi.md)).
- Files are the Cato user's alone: a helper cannot reach them
  ([30](0030-helper-control-and-approvals.md)).
