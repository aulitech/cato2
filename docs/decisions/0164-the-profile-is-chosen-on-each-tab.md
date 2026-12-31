# 164. The profile is chosen on each tab, and has four devices

- **Status:** Accepted; changes [155](0155-profiles-choose-who-gets-reports.md); changed by
  [168](0168-lists-start-on-the-device-used-last.md), and by [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md):
  chosen in the top bar, once for all tabs
- **Date:** 2026-12-30
- **Part:** MyCato, firmware
- **Source:** MyCato 0.39.6: web/inprofile.js, web/profiles.js (`drawChoices()`), web/controls.js (`usable()`), web/gestures.js,
  web/tv.js; firmware 0.30.3: src/profile.c (`join()`)

## Context

Changing the profile meant opening the Profiles tab. The other tabs had a line at the top saying whom the profile left out, and
their lists still offered those devices, whose settings did nothing for as long. A profile could also have more devices than can
be connected at once. The user asked for lists with the profile's devices only, a choice of profile at the top of every tab
with such a list in the place of that line, and at most four devices in a profile.

## Decision

- **Pointer, Tapper, Gestures, Movement, Game controller, TV and HID have the profile at the left end of their top
  row,** once a profile was made. Choosing there is the same as on the Profiles tab, with the same question before the
  pointer is lost.
- **Their lists have only the profile's devices.** If the device shown is not among them, the tab goes to one that is
  ([168](0168-lists-start-on-the-device-used-last.md)). The boxes
  on Gestures and Movement also tell only what is set for those.
- **A profile takes four devices,** as many as are connected at once. The Cato refuses a fifth, and MyCato doesn't offer it. One
  with more, from earlier firmware, keeps them until some are taken out.
- **A device that pairs joins the profile in use only if it has room.** MyCato says so before pairing.
- **A profile without devices shows no settings,** and says where to add some. The TV tab stays, as a TV can be paired there.
- **Who can't change the Profiles tab can't change it here:** a role or a helper without that sees which one is in use.

## Alternatives considered

- **Greying out the other devices:** shows that they exist, but the lists stay long, and it isn't what was asked.
- **Moving the remote to the profile's TV whenever the profile changes:** that is a setting on the Cato, and a profile may have
  several TVs. It is done only while the TV tab shows, and when it is clear which TV is meant:
  [168](0168-lists-start-on-the-device-used-last.md).
- **Taking devices out of a profile that has more than four:** the Cato can't know which.

## Consequences

- To set up a device outside the profile, another profile or "All devices" is to be chosen, and counts at once.
- A device whose pointer settings are synced with one outside the profile still shows that one under Sync, to be let go.
