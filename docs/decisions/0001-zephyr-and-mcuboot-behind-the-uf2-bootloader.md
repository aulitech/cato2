# 1. Zephyr, with MCUboot behind the UF2 bootloader

- **Status:** Accepted
- **Date:** 2026-11-23
- **Part:** firmware
- **Source:** commits 0617b06, 8a07706; flash layout changed by [8](0008-flash-layout-2-no-softdevice.md) and [26](0026-flash-layout-3-upgrade-slot-on-qspi.md)

## Context

The Cato is a Seeed XIAO nRF52840 Sense Plus. It ships with the Adafruit UF2
bootloader, which shows a drive that takes a `.uf2` file. We wanted signed
firmware upgrades over Bluetooth, which that bootloader cannot do, without
asking anyone to use a programmer.

## Decision

- Zephyr on nRF Connect SDK v3.4.2.
- MCUboot, started by the UF2 bootloader, checks and swaps signed images.
- MCUmgr (SMP) carries upgrades over Bluetooth. A new image confirms itself
  once Bluetooth is up.
- The first flash, and any change of flash layout, is one `usb-upgrade.uf2`
  dropped onto the UF2 drive.

## Consequences

- The UF2 bootloader stays on every Cato and is the way back from anything.
  It refuses files that write above `0xEA000`, which every layout must
  respect.
- MCUboot and the slot layout can only change by a USB upgrade. Bluetooth
  upgrades replace the firmware alone.
