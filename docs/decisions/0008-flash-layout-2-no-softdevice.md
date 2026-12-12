# 8. Flash layout 2: no SoftDevice

- **Status:** Superseded by [26](0026-flash-layout-3-upgrade-slot-on-qspi.md)
- **Date:** 2026-11-28
- **Part:** firmware
- **Source:** commits 9bc9668, edadd67

## Context

The first layout kept room for Nordic's SoftDevice after the MBR, as the
UF2 bootloader expects, though Zephyr has its own Bluetooth stack. That left
each image slot 368 KB.

## Decision

- No SoftDevice. MCUboot sits right after the MBR, cut down to fit 20 KB.
  The UF2 bootloader starts whatever follows the MBR when it finds no
  SoftDevice.
- Two internal slots of 460 KB each; settings get the 32 KB their store
  uses.
- `version` says where the image runs from. Each build's manifest says which
  layout it is for. MyCato offers a build for a newer layout over USB only,
  and one for an older layout not at all.
- The firmware carries its settings across on the first start after the
  move.

## Consequences

- Moving layout takes one USB upgrade, which also writes MCUboot.
- By firmware 0.16.7 the image filled 97% of its slot, which led to
  layout 3.
