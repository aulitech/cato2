<img src="brand/aulitech-tile.svg" width="72" height="72" alt="AULI">

# cato2

Firmware for the Cato, a
[Seeed Studio XIAO nRF52840 Sense Plus](https://wiki.seeedstudio.com/XIAO_BLE/),
built on Zephyr and the nRF Connect SDK, and **MyCato**, the web app that sets
it up, controls it and upgrades it (<https://cng.auli.tech>, source in
`web/`).

## Contents

<!-- Each ## and ### heading below, in order: a new, renamed or moved one changes here too. -->

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Build target](#build-target)
- [Build](#build)
  - [Builds (variants)](#builds-variants)
- [First flash (USB)](#first-flash-usb)
- [Console](#console)
  - [Blink](#blink)
  - [Name](#name)
  - [Battery](#battery)
  - [Battery tests](#battery-tests)
  - [Restart, version and factory reset](#restart-version-and-factory-reset)
  - [Free memory](#free-memory)
  - [IMU](#imu)
  - [Pairing](#pairing)
  - [HID: mouse, keyboard, consumer control and sensors](#hid-mouse-keyboard-consumer-control-and-sensors)
  - [Profiles](#profiles)
  - [Taps](#taps)
  - [Gestures](#gestures)
  - [Start](#start)
  - [Files](#files)
  - [Online backup](#online-backup)
  - [Microphone](#microphone)
  - [TV remote](#tv-remote)
  - [Sleep](#sleep)
  - [Connecting](#connecting)
  - [Bluetooth: what goes out first](#bluetooth-what-goes-out-first)
- [Firmware upgrade](#firmware-upgrade)
  - [Upgrading over Bluetooth](#upgrading-over-bluetooth)
  - [Upgrading over USB](#upgrading-over-usb)
  - [Upgrading a legacy Cato](#upgrading-a-legacy-cato)
- [Helper sessions](#helper-sessions)
- [Reporting a problem (Help)](#reporting-a-problem-help)
  - [Setting it up](#setting-it-up)
- [Published builds: the catalog](#published-builds-the-catalog)
- [Logo and icons](#logo-and-icons)
- [Branches and versions](#branches-and-versions)
- [Signing key](#signing-key)
- [Flash layout](#flash-layout)
  - [Catos with earlier layouts](#catos-with-earlier-layouts)
  - [Back to the legacy firmware](#back-to-the-legacy-firmware)
- [Before shipping a product](#before-shipping-a-product)
- [License](#license)

## What it does

- **Console** – the Zephyr shell and log output over USB serial, and over
  MyCato's Control channel
- **OTA upgrade** – MCUmgr/SMP over MyCato's Control channel, with MCUboot
  swapping in the new image and reverting it if it fails to start
- **Control channel** – MyCato's own way to the Cato: a second Bluetooth
  identity that nothing pairs, with a key set up once per browser and every
  frame encrypted (`src/control.c`, `docs/control-channel.md`)
- **Pairing** – for computers, phones and TVs using the Cato as a mouse,
  keyboard or remote: up to ten paired devices are remembered and four can
  be connected at once, beside MyCato
- **HID** – the Cato is a Bluetooth mouse, keyboard and media remote
  (consumer control), reports which way up it is, and streams its
  accelerometer, gyroscope and fused orientation as HID sensor reports
- **No debug probe needed** – MCUboot is chain-loaded by the Cato's stock
  Adafruit UF2 bootloader, so the first flash is drag-and-drop, or one button
  in MyCato
- **No SoftDevice** – the 152 KB it took goes to the firmware, and MCUboot is
  cut down to 24 KB
- **Room to grow** – the upgrade slot is on the QSPI flash, so the running
  firmware has 900 KB of the chip's own flash (it uses about 423 KB)
- **Files** – a file system on the Cato's QSPI flash (1148 KB, after the upgrade slot),
  shared safely by the firmware, the shell and MyCato over Bluetooth
- **Microphone** – the PDM microphone streamed over Bluetooth, which MyCato's
  Mic tab records, plays, shows and saves as WAV files
- **TV remote** – the Cato pairs with a TV as its Bluetooth keyboard and
  remote, and MyCato's TV tab presses any consumer control or key on it
- **Builds** – the microphone and the TV remote are optional, and every
  firmware version is published in a few builds; MyCato's Upgrade (General tab, Select different version) installs
  any of them, from the catalog kept as GitHub releases

The app blinks the RGB LED and adds shell commands to set the blink
pattern (`blink`), rename the Cato (`name`), manage paired devices (`bonds`),
read and fully configure the built-in LSM6DS3TR-C IMU (`imu`, and `accel`
for one reading), read the battery (`battery`), list and manage files
(`files`), set the microphone's gain (`mic`), send mouse, keyboard and
consumer control input and move the pointer by turning the Cato (`hid`), set what
taps do and the Pointer tab's mouse buttons (`tap`), work a paired TV (`tv`),
see MyCato's Admin Link and its keys (`control`) and the Bluetooth links
(`link`), show why it last restarted by itself (`crash`), show when and why it last started (`uptime`), show the date and time (`clock`), make an online backup (`backup`), show how much of its memory is free (`free`), sleep until reset or motion (`sleep`), restart (`reboot`), show the
firmware version and build (`version`), return to factory defaults
(`factory_reset`), and restart into the USB bootloader (`bootloader`).

> **Verified on hardware** (XIAO nRF52840 Sense, UF2 bootloader 0.6.1): UF2 first
> flash, MCUboot chain-load, the shell over BLE and USB, every shell command
> below, pairing with a Mac and with two TVs, a Mac and a TV connected at
> once, the HID input and property reports as seen by macOS, and OTA
> upgrades in both directions; and, with the SoftDevice gone, the move of a
> Cato from the earlier flash layout by one USB upgrade (name, settings and
> bond kept) and a Bluetooth upgrade after it; and the files: the `files`
> commands, transfers over Bluetooth in both directions from a test client,
> the refusals (wrong name, wrong checksum, a file in use) and the clean-up
> after a restart; the microphone stream (50 frames a second, none lost, at
> MTU 498) and its gain; the `tv` commands and the pairing window's
> advertising; and moving a Cato between the `standard` and `core` builds
> with its settings kept; and an online backup, restored to the same Cato after
> a factory reset and to another Cato. MyCato in Chrome on an Android phone has connected to
> real Catos, and set up its key by their colours and by a shake. MyCato's
> Files tab has sent its own packets to a real Cato
> but has not been used against one from the browser. On the hosted MyCato,
> signing in with GitHub and with Google, Claude's review of a report and
> sending it (the issue in `aulitech/cato2` with no email address, its files
> and `contact.json` in the private `aulitech/cato2-reports`) have been used.
> Not exercised: Claude's check against the user guide
> and the issues, adding a report to an existing issue, MCUboot's automatic
> revert of a
> bad image, refusing a sixth or locked-out device, and pairing with anything
> but macOS, Windows and TVs (no phone or Linux). With firmware 0.27.1, on a Cato with AULI's own UF2
> bootloader: `free`, a crash on purpose and its log, `factory_reset`, which
> erased all but the firmware, and an online backup restored after it. With
> firmware 0.27.2 and 0.27.3, on two Catos: the upgrades over USB with every
> setting kept, and on one of them each `hid pointer` command, by hand, for a
> device that was not connected, with values it takes and values it refuses. To
> firmware 0.28.0: one Cato over Bluetooth, and one over USB from MyCato in Chrome
> on a Mac, with every setting, pairing and key kept. Not yet
> tried on a real Cato: a power cut during a factory reset, a factory reset with
> files of the user's own on it, the TV tab's buttons kept on it, the erasing of
> a legacy Cato's stored data, the Pointer tab's
> mouse buttons, dwell, sync, floor and ceiling, Tune with firmware 0.27.2
> or later, and MyCato's upgrade over USB of a legacy Cato.

## Requirements

- nRF Connect SDK v3.4.2 and its toolchain
- The Cato's stock Adafruit nRF52 UF2 bootloader (tested with 0.6.1). The SoftDevice
  it comes with is not used, and the first flash writes over it (see
  [Flash layout](#flash-layout))

## Build target

The app builds for Zephyr's `xiao_ble/nrf52840/sense`. The SDK has no target
of its own for the Sense Plus; the Plus uses the same nRF52840, LEDs, IMU and microphone as the
Sense and adds extra pads on the underside. To use those extra pins, add them
to `app.overlay`.

## Build

From an nRF Connect SDK terminal:

```sh
west build -b xiao_ble/nrf52840/sense --sysbuild
```

Or add the folder as an application in the nRF Connect for VS Code extension
and create a build configuration for `xiao_ble/nrf52840/sense` (sysbuild is
picked up automatically).

Outputs:

| File | Use |
| --- | --- |
| `build/usb-upgrade.uf2` | MCUboot + signed app, for the first flash over USB |
| `build/cato.zip` | OTA update package |

### Builds (variants)

The core of the firmware – Bluetooth, pairing, the shell, HID (all of its
reports), the IMU, files, upgrades and settings – is always built. The
microphone stream and the TV remote are optional, Kconfig options in the
`Kconfig` file at the top of the repository:

| Option | Default | Part |
| --- | --- | --- |
| `CONFIG_APP_MIC` | y | microphone stream and `mic` (`src/mic.c`), with the audio drivers |
| `CONFIG_APP_TV` | y | TV remote, `tv` and `repeat` (`src/tv.c`, `src/repeat.c`) |
| `CONFIG_APP_BATTERY_TEST` | n | `drain` (`src/drain.c`), for testing batteries |
| `CONFIG_APP_BUILD_NAME` | `custom` | the build's name, which `version` reports |

The builds there are, are listed in `variants/variants.json`,
each with a `variants/<id>.conf` of its options:

| Build | Leaves out | Flash (of 900 KB) | RAM (of 256 KB) |
| --- | --- | --- | --- |
| `standard` | nothing | 445 KB | 195 KB |
| `remote` | the microphone | 438 KB | 190 KB |
| `core` | the microphone and the TV remote | 433 KB | 189 KB |

(Firmware 0.27.1. For `remote` and `core`, worked out from what they left out of 0.25.0.)

To build one:

```sh
west build -p -b xiao_ble/nrf52840/sense --sysbuild -- -DEXTRA_CONF_FILE=$PWD/variants/remote.conf
```

A build of a part left out has no shell command for it, and MyCato's tab for
it says so. Settings of a part are kept while a build without it runs, and
apply again when a build with it is installed. To add a build, add its
`.conf` and an entry in `variants.json`.

`variants/battery-test.conf` is not among them, as it is not for daily use: it
is Standard with what [battery tests](#battery-tests) need, built and installed
by hand alone.

Only Standard is built and published by itself. Remote and Core are built on
request: run the workflow by hand, on the branch wanted, with all builds:

```sh
gh workflow run firmware.yml --ref main -f variants=all
```

A Cato running one of them is not offered newer Standard firmware by Upgrade
all; it can be chosen under Other versions.

## First flash (USB)

1. Double-tap the reset button. The Cato mounts as a USB drive named
   `XIAO-SENSE` (`AULI-UPDAT` on a Cato).
2. Copy `build/usb-upgrade.uf2` onto the drive.

A Cato already running this firmware can skip the button: the `bootloader`
shell command resets it into the same USB drive mode, once it is plugged into
USB (`bootloader force` skips that check).

The same procedure recovers a Cato at any time, since the UF2 bootloader is
left untouched.

The file starts right after the MBR, so it writes over the SoftDevice the XIAO
comes with, which this firmware has no use for. The UF2 bootloader then starts
MCUboot in its place. Firmware that needs the SoftDevice (Arduino,
CircuitPython, the legacy Cato firmware) will not start on the Cato
afterwards unless the SoftDevice is written back first.

MyCato does both steps with the published build: see
[Upgrading over USB](#upgrading-over-usb).

## Console

The Zephyr shell (with log output) is available over both Bluetooth and USB.
Type `help` for the command list. The prompt is the Cato's name.

```
Cato_1A2B:~$ accel
accel x=0.12 y=-0.34 z=9.79 m/s^2
```

If the firmware crashes it restarts by itself, and so it does if it stops
responding: a hardware watchdog resets it 4 s after it was last fed, and it is
fed only while the system work queue has run within 8 s and the
lowest-priority thread within 60 s (`src/crash.c`, firmware 0.12.1). The next
start logs why (`Restarted after a crash: ...`) and keeps it as the **crash
log**, the latest crash only, cleared immediately before it is written:

```
Cato_1A2B:~$ crash
firmware 0.24.1, 1234 s after starting
time: 2026-12-26 09:31:07 UTC
reason: CPU fault: bus fault (data at an address that is not there)
thread: BT RX
pc 0x00012345, lr 0x00023456
```

The reason is a fault (with its kind and where it was; before firmware 0.24.1
every fault was logged as `unknown`, in thread `ISR`), a stack overflow, an assertion, the watchdog (which check failed,
and the thread that was running, most likely the one holding the CPU), or a
CPU lockup; when nothing more could be recorded (interrupts locked out), the
restart's cause still says "watchdog". `crash` shows it ("no crash logged"
when there is none), `crash clear` clears it, and `crash test
<fault|hang|work>` crashes on purpose, to try it. MyCato's General tab shows
it in Developer mode.

**When and why it started** is what `uptime` says (firmware 0.28.1), whatever the
reason: a crash, the reset button, waking from sleep, an upgrade, a restart
that was asked for, or power. A press of the reset button so no longer looks
like a crash that left no trace:

```
Cato_1A2B:~$ uptime
up 4871 s
time: 2026-12-28 15:22:05 UTC
started by: the reset button
before: 0.28.1 ran 97 s, until 2026-12-28 15:22:03 UTC
```

`time` is when it started, if MyCato has told it the time since. `before` is
the run before this one, kept in RAM each second; it is gone after a sleep or
without power. That note also dates a watchdog's restart that could not be
recorded, and tells one that came as the Cato was going to sleep (`watchdog:
told to sleep, the Cato did not power down`). MyCato shows it above the crash
log, in Developer mode.

The time is there if the Cato knew it (firmware 0.24.1 and later). The Cato has
no clock that runs without power: MyCato tells it the time each time it
connects, and it counts on from there until it restarts (`src/clock.c`).
`clock` shows it, and `clock set <seconds> [minutes]` sets it: seconds since
1970 (UTC), then how many minutes local time is ahead of UTC.

```
Cato_1A2B:~$ clock
2026-12-26 04:31:07 UTC-05:00, set 12 s ago
```

When the system work queue was late (firmware 0.17.2 and later), the log also
says what it was waiting for, and the code addresses on the stacks:

```
reason: watchdog: the system work queue did not run for 8 s
thread: idle
work queue waiting on 0x20004f10, a mutex held by "hid_sensor_tid"
work queue code: 0x0002a1c3 0x00031b4f ...
holder code: 0x0004e2a9 0x00019d01 ...
```

The addresses are return addresses, newest first, with some left over from
earlier calls. The build's ELF turns them into functions. CI keeps each
build's ELF as the run's `elf` artifact:

```sh
gh run download <run id> -n elf -D elf
arm-zephyr-eabi-addr2line -fipe elf/standard-zephyr.elf 0x0002a1c3 0x00031b4f
```

The watchdog cannot be stopped once started, not even by a software reset:
MCUboot (`CONFIG_BOOT_WATCHDOG_FEED`) and the UF2 bootloader (0.6.1 and later)
feed it while they run, so upgrades are not cut short, and sleep stops it
with everything else. After "Revert to the legacy firmware", which does not
feed it, the Cato restarts once more by itself, and a watchdog reset stops the
watchdog.

### Blink

From firmware 0.9.6 the configured pattern shows only while the usual
identity is advertising (`blink_advertising()`, from `main.c`), at half
brightness. From firmware 0.16.5 the pattern is the Cato's colours: 3 to 6
(1 to 6 from 0.19.3) of red, green, blue, yellow, cyan, magenta and white,
each lit 800 ms of a 1000 ms step (so a colour twice in a row shows as two
blinks), then 2 s dark before it starts again. MyCato shows them beside the Cato's name, to tell
Catos apart.
A Cato with no settings (new, or after `factory_reset`) gets 4 colours
chosen at random (`blink_pattern_random()`, from `main.c`; 2,401 patterns),
so that Catos side by side differ; until firmware 0.16.4 the default was `rgb`, which stays the
pattern of a Cato upgraded without one of its own.
From firmware 0.16.3 its speed shows how fast MyCato's Admin Link
advertises: as above while it advertises slowly, and twice as fast (500 ms
steps, 1 s dark; four times as fast in 0.16.3 and 0.16.4) for the
2 minutes it advertises fast: after start-up, after MyCato connects, and
after any connection ends (`blink_admin_fast()`, from `control.c`; `blink` says which). For half
brightness the PWM (PWM1) keeps each LED low for half of a 1 ms period. It
runs only while a dimmed step is lit, as it keeps the 16 MHz clock running;
all else is plain GPIO, at full brightness. Not advertising (four devices
connected), it blinks blue four times at a quarter, half, three quarters and
full brightness, 300 ms on and 100 ms off, then rests 500 ms. While a
device is connected (its link encrypted), nothing shows brighter than 25%,
and while the Cato snoozes, 10%; the four blue blinks are scaled to that
(firmware 0.18.3, `blink_connected()` from `main.c`). Key setup's colours and
green alone are always at full brightness, and nothing that happens meanwhile
starts them over (firmware 0.26.1,
[decision 119](docs/decisions/0119-setup-colours-always-bright.md)). Above both:

| LED | When |
| --- | --- |
| 4 random colours, at full brightness, 1000 ms steps, 2 s dark | a browser setting up its key: waiting for those colours, new for each setup, to be entered in MyCato or the Cato to be shaken (above all but green; up to firmware 0.16.4, white flashes) |
| green, nearly steady | colours entered or shaken: the key is kept as MyCato connects (above all else) |
| fast red, 100 ms on, 100 ms off | an image being uploaded over Bluetooth (MCUmgr's upload events, or 3 s without one) |
| colours changing with the bytes (below) | a file transfer |
| pulsing yellow | MCUboot swapping images after an upgrade's reset, about 40 s (`mcuboot_hooks/swap_led.c`) |

The yellow pulse is MCUboot's: its `mcuboot_status_change()` hook
(`CONFIG_MCUBOOT_ACTION_HOOKS`, in `sysbuild/mcuboot.conf`) starts the PWM
peripheral playing a rise and fall of brightness on the red and green LEDs
from RAM by itself, as MCUboot has no drivers or threads and is busy with
flash throughout, and stops it, handing the pins back, before the firmware
starts. `sysbuild.cmake` adds `mcuboot_hooks/` to MCUboot's build only. As
MCUboot changes only with a USB upgrade, a Cato pulses yellow once it has
had one from firmware 0.9.6 on. During a USB upgrade itself the UF2
bootloader, which is not ours, drives the LED.

The `blink` command shows or changes how the RGB LED blinks. Changes take
effect immediately and are kept across resets and OTA upgrades.

```
Cato_1A2B:~$ blink
rate 1000 ms, pattern rgb
Admin Link advertising slow: steps of 1000 ms, 2000 ms dark after the last
Cato_1A2B:~$ blink pattern rrbw
```

- `blink pattern <colours>` – 1 to 6 colours, one character each: `r` `g` `b`
  red, green, blue; `y` `c` `m` yellow, cyan, magenta; `w` white

Up to firmware 0.16.4 the step time could be changed (`blink rate`) and a
pattern had up to 32 steps, `-` for dark. A pattern kept from then loses its
dark steps and all but its first 6 colours; with fewer than 3 left it is
`rgb`. The first line of `blink` still says `rate 1000 ms`, as it always
has.

While a file is being sent to or fetched from the Cato over Bluetooth, the
LED shows the transfer instead: blue, white, cyan, white, one step for every
3 kB, so the colour changes once a second at 3 kB/s and faster as the
transfer goes faster. The configured blink starts again when the transfer
ends, or a few seconds after it stops arriving.

### Name

`name` shows the Cato's Bluetooth name and `name <new name>` changes it, up
to 26 characters. Until it is given one, a Cato is called `Cato_` and the
last four digits of its serial number, such as `Cato_1A2B`; `name ""` gives it
that name again. The name is also the shell's prompt. The name is kept across
resets. Phones and computers read a name some seconds after they connect, so
when it changes the Cato lets its paired devices and MyCato go for a moment:
they reconnect by themselves, and read the new one.

### Battery

The Cato measures its battery every 20 seconds and offers the level as the
standard Bluetooth Battery Service, to paired devices only. Phones and
computers show it beside the Cato's name, and MyCato shows it as a gauge in
its top row. Pressing the gauge charts the levels MyCato has read from that
Cato while connected, which it keeps in the browser for 30 days, and exports
them as a CSV file. `battery` measures at once:

```
Cato_1A2B:~$ battery
battery 3912 mV, 68%, not charging
```

The level is a straight line from 0 % at 3.3 V to 100 % at 4.2 V, as in the
legacy Cato firmware, and follows a running average of the measurements.
While the Cato is on USB the charger holds the battery's voltage up, so the
level reads high until it is unplugged; with no battery fitted it reads as
full. The voltage comes through the Cato's 1 M / 510 k divider on P0.31,
which P0.14 switches in. The firmware holds P0.14 low always, in sleep too
(left floating, P0.31 would sit above the chip's supply), which costs under
3 µA. P0.17 is the charger's status: it only pulls low, and off USB it is not
driven at all, so it is read with a pull-up and counts as charging only
while there is USB power. The charging current is left at the Cato's
default of 50 mA; P0.13 pulled low would make it 100 mA, and the battery takes
60 mA at most ([its figures](docs/reference/README.md#the-battery-in-figures)).
From firmware 0.16.4 the pin is read every second, and a
change goes to MyCato in the Admin Link's status, so its battery gauge shows
a bolt while the Cato charges (`web/battery.js`).

Off USB, six readings in a row (two minutes) at 3.3 V or below put the Cato to
sleep (firmware 0.33.5,
[decision 195](docs/decisions/0195-an-empty-battery-puts-the-cato-to-sleep.md)):
emptied further, the battery would be harmed. USB power starts it again. So does
the reset button, for two minutes more.

### Battery tests

The battery-test build (firmware 0.33.5, `variants/battery-test.conf`,
`src/drain.c`,
[decision 196](docs/decisions/0196-battery-tests-have-a-build-of-their-own.md))
empties a battery fast, and logs it on the Cato:

- `drain on` – once the Cato is off USB, keep the processor and the flash busy,
  the radio listening, the microphone on and the light white, until the battery
  is down to 3.5 V. What the radio and the microphone hear goes nowhere. It
  waits up to an hour for the cable to be pulled, and drains for 12 hours at most. USB
  power, `drain off` or a restart ends it.
- `drain off` – end it.
- `drain` – `drain off`, `drain ready, for 20 s: starts off USB` or `drain on,
  for 340 s`.
- `drain log` – print `battery-test.csv`, which the Files tab downloads too: a
  line a minute, draining or not, with the time, the seconds since the start,
  the voltage, the level, and whether the Cato was on USB, charging and
  draining. It stops growing at 256 KB, about a week: `files rm
  battery-test.csv` starts a new one. MyCato's diagnostics read it too
  (`drain` and `drain log`, web app 0.42.7).

### Restart, version and factory reset

`reboot` restarts the Cato; every setting is kept.

`version` shows the firmware version, from the `VERSION` file the build was
made with, and where in flash the firmware runs from, which tells the
[flash layout](#flash-layout) the Cato has:

```
Cato_1A2B:~$ version
firmware 0.12.0
build standard: mic tv
image slot at 0x7000
```

The `build` line names the [build](#builds-variants) and its optional parts
(`none` for the core alone). Firmware from before the builds has no such line.

`factory_reset confirm` erases everything the Cato keeps but its firmware
(`src/reset.c`). That is every setting: name, blink, IMU, HID and pointer, Tapper and mouse
buttons, microphone gain and TV settings, all paired devices and their names,
MyCato's keys, and the Admin Link's identity. And, since firmware 0.27.1, all
[files](#files), with the TV buttons and the names of devices it was paired with
among them. It then has the defaults, but for a blink pattern of 4 random colours.
Phones and computers that were paired still hold their half of
the pairing and cannot reconnect until the Cato is removed ("forgotten") in
their Bluetooth settings. The Admin Link comes back with a new address and no
keys, so each browser chooses the Cato again and sets up a new key (the blink
check).

`factory_reset confirm wait` (firmware 0.33.4) does the same, for a Cato whose
backup is to be restored: until then no device but MyCato is answered, so that
none finds itself unknown and drops its pairing. That ends with the restore, when
pairing is opened (`bonds pair start`, `tv pair`), or 15 minutes after the last start.

The command only restarts the Cato. Erasing is the first thing the Cato then does,
before it uses its settings, its files or Bluetooth, so nothing can be written in
between. A mark on the QSPI flash, removed last, has the next start finish a
reset that a power cut interrupted.

### Free memory

`free` shows how much of each of the Cato's memories is free (`src/free.c`, firmware 0.27.1):

```
Cato_1A2B:~$ free
ram       23% free    61 of  256 KB
files     98% free  1136 of 1148 KB
settings  97% free    43 of   44 KB
flash     50% free   455 of  900 KB
```

- `ram` is what the firmware has not set aside for its variables, buffers and
  stacks, less what it has asked for since it started. `kernel thread stacks`
  shows how much of each stack has ever been used, but not of the one that
  start-up ran on (`CONFIG_MAIN_STACK_SIZE`).
- `files` is the [file system](#files).
- `settings` counts the settings as they are now, not the earlier values that are
  still in the flash until their room is needed. One of the 12 pages is always
  kept free for that, and is not counted.
- `flash` is the firmware's slot, less the firmware.

The console's heading in MyCato has a button for it.

### IMU

`imu` shows the accelerometer and gyroscope configuration and `imu read` takes
one reading of acceleration, rotation rate and temperature, and gives the 6D
position (`accel` reads the accelerometer alone).

**6D position.** The IMU's 6D orientation detection is always on, whatever
configuration is applied: it tells which of the six axis directions points
up, within 30 degrees of vertical (`+z up` with the Cato flat, components
up), and raises INT1 (P0.11) when that changes. The firmware reads the
position then and only then, plus once a quarter second after start-up, since
the chip interrupts only on a change. Between positions it keeps none
(`6d    none`); it moves to a new one as soon as another axis points up. INT1
is latched and taken as a level, and is handed back to the motion wake-up
before the Cato sleeps. Nothing polls it: a change goes out at once, as HID
input report 6 to the hosts and as a notification of the orientation
service's 6D characteristic, which is how MyCato shows it as **Up** in the IMU
tab and the Orientation panel the moment it changes. A notification that finds
no free buffer is sent again 20 ms later, with the position as it is then, so
a change is not lost. It can also be read at any time: HID feature report 6,
the characteristic, or `imu read`. It needs the accelerometer running: with
its rate set to 0 the position stays as it was.

```
Cato_1A2B:~$ imu
accel  odr 104 Hz, range +-2 g, high-performance mode
gyro   odr 104 Hz, range +-250 dps, high-performance mode
saved  no (defaults at boot)
Cato_1A2B:~$ imu accel range 8
Cato_1A2B:~$ imu gyro odr 0
Cato_1A2B:~$ imu save
```

| Command | Values |
| --- | --- |
| `imu accel odr <Hz>`, `imu gyro odr <Hz>` | `0` (off) `12.5` `26` `52` `104` `208` `416` `833` `1660` `3330` `6660` |
| `imu accel range <g>` | `2` `4` `8` `16` |
| `imu gyro range <dps>` | `125` `250` `500` `1000` `2000` |
| `imu accel mode <high\|low>`, `imu gyro mode <high\|low>` | high-performance or low-power |
| `imu reg read <register> [count]` | any register, `0x00` to `0x7f` |
| `imu reg write <register> <value>` | any register; see the LSM6DS3TR-C datasheet |
| `imu save` | keep the current configuration across resets |
| `imu reset` | return to the defaults and forget the saved configuration |

**FIFO.** While anything wants the readings (the pointer, sensor reports,
gestures, snooze, MyCato's orientation), the chip keeps each one, gyroscope
and accelerometer together, in its FIFO at the slower of their rates (104 Hz
at most), and raises INT1 as each is ready (firmware 0.20.1). So no reading
is missed or read twice, and each comes with the chip's own spacing. INT1 is
shared with the 6D position, taps and gestures: the FIFO is read first, and
an event still latched is read after. Changing a sensor's rate starts the
FIFO afresh; should it fail to start (a sensor's rate set to 0, say), the
readings are polled 100 times a second instead, as before 0.20.1, and the
FIFO is tried again each second. Otherwise the FIFO is off.

Everything the chip can do (filters, interrupts, tap, free-fall, the
pedometer and so on) is reachable with `imu reg write`. Changes apply
immediately but last only until the next reset unless followed by `imu save`,
which stores the chip's interrupt, control and tap/wake-up registers (and
FIFO control, but with the FIFO off and its signals off INT1: the FIFO is
streaming's).
The `sleep` command takes the IMU over; the saved or default configuration is
restored when the Cato wakes.

### Pairing

A computer, phone or TV that uses the Cato as a mouse, keyboard or remote
pairs with it the first time it connects; most ask you to confirm. Up to ten
paired devices (bonds) are remembered across resets and upgrades. MyCato needs
no pairing: it reaches the console, upgrades and files over its own Admin
Link (see [Connecting](#connecting)), and the USB console needs none either.

```
Cato_1A2B:~$ bonds
1  80:A9:97:09:B1:31 (public)  (connected)
1 of 10 bonds used, pairing on
Cato_1A2B:~$ bonds name 1 Office Mac
Cato_1A2B:~$ bonds
1  80:A9:97:09:B1:31 (public)  (connected)  "Office Mac"
1 of 10 bonds used, pairing on
```

- `bonds` – list the bonded devices
- `bonds name <number> [name]` – give a bonded device a name of up to 14
  characters, shown in the list in quotes; with no name, take it away. The
  name is kept on the Cato and goes when the bond is removed.
  A device with no name is asked for its own when it connects (its Bluetooth
  Device Name), and the first 14 plain characters of that become its name.
  Every device whose link is encrypted is asked, so that `link info` and
  `link buffers` can name each link (firmware 0.14.1); a link that isn't
  encrypted, such as MyCato's Admin Link, is never asked (asking made the Cato
  ask to pair, which broke the Admin Link in 0.14.1), and takes the name of a
  paired device at the same address, if there is one. iPhones and iPads may
  give only "iPhone" or "iPad": name them with `bonds name`.
- `bonds remove <number|all>` – forget one device, or all of them
- `bonds broken [clear]` – the devices whose pairing with the Cato is gone,
  though they still have theirs (below), newest first, with their names,
  tries and when they last tried; or empty the list. A device leaves the list
  when it encrypts again or has not tried for 10 minutes, and the list starts
  afresh at each restart. MyCato's
  Connections tab shows it as **Broken links** (firmware 0.9.3 and later)
- `bonds call [<device> [<device>]]` – let a paired device connect now (firmware
  0.30.4). If four are connected already, the second one given is disconnected
  for it; without one it is refused. For 30 s only the one called is answered,
  first by name (directed advertising), then by the radio's list; if it doesn't
  come, the other is called back. Each device is its number in the list, or its
  address and `public` or `random`. Alone it says `4 of 4 connected`, then each
  with how long ago it was sent a report or connected, the longest first
  (`<address>  unused 3605 s`), and, while one is called, `calling <address>,
  28 s left`. MyCato asks with it before it connects a fifth
  device (`web/room.js`,
  [decision 169](docs/decisions/0169-a-chosen-device-gets-the-place-of-another.md))
- `bonds info [<number>]` – what each paired device, or one, says of itself
  (firmware 0.33.2): all that its Device Information Service offers of maker,
  model, Product ID, serial number, hardware, firmware and software version,
  System ID, regulatory data and medical device ID (below)
- `bonds pair [start|stop|<10-300>]` – while the last free connection is kept
  for the devices of the profile in use, let any device connect, to pair: for
  two minutes, or that many seconds, or until one has paired. Alone it says
  `pairing on` (any may connect), `pairing closed`, `pairing open, 95 s
  left`, or `pairing waits, 870 s left` after `factory_reset confirm wait`,
  which opening it ends. MyCato's Connections tab has it as **Pair a new device** (firmware
  0.30.3)

New devices may always pair while a slot is free (firmware 0.8.1 and later:
the `bonds pairing` switch is gone), except while the last connection is kept
for a profile's devices (`bonds pair`, above). The Cato has no display or buttons, so
pairing only encrypts the link: it cannot check who is pairing. With all ten
slots in use, remove a bond before pairing another device. Up to four devices can be connected at the same time, and
MyCato beside them on the Admin Link, which needs no bond.

What a device says of itself is read three seconds after it has paired,
and kept with its bond (`src/peerinfo.c`, `app/info/` in the settings). A
device that was paired before firmware 0.33.2, or left before all was read, is
read when it next connects. Removing the bond removes it; pairing again reads
it anew. A device without the service is listed with `Does not offer device
information`, and not asked again. One that has it, but refused something in it
or had nothing in it, is asked for just that each time it connects, until it is
given; until then the list has it after `Missing:`. Of each value the first 96 bytes are kept, and 384 bytes
of a device in all, with `(and more)` after one that was cut. The details go
into an online backup with the other settings.

If a bond is removed on one side only, the other side's connection attempts
fail: remove ("forget") the Cato on the phone or computer too, then pair
again. The same applies to a device that was bonded to the Cato under other
firmware.

Such a device does not give up: it connects, fails to encrypt with its old
key, is dropped, and connects again, about twice a second for as long as it
is in range, which ties up a connection and radio time and slows upgrades and
file transfers. So each failure is logged with the device's address and its
own name, read from it before it is dropped (`src/stale.c`, firmware 0.9.3):

```
<wrn> stale: A device at 4F:21:9C:0A:77:E3 (random) could not encrypt (security error 2): its pairing with this Cato is gone; forget the Cato on that device and pair again
<wrn> stale: The device at 4F:21:9C:0A:77:E3 (random) is "Office Mac"
```

A device that keeps its name to itself (a Mac does, to a Cato it cannot
encrypt with) is named from when its link last worked. Once a link is
encrypted, the Cato saves the device's address and name: the name given on
MyCato's Connections tab, else the one the device gives. It keeps the last 16
in a file of its own (`.links`), which neither the Files tab nor the shell can
see. A factory reset erases it with everything else. The list names
computers and TVs, which come back from their fixed address; a phone
comes back from a private address that changes, which only the lost bond's
keys could match, so it stays unnamed.

Each try is refused, and no more: the Cato goes on advertising, so other
devices can find and pair with it while one keeps trying. Only the old key is
refused: once the Cato is forgotten on that device, it pairs as new.

### HID: mouse, keyboard, consumer control and sensors

The Cato is a Bluetooth HID device. A paired computer or phone sees a mouse
and a keyboard, and keeps the connection open like any other Bluetooth mouse.
Up to four can be connected at once, and MyCato beside them on its Admin
Link.

| Report | Contents |
| --- | --- |
| 1 Mouse | five buttons, relative X and Y (16 bit), wheel |
| 2 Keyboard | modifiers and six keys; LED output report |
| 3 Accelerometer | HID Sensor *Accelerometer 3D*: X, Y, Z in thousandths of a g |
| 4 Gyroscope | HID Sensor *Gyrometer 3D*: X, Y, Z in tenths of a degree per second |
| 5 Orientation | HID Sensor *Device Orientation*: quaternion x, y, z, w, scaled by 10000 |
| 6 6D position | vendor-defined (usage page `0xFF00`), in the mouse and keyboard service: the 6D position (0 none, 1 +X up, 2 −X up, 3 +Y up, 4 −Y up, 5 +Z up, 6 −Z up), then the chip's position bits (`D6D_SRC`: ZH ZL YH YL XH XL). An input report sent when the position changes, to every host subscribed, whatever `hid enable` says; and a read-only feature report |
| 7 Consumer control | one usage of the consumer page (`0x0C`), 1 to `0x3FF`, or 0 for none: volume, mute, play/pause, home, back, power and the rest. In the mouse and keyboard service |

**The settings are kept for each paired device separately**: which reports it
is sent, how often the sensor ones, and how the pointer behaves for it. One
computer can use the Cato as a mouse while another is sent only its
orientation. `hid peer <number>` chooses the device the other `hid` commands
are about, by its number in the `bonds` list, and `hid peer` shows it; with
only one device paired there is nothing to choose. The commands that act as a
mouse or keyboard (`hid mouse`, `hid key`, `hid type`) go to that device alone.
A device's settings go when its bond is removed. On a Cato upgraded from
firmware before 0.3.1, which had one set of settings for all, the devices already
paired keep the reports and the rate of that set. Its pointer settings are not
read since firmware 0.27.2
([decision 127](docs/decisions/0127-the-pointer-has-one-name.md)).

**Every report is off for every device until you switch it on**, and the choice is kept across
resets. Pairing a TV switches on the two its remote needs, `consumer` and `keyboard`. Until firmware 0.32.1 a
newly paired device could also get those of the old set above
([decision 175](docs/decisions/0175-every-report-starts-off.md)):

```
Cato_1A2B:~$ hid enable mouse
Cato_1A2B:~$ hid enable orientation
Cato_1A2B:~$ hid
peer 1  80:A9:97:09:B1:31 (public)  "Office Mac", own settings
enabled: mouse orientation
hosts 1, listening to: mouse keyboard accel gyro orientation
sensor rate 50 Hz
keyboard LEDs 0x00
pointer off, speed 20 20, accel 60 deg/s, dead zone 2.0 deg/s, axes auto, forward +y, floor 0 counts/s, ceiling 0 counts/s, smoothing 5
pointer joystick off, speed 60 counts/s per deg, dead zone 5.0 deg, accel 10 deg, range 15 deg
pointer sync off
pointer synced with none
snooze off
link: interval 15.00 ms, latency 22, timeout 6000 ms, 2M, MTU 498, packets up to 251 bytes out, 251 in
Cato_1A2B:~$ hid mouse move 50 -20
```

- `hid peer [number]` – show or choose the paired device the commands are about
- `hid enable <report|all>`, `hid disable <report|all>` – `mouse`, `keyboard`,
  `accel`, `gyro`, `orientation`, `consumer`, `gamepad` (firmware 0.20.2; see
  Joystick and game controller, below)
- `hid rate <Hz>` – rate of the sensor reports, 1 to 100 Hz (default 50)
- `hid mouse move <x> <y>`, `hid mouse click [left|right|middle]`,
  `hid mouse scroll <steps>`
- `hid pointer on`, `hid pointer off` – turning the Cato moves the pointer, or
  not: see Pointer, below. `hid pointer` alone shows its settings
- `hid pointer sync <bond>`, `hid pointer sync off` – the chosen peer takes
  that bond's pointer settings, all but on/off (each device's own), and keeps
  them the same: from then on a change on either changes both, and on every
  other device synced with them (a sync group, linked either way). `off`
  takes the chosen peer out of its group; the rest stay synced with each
  other, as they do when a bond in the group is removed. Choosing a bond
  leaves the old group first. `hid` says `pointer sync 2` (the bond this peer
  follows) or `pointer sync off`, and `pointer synced with 2 3` (the rest of
  its group) or `pointer synced with none`. The link is kept under
  `hid/follow/<slot>`, apart from the peer's settings
- `hid pointer speed <x> [y]`, `hid pointer accel <0-250>`,
  `hid pointer deadzone <0-20.0>`, `hid pointer smooth <0-10>`,
  `hid pointer floor <counts/s>`, `hid pointer ceiling <counts/s>`,
  `hid pointer forward <axis>`, `hid pointer axes auto` or
  `hid pointer axes <x> <y>`
- `hid pointer mode turn|joystick`,
  `hid pointer joystick speed|deadzone|accel|range <value>`,
  `hid pointer center` – the joystick (firmware 0.20.2), below
- `hid key <key>` – tap one key: a character, a name (`enter` `esc` `tab`
  `space` `backspace` `delete` `insert` `home` `end` `pageup` `pagedown` `up`
  `down` `left` `right` `capslock` `f1`–`f12`), optionally with `ctrl` `shift`
  `alt` `gui` joined by `+`
- `hid type <text>` – type text, assuming a US keyboard layout on the host
- `hid consumer <name|usage>` – tap a consumer control: a name (`volup`
  `voldown` `mute` `playpause` `play` `pause` `stop` `next` `prev` `ff`
  `rewind` `record` `eject` `power` `sleep` `home` `back` `exit` `search`
  `menu` `select` `up` `down` `left` `right` `info` `guide` `tv` `chup`
  `chdown` `red` `green` `yellow` `blue` `brightup` `brightdown` `voice`
  `settings` `keyboard`) or any usage number from 1 to `0x3ff`

`hid` also lists, for each connected device, the connection interval, radio
mode, MTU and radio packet lengths it negotiated. A word it does not know, after
`hid` or after `hid pointer`, is an error since firmware 0.27.2; before, it was
passed over and the settings shown.

**Pointer** (it has a tab of its own in MyCato: its Enable button sends
`hid enable mouse` and `hid pointer on`, and the HID tab's Mouse report,
switched off, also sends `hid pointer off`). With the mouse report enabled and
`hid pointer on`, turning the Cato moves the pointer, like a presentation
remote. For each reading, 104 a second from the IMU's FIFO, the gyroscope's
turn rates, with their zero offset removed and smoothed, become relative mouse
movement, sent once for the readings read together (one, as a rule). Before
firmware 0.27.2 these commands had another name, which this one does not take:
MyCato's pointer settings and Tune need 0.27.2 or later.

- `hid pointer speed <x> [y]` – pointer counts per degree turned, 1 to 200,
  separately for sideways (X) and up-down (Y); one value sets both (default
  20 for each)
- `hid pointer accel <deg/s>` – quadratic acceleration: the pointer speed grows
  with the square of the turn rate, so slow turns are precise and fast ones
  cross the screen. The value is the turn rate at which the pointer moves at
  the set speed: at half that rate it moves at half the speed, at twice that
  rate at double (default 60). `0` turns acceleration off, and the pointer
  speed then simply follows the turn rate.
- `hid pointer floor <counts/s>`, `hid pointer ceiling <counts/s>` – past the
  dead zone the pointer moves at least as fast as the floor (0 to 2000) and at
  most as fast as the ceiling (100 to 30000), its speed held as a whole so that
  the direction stays; 0 for none, the floor below the ceiling. `hid` shows
  them on the pointer's line (`floor 0 counts/s, ceiling 0 counts/s`). Not the
  wheel
- `hid pointer deadzone` – turning slower than this many degrees per second is
  ignored, so tremor and noise do not move the pointer, in tenths (`1.5`;
  default 2.0). Kept in tenths from firmware 0.11.1; a setting saved in whole
  degrees by an earlier version is read as such
- `hid pointer smooth <0-10>` – smoothing (firmware 0.20.1; default 5, 0 for
  none): a low-pass filter on the turn rates whose cut-off rises with the
  turning speed, after the 1€ filter, so slow turns, where tremor and jolts
  show most, are smoothed most, and fast ones follow closely. The level sets
  the cut-off when nearly still, 10 Hz divided by the level (2 Hz, a lag of
  about 80 ms, at 5); each degree per second of turning adds 0.1 Hz. Before
  the dead zone, so a jolt smoothed below it does not move the pointer.
  `hid` shows it at the end of the pointer's line (`smoothing 5`). Devices
  with settings from earlier firmware get the default
- `hid pointer record on` / `off` / `dump <from> <count>`, and
  `hid pointer record` alone (firmware 0.20.1) – for MyCato's Tune:
  records the pointer's turn rates as the chosen device's pointer works them
  out (its axes, the zero offset removed, before smoothing), each the mean of
  two readings (52 a second), in a ring of about a minute. `hid pointer record`
  says `record on, 1234 entries at 52.0 Hz`; `dump` gives entries by number, up to
  480, as lines of `d <number> <base64>` (12 entries a line, across then
  down, int16 little endian, hundredths of a deg/s; -32768 where there were
  no directions) and then `end <number>`. The pointer is not touched.
  Recording stops by itself after a ring's worth with nothing asking

**Joystick and game controller** (firmware 0.20.2). With
`hid pointer mode joystick`, the pointer no longer follows the head's turns: it
moves while the head is tilted away from where it rests, faster the further,
and stops when the head comes back, like a joystick. The tilt is the turning
since the head last rested, in the pointer's own directions (the same axes as
turning, `auto` or fixed), so it means the same however the Cato is worn.
`hid pointer mode turn` (the default) goes back. The settings, kept for each
device and synced like the rest:

- `hid pointer joystick deadzone <0-20.0>` – tilts smaller than this many degrees
  move nothing (default 5.0). While the head rests inside it, the rest
  position follows the head, over about 4 s, so the gyroscope's slow drift
  goes whenever the head rests near the middle
- `hid pointer joystick speed <1-200>` – pointer counts a second for each degree
  past the dead zone (default 60)
- `hid pointer joystick accel <0-60>` – quadratic acceleration: the tilt past the
  dead zone, in degrees, at which the speed applies; smaller tilts move more
  slowly, larger ones faster (default 10; 0 for none)
- `hid pointer joystick range <3-60>` – the tilt past the dead zone that is the
  game controller's full stick (default 15)
- `hid pointer center` – every joystick takes where the head is now as where it
  rests (it does so by itself when the joystick starts and on waking from
  snooze). Taps and gestures can do it too: `center`

The pointer's floor and ceiling hold the joystick's speed too; the speed,
acceleration, dead zone and smoothing set for turning are for turning only.
Tapper's wheel turns with the tilt up and down. `hid` shows the settings on a
line of their own: `pointer joystick on, speed 60 counts/s per deg, dead zone
5.0 deg, accel 10 deg, range 15 deg` (on: the pointer goes by tilt).

The game controller is a HID game pad in the mouse and keyboard service:
report ID 8, 16 buttons and an X and Y stick from -32767 to 32767 (Y
positive down), absolute. With `hid enable gamepad` for a device, the stick
follows the same tilt as the joystick,
with the dead zone as its middle and `range` past it as its edge; it is sent
when it changes, and goes back to the middle while snoozing. A computer that
paired with earlier firmware may keep the old report map and show no game
controller until the Cato is paired with it again.

The report map names the game controller only for a device that has it on
(firmware 0.31.1): iPadOS turns down the mouse and keyboard too when their
service has a game controller it does not know. Devices keep the map they
read when they were paired, so one that has another than it should is sent
Service Changed (firmware 0.31.2), also after an upgrade. If its game
controller was just switched and it still has not read the map 3 s later, the
Cato disconnects it and calls it back.

**Game controller buttons** (firmware 0.21.1). Each paired device has a
layout: which tap or gesture presses each of the 16 buttons. While its game
controller is on, its taps and gestures press those buttons, a report with
the button down and then one with it up, instead of its Tapper and gesture
actions, which come back with its pointer. Each tap or gesture presses one
button at most. Without a layout of its own a device has the standard one:

| Button | Pressed by | | Button | Pressed by |
|---|---|---|---|---|
| 1 face, bottom | `taps-1` | | 9 Back | `shake` |
| 2 face, right | `taps-2` | | 10 Start | `double-nod` |
| 3 face, left | `taps-3` | | 11 left stick pressed | none |
| 4 face, top | `taps-4` | | 12 right stick pressed | none |
| 5 left bumper | `head-tilt-left` | | 13 pad up | `double-flick-up` |
| 6 right bumper | `head-tilt-right` | | 14 pad down | `double-flick-down` |
| 7 left trigger | `roll-hold-left` | | 15 pad left | `double-flick-left` |
| 8 right trigger | `roll-hold-right` | | 16 pad right | `double-flick-right` |

- `pad`: each paired device's buttons, `own` or `standard`:
  `2  80:A9:97:09:B1:31 (public)  standard  1=taps-1  2=taps-2 …`
- `pad button <bond> <1-16> <tap or gesture|none>`: what presses a button
  (`taps-1` to `taps-4`, or a gesture as `gesture act` names it); another
  button it pressed has none now, which it says.
- `pad standard <bond>`: the standard buttons again.
- `pad triggers`: the taps and gestures `pad button` takes.

Taps and the gestures used are detected while a device's game controller is
on, whether or not its Tapper or gestures are. Layouts are kept under
`pad/peer/<slot>` and go with the bond.

The pointer and the game controller are never both on for one device
(firmware 0.20.3): `hid enable gamepad` turns that device's pointer off, and
`hid pointer on` its game controller, each saying so (`Pointer off: …`, `Game
controller off: …`); `hid enable all` leaves the game controller out. Should
a device have both from firmware 0.20.2, the pointer wins: no game
controller report is sent while its pointer is on.

The pointer directions come from gravity (`hid pointer axes auto`, the default),
so they are right however the Cato is held or mounted, and stay right when
the wrist rolls: turning about the vertical moves the pointer sideways, and
tipping the Cato's forward axis up or down moves it up or down.

- `hid pointer forward <axis>` – the Cato axis that points at the screen, one of
  `+x -x +y -y +z -z` (default `+y`). This is the one thing gravity cannot
  tell. While that axis points within about 17 degrees of straight up or
  down, sideways has no meaning and the pointer holds still.
  In MyCato this is set in the **Orientation** panel: a screen is drawn on the
  side of the Cato it is taken to be on, and clicking the dot on another
  side moves it there.
- `hid pointer axes <x> <y>` – fixed axes instead: the gyroscope axis that drives
  pointer X and the one that drives pointer Y, each with a sign. `-z -x` is
  what automatic gives for a Cato lying flat with forward `+y`.

The settings are kept across resets. The zero offset is measured when the
Cato has been still for a second, so let it rest briefly after power-up if
the pointer creeps. Buttons and the wheel come from `hid mouse`, from
[taps](#taps) and from the Pointer tab's mouse buttons (`tap panel`).

**Orientation stream.** The fused orientation also goes to MyCato over its
Control channel, while MyCato asks for it: the quaternion x, y, z, w (Cato to
room, Z up) as little-endian 16-bit integers scaled by 10000, then the two
bytes of HID report 6 (the 6D position), 50 times a second. Since firmware
0.20.4, seven bytes of the game controller follow: flags (bit 0 on for a
connected device, bit 1 a device listens to it, bit 2 snoozing), then its
report as that device gets it (16 buttons, then the stick X and Y, little
endian; a button pressed since the last frame counts as down). The battery
level and the 6D position also go to MyCato whenever either changes. Browsers
keep web pages away from HID over GATT, so this is how MyCato gets them; it
does not depend on which HID reports are enabled. The web app's
**Orientation** panel uses it to draw the Cato turning in 3D, and the Game
controller tab to draw the controller.

**Control channel.** MyCato reaches the Cato through a second Bluetooth
identity of the Cato's own, the Admin Link, advertised under the Cato's
name (followed by " CC" up to firmware 0.9.0), that nothing ever pairs
(Windows can then never leave Chrome with a stale record of it). It advertises as not discoverable, so the pairing lists of Windows, macOS,
iOS and Android leave it out, while MyCato's chooser finds it by its service. It advertises every 100 to 150 ms for 2 minutes after the Cato
starts and after each disconnect, then every 211.25 ms (firmware 0.16.3; until then 30 s, then 0.5 s, which a Mac
found slowly). Two of the six connections are kept for it: the MyCato connected, and a
second taking over from it. Bluetooth does not encrypt an unpaired link, so
the channel does: a key set up once per browser (ECDH P-256). The first
browser's is kept at once; the Cato keeps any other only once 4 colours
its light shows, chosen at random for that setup, are entered in MyCato in
order (firmware 0.16.5), or it has been
shaken (turned quickly one way and back, twice), so that whoever sets it up
can see the Cato or has it with them; then every frame of each session
encrypted and checked (AES-128-GCM). It carries the shell, MCUmgr (upgrades,
files), the orientation stream, the battery level and 6D position, the
microphone, and (firmware 0.9.4) a note of what changed on the Cato (paired
devices, devices connecting, broken links, MyCato keys, the name, a tab's
settings), on which MyCato reads again what it shows: at most one small
frame a second, none during a transfer, and no polling. `control` shows the identity and what it is doing; `control keys`
lists the MyCato keys, and which was used least recently, and
`control keys remove <n|all>` forgets them. The Cato keeps up to 8. With all
8 places taken, a browser setting up is no longer refused (firmware 0.16.6):
once its colours are entered or the Cato is shaken, its key takes the place
of the one used least recently, the one whose last session began longest
ago (`app/ccu` keeps the order). MyCato says so before the setup, and the
Connections tab marks the key that would go. A key is only ever replaced
by one confirmed like this, so a stranger in range cannot push browsers
out. The
design, and why, is in `docs/control-channel.md`; the firmware in
`src/control.c`. Computers and phones try to pair with the identity anyway
(it shows the mouse service too, the GATT database being one for both
identities): they are refused, and the connection goes on.

**Two HID services.** A HID over GATT report map is limited to 512 bytes, so
the mouse, the keyboard, the 6D position, consumer control and the control
channel are one HID service and the three sensors another (whose map has too little room left
for more).

**Sensor reports.** Each starts with the standard sensor state and event
bytes. Each sensor also has the HID Sensor property (feature) report that
operating system sensor drivers use: connection type, reporting state, power
state, sensor state, report interval and change sensitivity. A host can pace a
sensor by writing the report interval (one rate serves all three sensors) and
stop or restart its reports with the reporting or power state. A report is
sent only if it is enabled on the Cato and the host has not turned it off.
Maximum and minimum properties are left out to fit the size limit.

The enabled sensor reports are streamed while a host is connected. The IMU is
sampled at 100 Hz with whatever rate and range `imu` has set, so keep both
sensors on at 104 Hz or more for a meaningful orientation. The orientation
combines the gyroscope with the accelerometer's sense of down, and removes the
gyroscope's zero offset whenever the Cato has been still for a second. There
is no magnetometer, so heading is relative to where the Cato was when
streaming started and drifts slowly.

**Throughput.** The Cato asks for the 2 Mbit radio mode, a 498-byte MTU and
an 11.25 ms connection interval, queues several reports per connection event,
and packs reports into one packet for hosts that support multiple-value
notifications. What gets through is up to the host. macOS kept a 15 ms
interval and took about 120 reports per second in total: one sensor at 100 Hz,
or all three at about 40 Hz each. That was a Cato that said it was a
keyboard; since firmware 0.18.4 it says mouse (appearance 962), and a Mac
gives it a 7.5 ms interval, with a latency of 44.

The Device Information Service carries the chip's unique ID as the serial
number, and the pid.codes test IDs (`1209:0001`) as vendor and product:
replace those in `prj.conf` with your own.

### Profiles

A profile is a named set of paired devices (`src/profile.c`, firmware 0.29.1). While one is in use, only its devices get
HID reports: pointer, keys, consumer control, sensors, the 6D position, the game controller, TV buttons, and what taps and
gestures do. The others stay paired, and get nothing. One is in use at a time, or none, which is every
device. What a device holds down when it is left out (a button, a key) is let go first.

While a device of the profile in use is missing, one of the four connections is kept free for it (firmware 0.30.3). Half a
second after a change, if all four are taken, the device outside the profile that was sent a report longest ago is
disconnected; during an upgrade or a file transfer, once it is over. When the place is filled and another is still missing,
one more goes. While only that place is left, the radio answers the profile's missing devices and nobody else (its filter
accept list): the others get no answer, as if the Cato were out of reach, and go on waiting. A device that was
disconnected is called by name (directed advertising, 3 s at a time) once it is wanted again. MyCato's Admin Link has an
address of its own, without the list, and doesn't count.

The list holds eight devices, and recognises those whose address changes only while at most eight are paired. With more
paired it isn't used: any may connect, and one outside the profile is let go every 6 s while a place is needed. A new
device can't connect while the list is used, so `bonds pair` opens the Cato to any
([decision 163](docs/decisions/0163-only-the-profiles-devices-are-answered.md)).

| Command | What it does |
|---|---|
| `profile` | the one in use (`in use <number>` or `in use all`), then each profile: its number, name and devices |
| `profile use <number>`, `profile use all` | puts one in use, or none |
| `profile add <name>` | a new one, with no devices (`added <number>`); there is room for 8 |
| `profile name <number> <name>` | renames it: up to 31 bytes, characters beyond ASCII as `%XX` |
| `profile with <number> <device>` | adds a device (four at most, firmware 0.30.3), by its number in `bonds`, or its address and `public` or `random` |
| `profile without <number> <device>` | takes one out |
| `profile remove <number>` | deletes it; if it was in use, every device gets reports again |

A profile takes four devices, as many as are connected at once; one with more, from earlier firmware, keeps them. A device
that pairs while a profile is in use joins it if it has room, also one paired again to mend a broken link. A forgotten one
leaves every profile. They are kept under `profile/` in the settings, so an online backup has them and a factory reset clears
them. MyCato's Profiles tab shows them (`web/profiles.js`), and asks before it leaves out a connected device whose pointer
is on ([decision 155](docs/decisions/0155-profiles-choose-who-gets-reports.md)). The tabs with a list of devices have the
profile at their top, and only its devices in their lists (`web/inprofile.js`,
[decision 164](docs/decisions/0164-the-profile-is-chosen-on-each-tab.md)).

### Taps

One to four taps on the Cato click, press a key or send a consumer
control, for each paired device as chosen (`src/tap.c`, firmware 0.10.1).
The IMU detects single taps itself, on INT1 with the 6D position, and gives
each one's direction: the axis the knock came along and its sign. Taps are
counted (once each: what the chip tells within 50 ms of the last is the same
one, from firmware 0.28.1): each restarts a wait of `gap`; when it runs out,
or at the fourth, the count is one gesture, logged with each tap's direction
and kept as the last ("tap"), and MyCato's Tapper tab is told (the change notices). Each
connected, paired device with Tapper on then gets its action for that count,
pressed for 30 ms, whatever the HID tab has switched on for it.

```
Cato_1A2B:~$ tap
gap 400 ms, threshold 9
last 2 taps -z -z, 12 s ago
1  80:A9:97:09:B1:31 (public)  on  1=click:left  2=keys:00:28  3=none  4=consumer:0cd
Cato_1A2B:~$ tap set 1 3 key ctrl+c
```

- `tap gap <ms>` – the longest wait between taps of one gesture, 100 to 1500
- `tap threshold <1-31>` – how hard a tap must be, in 32nds of the
  accelerometer's range (9: about 560 mg at +-2 g)
- `tap on <bond>`, `tap off <bond>` – taps act for that paired device, or not
- `tap set <bond> <1-4> <action>` – what that many taps do for that device:
  - `none`
  - `click <left|right|middle>`, `double <left|right|middle>`
  - `hold <left|right>`: the button held down, carried by the pointer's
    movement (a drag), until the pointer has been still for 1 s (60 s at most;
    with the pointer off, until the Cato has)
  - `wheel`: the pointer's up and down turn the wheel until it has been
    still for 1 s
  - `keys <modifiers> [key...]`: a keyboard report in hex, the modifier byte
    (bit 0 left Ctrl to bit 7 right GUI) and up to six key usages; `key
    <name>` takes a name as `hid key` does (`ctrl+c`)
  - `consumer <name|number>`, as `hid consumer` names them
  - `sleep <motion|reset>`: the Cato sleeps 1 s later (if two devices ask,
    until reset wins)
  - `pad <1-16>`: presses that game controller button (firmware 0.20.2; with
    `hid enable gamepad` for the device). From firmware 0.21.1 a device's
    game controller buttons come from its layout (`pad button`) while it is
    on, and Tapper does not act for it, so this does nothing.
  - `center`: the joystick takes where the head is now as where it rests
    (firmware 0.20.2)

  `tap` lists them as `click:left`, `double:middle`, `hold:right`, `wheel`,
  `keys:03:17` (modifiers, then keys, hex), `consumer:0cd`, `sleep:motion`,
  `pad:3`, `center`.
  MyCato's Tapper tab takes a key combination as it is pressed and shows it
  as keycaps. Settings kept by 0.10.1 are carried over.
- `tap watch <s>` – look for taps this long whatever is connected (0 stops):
  MyCato's Tapper tab keeps it going while it shows, so taps can be tried
- `tap panel` – the Pointer tab's mouse buttons (firmware 0.11.1): their
  timing, and the action pressed that is not done yet
  ```
  Cato_1A2B:~$ tap panel
  guard 1000 ms, idle 500 ms, focus off, hand right
  pending click:left mods 02 waiting
  ```
- `tap panel do <bond> <action> [mods <hex>] [noguard] [moved]` – one mouse action (`click`,
  `double`, `hold`, `wheel`, as for `tap set`) for that paired device, with
  the modifier keys given (the keyboard report's modifier byte, `02` Shift)
  held from 20 ms before it until it is done (a hold or the wheel included),
  then let go with an empty keyboard report (`noguard`: no guard; MyCato
  sends it with focus on once the pointer has left its window; `moved`: the
  idle after the pointer next moves, not the stillness it is in, for MyCato's
  locked buttons, which go again each time one is done); not at once:
  after the guard, at the first idle, the Cato still for the idle time
  (60 s at most, or it is dropped): the pointer not moving while it is on,
  and otherwise the Cato not turning faster than its dead zone (4 deg/s at
  least), so that it also works alongside another pointer.
  A hold or the wheel likewise ends when still. It then lands wherever the pointer
  is. A newer one replaces one still waiting; `none` cancels it. It is
  `waiting`, then `acting` (a hold or the wheel lasts until still for 1 s),
  and each change tells MyCato (the change notices).
- `tap panel guard <ms>` (0 to 9999, 1000 to begin with), `tap panel idle
  <ms>` (100 to 5000, 500)
- `tap panel hand <right|left>` – which button is primary, as the computer
  has it (left: the right button); MyCato names the buttons by it, and the
  focus click uses it
- `tap panel focus <on|off>` – at the idle, a single primary click first, to
  bring forward the window under the pointer, then the action 700 ms later
  (longer than a double-click's time)

Detection runs only while a device with Tapper on is connected, or while
watched: it raises the accelerometer to 416 Hz, as the chip's tap detection
is made for, and puts it back afterwards (SHOCK 38 ms, QUIET 10 ms, single
taps only). Settings are kept under `tap/` and a device's go with its bond.

### Gestures

`gesture.c` recognises gestures while MyCato's Gestures and Movement tabs try
them out, and while a connected device has them act for it (below). To the
Cato, the movements on the Movement tab (`free-fall`, `tilt`,
`significant-motion` and `step`) are gestures like the rest. `gesture watch <s>` (0 stops,
up to 600) looks for them that long; `gesture` shows the watch, the pointer's forward axis the
gestures go by, the steps counted, and the last 16 seen, oldest first, each
as `<number> <ms ago> <name> <detail>`; `gesture clear` forgets them. Each
one seen is logged and MyCato told (changed topic bit 11).

The thresholds can be tuned, and are kept under `gesture/tune`: `gesture set
<name> <value>`, `gesture defaults`, and a `tune ...` line in `gesture`.
`speed` (deg/s, 20 to 200, default 50) and `size` (deg, 3 to 45, 8) make a
swing; `flick` (deg/s, 60 to 500, 150); `pause` (ms, 150 to 1500, 400) ends a
burst; `hold` (ms, 200 to 3000, 700) for look-hold; `circle` (deg/s, 15 to
200, 40); `tilt` (deg, 5 to 60, 15) and `roll` (ms, 300 to 5000, 1000);
and the chip's `fall` (mg, 156 to 500, the chip's nearest level, 312),
`falltime` (ms, 20 to 150, 120) and `steps` (1 to 9, 6; firmware 0.28.1), for
which the sensors stop for a quarter of a second.

- Detected by the IMU chip (`imu.c`, `imu_gestures_set()`): `free-fall` (below
  `fall` for `falltime`), `tilt` (35 degrees from where it was),
  `significant-motion` (`steps` in a row), and `step` (the chip's step counter,
  from when the watch began; it begins to count at the `steps`-th in a row, or
  the seventh at the latest). The accelerometer runs at 416 Hz meanwhile, and
  `imu save` is refused, as these settings sit in the registers it keeps.
- From the motion stream, in the pointer's frame (up from gravity, forward
  from `hid pointer forward` of the selected device): swings in yaw or pitch
  (faster than `speed`, at least `size`) are gathered into bursts and named
  once `pause` goes by without one: `nod` and `double-nod` (pitch), `shake`
  (yaw, to both sides), `flick` and `double-flick` (one quick turn and back,
  faster than `flick`), `look-hold` (one turn, then `hold` still). The roll
  angle, against the level found while still, gives `head-tilt` (past
  `tilt` and back within `roll`) and `roll-hold` (longer, said as it starts
  and ends). `circle` is the direction of turning, faster than `circle`,
  going once round within 3 s.
  Anything else in a burst is `other`, with its swings.

**Gesture actions** (firmware 0.19.1). Each paired device can have gestures
act for it, each with an action of the same kinds as Tapper's, carried out
the same way, on Tapper's thread (`tap_gesture()` in `tap.c`): every
connected device that has an action for a gesture carries out its own at once.
A trigger is a gesture and, where it has one, its way: `free-fall`, `tilt`,
`significant-motion`, `step`, `nod`, `double-nod`, `shake`,
`head-tilt-left|right`, `flick-up|down|left|right`,
`double-flick-up|down|left|right`, `look-hold-up|down|left|right`,
`roll-hold-left|right` (as it starts) and `circle-clockwise|anticlockwise`
(`gesture triggers` lists them). Until firmware 0.28.1 `double-tap` was one
too: Tapper has two taps, so it went, and with it any action or game controller
button it had. Its place in the saved settings stays empty.

- `gesture acts` – each paired device and its actions, as `tap` lists them,
  `-` before those switched off; one that is off with no action, as each
  starts, is left out:
  `1  80:A9:97:09:B1:31 (public)  nod=click:left  -flick-left=keys:00:50`
- `gesture act <bond> <trigger> <action>` – the action as `tap set` takes it
  (`none`, `click left`, `keys 00 28`, `consumer volup`, `sleep motion`...),
  done once it is on.
- `gesture on|off <bond> <trigger>` – switch one action on or off, keeping
  it; a gesture's name without its way (`flick`) switches all its ways. Each
  starts off. Until firmware 0.30.0 each started on: a gesture that had an
  action then stays as it was.

Detection runs only as needed: the motion stream while a connected device,
its link encrypted, has a head gesture set and on, which runs the
sensors as the pointer does; the chip's gestures while one has a chip
gesture set. While a hold or the wheel is under way, gestures set nothing off:
moving the head to drag or scroll would. The settings are kept under
`gesture/peer/<slot>` and go with the bond.

Until firmware 0.19.1 the `tap`, `gesture` and `start` settings were saved
but not read back at start-up, so a restart put Tapper, the gesture tuning
and Tune's steps back to their defaults. They are loaded with the rest
now (`own_subtrees` in `src/main.c`).

### Start

`start.c` keeps what MyCato's Tune (on its Pointer tab, and the names on its General tab) sets up, under `start/` in the
settings: the name of the person who wears the Cato, the name of whoever
helped, and which of the tab's steps are done. The Cato does nothing with them
itself. `start` shows them (`user "<name>"`, `helper "<name>"`, `done: <steps>`
or `done: none`); `start user [name]` and `start helper [name]` set a name, or
clear it given none (at most 63 bytes of UTF-8, no quotes or backslashes;
the shell takes printable ASCII only, so other bytes, and `%`, come as `%XX`,
which MyCato does); `start done
<names|quiet|fit|screen|pointer> [off]` marks a step; `start reset` forgets it all.
Each change tells MyCato (changed topic bit 12). A factory reset forgets them
with the other settings.

The tab's other steps use commands that were there already: for every paired
device, `hid pointer off` and `hid disable` for every report but `orientation`
(quiet), `hid pointer forward <axis>` (the screen), and the pointer's speed,
acceleration, dead zone, smoothing, floor and ceiling (the pointer). The fit and
the screen are worked out in MyCato from the orientation stream alone
(`web/start.js`). For the pointer, the wearer looks from circle to circle while
the Cato records its turn rates (`hid pointer record`), and `web/pointerfit.js`
tries settings on a copy of the firmware's pointer until those turns land on the
circles ([decision 63](docs/decisions/0063-pointer-calibration-from-recorded-turns.md)).

MyCato has the Cato tuned before the pointer is first used with a paired device
(`web/pointerfirst.js`): it takes the place of **Enable pointer** while the
device's pointer settings are the firmware's own and `start` does not list the
`pointer` step (`screen`, for the joystick). The steps done are the Cato's, not
a device's, so one paired later gets another's settings as its pointer is
enabled. The shell has no such rule: `hid pointer on` works at any time
([decision 149](docs/decisions/0149-tune-before-the-pointers-first-use.md)).

### Files

The Cato's QSPI flash holds a LittleFS file system, mounted at `/lfs`: the
1148 KB after the upgrade slot ([flash layout](#flash-layout)).
The firmware reads and writes it (`files_read()` and `files_write()` in
`src/files.c`), the shell lists and removes files, and MyCato's **Files** tab
sends, downloads and deletes them over Bluetooth. The flash chip sleeps
whenever it is idle.

```
Cato_1A2B:~$ files
1482  config.json
60000  recording.bin
2 files, 1097728 of 1175552 bytes free
Cato_1A2B:~$ files crc config.json
1482 bytes, crc32 5d0c9a41
Cato_1A2B:~$ files rm recording.bin
```

A file's name is 1 to 40 letters, digits, `.`, `_` and `-`, starting with a
letter or digit. There are no directories.

Several things can be at the files at once: two shell sessions (USB and
MyCato's), MCUmgr, and the firmware. They are kept apart like this:

- **One lock** in the firmware is held through every operation of more than
  one step: listing, checksumming, storing, removing, and the firmware's own
  reads and writes.
- **One transfer at a time.** A transfer over Bluetooth that would collide
  with one under way is refused as busy. One that goes quiet (its link
  dropped) stops counting after six seconds.
- **Nothing is written in place.** An upload goes to `<name>.part`. `files
  commit <name> <bytes> <crc32>` makes it the file, by an atomic rename, only
  if its size and CRC-32 are what the sender gives; otherwise it is discarded
  and the file is as it was. A power cut at any moment leaves either the whole
  old file or the whole new one. The firmware's own writes go the same way.
- **A file in use stays put.** It cannot be replaced or removed while it is
  being downloaded, nor an upload stored or discarded while it is arriving.
- **Downloads are checked.** MyCato takes the file's CRC-32 first (`files
  crc`) and saves what arrives only if it matches, trying once more if not.
- **Only plain names** are reachable over Bluetooth and from the shell: nothing
  outside `/lfs`, and the `.part` and `.tmp` files only as described.
- **Leftovers go.** `files discard <name>` drops an upload that was not
  stored, and the Cato removes any it finds when it starts.

The transfers use MCUmgr's file commands (SMP group 8) over MyCato's Admin
Link, encrypted like the firmware upgrade. Another client of the Control
channel can use them too, by the same steps: upload to `/lfs/<name>.part`,
then `files commit` in the shell.

### Online backup

Keeps a Cato's settings and pairings online, encrypted, once someone turns it on
for that Cato, and restores them to it, or to a replacement for someone who was
signed in when they were made ([docs/archive.md](docs/archive.md)). Someone signed in also
finds those Catos with none connected (**Find a Cato**, `web/archivefind.js`), and can delete
their backups, with 30 days to change their mind. MyCato's
**Archive** tab shows where the site has its key (`archive` in `GET /api/report-config`). `backup` says whether backup
is on, how much would be kept, a mark that changes whenever any of it does
(firmware 0.25.1 and later), and whether a restore can be undone (0.26.0 and later):

```
Cato_1A2B:~$ backup
backup not chosen, 18 settings, 619 bytes, mark 16cb76fe97e9df55
undo none
```

`backup on` and `backup off` keep the user's choice until a factory reset.
`backup seal <main | preview> <number>` prints everything stored, pairings
included, as one message in base64 that only that site can read
(`src/backup.c`); the number, 32 hex digits, comes from the site. MyCato passes
the message on (`web/archive.js`) to `POST /api/archive`, which needs the
server variable `ARCHIVE_KEY` ([Setting it up](#setting-it-up)). The site's
side is `netlify/lib/archive.mjs`, with its tests, below.

The site answers with a backup that only the Cato that made the message can open.
`backup put <at> <base64>` takes it in pieces, and `backup restore` checks all of
it, keeps what the Cato has now, and restarts to put it back before Bluetooth
starts. `backup undo` puts back what the last restore replaced. Over USB, keep a
command under 64 characters: the console takes no more at once.

```sh
node --test netlify/lib/archive.test.mjs
```

### Microphone

The Cato's PDM microphone is streamed to MyCato over its Admin Link while
MyCato asks for it, and MyCato's **Mic** tab records it. `mic` shows its
state, and `mic gain <dB>` sets the microphone's own gain, -20 to +20 dB in
steps of 0.5, kept across restarts (0 dB by default, which records a quiet
room very quietly):

```
Cato_1A2B:~$ mic gain 12
gain    +12.0 dB
Cato_1A2B:~$ mic
gain    +12.0 dB
state   on, 1 listening
frames  501 sent, 0 dropped
format  16000 Hz mono, IMA ADPCM, 20 ms frames
```

The stream is the Control channel's audio messages (channel 5, see
`docs/control-channel.md`): 16 kHz mono, compressed 4:1 with IMA ADPCM to
8 kB/s, one 20 ms frame of 166 bytes per message. A frame is:

| Bytes | |
| --- | --- |
| 0–1 | sequence number, little endian, one more for every frame recorded |
| 2–3 | ADPCM predictor at the frame's start, signed, little endian |
| 4 | ADPCM step index at the frame's start, 0–88 |
| 5 | flags: bit 0 on the first frame after the microphone started |
| 6–165 | 320 four-bit codes, the earlier sample in each byte's low half |

Each frame carries the decoder's state, so it decodes on its own, and a gap in
the sequence numbers is a frame the link could not carry (MyCato puts it back
as 20 ms of silence). A high-pass filter at about 10 Hz takes off the
microphone's offset, and the first 100 ms after it starts are dropped while
it settles.

The microphone and its power are on only while MyCato asks for it; when it
stops asking or goes, they are switched off, and so they are by `sleep`.
The firmware never waits on the link for audio, so that a busy link holds up
the audio rather than the mouse: a frame with no room in the Control
channel's short audio queue is dropped (and counted) instead.

### TV remote

The Cato can be a TV's remote: it pairs with the TV as a Bluetooth keyboard
(the appearance every TV's pairing menu lists, which the Cato takes on only
while pairing is open for a TV; it is a mouse the rest of the time) and is sent keys there,
on the TV's own connection, while MyCato or a terminal stays connected on
another and says what to press. MyCato's **TV** tab is a remote whose buttons
are held on the TV for as long as they are held on the page, so the TV
repeats them as it would for its own remote.

```
Cato_1A2B:~$ tv pair
Pairing open for 120 s: pair from the TV's Bluetooth menu now
Cato_1A2B:~$ tv
tv 3  E4:5F:01:AA:BB:CC (public)  "[TV] Samsung"  connected, listening
brand samsung
pairing closed
held none
Cato_1A2B:~$ tv tap volup
Cato_1A2B:~$ tv tap key f5
```

- `tv` – the TV, whether it is connected and listening to the Cato's keys,
  whether pairing is open, and what is held down
- `tv pair [seconds|stop]` – let a TV pair, for 120 s by default (10 to 600).
  It puts HID and the keyboard appearance
  in the advertising packet itself, and in the GAP Appearance a TV reads, and closes when the first device pairs,
  which becomes the TV. Needs a free bond, and fewer than four devices connected
- `tv peer <number|none>` – choose the TV among the bonds (`bonds`) instead;
  this switches the consumer control and keyboard reports on for it, which is
  all a TV is sent. Several TVs can be paired; keys go to this one. MyCato lists
  as TVs this one and the devices that have a brand
  ([decision 156](docs/decisions/0156-several-tvs-one-remote.md))
- `tv brand [<name|none> [number|next]]` (firmware 0.28.1) – the brand of TV that
  each paired device is, one word (`samsung`), kept with its pairing for MyCato's
  remote ([decision 139](docs/decisions/0139-each-tv-keeps-its-own-brand.md)).
  Without a number it is for the TV. `next` is for the TV that pairs next: while
  pairing is open, or there is no TV, `tv` says `next brand` too
- `tv tap <usage> [ms]`, `tv tap key <key> [ms]` – press and release a consumer
  control (the names and numbers of `hid consumer`) or a key (as `hid key`
  takes it), held 60 ms or as given, up to 2000
- `tv press <usage>`, `tv press key <key>` – press and hold; `tv release` lets
  go. A key held lets go by itself 3 s after the last `tv press`, so that a
  page that goes away mid-press cannot leave it stuck: press again to hold on
- `tv repeat <usage>|key <key> [arrows|volume|channel [<delay ms> [<most>]]]`
  (firmware 0.33.3) – press again and again, faster and faster
  ([decision 191](docs/decisions/0191-the-cato-repeats-keys-itself.md)): at once,
  after the delay, then at that kind of key's speeds, `most` times in all (0: no
  end). It stops with `tv release`, with anything else pressed, or 1.5 s after
  this was last said: say it again to go on. When it is over, that answers
  `repeat over`
- `repeat` – the speeds: presses a second at first, at the end, and the ms from
  the one to the other. `repeat set <arrows|volume|channel> <from> <to> <ms>`
  changes one (0.5 to 20 a second, up to 30000 ms), `repeat defaults` all back.
  Kept in flash, and in backups (`src/repeat.c`)

TVs differ in what they act on. MyCato's TV tab sends, by the TV's brand:

| Brand | Moving about (arrows, OK) | Back, Home | The rest |
| --- | --- | --- | --- |
| Sony, TCL, Hisense on Google TV / Android TV | consumer Menu Up/Down/Left/Right, Menu Pick | AC Back, AC Home | consumer controls |
| Samsung (Tizen) | arrow keys, Enter | Esc, F5 (F6 Source, F7 Guide, GUI Settings) | consumer controls |
| LG (webOS), Hisense (VIDAA) | arrow keys, Enter | AC Back, AC Home | consumer controls |

Android-based TVs act on every consumer control Linux maps to a key; the
Samsung keys are Samsung's own documented keyboard shortcuts. LG and VIDAA
document no key map for Bluetooth keyboards, so try the **Consumer control**
and **Key** rows of the tab for anything their buttons miss. TCL and Hisense
TVs running Roku take no Bluetooth remotes or keyboards, and some VIDAA
models have no Bluetooth. With a keyboard paired, some TVs (Android among
them) hide their on-screen keyboard.

### Sleep

`sleep` powers the Cato down to its lowest-power state, or snoozes it.
Powered down, Bluetooth and USB stop, and waking restarts the firmware.
Bluetooth's controller is shut down first (firmware 0.28.1): told to power down
in the middle of a radio event, the chip hangs until the watchdog restarts it
([decision 135](docs/decisions/0135-bluetooth-is-shut-down-before-the-cato-sleeps.md)).

- `sleep off` – sleep until the reset button is pressed. The IMU is powered
  down as well.
- `sleep motion [mg]` – sleep until the Cato is moved, or reset. The
  accelerometer stays on at 12.5 Hz in low-power mode (26 Hz until firmware
  0.16.2) and wakes the Cato when
  the acceleration changes by more than the threshold between two samples:
  32 to 1968 mg, 125 mg by default. Smaller values are more sensitive.
- `sleep button` – sleep until button 1 is pressed, or reset.
- `sleep nap [steps]` (firmware 0.15.2; the number, 0.28.1) – sleep until
  the Cato is carried that many steps (1 to 9, 6 by default), or reset: the
  IMU's own significant motion, its threshold in the register `SM_THS`. The
  accelerometer stays on at 26 Hz in low-power mode with the pedometer and
  significant motion on, latched on INT1, and nothing else. The IMU counts
  whatever feels like a step, so at 1 or 2 a nod or a bump may be enough. With
  fewer than 7, the steps it leaves uncounted at first (`PEDO_DEB_REG`) are
  lowered too, or they would decide; and the step counter starts at none. The
  restart that ends the nap takes the IMU's power for a moment, and with it both
  numbers: the gestures' own (`gesture set steps`) are set again.
- `sleep snooze [deg/s | off]` (firmware 0.15.2) – stay on and connected,
  but send no pointer movement, sensor reports or Tapper presses (letting
  go still goes, so nothing stays held) until the Cato is turned faster than
  the wake rate, 10 deg/s unless given (2 to 100), for 3 samples in a row;
  `off` ends it at once. The motion stream runs while snoozing, to see the
  movement. MyCato's own commands (`hid mouse`, `tv`) still go. The LED
  shows at a tenth of full brightness at most meanwhile (firmware
  0.18.3; `src/blink.c`). `sleep`
  alone (firmware 0.18.2) says `snooze on` or `snooze off`, whatever is
  paired, and how many steps a nap takes (0.28.1); `hid` says the first too,
  once a paired device is chosen. The change is
  announced like any other HID change (`src/hid.c`).

**In MyCato** the sleep button (the moon) in the top row has these as
**Snooze** (`sleep snooze`; **Wake** while snoozing, and the moon lit),
**Nap** (`sleep nap`) and **Sleep** (`sleep off`). Its choices open while
the pointer rests on it, or when it is pressed; Nap and Sleep ask first. It
shows to roles with write access to the General tab (`web/sleepmenu.js`).
It replaced the Sleep tab (web app 0.18.2). Under Snooze, the **Wake effort**
slider (web app 0.19.1) sets how fast the Cato must turn to end a snooze, from
2 to 100 deg/s, 10 by default, sent as `sleep snooze <deg/s>`. It is kept in
the browser, and moving it while snoozing changes the snooze under way. Under
Nap, **Steps to wake** (web app 0.36.8) sets how many steps end a nap, from 1 to
9, kept in the browser too; with firmware before 0.28.1 it is off. Both sliders
are as wide as the menu, so that their places are easy to hit.

After a wake-up by motion or button 1 the log shows `Woken from
sleep by motion or button 1`.

**Button 1** (`src/button.c`). Button 1 is normally the blue button, subject
to customization: it is whichever button is wired across D5 and D6, so a Cato
built otherwise may have a different one there. D6 (P1.11) reads it with its pull-up, and D5
(P0.05) is held low as its ground (`app.overlay`; the header's serial port
and I2C bus, which would use those pins, are switched off). A double press,
two presses each under 500 ms with the second within 500 ms of the first,
puts the Cato to sleep: the light blinks magenta for 6 s first, and any
press meanwhile calls it off. It then sleeps until the button is pressed
again, or the reset button. `button` shows whether it is pressed and how
many double presses there have been.

### Connecting

**USB** – the console is the Cato's USB serial port: any serial terminal
(115200 baud; the rate does not matter over USB).

**Bluetooth** – from firmware 0.7.7 the console is reached over Bluetooth only
through MyCato's Control channel; there is no Nordic UART Service any more.
`tools/console.py` (a NUS terminal) still works with earlier firmware.

**MyCato, the web app** – a browser page with the console, tabs of controls
for the commands above (name, restart, factory reset, blink, IMU, paired
devices, sleep, mouse, keyboard, pointer and its mouse buttons, taps, files,
microphone, TV remote), a
live 3D view of the Cato's orientation, a battery gauge, the firmware
catalog and upgrades, and problem reports. The
controls run the same shell commands you would type, visibly in the console.
It needs Chrome or Edge on a computer or Android; Safari, Firefox and iOS have
no Web Bluetooth. For iPhone and iPad there's an app in the making, the same
pages with native Bluetooth: see [`mobile/README.md`](mobile/README.md).

Open <https://cng.auli.tech>, press **Add a Cato** and pick the Cato.

It reaches the Cato one way: the Cato's Admin Link over Bluetooth
(`web/links.js`, firmware 0.7.3 and later), which carries the console and the
tabs' shell commands, MCUmgr (upgrades, files, the image list), the
orientation stream, the battery, the 6D position and the microphone.
`linksChanged()` in `web/app.js` hands them the link as it comes and goes.
Over USB, MyCato does one thing: it writes firmware onto the drive of a Cato
in update mode (see [Upgrading over USB](#upgrading-over-usb)). It never
opens the Cato's USB console, and never connects to a Bluetooth device that
does not advertise the Control service.

The **Bluetooth** button (an icon; it reads Connect, Disconnect, Connecting or "Reconnecting: choose a Cato instead" to screen readers and in its tip) opens the browser's Bluetooth chooser, filtered to the Control
service, so it lists only Catos MyCato can use. The first time with a Cato,
the key is set up (confirmed by the colours on the Cato's light or by shaking it, unless it is the Cato's first), and kept in IndexedDB as a key the
page can use but not read (`web/keystore.js`). After that the Cato's Control
link is taken up by itself: after a reload where the browser allows it (below), and while it is waited for after
it goes. A key is only ever set up when the user pressed Connect. Nothing is
taken up or let go while an upgrade or file transfer runs, except the Control
link coming back after an upgrade's reset. Disconnecting forgets the Cato
for this purpose, so the page then connects only when Connect is pressed.
Pressed while it reconnects by itself (pulsing green, after a reload or while
the Cato is waited for), the button gives that up at once, closing a
connection half made, and opens the chooser; the Cato chosen is connected
once the attempt given up has closed, so that it cannot cut the new
connection off. Closing the chooser leaves the page disconnected, and not
reconnecting. A Cato chosen there and still being connected to is given up at
once when another Cato is chosen, or **Add a Cato** or its own mark is pressed (web app 0.34.2).

The Catos known are in the top bar (`web/catos.js`): the one shown, which opens the list of all of them, with
**Add a Cato** as its last line. The profile in use is chosen beside it, on every tab (`web/profiles.js`; web app 0.41.1,
[decision 174](docs/decisions/0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md)).

A Cato that is chosen and is not heard within 5 seconds (or, where
the browser cannot listen, not connected within 10) is said not to answer, with
what to do, and the page goes on waiting for it. Chosen again, it opens
the chooser; closing that goes back to waiting. A Cato that was reset elsewhere
has another Bluetooth address, so it is found only there, and keeps its place. The
mark of a Cato that is not connected asks whether to connect or to forget it
(web app 0.36.1,
[decision 128](docs/decisions/0128-a-cato-that-does-not-answer.md)).

One MyCato at a time has the Admin Link. Another that connects is told
it is busy, with the first one's name, and, if its user agrees (only when
a Cato was chosen or added), takes over: the first is told who took over and does
not take the Cato back by itself. Taking over needs a key the Cato knows. A
browser new to the Cato says where to disconnect it, stays connected as the
second one until the first has gone, and then sets up its key (web app 0.34.2,
[decision 117](docs/decisions/0117-a-new-browser-waits-and-is-told-why.md)).
What is said about connecting shows right under the top bar, or under the welcome
message's **Add a Cato** if that was pressed (`sayCato()` in
`web/app.js`). The Connections tab lists the Cato's
MyCato keys, this browser's marked, with **Remove**; Settings has **Forget
this Cato**, which throws away both halves of this browser's key.

A Cato with firmware from before the Control channel (0.7.2 and earlier, or
the legacy Cato firmware) is not in the chooser: it is upgraded over USB,
which needs no connection.

If the connection drops for any reason but disconnecting (the Cato
restarted, slept, went out of range), the app reconnects by itself as soon as
the Cato is back. After a reload it also reconnects to the Cato it was last
connected to, in browsers that let a page see the Bluetooth devices it was
given before (`navigator.bluetooth.getDevices`); elsewhere, choosing the Cato at the top opens the browser's list, to choose it there.
Each time it looks (web app 0.19.5), it first listens up to 5 s for the
Cato's advertisement (`watchAdvertisements()`, `hearDevice()` in `links.js`), and
connects once it hears one. Chrome on a Mac lets go of a device it has not
heard for a while, and, scanning only when asked, never finds it again by
itself: every attempt failed at once with "Bluetooth Device is no longer in
range" however long the Cato had been back (issue 77). Listening makes it
scan. Where a browser cannot listen, it connects straight away; once
listening has worked in the page, a look that hears nothing does not try to
connect.
Where the browser cannot list its devices (Chrome on any system, unless
`chrome://flags/#enable-web-bluetooth-new-permissions-backend` is on), the
page keeps the Catos it connected to for as long as it is open, and
reconnects to those (web app 0.19.6): a Cato comes back by itself after
an upgrade or a restart, though not after a reload. Such a browser also has a
new id for each Cato every time it starts. MyCato then recognises a Cato chosen in the
list by its key, and keeps its place and its battery history (web app 0.34.2,
[decision 116](docs/decisions/0116-a-cato-is-recognised-by-its-key.md)).
On Android, a Cato not seen for 3 minutes can also drop out of what the
browser remembers; choosing it then opens the list again.

The page is laid out as tabs (General, Pointer, Tapper, Gestures, Movement,
Game controller, TV, Profiles, Archive, Cato settings, and with Developer
mode on also Roles, IMU, Connections, HID, Files and Mic). One shows at a time. Dragging a tab sideways changes the order, and so do
the handles on the Roles tab (`web/taborder.js`): dragged, moved with the arrow keys, or pressed once
and then the place pressed where the tab goes. There is one order for the browser, whatever the role
([decision 153](docs/decisions/0153-the-tabs-order-is-set-on-the-roles-tab.md)).
The tabs stay in one row, which scrolls sideways when the window is too
narrow for them. With no Cato connected the tabs are hidden, but for
those the role in use keeps active then: with "Full access"
that is General (whose Upgrade does USB and the catalog, which need no connection), Archive (to find a Cato's
online backups) and Roles. In a role
that keeps Upgrade for a connected Cato, it can still be opened while it has
its dot: a Cato in update mode, or a legacy Cato's own drive, was noticed. If
the dot goes while the tab is showing, it stays open until another is chosen.

While MyCato knows no Cato, a welcome message shows in the place of the tabs and
of the Catos' list: how to connect the first Cato, with an **Add a Cato** of its own, the
user guide, and Upgrade for an older Cato, if the browser and the role in use
allow that. The tabs that work without a Cato (Archive, and Roles in
Developer mode) are in the menu meanwhile. Help, in the top row, opens over the message. One of
those tabs takes its place, and the tabs and the list are back with it. The message shows again with the
browser's **Back**, and once the last Cato is forgotten or reset to factory
defaults (`showWelcome()` in `web/app.js`, web app 0.36.2,
[decision 129](docs/decisions/0129-a-welcome-message-with-no-cato-known.md)). In
a narrow window the console, empty then, makes room for it.

The first time in a browser, a sheet slides up over that screen, whoever opens
it, with a box to tick: people agree there to MyCato's use of their data, which
can say something about their health. Until they do, MyCato is off:
`web/firstscreen.js` does not run `web/app.js`, so nothing looks for a Cato,
nothing is asked of the server and nothing is kept. The privacy policy and the
user guide can be read. Once MyCato runs, the sheet slides shut and is gone. The
answer stays in the browser, and the same box in Settings takes it back: the page
loads again, which lets go of the Catos, and asks. What MyCato can do without (signing
in, helpers, reports, online backup) goes on being asked where it is used (web
app 0.36.4, [decision 131](docs/decisions/0131-mycato-is-off-until-its-privacy-box-is-ticked.md)).

The Orientation
view is not a tab: the **Orientation** button in the top row (a cube), there
while a Cato is connected, shows it in a translucent
panel that floats over the page and stays on top of it. Drag the panel by its
heading and size it by its corner; both are remembered. The Cato streams its
orientation only while the panel is showing.

Help is not a tab either: the question mark in the top row opens it in a panel over the page, whichever tab
shows (`web/helppanel.js`): what a report is about stays in view and can be used.
It is dragged by its heading, or put at the left or right with a button, and sized
by its corner; both are remembered. A button moves it to a window of its own and back
(`web/help.html`), with all that is in it, and MyCato closes that window when its own page goes. It hides while **Take a screenshot** takes one.
Closing it keeps what was written until the page is loaded again. The user guide
opens inside it, at the section about the tab that shows, with **‹ Help** to go back
([decision 148](docs/decisions/0148-help-floats-over-the-page.md)).

The content of every tab is in one container, `#panels` in `web/index.html`:
centered, at most 1600 pixels wide, with the row of tabs in line with it. What is
in it goes by the container's width (`@container tab`), not by the window's, of
which the console can take half: one column, or two or three where they fit (web app 0.41.1,
[decision 133](docs/decisions/0133-a-tabs-content-is-a-centered-block.md),
[decision 172](docs/decisions/0172-a-wide-tab-in-columns.md)).

The browser's **Back** and **Forward** go through what was shown in MyCato: the
Cato, its tab, a page or a question over it, the section of the user guide, and
the list that one Cato's backups were opened from. Each place is an entry in the
browser's history, all with the same address (`web/back.js`). Only what someone
does makes one: what happens by itself, such as a Cato that drops out and comes
back, changes the entry there is. Back closes a page or a question as Escape
does, and passes over what can't be shown any more: a tab that is hidden now, or
a Cato that is not connected. From the first place it leaves MyCato, as it leaves
any site (web app 0.36.7,
[decision 134](docs/decisions/0134-the-browsers-back-goes-through-what-was-shown.md)).

**Roles** decide how much of the app a person gets. A role says for each tab
(the Roles tab among them) whether it is hidden, read only, or read and
write, and whether it is active only when a Cato is connected, which is how
a new role starts for every tab; and whether the console is there. With Developer mode on (Settings), the Roles tab shows the role chosen in its selector, and changes it at once;
**+** adds one that starts like the one shown, and a bin deletes it ([decision 154](docs/decisions/0154-the-roles-tab-shows-one-role.md)). The role in use is chosen under Settings. Three are built in,
always there and not editable: "Full access"; "Standard" (every tab read and
write but Gestures, Movement, IMU, HID, Mic and Roles, which are hidden; General
and Archive also with no Cato; no console); and "Limited" (General, Pointer and
TV read and write; every other tab hidden, and no
console). Help does not depend on the role: it is always there, and always usable. On a read-only tab everything still shows and refreshes, and
nothing can be changed. Roles are kept in the browser and shape the page
only: anyone can choose another role in Settings, a role with the console can
type any command, and the Cato itself knows nothing of them.

The console is a drawer: the buttons in its heading dock it left, at the
bottom or right, open it in a window of its own, or hide it. The **Console**
button at the top of the page (a small screen with a prompt) hides it and brings
it back. That button is there with Developer mode on, or while the console shows
([decision 132](docs/decisions/0132-the-consoles-button-is-for-developers.md)).
The bar between drawer and tabs resizes the drawer. In a narrow window it is always at the bottom. The order
of the tabs, the tab showing and the place and size of the drawer are
remembered in the browser.

The menu at the right end of the top row opens **Settings** (light or dark
appearance, console text size, Developer mode, the role in use, resetting the
arrangement, forgetting USB drives, the **Account** signed in for
reports, and the box for MyCato's use of your data), the **User guide**, **About**, which shows the app's version,
the Cato's firmware version and the latest published one, and **Privacy**,
the privacy policy (`web/privacy.html`). That is a link in the page's own
HTML, as Google's sign-in asks the home page to link its privacy policy.

The **User guide** is `web/guide.md`: plain English, for the people who use a
Cato rather than for developers. It starts with what a new user needs, then
has a section for each tab, for helper sessions and for the technical tabs,
and ends with common questions. Each section has short parts under headings of
their own, and the details fold. The page (`web/guide.js`) shows one section at
a time, with **Back** and **Next** under it, beside a drawer of them all:
searchable, resizable and hidden with a button, its width remembered. In a
window narrower than 700 px there is no drawer, and each section folds
instead. From Help it opens inside Help's panel, where it folds at any width; it
is the same guide, moved there and back. The guide opens at its first section, the Overview, and for 24 hours
after it was last read, where it was left: the section, how far down, and which
of its parts were unfolded. That is kept in the browser, and taken out once it is
older ([decision 147](docs/decisions/0147-the-user-guide-opens-where-it-was-left.md)).
**Open all** opens everything that folds. The pictures (`web/guidepics.js`) are drawn in the page's own colours or
taken from the app itself, with a 3D model of the Cato to turn. Help
opens the guide at the part Claude points to. Keep it true to the app when the
app changes: [CONTRIBUTING.md](CONTRIBUTING.md) says how to write it.

To run it locally instead:

```sh
python3 -m http.server -d web 8137
```

Then open <http://localhost:8137>. The page must be served from `localhost` or
over HTTPS; opening `index.html` as a file does not work.

The page is an installable app: use the install button in the browser's address
bar (or *Add to Home screen* on Android). Once installed it opens in its own
window and works offline. It bundles [xterm.js](https://xtermjs.org) (MIT) in
`web/vendor`.

The hosted copy is the Netlify project `auli-ng`, configured by
`netlify.toml`: <https://cng.auli.tech>, deployed on every push to `main`, and
<https://preview.cng.auli.tech>, deployed on every push to `preview`. Its
server functions (`netlify/functions`) serve Help's reports and
sign-in; see [Reporting a problem](#reporting-a-problem-help).

**USB** – open the Cato's CDC ACM serial port (`/dev/cu.usbmodem*` on macOS,
`/dev/ttyACM*` on Linux, a COM port on Windows) in any serial terminal, such as
the VS Code serial terminal or `screen`.

### Bluetooth: what goes out first

No one queue orders everything the Cato sends. Three layers decide.

**The radio.** The Cato holds up to six connections: four devices
(computers, phones, a TV) and two for MyCato's Admin Link. The controller
gives each its own connection events, and a link's data goes out only in its
own events; the radio's timing outranks everything else on the chip. Every
link asks for an 11.25 ms interval, the 2 Mbit PHY, 251-byte radio packets, a
498-byte ATT MTU, several notifications per packet where the host takes
them, and a 6 s supervision timeout, the time without a packet before a link
counts as lost (`prj.conf`; 4 s until firmware 0.16.1). Apple hosts refuse
that request whole, for its interval, and keep their own with a 1 s
(iPad) or 2 s (Mac) timeout: 15 ms for a keyboard, 7.5 ms on a Mac for a
mouse, which the Cato has said it is since firmware 0.18.4. So 8 s after a link connects, a timeout still
under 6 s is asked for again, keeping the host's own interval and latency;
Macs and iPads take that (firmware 0.16.1).

**Weak links** (firmware 0.16.1). Every 2 s the Cato reads each link's
signal, the RSSI of its last packet, averaged over the last four readings.
Below −76 dBm the link is weak: the Cato sends to that device at full power,
+8 dBm instead of the usual 0 dBm, and asks for the 1 Mbit radio mode, which
carries further than 2 Mbit (Macs and iPads answer with 2 Mbit; other hosts
may take it). Back above −70 dBm, it returns to the usual power and 2 Mbit.
Full power costs battery, so only weak links get it. The changes and the
radio mode each link ends up in are logged, and `link info` marks a weak
link `weak: +8 dBm`.

**Eight send buffers, shared.** All six links draw on the same 8 buffers
(`CONFIG_BT_BUF_ACL_TX_COUNT`, `CONFIG_BT_CONN_TX_MAX`). With all in use a
send fails at once (`-ENOMEM`), and what happens next depends on the sender.

**The threads** (lower is more urgent; the Bluetooth stack's own sending
thread is cooperative and outranks them all):

| Thread | Priority | Sends |
|---|---|---|
| `mic` (`mic.c`) | 5 | audio, queued for MyCato |
| `tap` (`tap.c`) | 7 | clicks and keys |
| `hid_sensor` (`hid.c`), 100 Hz | 8 | pointer movement, sensor reports, the orientation for MyCato |
| `control` (`control.c`) | 8 | everything to MyCato |
| system work queue | – | 6D position changes, battery, button 1 |

**Reports to computers, phones and the TV** go straight into the stack as
they are made, with no queue of the firmware's own. With no buffer free:

- pointer movement (and Tapper's wheel) is kept and goes with the next
  report, 10 ms later, so the pointer arrives a little late rather than
  short; after 250 ms without a buffer it is let go, so that it doesn't land
  all at once after the pointer seemed to stop (firmware 0.14.1);
- sensor reports are dropped, and the next sample follows;
- a 6D position change is tried again every 20 ms until it goes, so none is lost;
- a click or key is a press and, 15 ms later, a release;
- the TV is sent one press at a time, under `tv.c`'s lock.

**Everything to MyCato** goes through one thread, one encrypted frame at a
time, in a fixed order, with at most 4 frames in flight, and none ever
dropped: see [the Control channel's sending
order](docs/control-channel.md#3-the-channel). The cap of 4 is what keeps
MyCato, an upgrade above all, from crowding out a computer's mouse and
keyboard: it can hold at most half the buffers.

So reports to a computer come first: no queue, a thread at least as urgent as
MyCato's, and buffers MyCato cannot take.

**Seeing it: `link buffers`** (firmware 0.13.5). Since the Cato started, or
the last `link buffers clear`, which prints the counts and then starts them
afresh at one go, so nothing is lost between; for example:

```
In the last 95 s:
no send buffer: mouse 0, keyboard 0, consumer 0, sensor 0, 6D 0, gamepad 0
HID reports sent: mouse 4120, keyboard 6, consumer 0, sensor 0, 6D 2, gamepad 0
Admin Link: 2210 frames, 0 found no buffer, 312 waited for a slot, 0 dropped
Admin Link: at most 4 in flight of 4, waited 1840 ms in all, at most 31 ms
ATT send buffers: 8 free of 8 now, at most 5 in use
L2CAP send buffers: 8 free of 8 now, at most 0 in use
link 1: rssi -58 dBm, 812 events, rx 1210 ok 10 bad (0.8%), 3 nak, 2 timeouts "Office Mac"
link 3: rssi -61 dBm, 840 events, rx 900 ok 0 bad (0.0%), 0 nak, 0 timeouts (Admin Link) "iPad"
```

- **no send buffer**: reports to computers, phones and the TV that found every
  buffer taken: mouse (movement held back for the next report, up to 250 ms),
  keyboard and consumer (the TV's too), sensor reports, and 6D changes tried
  again. Anything but 0 means the buffers ran out.
- **HID reports sent** (firmware 0.14.2): the reports of each kind the stack
  took, to all hosts together, so a count of no buffer can be set against
  how many went.
- **Admin Link**: frames sent; those that found no buffer and waited for one;
  those that waited for one of the Admin Link's own 4 slots (normal in a
  transfer: that is the cap working); and frames given up on. With the most
  in flight at once, and the time spent waiting.
- **ATT send buffers**: the pool notifications come from, free now, and the
  most ever in use at once. At most 8 in use means it ran dry.
- **link N** (numbered as `link info` lists them; the Admin Link marked, so
  the device MyCato runs on; and the device's name, in quotes, when known):
  its
  signal (RSSI of the last packet, HCI Read RSSI) and packet loss from the
  controller's report of each connection event: events, packets received
  with a good CRC and a bad one (the share lost), NAKs from the peer (it
  missed one of the Cato's), and events closed because nothing came. These
  reports come every connection event on every link, so they are on only
  while `link buffers` is being read: the first read turns them on ("link
  quality: counting from now"), and they go off 2 s after the next read was
  due. `link buffers [clear] [seconds]` says when that is, 10 to 60 s (60 if
  not given).

The log says it too: a line when mouse reports start finding no buffer, then
the count at most every 10 s while they go on; a warning when an Admin Link
frame has waited 2 s for a buffer, and when one is given up on. A report
from Help includes `link buffers`.

**In MyCato** (Developer mode): the button with three bars, before the
Bluetooth button in the top row, opens the **Link buffers** panel. It reads
`link buffers clear <seconds>` every 10 s (set in the panel, 10 to 60 s),
timed from when the last reading was sent, not from its reply, so a slow
link doesn't let the link reports switch off between readings. It shows each
reading in a few lines that never wrap: `hid` by sender, sent/no buffer
(`no buf`, no buffer only, before firmware 0.14.2), `admin` (frames,
slot waits, buffer waits, dropped, most in flight, wait time), `pools` (most
in use), and a line a link (the device's name, RSSI, loss, NAKs, timeouts,
events; `*` the Admin Link, so the device MyCato runs on). Below, a history of one line a reading: in red when a report was lost
for want of a buffer or a frame dropped; in amber when all 8 buffers were in
use at once, or an Admin Link frame waited for one, but nothing was lost. It
stays open through a disconnection and carries on when the Cato is back,
keeps reading during an upgrade, and opens again as it was left
(`web/buffers.js`).

Known limits:

- Movement kept for want of a buffer is let go after 250 ms (during an
  upgrade, say).
- Devices are not ranked against each other: a host taking sensor reports
  shares the buffers equally with the one being pointed at.

## Firmware upgrade

MyCato's **Upgrade** tab says whether the Cato already has the most
recent build of `main` (see [Published builds](#published-builds-the-catalog)), or
the build chosen with **Select different version** on the same tab, and installs it with one button: **Upgrade over Bluetooth**, or **Upgrade over
USB** for a new Cato or one that does not accept the Bluetooth upgrade. A
Cato with an [earlier flash layout](#catos-with-earlier-layouts) is
offered the upgrade over USB only, which it needs once. **Upgrade over
Bluetooth** shows only while a Cato is connected, its images have been read,
and the build to install is for its flash layout and is not what it already
runs. **Upgrade over USB** shows wherever the browser can write to a drive
(Chrome or Edge on a computer), connected or not. Settings and paired devices
are kept either way, except on a legacy Cato (below).

### Upgrading over Bluetooth

**Upgrade over Bluetooth** sends the build to install (the latest, or the one
chosen with Select different version) to the connected Cato and resets it. MCUboot swaps the new image in on that reset. The firmware
confirms the image once Bluetooth is up; an image that never gets that far is
reverted on the following reset.

The upload goes in requests as large as the Cato's buffer (2.4 kB, which the
Cato says when asked), each sent as several Control frames (as large as the
Cato says the link carries) and answered once. Up to five
requests are in flight at once (one fewer than the Cato has buffers), so
that the next arrives while the Cato writes the last to flash. Files are
sent and fetched the same way, a fetch in pieces of 2.4 kB. If a request goes
astray, the transfer falls back into step from where the Cato says it is.

Two things in `src/link.c` keep a transfer from going slower than the link:

- A Mac gives the Cato, as a HID device, leave to skip up to 22 connection
  events in a row when it has nothing to send (the "latency" in the `hid`
  command's link line), and the radio takes that leave in the middle of a
  transfer, whenever it is waiting for the next piece. So while upgrade or
  file transfer commands are arriving, and for three seconds after, the Cato
  attends every connection event.
- The SDK's transfer code waits, after each notification of a response, for
  the radio to report it delivered before handing over the next. That wait is
  taken out, and the notifications queued are bounded instead.

Beyond that, how fast it goes is up to the computer. A Mac holds the link at
a 15 ms connection interval (it refuses shorter ones) and was measured to
send or take one full radio packet (251 bytes), seldom two, in each
connection event, however much was waiting: 16 kB/s at the very most. Against
that, a file went to the Cato at 14 kB/s and came back at 13 kB/s, and a
350 kB firmware image, which the Cato also has to write to its own flash
between radio events, took 35 seconds.

Those figures need radio packets of 251 bytes, which each link agrees with
the host as it connects. Firmware up to 0.9.1 left the controller at its
default, which in nRF Connect SDK 3.4.2 is 27 bytes, and asked for nothing more, so a piece of a transfer took
ten packets instead of one (the `hid` command's link line read `packets 27
out 27 in`), and an upgrade on a Mac crawled. Firmware 0.9.2 allows 251
(`CONFIG_BT_CTLR_DATA_LENGTH_MAX`) and asks every host for it on connecting
(`CONFIG_BT_AUTO_DATA_LEN_UPDATE`), at the cost of about 14 kB of RAM for
the larger buffers.

Firmware 0.9.5 took a 400 kB upgrade on a Mac from 94 s to 33 s (4.2 to
12.1 kB/s), each step measured with `link stats`, which the upgrade's log
shows (below):

| Change | Upload | Then the time went to |
| --- | --- | --- |
| 27-byte radio packets (0.9.1) | 94 s | the radio |
| a stale pairing gone, 251-byte packets (0.9.2) | 45 s | the radio, 90% |
| frames of 495 bytes, not 244 (`FRAME_MAX`, the MTU asked for less 3): a Mac hands over about one write per connection event | 46 s | radio 55% and flash 55%, one after the other |
| flash pages erased in 3 ms pieces between radio events (`CONFIG_SOC_FLASH_NRF_PARTIAL_ERASE`), not 85 ms at once, which kept the radio from receiving the next request meanwhile | 34.5 s | the flash, 98% |
| the standby slot erased beforehand (`src/standby.c`), so that an upload only writes | 33 s | the radio, 77%: the Mac's pace |

The standby slot is erased by the Cato itself, a page at a time on a
thread of the lowest priority, once the running image is confirmed (the old
one is then no longer needed for a revert), nothing waits in the slot to be
installed and no transfer is under way; it stops when a transfer starts, and
for good once an upload has begun, until the Cato restarts. Uploads no
longer erase as they go (`CONFIG_IMG_ERASE_PROGRESSIVELY` off): MCUmgr finds
the slot blank and only writes, or, if it is not (an upgrade within 30 s of a
restart), erases it all before answering the first request, for which MyCato
waits up to 90 s. Since firmware 0.16.8 the slot is on the QSPI flash, whose
erases and writes do not hold up the processor or the radio, as the chip's
own flash does: a page there takes about 20 ms to erase, not 85.

`link info` shows each link's interval, latency, supervision timeout, radio
mode (and `weak: +8 dBm` on a weak link), MTU and packet sizes, the Admin Link
marked; `link buffers` whether sends found no buffer free (see
[Bluetooth: what goes out first](#bluetooth-what-goes-out-first)); `link stats` where the last transfer's time went on
the Cato: the requests' radio time, their wait for MCUmgr, and MCUmgr's
work with them, flash writes included, each against the whole (they overlap,
so the shares add up to more than 100%). The upgrade's log shows both, and
the time and speed of the upload, the restart and the whole.

After the reset, MCUboot swaps the images, about 40 s with no Bluetooth.
MyCato looks for the Cato only after 25 s, then until it is back, for up to
five minutes: attempts made during the swap only hang, and Chrome on a Mac
did not recover from them. Each look listens for the Cato first (above), so
on a Mac it is found again once it advertises.

MyCato installs only published builds (the latest, or one chosen under
Select different version). For your own build, copy `build/usb-upgrade.uf2` onto the
Cato's update drive (see [First flash](#first-flash-usb)). (From firmware 0.7.7, MCUmgr runs only over the Control channel and USB,
so nRF Connect Device Manager can no longer reach the Cato over Bluetooth.)
The Cato accepts it only if it is signed with the key its bootloader has (see
[Signing key](#signing-key)).

MyCato's Control connection is one of its own, so a computer using the Cato
as a mouse does not block the upgrade.

### Upgrading over USB

Over USB, MyCato only writes firmware onto the Cato's update drive. With
the Cato connected over Control, **Upgrade over USB** (and **Revert over
USB**) put it in update mode themselves, with the `bootloader` command, and
carry on when the drive appears. The Cato refuses `bootloader` without USB
power (`bootloader force` overrides it), since in update mode with no drive
it would sit without Bluetooth until its button is pressed: MyCato then asks
for the cable and tries again every two seconds, for two minutes. With no
Cato connected, the user puts it in update mode by hand, with a double-tap
of its white (reset) button. Either way its UF2 bootloader shows a drive
named `AULI-UPDAT` (a Cato) or `XIAO-SENSE` (a bare XIAO). **Upgrade over
USB** says so, with **Choose the drive**; MyCato downloads the build's USB file (`usb-upgrade.uf2`, or
`<build>-usb-upgrade.uf2` for one chosen with Select different version), writes it onto the
drive, and watches the drive stay away for ten seconds: a Cato that cannot
start what it was given comes back as the drive.

MyCato writes only to a drive named `AULI-UPDAT` or `XIAO-SENSE` that holds
`INFO_UF2.TXT` (`usb.updateDriveName()`, `usb.isBootloaderDrive()`; a drive
chosen on Windows is named by its letter, and is told by its files alone).
Anything else is refused with a reminder to double-tap:

- **`AULI_CATO`**, a legacy Cato's own drive (its settings disk, told by
  `current_config.json` or `boot_out.txt`): the Cato is plugged in but not in
  update mode.
- **Any other drive**: not the Cato's. The reminder adds to try another cable,
  and to ask IT if the browser will not let the drive be chosen.

The browser makes the user choose the drive once; later the page may look at
it without asking. So a drive chosen before is noticed by itself when it
appears (every two seconds while Upgrade, on the General tab, is in view, and when the
page loads or the tab is opened): the tab says a Cato in update mode is
plugged in and flags itself, and **Upgrade over USB** then installs straight
away, or, pressed while waiting, carries on by itself when the drive
appears. A remembered `AULI_CATO` showing is noticed the same way, and the
tab reminds the user to double-tap. Nothing is installed without a press of
the button. On macOS the system also asks once whether the browser may use
removable volumes.

This needs Chrome or Edge on a computer. For a connected Cato, the
`bootloader` command in the console does what the double-tap does, and
**Upgrade over USB** uses it.

### Upgrading a legacy Cato

A Cato running the earlier firmware ([z_cato](https://github.com/aulitech/z_cato))
is upgraded over USB like any other: double-tap, then choose `AULI-UPDAT`.
MyCato never connects to it. If the user chooses its own drive, `AULI_CATO`,
MyCato says it is not in update mode; after the upgrade, if `AULI_CATO` was
seen, it says the Cato starts afresh.

On its first start after such an upgrade, this firmware finds the earlier
firmware's data where its settings belong, with none of its own in it, and
erases that area once. The Cato starts with default settings and no paired
devices, so remove ("forget") the old Cato on phones and computers and pair
again.

## Helper sessions

A helper elsewhere uses a Cato through its user's MyCato (`web/helper.js`),
browser to browser over a WebRTC data channel. The Cato stays connected to
the user's page, and its Admin Link key never leaves it.

**Finding each other** (`POST /api/helper`, `netlify/lib/helper.mjs`,
invitations in Netlify Blobs):

| Action | By | Does |
| --- | --- | --- |
| `invite` | user | keeps the WebRTC offer, the Cato's name and the user's (General tab) for 10 minutes (with `diag: true`, 30, for MyCato's diagnostics); gives a 10-character code and a secret |
| `look` | helper, signed in | the offer and names |
| `answer` | helper, signed in | adds the answer and the helper's name and email from their account token; only the first is taken (a conditional write) |
| `wait` | user (secret) | the answer and the helper, once there |
| `allow`, `cancel` | user (secret) | deletes the invitation |
| `decline` | user (secret) | drops offer and answer; kept 2 minutes, for the helper's `status` |
| `status` | helper | `waiting`, `seen`, `declined` or `gone` |
| `diagnose` | a diagnostics account | the diagnostics invitations waiting, newest first: code, Cato's name, user's name |
| `ice` | either, signed in | ICE servers: Cloudflare's TURN relay, with credentials good for 6 hours, where `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_KEY_API_TOKEN` are set; otherwise STUN only |

The link is `<page>#helper=<code>`. MyCato writes the whole invitation around
it (`web/invitation.js`, web app 0.36.8): what a Cato is, the three things to
do, which browsers will do, and until when it works, with the time zone. The
user copies it, opens it in their email program or shares it. The page that the
link opens says the same again and marks the step to do now, so a helper needs
nothing explained by the user. It needs no Bluetooth, so Safari will do for
them.

Each side gathers its candidates before its half is sent. Without the relay (signed out, or none set up) the two
connect directly or not at all; when they cannot, each side's note and the
page's log say which ways were tried.

**In a session** each side sends JSON messages: the helper's page `run`
(a command, with the turn of control it was sent in), `hold`/`release` (its
turn at `hid peer`, at most 10 s), `stream` (orientation on or off),
`images`, `control` (`ask`, `give`), `start` (begin Tune step 2, 3 or 4,
or stop it) and `firmware` (install the latest); the user's page `answer`,
`hello`, `grant` (the helper's role: each tab's level, and the console),
`link` (the Cato came or went), `changed`, `status`, `o` (orientation
readings), `console`, `control` (holder, turn, asking, taking),
`startView` (the Tune steps' texts, and the step running) and `progress`
(an upgrade's), and for MyCato's diagnostics `part` (a large answer, in
pieces of 60,000 characters, before the `answer` that says how many). Either
sends `media` (which of microphone, camera and screen
are on, and their streams' ids), `sdp` and `candidate`: media tracks join
the same connection, renegotiated over the data channel ("perfect
negotiation", the helper's page the polite side). Both ping every 4 s and
end after 20 s without a word.

The user's page runs each command in its own shell queue, after checking it:
reads (`version`, `hid`, `bonds`, ...) always run; `bootloader`, `files` and
`mic <gain>` never do; anything else only while the helper has control, in
the current turn, and when the helper's role lets them change one of the
tabs that send it (`COMMAND_TABS` in `helper.js`; a command on none needs a
role with the console). `factory_reset`, `reboot`, `bonds remove`,
`control keys remove`, `sleep off|nap`, `imu reg write` and `crash clear`
also wait for the user's Allow, a minute at most. Taking control back waits
for a held turn to end. The side without control has its tabs read-only
(`roles.js`; the helper's page has the role it was given), and the helper's
page leaves out Files, Mic and Roles. Its Upgrade (General tab) asks the user's page
to install the latest firmware, which it does once the user allows it.
Each change, approval and handover goes on the user's Activity list.

**MyCato's diagnostics** let the team look at a Cato without its user doing
anything. With Developer mode on and Settings' *Allow remote diagnostics*
ticked (`cato-diagnose` in the browser's storage), the user's page keeps an
invitation of its own out while its Cato is connected (`invite` with `diag`),
asks the site about it every 20 s, and makes it again 2 minutes before it
ends, and takes it back when the setting, Developer mode or the Cato goes,
or the user invites someone. The setting or Developer mode going also ends a
diagnostics session under way. Only the accounts in `HELPER_DIAGNOSTICS_ACCOUNTS`
(verified email addresses) may `diagnose`, `look` or `answer` such an
invitation, and the site marks their answer `diag`, which the user's page
lets in without asking, with the user keeping control: a session that only
reads, unless the user gives control. Such a session may also send `diag`,
which the user's page answers with what a problem report holds (MyCato's
version, settings and log, the browser, the Cato's console). The other end is
`tools/diagnose`, a MyCato in Chrome (puppeteer-core) signed in as one of
those accounts, driven through `window.mycatoDiagnostics`:

```sh
cd tools/diagnose && npm install
node diagnose.mjs login                 # once: tick the privacy box and sign in, in a Chrome window of its own
node diagnose.mjs list                  # the Catos waiting
node diagnose.mjs collect Cato_CB2E     # everything, to ~/.mycato/diagnostics/<cato>-<time>.json
node diagnose.mjs run Cato_CB2E "link info" "crash"
```

`--preview` uses the preview site, which has its own sign-in.

## Reporting a problem (Help)

MyCato's **Help** turns what a user says or types about a problem, an
idea or a question into a GitHub issue:

1. **Describe it**, in one box. **Record** takes the computer's microphone,
   and the browser's speech recognition (Chrome and Edge) writes the words
   into the box where the cursor is, as they are spoken; the user can type
   there too. While recording, and for the second after **Stop** that the
   last words take to come in, the box takes no typing, so speech and typing
   never overwrite each other.
2. **Make it clear, with Claude.** Claude reads the description with a
   summary of the setup, the end of the console log and any screenshots (up
   to three), drafts a title, summary, steps, expected and actual, tidies the
   user's own account, and asks up to three questions. The user answers,
   edits, and asks again; fields they changed keep their words.
   Claude also checks the report before it is sent: against the
   [User guide](web/guide.md), all of which the function reads from the site
   itself, saying in plain words what the guide answers and which parts of it
   help (the tab links straight to them); and against the 100 issues most
   recently active in the issues repository, open or closed, naming up to
   three about the same problem or wish. Only parts and issues that exist
   are shown, with their titles and links from the guide and GitHub. A site
   without Claude offers **Write the report** instead: the same fields, for
   the user to fill in.
3. **What to send**, each of which can be looked at first and left out:
   the recording, `configuration.json` (MyCato's version and settings, the
   browser and system, and the connected Cato: firmware, build, images and
   the answers of `version`, `name`, `bonds`, `hid`, `imu`, `blink`, `mic`
   and `tv`), `console.txt` (the Cato's console, the upgrade log and the
   page's own errors), screenshots (taken through the browser's sharing
   dialog, with the Help panel out of sight meanwhile, added from files, or
   pasted), and the user's verified email
   addresses, which go to the team privately.
4. **Send.** The files go to the `reports` branch of the files repository,
   in `reports/<login>/<report id>/`, with the email addresses ticked as
   `contact.json` beside them. Then the issue is made in the issues
   repository: the draft, the user's words, the transcript of what they said,
   a setup table and links to the attachments, but never an email address.
   If the user chose to add theirs to an issue Claude found, it goes in as a
   comment on that issue instead (headed with its title), so the team sees it
   with the others.

Sending (and Claude) needs the user signed in, under **Settings › Account**,
with GitHub or with Google. MyCato asks GitHub for the login and the verified
email addresses (scope `user:email`), or Google for the name and the email
address (`openid email profile`; the address only if Google has verified
it), and nothing else, and keeps a token signed by the site. That is what
makes the addresses verified ones, and keeps the endpoints from being used
anonymously. The sign-in lasts until the user signs out: each token is good
for 30 days, and the page swaps one more than a day old for a new one
(`/api/auth-refresh`) when it opens, when it comes back into view, every six
hours, and before calling Claude or sending. The server renews a token of any
age that it signed, carrying over the name and addresses as they were, so a
changed address comes in only by signing in again. To sign everyone out,
change `SESSION_SECRET`, or set `ACCOUNT_NOT_BEFORE` to a date: sign-ins
from before it are no longer taken. A report from a GitHub account mentions its login;
one from a Google account gives the name.

### Setting it up

Claude and GitHub need keys that a web page cannot hold, so the work is done
by Netlify Functions (`netlify/functions`, reached at `/api/*`), with these
environment variables on the site (Netlify: Site configuration › Environment
variables). Either sign-in, or both, may be set up; Settings offers those
that are. The tab says what is missing; the rest of MyCato works without
them.

| Variable | |
| --- | --- |
| `SESSION_SECRET` | 32 or more random characters: signs sign-in state and account tokens |
| `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | Sign in with GitHub: a GitHub OAuth App (GitHub › Settings › Developer settings), callback URL `https://<site>/api/auth-callback` |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | Sign in with Google: an OAuth client ID of type *Web application* (Google Cloud console › APIs & Services › Credentials, with the consent screen's scopes `openid`, `email`, `profile`), authorized redirect URI `https://<site>/api/auth-google-callback` |
| `REPORT_REPO` | `owner/name` the reports' issues go to |
| `REPORT_FILES_REPO` | `owner/name` their files and the reporter's email address go to, on its `reports` branch (optional: `REPORT_REPO` if not set) |
| `GITHUB_REPORT_TOKEN` | a fine-grained token for `REPORT_FILES_REPO` with **Contents** read and write (and **Issues**, if there is no `GITHUB_ISSUES_TOKEN`) |
| `GITHUB_ISSUES_TOKEN` | optional: a fine-grained token for `REPORT_REPO` with **Issues** read and write only, so a public code repository's token cannot touch its code |
| `ANTHROPIC_API_KEY` | Claude |
| `CLAUDE_MODEL` | optional, `claude-opus-5-5` by default |
| `ACCOUNT_NOT_BEFORE` | optional, a date such as `2026-12-01T00:00:00Z`: sign-ins from before it are refused and not renewed, so those users sign in again |
| `ARCHIVE_KEY` | [online backup](#online-backup): the private half of the site's archive key, PKCS#8 DER in base64; its public half is in the firmware (`src/backup.c`), so `main` and `preview` each work only with their own. Without it, online backup is not offered |
| `HELPER_DIAGNOSTICS_ACCOUNTS` | optional: verified email addresses, separated by commas, of the accounts MyCato's diagnostics sign in with (see [Helper sessions](#helper-sessions)) |

MyCato is served at `cng.auli.tech` (from `main`) and `preview.cng.auli.tech`
(from `preview`). A GitHub OAuth App takes one callback host, so each has its
own app, and Netlify gives `GITHUB_OAUTH_CLIENT_ID` and
`GITHUB_OAUTH_CLIENT_SECRET` a value per deploy context (Production, and the
`preview` branch); `SESSION_SECRET` too, so that a token made by a preview
build is no good on the production site. One Google client serves both, with
both redirect URIs.

The sign-in pages show an app logo when one is uploaded: for the GitHub OAuth
Apps, `brand/sign-in-logo-512.png` (the app's settings › Upload new logo);
for Google, `brand/sign-in-logo-120.png`, which is the 120 by 120 pixels it
asks for (Google Auth Platform › Branding › App logo). Google may then ask to
verify the app's branding before it shows the logo. Both keep the mark inside
the centre circle, so a round crop loses none of it.

**Keep `REPORT_FILES_REPO` private** (the hosted MyCato uses the public
`aulitech/cato2` for issues and the private `aulitech/cato2-reports` for
files): recordings, configurations and screenshots hold people's voices,
device names and Bluetooth addresses. The reporter's email address never goes
in the issue; it is kept as `contact.json` in the report's folder there, and
only if that repository is private. The tab tells people which parts are
public.

## Published builds: the catalog

The catalog of published firmware is the repository's
[GitHub releases](https://github.com/aulitech/cato2/releases). GitHub
Actions (`.github/workflows/firmware.yml`) builds the Standard build with the
project's signing key, and the [others](#builds-variants) only when asked to.

| Pushed to | Release | |
| --- | --- | --- |
| `main` | `firmware-v<version>` | one per firmware version: the catalog's stable builds |
| `preview` | `firmware-preview` | a prerelease, replaced on every push |

Each release carries, for each build, `<id>-cato.zip` (upgrade over
Bluetooth) and `<id>-usb-upgrade.uf2` (USB), and `catalog.json`, which
describes them: version, commit, build time, channel and, for each build, its
name, description, optional parts and files.

The release notes (`tools/release_notes.py`) give a **summary** – for a
stable release the description of the pull request that brought it to
`main`, for a preview the message of the commit it was built from – the
builds, and the **change history**: the commits that changed the firmware
since the release before it (the previous preview, or the latest stable
release), each linked. Which files are not firmware is read from the workflow
(`paths-ignore`), so the notes list what it builds for. The catalog description
is in them too, inside a `<!-- cato-catalog … -->` comment, where MyCato reads
it through the GitHub API. MyCato's Upgrade (General tab, Select different
version) shows the notes in a panel under each release, and larger in a viewer.

A web page on another site may read the GitHub API, but not release
downloads. So the catalog workflow (`.github/workflows/catalog.yml`, with
`tools/catalog_mirror.py`) copies the releases' files onto the `firmware`
branch, as its only commit:

| Path | |
| --- | --- |
| `catalog/index.json` | the releases mirrored, with their descriptions |
| `catalog/<tag>/<commit>/` | each one's files |
| `firmware.json`, `cato.zip`, `usb-upgrade.uf2` | the newest stable `standard` build: "the latest firmware" of Upgrade |

It runs after every build and whenever a release is published, edited or
deleted on GitHub: **the releases are what to change**. Delete a release to
take it out of the catalog; edit its notes (outside the comment) at will. For an
old release, edit them by hand: the script counts the changes from the newest
release. The branch keeps every prerelease and the two newest stable releases
(`--keep` in the workflow, `KEPT` in `web/history.js`). Every older one is obsolete:
MyCato does not offer it, and it stays only on GitHub's page of releases.

**Select different version**, beside the latest version on MyCato's **Upgrade** tab, opens the
catalog: the two newest releases, newest first (previews when asked for), and their
builds, marking the one the Cato runs. It is read each time the list is
opened. Choosing one makes it what the tab installs, over Bluetooth or
USB, instead of the latest firmware, also the release before it. MCUboot accepts
any build signed with the project key; settings and paired devices are kept.

A Cato accepts a published build only if its bootloader has the project's
key, that is, if it was last flashed over USB with a published `.uf2`. A
Cato flashed from a local build without the key needs that USB flash once.

## Logo and icons

Every logo and icon is made from one file, `tools/icons/aulitech-logo.svg`:
the AULI mark exactly as the mc5 repository has it (`src/assets/logo.svg`),
yellow `#fcdd6b`, set here on mc5's navy `#09141b`. To make them all again
after it changes, run `npm install` and then `npm run make` in `tools/icons`.

| File | Transparent | Used for |
| --- | --- | --- |
| `web/icons/favicon.svg` | corners | the browser tab, and the sign-in window's logo |
| `web/favicon.ico` (16, 32, 48 px) | corners | the tab in browsers without SVG icons, and anything asking for `/favicon.ico` |
| `web/icons/logo-on-light.svg`, `logo-on-dark.svg` | yes | the header and About, navy in the light theme and yellow in the dark |
| `web/icons/icon-192.png`, `icon-512.png` | corners | the installed app (manifest) |
| `web/icons/maskable-192.png`, `maskable-512.png` | no | the installed app on Android, which crops it to its own shape |
| `web/icons/apple-touch-icon.png` (180 px) | no | the home screen on iPhone and iPad, which rounds the corners itself |
| `mobile/ios/.../AppIcon.appiconset/AppIcon-512@2x.png` (1024 px) | no | the iOS app's icon (`mobile/`) |
| `brand/sign-in-logo-120.png`, `sign-in-logo-512.png` | no | uploads to Google and GitHub (see [Setting it up](#setting-it-up)) |
| `brand/aulitech-logo*.svg`, `aulitech-logo*-1024.png` | yes | anywhere else: yellow for dark backgrounds, `-navy` for light ones |
| `brand/aulitech-tile.*`, `aulitech-square.*` | corners, no | anywhere else that wants the mark on its own navy |

`brand/` is not part of the site; `web/` is.

## Branches and versions

Work is done on a branch off `preview`, the repository's default branch, and
merged into `preview` by pull request; `preview` reaches `main` by pull
request. [CONTRIBUTING.md](CONTRIBUTING.md) has the whole process: branches,
versions, builds, Netlify, secrets and releases. Firmware is built and published from both: from
`main` as the catalog's stable releases, from `preview` as its preview
release. MyCato is deployed from `main` to cng.auli.tech and from `preview`
to preview.cng.auli.tech.

The firmware and the web app have separate versions, and each changes only
when its own files do:

| | Version in | Changes with |
| --- | --- | --- |
| Firmware | `VERSION` | everything that goes into the build (`src`, `dts`, `sysbuild`, `Kconfig`, `variants`, the configuration files) |
| MyCato | `web/version.js` | the files under `web/` and `netlify/`, and `netlify.toml` (deployed together) |

The patch number goes up with every commit that changes that part, and the minor number with every pull request to `main` (the major
number instead, when the change calls for it). The firmware's version is what
`firmware.json` and Upgrade report; MyCato's is shown under
**About** and names the cache of the installed app, so a new version replaces
the old one's files.

## Signing key

MCUboot only boots and accepts OTA images signed with the key it was built
with. To use your own key instead of the public development one, point
`MCUBOOT_SIGNING_KEY` at an ECDSA P-256 private key when building:

```sh
# Once: generate a key. Keep it out of the repository and back it up.
python3 $ZEPHYR_BASE/../bootloader/mcuboot/scripts/imgtool.py keygen \
    -t ecdsa-p256 -k ~/.mcuboot/cato2.pem

MCUBOOT_SIGNING_KEY=~/.mcuboot/cato2.pem \
    west build -p -b xiao_ble/nrf52840/sense --sysbuild
```

A key at exactly that path, `~/.mcuboot/cato2.pem`, is used
without setting the variable, so on a machine that has the project's key every
build is signed with it. The key is chosen when the build is configured, so use
a fresh build directory (`-p`) when switching keys.

Changing the key changes the bootloader. A Cato must be flashed once over USB
with the new `usb-upgrade.uf2`; after that it rejects OTA images signed with
any other key, and an OTA image signed with the new key is rejected by Catos
still running the old bootloader. If the key is lost, deployed Catos can only
be updated over USB.

For CI builds, the repository has the key as the GitHub Actions secret
`MCUBOOT_SIGNING_KEY` (the PEM text): write it to a file and set the variable
to that file's path.

## Flash layout

Since firmware 0.16.8 the upgrade slot is on the QSPI flash, and the running
image has nearly all of the chip's own flash.

| Address | Size | Contents |
| --- | --- | --- |
| `0x00000` | 4 KB | MBR (the UF2 bootloader's) |
| `0x01000` | 24 KB | MCUboot |
| `0x07000` | 900 KB | Slot 0 – running image |
| `0xE8000` | 48 KB | Settings storage |
| `0xF4000` | 48 KB | Adafruit UF2 bootloader |

| QSPI flash | Size | Contents |
| --- | --- | --- |
| `0x000000` | 900 KB | Slot 1 – OTA download, as large as slot 0 |
| `0x0E1000` | 1148 KB | [Files](#files) |

Defined in `dts/mcuboot_partitions.dtsi`, shared by the app and MCUboot
(the files partition is in `app.overlay`).

There is no SoftDevice: Zephyr has its own Bluetooth stack, and the UF2
bootloader starts whatever follows the MBR when it finds none. MCUboot is
built with nothing it does not need (`sysbuild/mcuboot.conf`) but the QSPI
driver, for slot 1, which makes it about 20.8 KB of its 24 KB. The build
fails if it outgrows that. Both slots have 4 KB pages, as MCUboot's swap
(swap using move) needs: `CONFIG_NORDIC_QSPI_NOR_FLASH_LAYOUT_PAGE_SIZE` is
4096 in MCUboot and in the firmware.

The settings have twelve pages, 16 KB more than before; the last eight are
where layout 2 had them all. A Cato's live settings take about 1 KB, and at
most about 10 KB (ten bonds with everything set, all profiles and eight MyCato keys).

The firmware (the standard build) is about 445 KB of slot 0's 900 KB. It is
built with link-time optimisation (`CONFIG_LTO`, firmware 0.16.7), which
saved about 24 KB, and without three built-in shell commands nobody used
(`date`, `app`, `resize`), about 3 KB more. Measured but not worth it:
shorter assertion messages (0.5 KB, at the cost of file and line in crash
reports), no start-up banner (0.2 KB), and no floating point in `printf`
(nothing: the C library comes prebuilt). Most of it is Zephyr and its
Bluetooth host (about 160 KB) and Nordic's controller library (about
110 KB), the multirole variant that two advertising sets at once need. To
see where it goes: `ninja -C build/cato2 rom_report`.

The UF2 bootloader keeps flash from `0xEA000` up for the application's data
and refuses a file that writes there, so `usb-upgrade.uf2` must not. Slot 0
ends below that, at `0xE8000`, so the file erases its last two pages
(`0xE6000` to `0xE8000`): the last, where MCUboot keeps its notes on the
slot, and the one below it, which a swap moves the image through. No image
reaches them: the firmware is at most 891.8 KB (`CONFIG_ROM_END_OFFSET`, which
leaves room for the signature too), and the signed image at most 892 KB,
over USB or Bluetooth alike. After refusing a file the bootloader
takes no other until it is reset: press the reset button once (the firmware
already on the Cato starts), or send the firmware by the bootloader's serial
protocol with `adafruit-nrfutil dfu serial`.

### Catos with earlier layouts

| Layout | Firmware | MCUboot | Slot 0 | Slot 1 | Settings |
| --- | --- | --- | --- | --- | --- |
| legacy | up to 0.4.0 | `0x27000`, 48 KB, after the SoftDevice | `0x33000`, 368 KB | `0x8F000`, 368 KB | 36 KB from `0xEB000` |
| 2 | 0.4.1 to 0.16.7 | `0x01000`, 20 KB | `0x06000`, 460 KB | `0x79000`, 460 KB | 32 KB from `0xEC000` (first 36 KB from `0xEB000`) |
| 3 | 0.16.8 | `0x01000`, 24 KB | `0x07000`, 900 KB | QSPI `0x000000`, 900 KB | 48 KB from `0xE8000` |

A Cato moves to a new layout by one upgrade over USB, which writes MCUboot
too, and keeps its settings and paired devices. It cannot be done over
Bluetooth, which replaces the firmware and leaves MCUboot and the slots where
they are. `version` says where a Cato's firmware runs from (`image slot at
0x7000`; firmware that does not say is at `0x33000`), and MyCato reads it and
the address in each build's manifest: it offers a build for a newer layout
over USB only, and one for an older layout not at all. Since 0.16.8 the
firmware also refuses, over Bluetooth, an upload of firmware older than
0.16.8 (`src/storage_layout.c`), which other MCUmgr tools might send.

The settings follow the layout by themselves, the first time the firmware
starts on it, before they are read (`src/storage_layout.c`). A power cut
part way through is picked up on the next start, and a word in the UICR
records each step once it is done:

- **Legacy to 2** (`CUSTOMER[0]`): seven of the store's eight pages were where
  they are in layout 2; the firmware copies the eighth, the old first page, to
  the new last one, checks the copy, and only then erases the original.
- **2 to 3** (`CUSTOMER[3]`): the new store holds the old one, as its last
  eight pages, but its ring of sectors is longer, so the settings are first
  copied out, entry by entry (with the ids of Zephyr's NVS settings store),
  to a list at the start of slot 1 on the QSPI flash (where layout 2's files
  were), which counts only once its header and CRC are written. The new
  store is then erased and written from the list, and read back. Until then
  the list may be the settings' only copy, so the firmware refuses Bluetooth
  uploads and erases of slot 1, and does not erase the standby slot.
- **Clean-up** (`CUSTOMER[4]`): the firmware then erases, on the QSPI
  flash, the start of slot 1 (the list), its end and the start of the files, which
  then find no file system and make a new one. (`CUSTOMER[1]` and `[2]` were
  used by a test build, never released, and are not used again.) **Files kept on the Cato are lost**
  in the move to layout 3: MyCato says so before the upgrade.

Do not write a `usb-upgrade.uf2` from an older layout onto a Cato with a newer
one. MCUboot stays where it is and finds its slot overwritten, or an older
MCUboot looks for the slots where they no longer are; MyCato's Upgrade over
USB will not offer such a build. A current `usb-upgrade.uf2` written the same
way puts it right.

### Back to the legacy firmware

`tools/recovery/` builds `recovery.uf2`, which puts a Cato back as a legacy
Cato with firmware 1.0.1 and the SoftDevice layout, settings, paired devices
and files all wiped. A small wiper in the file does what the UF2 bootloader
cannot (erase the settings pages and the QSPI chip) on the first start, then
removes itself. See [tools/recovery/README.md](tools/recovery/README.md).

MyCato serves the file as `web/recovery.uf2` and, with Developer mode on,
shows **Revert to the legacy firmware over USB** at the end of the Select different version list. It asks first, puts a
connected Cato in update mode (as Upgrade over USB does), then writes the
file to the Cato's drive and checks that the Cato left USB mode to start
the legacy firmware. MyCato then forgets the Cato, which no longer has the
Control channel.

## Before shipping a product

- **Signing key** – by default images are signed with MCUboot's public
  development key, so anyone can sign an image the bootloader will accept. Build
  with your own key as described under [Signing key](#signing-key).
- **Pairing is unauthenticated** – links are encrypted, but any device in
  range can pair while a slot is free (see [Pairing](#pairing)). Add a passkey
  or out-of-band step if the product can support one.
- **USB console is open** – anyone with physical access gets the shell,
  including `bonds`, `tv pair`, `factory_reset` and `bootloader`.
- **Reports** – the issues made from Help may be public; their files and the
  reporter's email address carry voices and device details: keep
  `REPORT_FILES_REPO` private (see [Setting it up](#setting-it-up)).

## License

[MIT](LICENSE)
