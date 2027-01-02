# Reference documents

What the makers of the Cato's parts say about them. The code follows these, and
its comments name them.

This repository is public, and most of these documents are copyrighted with no
right to republish them. Those are linked here, not included. A maintainer may
keep copies in `docs/reference/local/`, which Git ignores; they are in `reference/`
of the private `cato2-reports` repository too.

## Included

| Document | Revision | Why it may be here |
| --- | --- | --- |
| [Schematic of the XIAO nRF52840 Plus](XIAO-nRF52840-Plus-v1.0-schematic.pdf), with the Sense's motion sensor and microphone. By Seeed Studio, [from its wiki](https://files.seeedstudio.com/wiki/XIAO-BLE/Seeed_Studio_XIAO_nRF52840_Plus_SCH_PCB_v1.1.zip), unaltered | v1.0, 2024-10-29 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), as its title block says. Not under this repository's MIT licence |
| [BQ25100 and BQ25101 charger](BQ25101-charger-datasheet.pdf), by Texas Instruments, [from Seeed's wiki](https://files.seeedstudio.com/wiki/XIAO-BLE/BQ25101.pdf) | SLUSBV8C, November 2014 | its notice permits copies that are unaltered and keep the notices |

Seeed also has [the design files](https://files.seeedstudio.com/wiki/XIAO-BLE/Seeed_Studio_XIAO_nRF52840_Plus.zip)
(KiCad), which give the parts' values. The schematic above leaves them out.

## Linked

| Document | Revision | Used for |
| --- | --- | --- |
| [LSM6DS3TR-C datasheet](https://www.st.com/resource/en/datasheet/lsm6ds3tr-c.pdf), ST | DocID030071 Rev 3 | the motion sensor's registers (`src/imu.c`) |
| [AN5130](https://www.st.com/resource/en/application_note/an5130-lsm6ds3trc-alwayson-3d-accelerometer-and-3d-gyroscope-stmicroelectronics.pdf), ST: using the LSM6DS3TR-C | Rev 1 | taps, tilt, free fall, steps, significant motion |
| [AN5040](https://www.st.com/resource/en/application_note/an5040-lsm6dsl-alwayson-3d-accelerometer-and-3d-gyroscope-stmicroelectronics.pdf), ST: the same for the LSM6DSL, a near relative | Rev 3 | significant motion ([decision 137](../decisions/0137-how-many-steps-make-a-significant-motion-is-set-in-mycato.md)) |
| [DT0053](https://www.st.com/resource/en/design_tip/dt0053-6point-tumble-sensor-calibration-stmicroelectronics.pdf), ST: 6-point tumble calibration | Rev 1 | calibrating the accelerometer |
| [DT0058](https://www.st.com/resource/en/design_tip/dt0058-computing-tilt-measurement-and-tiltcompensated-ecompass-stmicroelectronics.pdf), ST: computing tilt | Rev 3 | orientation |
| [DT0059](https://www.st.com/resource/en/design_tip/dt0059-ellipsoid-or-sphere-fitting-for-sensor-calibration-stmicroelectronics.pdf), ST: ellipsoid or sphere fitting | Rev 3 | calibrating the accelerometer |
| [DT0060](https://www.st.com/resource/en/design_tip/dt0060-exploiting-the-gyroscope-to-update-tilt-measurement-and-ecompass-stmicroelectronics.pdf), ST: updating tilt with the gyroscope | Rev 3 | orientation |
| [DT0105](https://www.st.com/resource/en/design_tip/dt0105-1point-or-3point-tumble-sensor-calibration-stmicroelectronics.pdf), ST: 1-point or 3-point tumble calibration | Rev 2 | calibrating the accelerometer |
| [DT0106](https://www.st.com/resource/en/design_tip/dt0106-residual-linear-acceleration-by-gravity-subtraction-to-enable-deadreckoning-stmicroelectronics.pdf), ST: taking gravity out of the acceleration | | linear acceleration |
| [P25Q16H](https://files.seeedstudio.com/wiki/github_weiruanexample/Flash_P25Q16H-UXH-IR_Datasheet.pdf), Puya: the QSPI flash | 2020-07-20 | files, and the upgrade slot |
| [WMM7035DTTJ0](https://files.seeedstudio.com/wiki/XIAO-BLE/mic_WMM7035DTTJ0_Datasheet.pdf.pdf), Will Semiconductor: the microphone Seeed's wiki names. The schematic names an MSM261D3526H1CPM | | `src/mic.c` |
| [nRF52840](https://docs.nordicsemi.com/bundle/ps_nrf52840/page/keyfeatures_html5.html), Nordic: the processor | | everything |

The battery's specification (HS501520, document HS-SD-0101 of 2025-07-01) came from
the supplier by email. It is not published, so there is no link.

## The battery in figures

From that specification, with what it means for the Cato:

| | Specification | The Cato |
| --- | --- | --- |
| Capacity | 120 mAh, 3.7 V | |
| Charging | to 4.2 V, at 60 mA (0.5 C) at most | 50 mA. **Never drive P0.13 low: that makes it 100 mA** |
| End of charging | when the current is down to 2.4 mA (0.02 C) | the charger ends at about 5 mA, a tenth of its current |
| Discharging | at 120 mA (1 C) at most, down to 2.75 V | sleeps at 3.3 V (`src/battery.c`) |
| Protection circuit in the battery | cuts off at 2.4 V, and above 4.28 V | |
| Temperature | charging 0 to 45 °C, discharging -10 to 60 °C | not measured: a fixed resistor stands in for the charger's sensor |
| Life | at least 300 full cycles to 80 % of its capacity | |
| Storage | at 3.6 to 3.9 V, charged at least every six months | |

The specification gives 1 C (120 mA) for "rapid charge" too, but 0.5 C as the
highest charging current. The lower one counts here.

## Our own design notes

- [The Control channel](../control-channel.md)
- [The archive](../archive.md)
- [Design decisions](../decisions/README.md)
