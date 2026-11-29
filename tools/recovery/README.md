# recovery.uf2: back to the legacy Cato firmware

`recovery.uf2` puts a board back as a legacy Cato with firmware 1.0.1, the
flash layout that firmware runs in, and nothing kept: no settings, no paired
devices, no files. It works on a board running this firmware (any layout) and
on a legacy Cato.

1. Double-tap the reset button. A drive named `XIAO-SENSE` or `AULI-UPDAT`
   appears.
2. Copy `recovery.uf2` onto it.
3. The board restarts and its red LED lights while it wipes, usually under
   half a minute. Leave it plugged in. It then restarts as a legacy Cato,
   set up as on its first start (as after its own factory reset): a new
   `AULI_CATO` drive with its default files, and nothing paired.

Forget the board in the Bluetooth settings of every phone and computer it was
paired with, and pair again.

MyCato does the same with **Revert over USB** (Developer mode, beside
**Upgrade over USB**), using the copy it serves, `web/recovery.uf2`. After
rebuilding, copy the new file there.

## What is in it

| Address | Contents |
| --- | --- |
| `0x01000` | SoftDevice S140 7.3.0, which the legacy layout has there (the UF2 bootloader's own MBR at `0x00000` is left alone) |
| `0x27000` | The legacy firmware, as released, but for its reset vector, which points at the wiper |
| `0xE8000` | The wiper (`wiper.c`), and its settings at the end of the page |
| `0xE9000` | The firmware's first page as released, for the wiper to put back |

Every page in the file is written whole, padding included, so nothing of
what the pages held before is left in them.

The UF2 bootloader writes nothing from `0xEA000` up, where both firmwares keep
their settings (`0xEC000`–`0xF4000`), and cannot reach the 2 MB QSPI flash
chip, where both keep their files. That is the wiper's job, on the first start
after the copy:

1. It erases the whole QSPI chip, first waking it from the deep power-down
   this firmware leaves it in.
2. It erases the internal flash from the end of the legacy firmware to the
   UF2 bootloader (`0xF4000`), but for its own two pages: the settings of
   either firmware and anything left over from this firmware's slots.
3. Running from RAM, it puts the firmware's first page back as released,
   erases its own two pages, and restarts.

The bootloader then starts the legacy firmware, which formats its drive and
writes its default settings, as it does after its own factory reset.

A power cut before step 3 does no harm: the wiper runs again on the next
start. In step 3, a cut after the first page is erased and before it is
rewritten leaves no firmware the bootloader will start, so it stays in USB
mode: copy the file again. A cut after the page is rewritten leaves only the
wiper's two pages behind, which nothing uses.

The UF2 bootloader, the MBR, the bootloader's own settings page, and the UICR
are not touched.

## Building it

```
tools/recovery/build.sh auli_cato_v1.0.1_87300_OOTB.uf2 s140_nrf52_7.3.0_softdevice.hex build/recovery.uf2
```

- **The legacy firmware**: a release of
  [aulitech/z_cato](https://github.com/aulitech/z_cato/releases), for
  example `gh release download v1.0.1 -R aulitech/z_cato`. 1.0.1 comes with
  four gesture models: `87300_OOTB` (the release script's default),
  `89496_OOTB2`, `89614_EarClip` and
  `89615_Glasses`. Any of them can be given.
- **The SoftDevice**: `s140_nrf52_7.3.0_softdevice.hex`, from Nordic or from
  the [Adafruit nRF52 bootloader](https://github.com/adafruit/Adafruit_nRF52_Bootloader)
  (`lib/softdevice/s140_nrf52_7.3.0/`). The legacy bootloader reports S140
  7.3.0. The script checks that it is that one.
- `arm-none-eabi-gcc` (or `CC`), `python3`, and an nRF Connect SDK for the
  nRF MDK and CMSIS headers (`NCS`, default `/opt/nordic/ncs/v3.4.2`).

`make_recovery.py` checks what it is given: a SoftDevice that ends at
`0x27000`, firmware that starts at `0x27000` with a vector table, and room for
the wiper.
