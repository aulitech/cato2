# 163. Only the profile's devices are answered

- **Status:** Accepted; replaces [161](0161-a-profile-makes-room-for-its-devices.md)
- **Date:** 2026-12-29
- **Part:** Firmware, MyCato
- **Source:** firmware 0.30.3: src/profile.c (`profile_answers()`, `room_handler()`), src/main.c (`advertise()`, `call_over()`),
  src/bonds.c (`bonds pair`); MyCato 0.39.6: web/controls.js (`loadPairing()`)

## Context

Firmware 0.30.2 turned away the paired devices that had no place, as they connected. A device could then connect and be dropped
again and again. The user found that one TV no longer came back by itself after switching profiles: it had to be connected by
hand, though its pairing was good. Android puts a device back on its list for reconnecting after some kinds of disconnection
and not after others, so the many short connections are the likely cause. That was not confirmed on the TV.

The user asked whether known devices could just be ignored, and whether the radio could be given only the profile's devices.

## Decision

- **While only the last place is left, the radio answers the profile's missing devices and nobody else.** It has a list for
  that (the filter accept list). The others get no answer, as if the Cato were out of reach.
- **One place is kept free while a device of the profile is missing,** not one for each. When it is filled and another is still
  missing, one more device is let go: the one outside the profile used least recently.
- **A device that was let go is called back** by name (directed advertising) once "All devices" or a profile with it is chosen.
- **A new device needs a button.** The list keeps it out too, so MyCato's Connections tab shows **Pair a new device**, only while
  that is so. It opens the Cato to any device for two minutes, or until one has paired. Pairing a TV opens it too.
- **With more than eight devices paired the list isn't used.** The radio recognises changing addresses for eight at most. Then any
  may connect, and one outside the profile is let go every 6 s while a place is needed.
- **MyCato's own link is never touched.** It has another address, which is advertised without the list.

## Alternatives considered

- **Ignoring only the devices known to be outside the profile:** the radio's list can say who may connect, not who may not.
- **A place for each of the profile's devices at once, as before:** disconnects more devices than needed when some are away.
- **Another reason given at the goodbye:** might help one TV and not another, and the repeated connections would go on.
- **Keeping pairing open at all times:** the devices outside the profile would take the place again.

## Consequences

- Devices of the profile come in one after another, so the last of several takes some seconds longer.
- While pairing is open, devices outside the profile may take the place meant for the new one. Up to four are let go in that
  time, 6 s apart. In a simulation of this code the new device got in about 92 times of 100. If it does not, switching
  Bluetooth off on one of the others helps.
- In the same simulation, with nine or ten paired, about 2 switches in 100 left a device of the profile out after 25 s.
- If the list or the call can't be set up, the Cato answers any device: better one too many than none.
- Whether the TV now comes back by itself is to be seen on the TV.
