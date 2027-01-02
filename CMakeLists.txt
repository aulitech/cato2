# SPDX-License-Identifier: MIT

cmake_minimum_required(VERSION 3.20.0)

# The Sense Plus shares the XIAO BLE Sense board definition (same nRF52840,
# LEDs, IMU and mic; the Plus only adds extra pads on the underside).
if(NOT DEFINED BOARD)
  set(BOARD xiao_ble/nrf52840/sense)
endif()

find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(xiao_nrf52840_sense_plus)

target_sources(app PRIVATE
  src/main.c
  src/backup.c
  src/battery.c
  src/blink.c
  src/bonds.c
  src/button.c
  src/clock.c
  src/crash.c
  src/files.c
  src/free.c
  src/gesture.c
  src/hid.c
  src/control.c
  src/imu.c
  src/link.c
  src/pad.c
  src/peerinfo.c
  src/profile.c
  src/reset.c
  src/sleep.c
  src/stale.c
  src/standby.c
  src/start.c
  src/storage_layout.c
  src/tap.c
)

# Optional parts (Kconfig): left out of builds that do without them.
target_sources_ifdef(CONFIG_APP_MIC app PRIVATE src/mic.c)
target_sources_ifdef(CONFIG_APP_BATTERY_TEST app PRIVATE src/drain.c)
target_sources_ifdef(CONFIG_APP_TV app PRIVATE src/repeat.c src/tv.c)

# Stops a build whose memory reaches the place where crashes are recorded.
zephyr_linker_sources(SECTIONS src/crash_record.ld)

# The Control channel (src/control.c) is an MCUmgr transport of its own, and
# uses the SDK's reassembly of packets that come in pieces, whose header is the
# SDK's own.
zephyr_include_directories(${ZEPHYR_BASE}/subsys/mgmt/mcumgr/transport/include)
# MCUmgr's image upload request (src/storage_layout.c), whose header includes MCUboot's.
target_include_directories(app PRIVATE ${ZEPHYR_MCUBOOT_MODULE_DIR}/boot/zephyr/include)
