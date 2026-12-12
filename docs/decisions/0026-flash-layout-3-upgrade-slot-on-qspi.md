# 26. Flash layout 3: the upgrade slot on the QSPI flash

- **Status:** Accepted; supersedes [8](0008-flash-layout-2-no-softdevice.md)
- **Date:** 2026-12-11
- **Part:** firmware, MyCato
- **Source:** commits 4eeb2cd (PR #83), 2b63527 (PR #84); README "Flash
  layout"

## Context

The firmware filled 97% of its 460 KB slot. Link-time optimisation and
three unused shell commands bought 27 KB (to 91%), but not room to grow.
Nothing else measured was worth it.

## Decision

- Internal flash: MCUboot 24 KB at `0x1000` (now with the QSPI driver),
  slot 0 900 KB at `0x7000`, settings 48 KB at `0xE8000`.
- QSPI flash: slot 1 (the upgrade being received) 900 KB at `0x0`, files
  1148 KB after it.
- Moving to layout 3 takes one USB upgrade. The firmware copies layout 2's
  settings, as a CRC-checked list, to the start of QSPI slot 1, rebuilds
  the new store from it and reads it back, then erases the old leftovers.
  Each step is recorded in the UICR, so a power cut resumes on the next
  start. Until it is done, Bluetooth uploads and slot erases are refused.
- Bluetooth uploads of firmware older than 0.16.8 are refused.
- MyCato offers layout 3 builds over USB only, warning that files are
  erased.

## Consequences

- Images up to 892 KB signed, over USB or Bluetooth.
- Every Cato needs one USB upgrade to move; its files are erased, its
  settings, bonds and keys are kept. Release notes must say so.
