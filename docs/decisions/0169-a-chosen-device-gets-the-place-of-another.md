# 169. A chosen device gets the place of another, which the user picks

- **Status:** Accepted
- **Date:** 2026-12-30
- **Part:** Firmware, MyCato
- **Source:** Firmware 0.30.4: src/profile.c (`profile_call()`, `want_handler()`), src/bonds.c (`cmd_bonds_call()`); MyCato 0.39.7:
  web/room.js

## Context

At most four devices are connected at once. For a profile's devices the Cato makes room by itself
([163](0163-only-the-profiles-devices-are-answered.md)). With "All devices" nobody goes first: to use a fifth, Bluetooth had
to be turned off on one of the four. The user asked that choosing a device while no place is free offers to disconnect the one
used least recently, after a confirmation, and that the confirmation lists the connected ones in that order to choose from.

## Decision

- **Choosing a device that isn't connected, in any list, asks** when all four places are taken and "All devices" is in use. The
  question lists the four, the one used least recently first and chosen, each with how long it has not been used. The button
  names the one that goes.
- **The Cato gives the order,** as it knows when it last sent each a report. One that has had none counts from when it connected.
- **The device named on the button is the one that goes, and no other.** The command has both addresses. If a place has come free
  meanwhile nobody is disconnected, and if that device has gone and another came, the Cato refuses.
- **For 30 seconds the place is for the chosen device only.** It is called by name for 3 s, then only it is on the radio's list.
  Otherwise the disconnected one would be back first.
- **If it doesn't come, the other is called back,** and MyCato says so.
- **Cancel changes no connection.** The device stays chosen, as its settings can be changed while it is away.

## Alternatives considered

- **Doing it without asking,** as for a profile: there the user has said whom the places are for. Here it could take away the
  computer in use.
- **MyCato disconnecting one, and hoping:** the one let go connects again within a second or two.
- **Asking when a list starts on a device by itself:** nobody chose it then.
- **Offering only the one used least recently:** it may be wanted soon. As it is chosen from the start, agreeing is still one
  press.

## Consequences

- With nine or ten paired the radio's list can't be used, so the chosen device is called by name all the 30 seconds.
- While pairing is open, or during an upgrade or a file transfer, the Cato refuses.
- The computer in use can be chosen too. The question says that the Cato stops working on the one that goes.
- Tried in a simulation of this code (60,000 choices) and in a browser with a simulated Cato, not on a real one yet.
