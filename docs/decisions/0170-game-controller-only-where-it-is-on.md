# 170. A device is told of the game controller only while it is on there

- **Status:** Accepted
- **Date:** 2026-12-30
- **Part:** Firmware, MyCato
- **Source:** Firmware 0.31.2: src/hid.c (`report_map_read()`, `map_send()`, `map_reconnect()`), src/profile.c
  (`profile_reconnect()`)

## Context

On an iPad (iPadOS 27.0.1) the pointer did not move, though the Cato was connected and sent it. The iPad's own log showed the
pointer's reports arriving, and why they went nowhere: "Un-authenticated game controller device attached", then the start of its
mouse driver failing. The game controller ([69](0069-game-controller.md)) shares a HID service with the mouse and the keyboard,
and iPadOS turned down all of it. So it was for every device from firmware 0.20.2 on, whether its game controller was on or not.

## Decision

- **The report map a device reads names the game controller only if it is on for that device.** It is the last part of the map,
  so without it the map is the same, but shorter. Services, characteristics and handles don't change.
- **A device with another map than it should have is told to read it again,** with Bluetooth's Service Changed for this service.
  With 0.31.1, which did not, the iPad used the map it had kept from before. The Cato remembers which map each paired device
  has read or was told of, so each is told once: after the upgrade, and when its game controller is switched.
- **For that moment, up to 60 ms, movement and sensor reports wait,** as they can keep every send buffer taken.
- **After a switch, a device that has not read the map 3 s later is disconnected and called back,** once. Not after an upgrade:
  some TVs don't come back by themselves.
- **MyCato says that the device may disconnect for a moment.**

## Alternatives considered

- **A HID service of its own for the game controller.** An iPad could refuse that one alone. But Android uses only a device's
  first HID service, so phones, tablets and TVs would lose the game controller.
- **No game controller at all,** or a build without it: it works elsewhere.
- **Asking people to pair every iPad again:** it takes touching the iPad.
- **Telling iPads apart from other devices:** nothing sure says what a device is before it reads the map.

## Consequences

- An iPad with its game controller on takes no pointer or keys from the Cato. The guide says to leave it off there.
- A device that keeps the map in spite of Service Changed needs pairing again, to show the game controller or to lose it.
- Tried on a Cato with an iPad paired before the upgrade: it was told 8 s after it connected, and 6 s later it had read
  the shorter map and started its mouse driver. Switching the game controller while connected has not been tried on a Cato.
- Races closed: a switch while the map is being read, or while a device is being told (compared again after each); a map read in
  pieces (all of the kind the first was); two switches in a row (compared when the half second is over); no send buffer free
  (tried up to 5 times); an upgrade under way (the reconnecting waits for it).
- Left open: with four devices connected, another device may take the place if this one does not come back within three seconds.
