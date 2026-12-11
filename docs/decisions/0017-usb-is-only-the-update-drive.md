# 17. USB is only for the update drive

- **Status:** Accepted
- **Date:** 2026-12-03
- **Part:** firmware, MyCato
- **Source:** commits 08ce837, 139193f, f2ad526 (PR #22)

## Context

MyCato reached the Cato over a USB console (Web Serial) as well as
Bluetooth, which doubled the paths to test. Upgrading over USB meant a
double-tap of a tiny reset button, which many Cato users cannot do.

## Decision

- MyCato talks to the Cato only over the Admin Link. Over USB it only
  writes firmware onto the UF2 drive (AULI-UPDAT or XIAO-SENSE).
- Upgrade over USB puts a connected Cato into update mode over the Admin
  Link, asks for the cable if needed, and installs as soon as the drive
  appears.
- `bootloader` refuses without USB power (`bootloader force` overrides),
  so a Cato is never left in update mode with no Bluetooth and no drive to
  show.
- The double-tap stays as the fallback, and the console keeps
  `bootloader`.

## Consequences

- One way in to test and support.
- A Cato too old for the Admin Link is upgraded by the double-tap; MyCato's
  Upgrade tab works with no Cato connected.
