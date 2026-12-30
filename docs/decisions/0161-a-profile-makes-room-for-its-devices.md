# 161. A profile makes room for its devices

- **Status:** Replaced by [163](0163-only-the-profiles-devices-are-answered.md); changes [155](0155-profiles-choose-who-gets-reports.md) and [157](0157-ten-paired-devices-four-at-once.md)
- **Date:** 2026-12-29
- **Part:** Firmware, MyCato
- **Source:** firmware 0.30.2: src/profile.c (`room_handler()`, `profile_refuses()`), src/hid.c (`hid_unused_ms()`), src/main.c

## Context

A Cato remembers ten devices and is connected to four. With four connected it can't be found by a fifth. So a profile could be
chosen whose devices could not connect, because devices outside it, which got nothing anyway, held the places. The user asked
that switching profiles disconnects and denies the least recently used connections, as needed for the current set.

## Decision

- **The profile in use has a place for each of its devices,** up to four, whether the device is there or not. The others share
  what is left. With "All devices" nothing changes.
- **Only as many as needed are disconnected,** the least recently used first: the one that was last sent a report, or connected,
  longest ago. This is done after every change to the profile in use, not only when another is chosen.
- **What is held down is let go first:** the Cato waits half a second. An upgrade or file transfer is finished first.
- **A paired device without a place is turned away as it connects,** before its link is encrypted or counted.
- **A device that isn't paired is let in,** so that a new one can pair. It then joins the profile, and another may have to go.
- **MyCato's own link is never touched.**

## Alternatives considered

- **Keeping one place free, and disconnecting another device each time it is filled:** fewer are disconnected if some of the
  profile's devices are away. But each device of the profile would wait for the one before it, and which are connected would
  depend on who came first.
- **Letting only the profile's devices connect, by the radio's own list:** no tries to turn away, but a new device could not pair
  either, and a phone, whose address changes, might not be recognised.
- **Disconnecting every device outside the profile:** simpler, but coming back takes seconds, and is not needed when there is room.

## Consequences

- A device that is turned away may try again at once, as with a broken link ([39](0039-refuse-broken-links-without-pausing.md)).
  That takes some radio time while a device of the profile is away. With four connected the Cato can't be found, so there is
  none.
- A device outside the profile whose own pairing is lost may be turned away before it can pair again: "All devices" is to be
  chosen first, or the device forgotten on the Cato.
- Which device was used last is not kept over a restart. After one, the time of connecting counts.
