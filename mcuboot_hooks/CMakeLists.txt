# SPDX-License-Identifier: MIT
#
# MCUboot calls mcuboot_status_change() as it goes (CONFIG_MCUBOOT_ACTION_HOOKS,
# sysbuild/mcuboot.conf): swap_led.c pulses the LED yellow while it swaps.
if(CONFIG_MCUBOOT_ACTION_HOOKS)
  zephyr_library()
  zephyr_library_sources(swap_led.c)
  zephyr_library_include_directories(${ZEPHYR_MCUBOOT_MODULE_DIR}/boot/bootutil/include)
endif()
