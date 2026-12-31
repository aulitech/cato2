# 69. The Cato is also a game controller

- **Status:** Accepted, changed by [70](0070-game-controller-tab.md) (its controls moved to a tab of their own), [71](0071-pointer-or-game-controller.md) (never on with the pointer for one device) and [73](0073-game-controller-button-layouts.md) (its buttons pressed by a layout of their own), and by [170](0170-game-controller-only-where-it-is-on.md) (devices are told of it only while it is on)
- **Date:** 2026-12-22
- **Part:** Firmware and MyCato
- **Source:** firmware 0.20.2, web app 0.25.3

## Context

The user chose both a joystick pointer (record 68) and a game controller:
the Cato also appearing to computers, phones and tablets as a game pad, so
that head tilt drives the stick in games and apps that take controllers.

## Decision

- **A HID game pad report** (usage Game Pad, report ID 8) in the mouse and
  keyboard service, not a service of its own: 16 buttons and an absolute X
  and Y from -32767 to 32767 (6 bytes). The service's limits go up to match:
  5 input reports, 38 attributes, and the GATT pools by a margin (35
  attributes used).
- **Off unless enabled for the device** (`hid enable gamepad`), like every
  other report. MyCato's Pointer tab has **Enable game controller**, and the
  HID tab lists it.
- **The stick follows the joystick's tilt** (record 68), whether or not the
  pointer is on. The dead zone is its middle and `range` degrees past it its
  edge. It is sent only when it changes, from the sensor thread, once per
  batch of readings, and goes back to the middle while snoozing.
- **Taps and gestures press its buttons**: a new action, `pad <1-16>`, held
  as briefly as a click.
- **Two threads send it** (the sensor thread the stick, Tapper the buttons),
  so the report is put together and sent under one mutex, from values each
  thread keeps in atomics. Reports go out in the order they were made, and
  neither thread undoes the other's change. A connection that ends is
  cleared with atomics and a flag, without that mutex, because the
  connection callbacks run on the system work queue. Blocking there is what
  caused past watchdog restarts (records 34 and 44).

## Consequences

- Games and apps that take a controller can be played by head tilt and
  taps.
- The report map changed. Hosts that cache it (Apple's, mostly) may show no
  game controller until the Cato is paired with them again. The guide says
  so.
- When the game controller is switched off with the stick tilted, the host
  keeps the last position until the next report. It is centred while the
  head rests, so this rarely matters.
- Not yet tried on a Cato, or with real games.
