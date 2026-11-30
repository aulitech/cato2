#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Builds recovery.uf2: a board back to the legacy Cato firmware and layout,
with its settings and files wiped. See README.md in this folder.

    make_recovery.py --app auli_cato_v1.0.1_87300_OOTB.uf2 \\
        --softdevice s140_nrf52_7.3.0_softdevice.hex \\
        --wiper wiper.bin -o recovery.uf2

The file holds, every page of it written in full so that nothing of what was
there before is left in them:

    0x01000  the SoftDevice (S140 7.3.0), as the legacy layout had it
    0x27000  the legacy firmware, with its reset vector pointed at the wiper
    0xE8000  the wiper, its config at the end of the page
    0xE9000  the firmware's first page as built, which the wiper puts back

The UF2 bootloader takes nothing from 0xEA000 up, nor the MBR below 0x1000.
"""

import argparse
import struct
import sys

PAGE = 0x1000
MBR_END = 0x1000
APP_START = 0x27000
WIPER_START = 0xE8000
ORIGINAL_PAGE = 0xE9000
UF2_LIMIT = 0xEA000  # the bootloader keeps what is above for the application's data

SD_MAGIC = 0x51B1E5DB
SD_INFO = MBR_END + 0x2000
SD_ID = 140  # S140
SD_VERSION = 7003000  # 7.3.0

WIPER_MAGIC = 0x52435652  # wiper.c
CONFIG_SIZE = 8

UF2_MAGIC_START0 = 0x0A324655
UF2_MAGIC_START1 = 0x9E5D5157
UF2_MAGIC_END = 0x0AB16F30
UF2_FLAG_FAMILY = 0x00002000
FAMILY_NRF52840 = 0xADA52840
UF2_PAYLOAD = 256


def fail(message):
    sys.exit(f"make_recovery: {message}")


def read_uf2(path):
    """{address: bytes} of every block, checked to be for the nRF52840."""
    data = open(path, "rb").read()
    if not data or len(data) % 512:
        fail(f"{path} is not a UF2 file")
    memory = {}
    for offset in range(0, len(data), 512):
        block = data[offset:offset + 512]
        start0, start1, flags, address, size, _, _, family = struct.unpack("<8I", block[:32])
        (end,) = struct.unpack("<I", block[508:])
        if (start0, start1, end) != (UF2_MAGIC_START0, UF2_MAGIC_START1, UF2_MAGIC_END):
            fail(f"{path}: block {offset // 512} is not a UF2 block")
        if not flags & UF2_FLAG_FAMILY or family != FAMILY_NRF52840:
            fail(f"{path}: block {offset // 512} is not for the nRF52840")
        memory[address] = block[32:32 + size]
    return memory


def contiguous(memory, path):
    """The blocks as one image, and where it starts."""
    addresses = sorted(memory)
    image = bytearray()
    for address in addresses:
        if address != addresses[0] + len(image):
            fail(f"{path} has a gap at 0x{addresses[0] + len(image):x}")
        image += memory[address]
    return addresses[0], bytes(image)


def read_hex(path):
    """An Intel HEX file as {address: byte value}."""
    memory = {}
    base = 0
    for number, line in enumerate(open(path), 1):
        line = line.strip()
        if not line:
            continue
        if not line.startswith(":"):
            fail(f"{path}:{number} is not Intel HEX")
        raw = bytes.fromhex(line[1:])
        if sum(raw) & 0xFF:
            fail(f"{path}:{number}: bad checksum")
        length, address, kind = raw[0], int.from_bytes(raw[1:3], "big"), raw[3]
        payload = raw[4:4 + length]
        if kind == 0:
            for i, value in enumerate(payload):
                memory[base + address + i] = value
        elif kind == 1:
            break
        elif kind == 2:
            base = int.from_bytes(payload, "big") << 4
        elif kind == 4:
            base = int.from_bytes(payload, "big") << 16
    return memory


def word(image, offset):
    return struct.unpack_from("<I", image, offset)[0]


def round_up(value):
    return (value + PAGE - 1) // PAGE * PAGE


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--app", required=True, help="the legacy firmware's UF2 (from 0x27000)")
    parser.add_argument("--softdevice", required=True, help="s140_nrf52_7.3.0_softdevice.hex")
    parser.add_argument("--wiper", required=True, help="wiper.bin, linked at 0xE8000")
    parser.add_argument("-o", "--output", required=True)
    args = parser.parse_args()

    # The SoftDevice, checked to be the one the legacy bootloader reports.
    hex_memory = read_hex(args.softdevice)
    softdevice = bytearray(b"\xff" * (APP_START - MBR_END))
    for address, value in hex_memory.items():
        if MBR_END <= address < APP_START:
            softdevice[address - MBR_END] = value
        elif address >= APP_START:
            fail(f"{args.softdevice} has data at 0x{address:x}, past the SoftDevice's space")
    info = SD_INFO - MBR_END
    if word(softdevice, info + 4) != SD_MAGIC:
        fail(f"{args.softdevice} is not a SoftDevice")
    if word(softdevice, info + 8) != APP_START:
        fail(f"{args.softdevice} ends at 0x{word(softdevice, info + 8):x}, not 0x{APP_START:x}")
    if word(softdevice, info + 0x10) != SD_ID or word(softdevice, info + 0x14) != SD_VERSION:
        fail(f"{args.softdevice} is not S140 7.3.0")

    # The firmware.
    start, app = contiguous(read_uf2(args.app), args.app)
    if start != APP_START:
        fail(f"{args.app} starts at 0x{start:x}: a legacy Cato firmware starts at 0x{APP_START:x}")
    app_end = round_up(APP_START + len(app))
    if app_end > WIPER_START:
        fail(f"{args.app} runs into the wiper at 0x{WIPER_START:x}")
    app = bytearray(app + b"\xff" * (app_end - APP_START - len(app)))
    stack, reset = word(app, 0), word(app, 4)
    if not 0x20000000 < stack <= 0x20040000 or not APP_START < reset < app_end or not reset & 1:
        fail(f"{args.app} does not start with a vector table")
    original = bytes(app[:PAGE])
    struct.pack_into("<I", app, 4, WIPER_START | 1)  # Thumb

    # The wiper, and its config.
    wiper = open(args.wiper, "rb").read()
    if len(wiper) > PAGE - CONFIG_SIZE:
        fail(f"{args.wiper} is {len(wiper)} bytes: at most {PAGE - CONFIG_SIZE}")
    wiper_page = bytearray(wiper + b"\xff" * (PAGE - len(wiper)))
    struct.pack_into("<II", wiper_page, PAGE - CONFIG_SIZE, WIPER_MAGIC, app_end)

    regions = [
        (MBR_END, bytes(softdevice)),
        (APP_START, bytes(app)),
        (WIPER_START, bytes(wiper_page)),
        (ORIGINAL_PAGE, original),
    ]
    assert all(address % PAGE == 0 and len(data) % PAGE == 0 and address + len(data) <= UF2_LIMIT
               for address, data in regions)

    blocks = [(address + offset, data[offset:offset + UF2_PAYLOAD])
              for address, data in regions
              for offset in range(0, len(data), UF2_PAYLOAD)]
    with open(args.output, "wb") as out:
        for number, (address, payload) in enumerate(blocks):
            header = struct.pack("<8I", UF2_MAGIC_START0, UF2_MAGIC_START1, UF2_FLAG_FAMILY,
                                 address, UF2_PAYLOAD, number, len(blocks), FAMILY_NRF52840)
            out.write(header + payload + b"\x00" * (476 - UF2_PAYLOAD) +
                      struct.pack("<I", UF2_MAGIC_END))

    print(f"{args.output}: {len(blocks)} blocks. SoftDevice 0x{MBR_END:x}-0x{APP_START:x}, "
          f"firmware 0x{APP_START:x}-0x{app_end:x} (reset vector 0x{reset:x} -> wiper), "
          f"wiper 0x{WIPER_START:x}, wipes from 0x{app_end:x}")


if __name__ == "__main__":
    main()
