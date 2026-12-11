# 6. Mouse and keyboard settings for each paired device

- **Status:** Accepted
- **Date:** 2026-11-28
- **Part:** firmware, MyCato
- **Source:** commits 6087f84, 554028b

## Context

One Cato is paired with several devices (a laptop, a tablet, a TV), and
each wants different settings: a TV needs no pointer, a laptop no sensor
reports.

## Decision

- Which HID reports are sent, the sensor rate and the pointer settings are
  kept for each bond, and go with it when it is removed.
- `hid peer <n>` chooses which device the other `hid` commands are about.
- A Cato upgraded from earlier firmware gives every device the settings it
  had.

## Consequences

- `hid peer` is shared state: two commands from different places can
  interleave and change the wrong device. MyCato serialises its per-device
  commands (Start tab, firmware 0.16.9), and helper sessions hold the peer
  choice while they change it ([30](0030-helper-control-and-approvals.md)).
  A command typed in the USB console can still interleave; that race is
  open.
