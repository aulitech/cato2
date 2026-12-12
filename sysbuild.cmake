# SPDX-License-Identifier: MIT
#
# Produce build/usb-upgrade.uf2: MCUboot plus the signed application in one
# file, for drag-and-drop onto the Adafruit UF2 bootloader drive. It starts
# right after the MBR, where a board as it comes has the SoftDevice: the
# bootloader writes over that and from then on starts MCUboot instead. The per-image
# zephyr.uf2 files are not enough on their own (the application one is
# unsigned, so MCUboot would refuse to boot it).

# MCUboot's own LED while it swaps images: a module added to its build only.
set(mcuboot_EXTRA_ZEPHYR_MODULES ${CMAKE_CURRENT_LIST_DIR}/mcuboot_hooks CACHE INTERNAL "")

set(usb_upgrade_hex ${CMAKE_BINARY_DIR}/usb-upgrade.hex)
set(usb_upgrade_uf2 ${CMAKE_BINARY_DIR}/usb-upgrade.uf2)
set(usb_upgrade_blank ${CMAKE_BINARY_DIR}/usb-upgrade-blank.hex)

# The file also erases the end of slot 0, the two pages no image reaches
# (CONFIG_ROM_END_OFFSET): the last, where MCUboot keeps its notes on the
# slot, so that what a Cato had there before (another layout's data, or the
# notes of an earlier swap) is not read as an image waiting or a swap under
# way, and the one below it, which a swap moves the image through. Slot 0
# ends at 0xe8000, below the 0xea000 from which the UF2 bootloader refuses to
# write (it keeps that for the application's own data). Slot 1 is on the
# QSPI flash, which the bootloader cannot write at all.
set(usb_upgrade_blank_ranges 0xe6000:0xe8000)

add_custom_target(usb_upgrade_uf2 ALL
  COMMAND ${PYTHON_EXECUTABLE} ${CMAKE_CURRENT_LIST_DIR}/tools/blank_hex.py
          ${usb_upgrade_blank} ${usb_upgrade_blank_ranges}
  COMMAND ${PYTHON_EXECUTABLE} ${ZEPHYR_BASE}/scripts/build/mergehex.py
          -o ${usb_upgrade_hex}
          ${CMAKE_BINARY_DIR}/mcuboot/zephyr/zephyr.hex
          ${CMAKE_BINARY_DIR}/${DEFAULT_IMAGE}/zephyr/zephyr.signed.hex
          ${usb_upgrade_blank}
  COMMAND ${PYTHON_EXECUTABLE} ${ZEPHYR_BASE}/scripts/build/uf2conv.py
          -c -f 0xada52840 -o ${usb_upgrade_uf2} ${usb_upgrade_hex}
  DEPENDS mcuboot ${DEFAULT_IMAGE}
  COMMENT "Generating usb-upgrade.uf2"
  VERBATIM
)

# Produce build/cato.zip: the Bluetooth (OTA) upgrade package, which the SDK
# builds as dfu_application.zip, under the name it is published with.
add_custom_target(cato_zip ALL
  COMMAND ${CMAKE_COMMAND} -E copy
          ${CMAKE_BINARY_DIR}/dfu_application.zip ${CMAKE_BINARY_DIR}/cato.zip
  DEPENDS dfu_application_zip
  COMMENT "Generating cato.zip"
  VERBATIM
)
