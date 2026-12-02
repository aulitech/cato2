<img src="brand/aulitech-tile.svg" width="72" height="72" alt="AULI">

# cato2

Firmware for the Cato, a
[Seeed Studio XIAO nRF52840 Sense Plus](https://wiki.seeedstudio.com/XIAO_BLE/),
built on Zephyr and the nRF Connect SDK, and **MyCato**, the web app that sets
it up, controls it and upgrades it (<https://cng.auli.tech>, source in
`web/`).

- **Console** – the Zephyr shell and log output over the Nordic UART Service
  (NUS) and over USB serial
- **OTA upgrade** – MCUmgr/SMP over Bluetooth, with MCUboot swapping in the new
  image and reverting it if it fails to start
- **Pairing** – the Bluetooth console and OTA need an encrypted link; up to
  five paired devices are remembered and three can be connected at once
- **HID** – the board is a Bluetooth mouse, keyboard and media remote
  (consumer control), reports which way up it is, and streams its
  accelerometer, gyroscope and fused orientation as HID sensor reports
- **No debug probe needed** – MCUboot is chain-loaded by the board's stock
  Adafruit UF2 bootloader, so the first flash is drag-and-drop, or one button
  in MyCato
- **No SoftDevice** – the 152 KB it took goes to the firmware, and MCUboot is
  cut down to 20 KB
- **Files** – a file system on the board's 2 MB QSPI flash, shared safely by
  the firmware, the shell and MyCato over Bluetooth
- **Microphone** – the PDM microphone streamed over Bluetooth, which MyCato's
  Mic tab records, plays, shows and saves as WAV files
- **TV remote** – the board pairs with a TV as its Bluetooth keyboard and
  remote, and MyCato's TV tab presses any consumer control or key on it
- **Builds** – the microphone and the TV remote are optional, and every
  firmware version is published in a few builds; MyCato's History tab installs
  any of them, from the catalog kept as GitHub releases

The app blinks the RGB LED and adds shell commands to set the blink rate and
pattern (`blink`), rename the board (`name`), manage paired devices (`bonds`),
read and fully configure the on-board LSM6DS3TR-C IMU (`imu`, and `accel`
for one reading), read the battery (`battery`), list and manage files
(`files`), set the microphone's gain (`mic`), send mouse, keyboard and
consumer control input and use the board as an air mouse (`hid`), work a
paired TV (`tv`), sleep until reset or motion (`sleep`), restart (`reboot`),
show the firmware version and build (`version`), return to factory defaults
(`factory_reset`), and restart into the USB bootloader (`bootloader`).

> **Verified on hardware** (XIAO nRF52840 Sense, UF2 bootloader 0.6.1): UF2 first
> flash, MCUboot chain-load, the shell over BLE and USB, every shell command
> below, pairing with a Mac, the HID input and property reports as seen by macOS, and OTA
> upgrades in both directions; and, with the SoftDevice gone, the move of a
> board from the earlier flash layout by one USB upgrade (name, settings and
> bond kept) and a Bluetooth upgrade after it; and the files: the `files`
> commands, transfers over Bluetooth in both directions from a test client,
> the refusals (wrong name, wrong checksum, a file in use) and the clean-up
> after a restart; the microphone stream (50 frames a second, none lost, at
> MTU 498) and its gain; the `tv` commands and the pairing window's
> advertising; and moving a board between the `standard` and `core` builds
> with its settings kept. MyCato's Files tab has sent its own packets to a real board
> but has not been used against one from the browser. On the hosted MyCato,
> signing in with GitHub and with Google, Claude's review of a report and
> sending it (the issue in `aulitech/cato2` with no email address, its files
> and `contact.json` in the private `aulitech/cato2-reports`) have been used.
> Not exercised: pairing with a real TV, Claude's check against the user guide
> and the issues, adding a report to an existing issue, MCUboot's automatic
> revert of a
> bad image, refusing a sixth or locked-out device, more than one device
> connected at once, and any host other than macOS (no phone, Windows or
> Linux). Also not yet tried on a real board: `factory_reset`, the erasing of a
> legacy Cato's stored data, how the air mouse feels in the hand, and MyCato's
> upgrade over USB (including of a legacy Cato), which has run only against a
> simulated board.

## Requirements

- nRF Connect SDK v3.4.2 and its toolchain
- The board's stock Adafruit nRF52 UF2 bootloader (tested with 0.6.1). The SoftDevice
  it comes with is not used, and the first flash writes over it (see
  [Flash layout](#flash-layout))

## Board target

The app builds for `xiao_ble/nrf52840/sense`. The SDK has no dedicated Sense
Plus board; the Plus uses the same nRF52840, LEDs, IMU and microphone as the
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
| `CONFIG_APP_TV` | y | TV remote and `tv` (`src/tv.c`) |
| `CONFIG_APP_BUILD_NAME` | `custom` | the build's name, which `version` reports |

The builds published to the catalog are listed in `variants/variants.json`,
each with a `variants/<id>.conf` of its options:

| Build | Leaves out | Flash | RAM |
| --- | --- | --- | --- |
| `standard` | nothing | 371 kB | 131 kB |
| `remote` | the microphone | 362 kB | 124 kB |
| `core` | the microphone and the TV remote | 358 kB | 124 kB |

To build one:

```sh
west build -p -b xiao_ble/nrf52840/sense --sysbuild -- -DEXTRA_CONF_FILE=$PWD/variants/remote.conf
```

A build of a part left out has no shell command for it, and MyCato's tab for
it says so. Settings of a part are kept while a build without it runs, and
apply again when a build with it is installed. To add a build, add its
`.conf` and an entry in `variants.json`; the workflow builds every one listed.

## First flash (USB)

1. Double-tap the reset button. The board mounts as a USB drive named
   `XIAO-SENSE` (`AULI-UPDAT` on a Cato).
2. Copy `build/usb-upgrade.uf2` onto the drive.

A board already running this firmware can skip the button: the `bootloader`
shell command resets it into the same USB drive mode.

The same procedure recovers a board at any time, since the UF2 bootloader is
left untouched.

The file starts right after the MBR, so it writes over the SoftDevice a board
comes with, which this firmware has no use for. The UF2 bootloader then starts
MCUboot in its place. Firmware that needs the SoftDevice (Arduino,
CircuitPython, the legacy Cato firmware) will not start on the board
afterwards unless the SoftDevice is written back first.

MyCato does both steps with the published build: see
[Upgrading over USB](#upgrading-over-usb).

## Console

The Zephyr shell (with log output) is available over both Bluetooth and USB.
Type `help` for the command list. The prompt is the board's name.

```
Cato_1A2B:~$ accel
accel x=0.12 y=-0.34 z=9.79 m/s^2
```

If the firmware crashes it restarts by itself, and the next boot logs what
failed (`Restarted after a crash: ...`).

### Blink

The `blink` command shows or changes how the RGB LED blinks. Changes take
effect immediately and are kept across resets and OTA upgrades.

```
Cato_1A2B:~$ blink
rate 1000 ms, pattern rgb
Cato_1A2B:~$ blink rate 250
Cato_1A2B:~$ blink pattern r-b-w
```

- `blink rate <ms>` – time per pattern step, 20 to 60000 ms
- `blink pattern <steps>` – up to 32 steps, one character each: `r` `g` `b`
  red, green, blue; `y` `c` `m` yellow, cyan, magenta; `w` white; `-` off

While a file is being sent to or fetched from the board over Bluetooth, the
LED shows the transfer instead: blue, white, cyan, white, one step for every
3 kB, so the colour changes once a second at 3 kB/s and faster as the
transfer goes faster. The configured blink starts again when the transfer
ends, or a few seconds after it stops arriving.

### Name

`name` shows the board's Bluetooth name and `name <new name>` changes it, up
to 26 characters. Until it is given one, a board is called `Cato_` and the
last four digits of its serial number, such as `Cato_1A2B`. The name is also
the shell's prompt. The name is kept across resets. Phones and computers cache
names, so a board they have already seen may show its old name for a while.

### Battery

The board measures its battery every 20 seconds and offers the level as the
standard Bluetooth Battery Service, to paired devices only. Phones and
computers show it beside the board's name, and MyCato shows it as a gauge in
its top row. Pressing the gauge charts the levels MyCato has read from that
board while connected, which it keeps in the browser for 30 days, and exports
them as a CSV file. `battery` measures at once:

```
Cato_1A2B:~$ battery
battery 3912 mV, 68%, not charging
```

The level is a straight line from 0 % at 3.3 V to 100 % at 4.2 V, as in the
legacy Cato firmware, and follows a running average of the measurements.
While the board is on USB the charger holds the battery's voltage up, so the
level reads high until it is unplugged; with no battery fitted it reads as
full. The voltage comes through the board's 1 M / 510 k divider on P0.31,
which P0.14 switches in. The firmware holds P0.14 low always, in sleep too
(left floating, P0.31 would sit above the chip's supply), which costs under
3 µA. P0.17 is the charger's status: it only pulls low, and off USB it is not
driven at all, so it is read with a pull-up and counts as charging only
while there is USB power. The charging current is left at the board's
default of 50 mA.

### Restart, version and factory reset

`reboot` restarts the board; every setting is kept.

`version` shows the firmware version, from the `VERSION` file the build was
made with, and where in flash the firmware runs from, which tells the
[flash layout](#flash-layout) the board has:

```
Cato_1A2B:~$ version
firmware 0.7.0
build standard: mic tv
image slot at 0x6000
```

The `build` line names the [build](#builds-variants) and its optional parts
(`none` for the core alone). Firmware from before the builds has no such line.

`factory_reset confirm` erases every setting the board has stored – name,
blink, IMU, HID, microphone gain and TV settings, the pairing switch, all
paired devices and their names – and restarts it with the defaults. The
firmware itself is not touched, nor are the [files](#files) on the QSPI
flash. Phones and computers
that were paired still hold their half of the pairing and cannot reconnect
until the board is removed ("forgotten") in their Bluetooth settings.

### IMU

`imu` shows the accelerometer and gyroscope configuration and `imu read` takes
one reading of acceleration, rotation rate and temperature, and gives the 6D
position (`accel` reads the accelerometer alone).

**6D position.** The IMU's 6D orientation detection is always on, whatever
configuration is applied: it tells which of the six axis directions points
up, within 30 degrees of vertical (`+z up` with the board flat, components
up), and raises INT1 (P0.11) when that changes. The firmware reads the
position then and only then, plus once a quarter second after start-up, since
the chip interrupts only on a change. Between positions it keeps none
(`6d    none`); it moves to a new one as soon as another axis points up. INT1
is latched and taken as a level, and is handed back to the motion wake-up
before the board sleeps. Nothing polls it: a change goes out at once, as HID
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

Everything the chip can do (filters, FIFO, interrupts, tap, free-fall, the
pedometer and so on) is reachable with `imu reg write`. Changes apply
immediately but last only until the next reset unless followed by `imu save`,
which stores the chip's FIFO, interrupt, control and tap/wake-up registers.
The `sleep` command takes the IMU over; the saved or default configuration is
restored when the board wakes.

### Pairing

The Bluetooth console and OTA service only work over an encrypted link, so a
phone or computer pairs with the board the first time it connects; most ask
you to confirm. Up to five paired devices (bonds) are remembered across resets
and upgrades. The USB console needs no pairing.

```
Cato_1A2B:~$ bonds
1  80:A9:97:09:B1:31 (public)  (connected)
1 of 5 bonds used, pairing on
Cato_1A2B:~$ bonds name 1 Office Mac
Cato_1A2B:~$ bonds
1  80:A9:97:09:B1:31 (public)  (connected)  "Office Mac"
1 of 5 bonds used, pairing on
```

- `bonds` – list the bonded devices
- `bonds name <number> [name]` – give a bonded device a name of up to 14
  characters, shown in the list in quotes; with no name, take it away. The
  name is kept on the board and goes when the bond is removed.
  A device with no name is asked for its own when it connects (its Bluetooth
  Device Name), and the first 14 plain characters of that become its name.
- `bonds remove <number|all>` – forget one device, or all of them
- `bonds pairing <on|off>` – accept or refuse new devices; kept across resets

The board has no display or buttons, so pairing only encrypts the link: it
cannot check who is pairing. Any device in range can pair while pairing is on
and a slot is free, so switch it off (`bonds pairing off`) once your own
devices are bonded. With all five slots in use, remove a bond before pairing
another device. Up to three devices can be connected at the same time; they
share the one Bluetooth shell.

If a bond is removed on one side only, the other side's connection attempts
fail: remove ("forget") the board on the phone or computer too, then pair
again. The same applies to a device that was bonded to the board under other
firmware.

### HID: mouse, keyboard, consumer control and sensors

The board is a Bluetooth HID device. A paired computer or phone sees a mouse
and a keyboard, and keeps the connection open like any other Bluetooth mouse;
two more devices can still connect for the console and OTA.

| Report | Contents |
| --- | --- |
| 1 Mouse | five buttons, relative X and Y (16 bit), wheel |
| 2 Keyboard | modifiers and six keys; LED output report |
| 3 Accelerometer | HID Sensor *Accelerometer 3D*: X, Y, Z in thousandths of a g |
| 4 Gyroscope | HID Sensor *Gyrometer 3D*: X, Y, Z in tenths of a degree per second |
| 5 Orientation | HID Sensor *Device Orientation*: quaternion x, y, z, w, scaled by 10000 |
| 6 6D position | vendor-defined (usage page `0xFF00`), in the mouse and keyboard service: the 6D position (0 none, 1 +X up, 2 −X up, 3 +Y up, 4 −Y up, 5 +Z up, 6 −Z up), then the chip's position bits (`D6D_SRC`: ZH ZL YH YL XH XL). An input report sent when the position changes, to every host subscribed, whatever `hid enable` says; and a read-only feature report |
| 7 Consumer control | one usage of the consumer page (`0x0C`), 1 to `0x3FF`, or 0 for none: volume, mute, play/pause, home, back, power and the rest. In the mouse and keyboard service |
| 8 Control | vendor-defined (usage page `0xFFCA`), in the mouse and keyboard service: a 128-byte feature report, written to send and read to receive, which carries the shell and MCUmgr over the HID connection itself (see below) |

**The settings are kept for each paired device separately**: which reports it
is sent, how often the sensor ones, and how the air mouse behaves for it. One
computer can use the board as a mouse while another is sent only its
orientation. `hid peer <number>` chooses the device the other `hid` commands
are about, by its number in the `bonds` list, and `hid peer` shows it; with
only one device paired there is nothing to choose. The commands that act as a
mouse or keyboard (`hid mouse`, `hid key`, `hid type`) go to that device alone.
A device's settings go when its bond is removed. On a board upgraded from
firmware that had one set of settings for all, every device starts with those.

**Every report is off until you switch it on**, and the choice is kept across
resets:

```
Cato_1A2B:~$ hid enable mouse
Cato_1A2B:~$ hid enable orientation
Cato_1A2B:~$ hid
peer 1  80:A9:97:09:B1:31 (public)  "Office Mac", own settings
enabled: mouse orientation
hosts 1, listening to: mouse keyboard accel gyro orientation
sensor rate 50 Hz
keyboard LEDs 0x00
air mouse off, speed 20 20, accel 60 deg/s, dead zone 2 deg/s, axes auto, forward +y
link: interval 15.00 ms, latency 22, 2M, MTU 498, packets 251 out 251 in
Cato_1A2B:~$ hid mouse move 50 -20
```

- `hid peer [number]` – show or choose the paired device the commands are about
- `hid enable <report|all>`, `hid disable <report|all>` – `mouse`, `keyboard`,
  `accel`, `gyro`, `orientation`, `consumer`
- `hid rate <Hz>` – rate of the sensor reports, 1 to 100 Hz (default 50)
- `hid mouse move <x> <y>`, `hid mouse click [left|right|middle]`,
  `hid mouse scroll <steps>`
- `hid air on`, `hid air off` – air mouse, see below
- `hid air speed <x> [y]`, `hid air accel <0-250>`, `hid air deadzone <0-20>`,
  `hid air forward <axis>`,
  `hid air axes auto` or `hid air axes <x> <y>`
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
mode, MTU and radio packet lengths it negotiated.

**Air mouse** (called **Pointer** in MyCato, where it has a tab of its own
and goes on and off with the Mouse report on the HID tab). With the mouse report enabled and `hid air on`, turning the
board moves the pointer, like a presentation remote. A hundred times a second
the gyroscope's turn rates, with its zero offset removed, become relative
mouse movement:

- `hid air speed <x> [y]` – pointer counts per degree turned, 1 to 200,
  separately for sideways (X) and up-down (Y); one value sets both (default
  20 for each)
- `hid air accel <deg/s>` – quadratic acceleration: the pointer speed grows
  with the square of the turn rate, so slow turns are precise and fast ones
  cross the screen. The value is the turn rate at which the pointer moves at
  the set speed: at half that rate it moves at half the speed, at twice that
  rate at double (default 60). `0` turns acceleration off, and the pointer
  speed then simply follows the turn rate.
- `hid air deadzone` – turning slower than this many degrees per second is
  ignored, so tremor and noise do not move the pointer (default 2)

The pointer directions come from gravity (`hid air axes auto`, the default),
so they are right however the board is held or mounted, and stay right when
the wrist rolls: turning about the vertical moves the pointer sideways, and
tipping the board's forward axis up or down moves it up or down.

- `hid air forward <axis>` – the board axis that points at the screen, one of
  `+x -x +y -y +z -z` (default `+y`). This is the one thing gravity cannot
  tell. While that axis points within about 17 degrees of straight up or
  down, sideways has no meaning and the pointer holds still.
  In MyCato this is set in the **Orientation** panel: a screen is drawn on the
  side of the board it is taken to be on, and clicking the dot on another
  side moves it there.
- `hid air axes <x> <y>` – fixed axes instead: the gyroscope axis that drives
  pointer X and the one that drives pointer Y, each with a sign. `-z -x` is
  what automatic gives for a board lying flat with forward `+y`.

The settings are kept across resets. The zero offset is measured when the
board has been still for a second, so let it rest briefly after power-up if
the pointer creeps. Buttons and the wheel still come from `hid mouse`.

**Orientation stream.** The fused orientation is also notified outside HID,
for applications that are not HID hosts: service
`7c3b0001-5f1e-4c8a-9d2e-3a6b8f1c2d4e`, characteristic `7c3b0002-…`, eight
bytes holding the quaternion x, y, z, w (board to room, Z up) as little-endian
16-bit integers scaled by 10000, 50 times a second while anything is
subscribed. Characteristic `7c3b0003-…` holds the 6D position, the two bytes
of HID report 6: it can be read, and notifies the moment the position
changes. Browsers keep web pages away from HID over GATT, so this is how
MyCato gets it. It needs a paired link like everything else, and does not depend
on which HID reports are enabled. The web app's **Orientation** panel uses it
to draw the board turning in 3D.

**HID control channel.** The shell and MCUmgr (firmware upgrades, files)
also run over the HID connection a computer already keeps to the board as its
mouse and keyboard, for pages that reach the board through the computer's
own HID driver (WebHID) instead of a Bluetooth connection of the browser's
own. On Windows that is what works: Chrome cannot reach a board Windows
paired in its own settings over Bluetooth until Chrome restarts, but always
through its HID driver. It is report 8, in a vendor collection of its own,
one 128-byte feature report: the host writes a frame to send one and reads
one to receive, reading again at once while the board says it has more. A
frame is a channel byte (1 shell, 2 MCUmgr packets in pieces, 3
orientation, `0x7E` a notice, `0x7F` control; bit 7 set while more is
waiting), the payload's length, a sequence number and a session tag, then up
to 124 bytes. One page has the channel at a time, the last to open it; frames
carry its tag, so a page taken over sees another's and stops. It is a shell
session of its own beside the Bluetooth and USB ones, and needs a link that
carries a whole frame in one read (ATT MTU 131 or more, as Windows and Mac
links do); on a smaller one the board answers only that it is too small.
Details are in `src/hid_control.c`, and `web/hidtest.html` tries it from a
browser: it opens a session, runs `version`, an MCUmgr echo, measures the
speed and the orientation frames.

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
sent only if it is enabled on the board and the host has not turned it off.
Maximum and minimum properties are left out to fit the size limit.

The enabled sensor reports are streamed while a host is connected. The IMU is
sampled at 100 Hz with whatever rate and range `imu` has set, so keep both
sensors on at 104 Hz or more for a meaningful orientation. The orientation
combines the gyroscope with the accelerometer's sense of down, and removes the
gyroscope's zero offset whenever the board has been still for a second. There
is no magnetometer, so heading is relative to where the board was when
streaming started and drifts slowly.

**Throughput.** The board asks for the 2 Mbit radio mode, a 498-byte MTU and
an 11.25 ms connection interval, queues several reports per connection event,
and packs reports into one packet for hosts that support multiple-value
notifications. What gets through is up to the host. macOS kept a 15 ms
interval and took about 120 reports per second in total: one sensor at 100 Hz,
or all three at about 40 Hz each.

The Device Information Service carries the chip's unique ID as the serial
number, and the pid.codes test IDs (`1209:0001`) as vendor and product:
replace those in `prj.conf` with your own.

### Files

The board's 2 MB QSPI flash holds a LittleFS file system, mounted at `/lfs`.
The firmware reads and writes it (`files_read()` and `files_write()` in
`src/files.c`), the shell lists and removes files, and MyCato's **Files** tab
sends, downloads and deletes them over Bluetooth. The flash chip sleeps
whenever it is idle.

```
Cato_1A2B:~$ files
1482  config.json
60000  recording.bin
2 files, 2019328 of 2097152 bytes free
Cato_1A2B:~$ files crc config.json
1482 bytes, crc32 5d0c9a41
Cato_1A2B:~$ files rm recording.bin
```

A file's name is 1 to 40 letters, digits, `.`, `_` and `-`, starting with a
letter or digit. There are no directories.

Several things can be at the files at once: two shell sessions, up to three
Bluetooth connections, and the firmware. They are kept apart like this:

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
  stored, and the board removes any it finds when it starts.

The transfers use MCUmgr's file commands (SMP group 8) on the same paired,
encrypted link as the firmware upgrade. Another client can use them too, by
the same steps: upload to `/lfs/<name>.part`, then `files commit` in the shell.

### Microphone

The board's PDM microphone is streamed over Bluetooth while a connected
device asks for it, and MyCato's **Mic** tab records it. `mic` shows its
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

The stream is service `7c3b0010-5f1e-4c8a-9d2e-3a6b8f1c2d4e`, characteristic
`7c3b0011-…`, on an encrypted link: 16 kHz mono, compressed 4:1 with IMA
ADPCM to 8 kB/s, one 20 ms frame of 166 bytes per notification, so the link's
MTU must be at least 169 (every desktop browser's is). A frame is:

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

The microphone and its power are on only while a device connected now has
subscribed on this connection. A subscription remembered from a bonded
device's earlier connection, which Bluetooth restores when it reconnects,
does not turn it on; unsubscribing or disconnecting turns it off, and so does
`sleep`. Frames are sent with at most three in flight, so that a busy link
holds up the audio rather than the mouse: a frame with no room is dropped
(and counted) instead.

A browser that was given the board before this service existed has to be
given it again: in MyCato, Disconnect, then Connect and choose the board.

### TV remote

The board can be a TV's remote: it pairs with the TV as a Bluetooth keyboard
(its appearance, which every TV's pairing menu lists) and is sent keys there,
on the TV's own connection, while MyCato or a terminal stays connected on
another and says what to press. MyCato's **TV** tab is a remote whose buttons
are held on the TV for as long as they are held on the page, so the TV
repeats them as it would for its own remote.

```
Cato_1A2B:~$ tv pair
Pairing open for 120 s: pair from the TV's Bluetooth menu now
Cato_1A2B:~$ tv
tv 3  E4:5F:01:AA:BB:CC (public)  "[TV] Samsung"  connected, listening
pairing closed
held none
Cato_1A2B:~$ tv tap volup
Cato_1A2B:~$ tv tap key f5
```

- `tv` – the TV, whether it is connected and listening to the board's keys,
  whether pairing is open, and what is held down
- `tv pair [seconds|stop]` – let a TV pair, for 120 s by default (10 to 600).
  It works with `bonds pairing off` too, puts HID and the keyboard appearance
  in the advertising packet itself, and closes when the first device pairs,
  which becomes the TV. Needs a free bond and a free connection
- `tv peer <number|none>` – choose the TV among the bonds (`bonds`) instead;
  this switches the consumer control and keyboard reports on for it, which is
  all a TV is sent
- `tv tap <usage> [ms]`, `tv tap key <key> [ms]` – press and release a consumer
  control (the names and numbers of `hid consumer`) or a key (as `hid key`
  takes it), held 60 ms or as given, up to 2000
- `tv press <usage>`, `tv press key <key>` – press and hold; `tv release` lets
  go. A key held lets go by itself 3 s after the last `tv press`, so that a
  page that goes away mid-press cannot leave it stuck: press again to hold on

TVs differ in what they act on. MyCato's TV tab sends, by the brand chosen:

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

`sleep` powers the board down to its lowest-power state. Bluetooth and USB
stop, and waking restarts the firmware.

- `sleep off` – sleep until the reset button is pressed. The IMU is powered
  down as well.
- `sleep motion [mg]` – sleep until the board is moved, or reset. The
  accelerometer stays on at 26 Hz in low-power mode and wakes the board when
  the acceleration changes by more than the threshold between two samples:
  32 to 1968 mg, 125 mg by default. Smaller values are more sensitive.

After a motion wake-up the log shows `Woken from sleep by motion`.

### Connecting

**BLE** – connect to the board (**Cato_xxxx** until renamed) with any Nordic UART Service terminal,
e.g. the UART feature in nRF Toolbox or the Bluefruit Connect app. From a
computer, use the included terminal (Ctrl-] quits):

```sh
pip install bleak
python tools/console.py
```

It connects to the first board it finds; pass a name
(`python tools/console.py "My Board"`) to pick one.

**MyCato, the web app** – a browser page with the console, tabs of controls
for the commands above (name, restart, factory reset, blink, IMU, paired
devices, sleep, mouse, keyboard and pointer, files, microphone, TV remote), a
live 3D view of the board's orientation, a battery gauge, the firmware
catalog and upgrades, and problem reports. The
controls run the same shell commands you would type, visibly in the console.
It needs Chrome or Edge on a computer or Android; Safari, Firefox and iOS have
no Web Bluetooth.

Open <https://cng.auli.tech>, click **Connect** and pick the board.

It reaches the board three ways (`web/links.js`), and each thing goes the
best way there is for it, moved by `linksChanged()` in `web/app.js` as links
come and go:

| | USB console (Web Serial) | HID control channel (WebHID) | Bluetooth (Web Bluetooth) |
|---|---|---|---|
| console, tabs' shell commands | first | second | third |
| MCUmgr: upgrades, files, image list | – | first | second |
| orientation stream | – | first | second |
| battery, 6D position, microphone | – | – | only |

With nothing it may use already there, **Connect** asks whether the board is
on a USB cable (the port chooser, filtered to Zephyr's vendor ID) or on
Bluetooth (the Bluetooth chooser). With a board on USB it was given before,
it asks **Reconnect** that board or **Choose another**. A board reached over
Bluetooth whose firmware has the HID control channel (0.7.1 on) is offered,
once per browser, through the computer's own connection (the HID chooser,
filtered to usage page `0xFFCA`). Once given, the browser lets the page use a
port or HID device without asking, so the board's USB and HID links are taken
up by themselves: after a reload, when it is plugged in (`serial` "connect")
and when the computer reconnects to it (`hid` "connect"). With a HID link the
page's own Bluetooth connection is let go: it takes one of the board's
connections, and on Windows it is the one that fails. With only the USB
console, Bluetooth is tried once, quietly, for the rest. Links are matched
by the board's name (the shell prompt on USB, the product name over HID), so
another board plugged in is never taken up in its place, and nothing is
taken up or let go while an upgrade or file transfer runs, except the
board's HID link coming back after an upgrade's reset. The Windows recovery
dialogs below also offer **Through Windows**: the HID chooser.

**Connect** gives up after 20 seconds. On Windows, Chrome keeps its own
record of a Bluetooth device for as long as it runs, and a board paired in
Windows' Bluetooth settings after Chrome first saw it may not be reachable
from Chrome until it restarts. So on Windows a Connect that fails or hangs,
with the board just listed and so in range, makes MyCato ask Chrome to forget
the board (`BluetoothDevice.forget()`) and offer **Choose again**; if that
fails too in the same browser session, it says to restart Chrome and offers
to copy `chrome://restart`. Reconnecting by itself, it adds a hint to press
Disconnect and Connect after three failed tries.

Pairing from MyCato avoids it altogether: the firmware asks for security on
every connection, so Windows pairs the board when Chrome connects, once, for
the console and HID alike, and Chrome's record of it is never out of date. So
the first Connect on Windows (until a board has been connected from that
browser) first says to pair the board in MyCato, not in Windows' settings,
with a button that opens them (`ms-settings:bluetooth`, which Windows asks
before opening) to remove a board Windows paired already. The recovery
dialogs offer the same button.

If the connection drops for any reason but **Disconnect** (the board
restarted, slept, went out of range, was unplugged), the app reconnects by
itself as soon as the board is back, by whichever link comes first. After a reload it also reconnects to the board it was last
connected to, in browsers that let a page see the Bluetooth devices it was
given before (`navigator.bluetooth.getDevices`); elsewhere, press **Connect**.

The page is laid out as tabs (General, Blink, IMU, Connections, Sleep, HID,
Pointer, Files, Mic, TV, History, Help, Upgrade, and Roles with Developer
mode on). One shows at a time, and dragging a tab sideways changes the order.
The tabs stay in one row, which scrolls sideways when the window is too
narrow for them. With no board connected the tabs are dimmed and cannot be
opened, but for those the role in use keeps active then: with "Full access"
that is Roles, Mic (playing, saving and loading recordings), History and
Help.
Upgrade waits for **Connect**, unless it has its dot: a board in USB mode or a
legacy Cato has been found, and the tab can be opened to upgrade it. If the
dot goes while the tab is showing, it stays open until another is chosen. The Orientation
view is not a tab: the **Orientation** button in the top row (a cube), there
while a board is connected, shows it in a translucent
panel that floats over the page and stays on top of it. Drag the panel by its
heading and size it by its corner; both are remembered. The board streams its
orientation only while the panel is showing.

**Roles** decide how much of the app a person gets. A role says for each tab
(the Roles tab among them) whether it is hidden, read only, or read and
write, and whether it is active only when a board is connected, which is how
a new role starts for every tab; and whether the console is there. With Developer mode on (Settings), the Roles tab adds, changes and
deletes roles; the role in use is chosen under Settings, and "Full access" is
always there. On a read-only tab everything still shows and refreshes, and
nothing can be changed. Roles are kept in the browser and shape the page
only: anyone can choose another role in Settings, a role with the console can
type any command, and the board itself knows nothing of them.

The console is a drawer: the buttons in its heading dock it left, at the
bottom or right, open it in a window of its own, or hide it. The **Console**
button at the top of the page (a small screen with a prompt) brings it back, and the bar between drawer and tabs
resizes it. In a narrow window the drawer is always at the bottom. The order
of the tabs, the tab showing and the place and size of the drawer are
remembered in the browser.

The menu at the right end of the top row opens **Settings** (light or dark
appearance, console text size, Developer mode, the role in use, resetting the
arrangement, forgetting USB drives, and the **Account** signed in for
reports), the **User guide**, **About**, which shows the app's version,
the board's firmware version and the latest published one, and **Privacy**,
the privacy policy (`web/privacy.html`). That is a link in the page's own
HTML, as Google's sign-in asks the home page to link its privacy policy.

The **User guide** is `web/guide.md`: plain English, an overview and a section
for each tab, for the people who use a Cato rather than for developers. The
page shows it with a list of its sections, and the Help tab opens it at the
section Claude points to. Keep it true to the app when the app changes; each
`##` heading is a section that can be linked to, so keep those short and
unique.

To run it locally instead:

```sh
python3 -m http.server -d web 8000
```

Then open <http://localhost:8000>. The page must be served from `localhost` or
over HTTPS; opening `index.html` as a file does not work.

The page is an installable app: use the install button in the browser's address
bar (or *Add to Home screen* on Android). Once installed it opens in its own
window and works offline. It bundles [xterm.js](https://xtermjs.org) (MIT) in
`web/vendor`.

The hosted copy is the Netlify project `auli-ng`, configured by
`netlify.toml`: <https://cng.auli.tech>, deployed on every push to `main`, and
<https://preview.cng.auli.tech>, deployed on every push to `preview`. Its
server functions (`netlify/functions`) serve the Help tab's reports and
sign-in; see [Reporting a problem](#reporting-a-problem-help-tab).

**USB** – open the board's CDC ACM serial port (`/dev/cu.usbmodem*` on macOS,
`/dev/ttyACM*` on Linux, a COM port on Windows) in any serial terminal, such as
the VS Code serial terminal or `screen`.

## Firmware upgrade

MyCato's **Upgrade** tab says whether the board already has the most
recent build of `main` (see [Published builds](#published-builds-the-catalog)), or
the build chosen on the **History** tab, and installs it with one button: **Upgrade over Bluetooth**, or **Upgrade over
USB** for a new board or one that does not accept the Bluetooth upgrade. A
board with the [earlier flash layout](#boards-with-the-earlier-layout) is
offered the upgrade over USB only, which it needs once. **Upgrade over
Bluetooth** shows only while a board with this firmware is connected, its
images have been read, and the build to install is for its flash layout and is
not what it already runs. **Upgrade over USB** shows only while a board is
already in USB mode (double-tapped) and the page can see it: its drive,
`XIAO-SENSE` or `AULI-UPDAT`, or its serial port. Otherwise the Upgrade tab
says when a board has to be upgraded over USB and how to get it there.
Settings and paired devices are kept either way, except on a legacy Cato (below).

A board already in USB mode is noticed by itself: the Upgrade tab says so,
flags its tab and shows **Upgrade over USB**, which then installs straight
away. No browser says when a drive is
plugged in, but a board in USB mode is also a serial port (Seeed's vendor
ID, `2886:0045` on a board whose drive is `AULI-UPDAT`), and the browser does
say when a port it has been allowed before comes or goes. The drives the page
may write to are also looked at when it loads, when the Upgrade tab is
opened, and every two seconds while that tab is in view. The page can only
see a port or drive the browser has been given once, which happens under
**Upgrade over USB**, so a browser that has never upgraded a board over USB
does not show the button. Nothing is installed without a press of the button.

### Upgrading over Bluetooth

**Upgrade over Bluetooth** sends the build to install (the latest, or the one
chosen on History) to the connected board and resets it. MCUboot swaps the new image in on that reset. The firmware
confirms the image once Bluetooth is up; an image that never gets that far is
reverted on the following reset.

The upload goes in requests as large as the board's buffer (2.4 kB, which the
board says when asked), each sent as several writes and answered once, and in
writes as large as the link carries: MyCato tries the board's full 495 bytes
with one echoed request and stays at 244 if no echo comes. Up to five
requests are in flight at once (one fewer than the board has buffers), so
that the next arrives while the board writes the last to flash. Files are
sent and fetched the same way, a fetch in pieces of 2.4 kB. If a request goes
astray, the transfer falls back into step from where the board says it is.

Two things in `src/link.c` keep a transfer from going slower than the link:

- A Mac gives the board, as a HID device, leave to skip up to 22 connection
  events in a row when it has nothing to send (the "latency" in the `hid`
  command's link line), and the radio takes that leave in the middle of a
  transfer, whenever it is waiting for the next piece. So while upgrade or
  file transfer commands are arriving, and for three seconds after, the board
  attends every connection event.
- The SDK's transfer code waits, after each notification of a response, for
  the radio to report it delivered before handing over the next. That wait is
  taken out, and the notifications queued are bounded instead.

Beyond that, how fast it goes is up to the computer. A Mac holds the link at
a 15 ms connection interval (it refuses shorter ones) and was measured to
send or take one full radio packet (251 bytes), seldom two, in each
connection event, however much was waiting: 16 kB/s at the very most. Against
that, a file went to the board at 14 kB/s and came back at 13 kB/s, and a
350 kB firmware image, which the board also has to write to its own flash
between radio events, took 35 seconds.

For your own build, upload `build/cato.zip` under **Advanced** (shown with
Developer mode on, under Settings) in the same
card, or with **nRF Connect Device Manager** (iOS/Android). The board accepts
it only if it is signed with the key its bootloader has (see
[Signing key](#signing-key)).

Up to three devices can be connected at once, so a console session or a
computer using the board as a mouse does not block the upgrade.

### Upgrading over USB

**Upgrade over USB** does the whole upgrade from the page: it restarts the
board into the bootloader, where it is a drive named `XIAO-SENSE` (or
`AULI-UPDAT` on a Cato), downloads the build's USB file (`usb-upgrade.uf2`, or
`<build>-usb-upgrade.uf2` for one chosen on History), and writes it onto that
drive. The board installs the file and restarts.

The browser makes the user grant access to each thing once, so the first
upgrade has two choices to make; later ones need none, or at most a
confirmation that the page may write to the drive:

- **the board**, to restart it. A board connected over Bluetooth is restarted
  over that connection. Otherwise press **Board with this firmware** (reached
  through its USB console) or **Legacy Cato**, and pick it from the browser's
  list. If the board does not switch, the page says so and waits: double-tap
  the board's reset button, which does the same with no browser involved.
- **the drive**, with **Choose the board's drive**. The page checks that
  the folder chosen is a board's drive (it holds `INFO_UF2.TXT`) before it
  writes anything. On macOS the system also asks once whether the browser may
  use removable volumes.

This needs Chrome or Edge on a computer. In other browsers, **Do it by hand**
gives the file to download and copy onto the drive yourself.

### Upgrading a legacy Cato

A Cato running the earlier firmware ([z_cato](https://github.com/aulitech/z_cato))
can only be upgraded over USB, and MyCato offers nothing else for it: the
Bluetooth upgrade and **Advanced** are hidden while one is found and no board
with this firmware is connected.

**Connect** takes a legacy Cato too. The page knows it by the PnP ID in its
Device Information service (`1915:52DD`), keeps the link open, showing
**Connected: legacy Cato**, and goes to the Upgrade tab: there is nothing on
the Cato for the other tabs or the console to talk to. The browser's list
shows a legacy Cato only if its name still begins with `Cato`, because it
does not advertise while it is connected to the computer. The page also
finds, without being asked, any legacy Cato it has been given access to
before (WebHID), as soon as that connects to the computer.

With a legacy Cato found, the Upgrade tab shows three steps and says they
must be done in that order:

1. **First**, double-click the Cato's reset button.
2. **Then**, plug it into the computer with a USB cable that carries data.
3. **Last**, press **Find the Cato's drive**, choose `AULI-UPDAT`, and allow
   access if the browser asks.

The guide stays up when the double-click takes the Cato off Bluetooth, until
the Cato is upgraded, a board with this firmware is connected, or
**Disconnect** is pressed. Meanwhile the page watches (every two seconds
while the tab is in view, and when a serial port comes or goes):

- **The Cato's own drive, `AULI_CATO`** (its settings disk, USB `0205:0205`),
  told by `current_config.json` or `boot_out.txt` on it, or its serial port
  if the browser was ever allowed that. It means the Cato is plugged in but
  was not double-clicked: the guide says to double-click now. When the drive
  goes, the guide says the double-click worked and to find `AULI-UPDAT`.
  Choosing `AULI_CATO` under **Find the Cato's drive** is remembered, so that
  it is noticed by itself afterwards.
- **No drive**: the guide reminds the user that a browser uses a USB drive
  only once it has been chosen and allowed, and to consult their IT
  department if no drive appears or the browser will not allow it. A browser
  that may not open drives at all (refused by policy) is told apart, and the
  guide says to consult IT.
- **`AULI-UPDAT`**, the Cato in USB mode (its drive, or the bootloader's
  serial port `2886:0045`): the steps are ticked and **Upgrade over USB**
  shows, which installs the firmware and then checks that the new firmware
  started. A board that cannot start what it was given comes back as the
  drive, and a Cato still on its earlier firmware comes back on Bluetooth;
  neither happening for ten seconds is the check.

The earlier MyCato could restart a Cato on 1.x.x firmware into USB mode over
Bluetooth (`init`, then `reboot uf2` in HID feature report 6; firmware before
1.0.0 takes neither). That code is still in `web/usb.js`, but the page no
longer starts it: the double-click does that job, for every version.

On its first start after such an upgrade, this firmware finds the earlier
firmware's data where its settings belong, with none of its own in it, and
erases that area once. The board starts with default settings and no paired
devices, so remove ("forget") the old Cato on phones and computers and pair
again.

## Reporting a problem (Help tab)

MyCato's **Help** tab turns what a user says or types about a problem, an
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
   [User guide](web/guide.md), which the function reads from the site
   itself, saying in plain words what the guide answers and which sections
   help (the tab links straight to them); and against the 100 issues most
   recently active in the issues repository, open or closed, naming up to
   three about the same problem or wish. Only sections and issues that exist
   are shown, with their titles and links from the guide and GitHub. A site
   without Claude offers **Write the report** instead: the same fields, for
   the user to fill in.
3. **What to send**, each of which can be looked at first and left out:
   the recording, `configuration.json` (MyCato's version and settings, the
   browser and system, and the connected board: firmware, build, images and
   the answers of `version`, `name`, `bonds`, `hid`, `imu`, `blink`, `mic`
   and `tv`), `console.txt` (the board's console, the upgrade log and the
   page's own errors), screenshots (taken through the browser's sharing
   dialog, added from files, or pasted), and the user's verified email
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
Actions (`.github/workflows/firmware.yml`) builds every variant in
`variants/variants.json` with the project's signing key:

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
release), each linked. The catalog description is in them too, inside a
`<!-- cato-catalog … -->` comment, where MyCato reads it through the GitHub
API. MyCato's History tab shows the notes in a panel under each release, and
larger in a viewer.

A web page on another site may read the GitHub API, but not release
downloads. So the catalog workflow (`.github/workflows/catalog.yml`, with
`tools/catalog_mirror.py`) copies the releases' files onto the `firmware`
branch, as its only commit:

| Path | |
| --- | --- |
| `catalog/index.json` | the releases mirrored, with their descriptions |
| `catalog/<tag>/<commit>/` | each one's files |
| `firmware.json`, `cato.zip`, `usb-upgrade.uf2` | the newest stable `standard` build: "the latest firmware" of the Upgrade tab |

It runs after every build and whenever a release is published, edited or
deleted on GitHub: **the releases are what to change**. Delete a release to
take it out of the catalog; edit its notes (outside the comment) at will. The
branch keeps every prerelease and the eight newest stable releases; MyCato
lists older ones with a link to download their USB file from GitHub.

MyCato's **History** tab shows the catalog: every release, newest first
(previews when asked for), and its builds, marking the one the board runs.
Choosing one makes it what the **Upgrade** tab installs, over Bluetooth or
USB, instead of the latest firmware, also an earlier version. MCUboot accepts
any build signed with the project key; settings and paired devices are kept.

A board accepts a published build only if its bootloader has the project's
key, that is, if it was last flashed over USB with a published `.uf2`. A
board flashed from a local build without the key needs that USB flash once.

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
| `brand/sign-in-logo-120.png`, `sign-in-logo-512.png` | no | uploads to Google and GitHub (see [Setting it up](#setting-it-up)) |
| `brand/aulitech-logo*.svg`, `aulitech-logo*-1024.png` | yes | anywhere else: yellow for dark backgrounds, `-navy` for light ones |
| `brand/aulitech-tile.*`, `aulitech-square.*` | corners, no | anywhere else that wants the mark on its own navy |

`brand/` is not part of the site; `web/` is.

## Branches and versions

Work is committed to `preview`, the repository's default branch, and reaches
`main` by pull request. Firmware is built and published from both: from
`main` as the catalog's stable releases, from `preview` as its preview
release. MyCato is deployed from `main` to cng.auli.tech and from `preview`
to preview.cng.auli.tech.

The firmware and the web app have separate versions, and each changes only
when its own files do:

| | Version in | Changes with |
| --- | --- | --- |
| Firmware | `VERSION` | everything that goes into the build (`src`, `dts`, `sysbuild`, `Kconfig`, `variants`, the configuration files) |
| MyCato | `web/version.js` | the files under `web/` |

The patch number goes up with every commit to `preview` that changes that
part, and the minor number with every pull request to `main` (the major
number instead, when the change calls for it). The firmware's version is what
`firmware.json` and the Upgrade tab report; MyCato's is shown under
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

Changing the key changes the bootloader. A board must be flashed once over USB
with the new `usb-upgrade.uf2`; after that it rejects OTA images signed with
any other key, and an OTA image signed with the new key is rejected by boards
still running the old bootloader. If the key is lost, deployed boards can only
be updated over USB.

For CI builds, the repository has the key as the GitHub Actions secret
`MCUBOOT_SIGNING_KEY` (the PEM text): write it to a file and set the variable
to that file's path.

## Flash layout

| Address | Size | Contents |
| --- | --- | --- |
| `0x00000` | 4 KB | MBR (the UF2 bootloader's) |
| `0x01000` | 20 KB | MCUboot |
| `0x06000` | 460 KB | Slot 0 – running image |
| `0x79000` | 460 KB | Slot 1 – OTA download |
| `0xEC000` | 32 KB | Settings storage |
| `0xF4000` | 48 KB | Adafruit UF2 bootloader |

Defined in `dts/mcuboot_partitions.dtsi`, shared by the app and MCUboot.

The separate 2 MB QSPI flash chip is all one partition, for the
[files](#files) (`app.overlay`).

There is no SoftDevice: Zephyr has its own Bluetooth stack, and the UF2
bootloader starts whatever follows the MBR when it finds none. MCUboot is
built with nothing it does not need (`sysbuild/mcuboot.conf`), which makes it
about 16.5 KB, and has 20 KB. The build fails if it outgrows that.

### Boards with the earlier layout

Firmware up to 0.4.0 kept the SoftDevice: MCUboot was at `0x27000` (48 KB) and
the slots at `0x33000` and `0x8F000` (368 KB each). The settings had 36 KB
from `0xEB000`, one page lower than now, of which their store used the first
32 KB.

The settings follow the layout by themselves. Seven of the store's eight pages
are where they were; the firmware copies the eighth, the old first page, to
the new last one the first time it starts, checks the copy, and only then
erases the original, which is now the end of slot 1. A power cut part way
through is picked up on the next start. A word in the UICR (`CUSTOMER[0]`)
records that it is done.

A board moves to the present layout by one upgrade over USB, which keeps its
settings and paired devices. It cannot be done over Bluetooth, which replaces
the firmware and leaves MCUboot and the slots where they are. `version` says
where a board's firmware runs from (`image slot at 0x6000`; firmware that does
not say is at `0x33000`), and MyCato reads it: for a board on the earlier
layout it offers the upgrade over USB only. Other tools do not check. A build
for one layout sent over Bluetooth to a board with the other does not start,
and MCUboot puts the previous firmware back on the next reset.

Do not write a `usb-upgrade.uf2` from 0.4.0 or earlier onto a board with the
present layout. MCUboot stays at `0x01000` and finds half of its slot
overwritten, so the board does not start until a current `usb-upgrade.uf2` is
written the same way.

The UF2 bootloader keeps flash from `0xEA000` up for the application's data
and refuses a file that writes there, so `usb-upgrade.uf2` must not. After
refusing a file it takes no other until it is reset: press the reset button
once (the firmware already on the board starts), or send the firmware by the
bootloader's serial protocol with `adafruit-nrfutil dfu serial`.

### Back to the legacy firmware

`tools/recovery/` builds `recovery.uf2`, which puts a board back as a legacy
Cato with firmware 1.0.1 and the SoftDevice layout, settings, paired devices
and files all wiped. A small wiper in the file does what the UF2 bootloader
cannot (erase the settings pages and the QSPI chip) on the first start, then
removes itself. See [tools/recovery/README.md](tools/recovery/README.md).

MyCato serves the file as `web/recovery.uf2` and, with Developer mode on,
shows **Revert over USB** beside **Upgrade over USB** whenever a board in USB
mode is seen. It asks first, then writes the file to the board's drive and
checks that the board left USB mode to start the legacy firmware.

## Before shipping a product

- **Signing key** – by default images are signed with MCUboot's public
  development key, so anyone can sign an image the bootloader will accept. Build
  with your own key as described under [Signing key](#signing-key).
- **Pairing is unauthenticated** – links are encrypted, but any device in
  range can pair while pairing is on (see [Pairing](#pairing)). Switch pairing
  off after setting up, or add a passkey or out-of-band step if the product
  can support one.
- **USB console is open** – anyone with physical access gets the shell,
  including `bonds`, `tv pair`, `factory_reset` and `bootloader`.
- **Reports** – the Help tab's issues may be public; their files and the
  reporter's email address carry voices and device details: keep
  `REPORT_FILES_REPO` private (see [Setting it up](#setting-it-up)).

## License

[MIT](LICENSE)
