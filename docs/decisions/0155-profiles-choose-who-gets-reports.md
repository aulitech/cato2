# 155. Profiles choose which devices get reports

- **Status:** Accepted; changed by [163](0163-only-the-profiles-devices-are-answered.md) (the others may be disconnected) and
  [164](0164-the-profile-is-chosen-on-each-tab.md) (four devices at most; chosen on each tab, no note there);
  chosen in the top bar since [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md)
- **Date:** 2026-12-29
- **Part:** MyCato, firmware
- **Source:** firmware 0.29.1: src/profile.c, src/hid.c (`report_may_go()`, `let_go()`); web app 0.38.2: web/profiles.js

## Context

A Cato can be paired with several devices and connected to four at once. What each gets is set device by device, so a head
movement could act on the computer, the tablet and the TV together. Changing who listens meant going through the settings of
each. The user asked for named profiles: a set of connections for which the Cato's features are available, one in use at a
time, chosen with radio buttons, and no HID report to a connection that is not in it.

## Decision

- **The Cato keeps the profiles and holds back the reports.** They work without MyCato, and are the same from every browser.
- **All HID reports pass one gate** (`report_may_go()`), under the lock that sends them. Taps, gestures and the pointer also skip
  a device that is left out, so the sensors rest if nobody else needs them.
- **What is held down is let go.** A device left out while a button or key is down gets the one report that releases it.
- **"All devices" is always there,** and is how a Cato starts. It also takes the place of a profile that is deleted.
- **A device that pairs joins the profile in use.** Without that, a device paired again to mend a link would stay silent for no
  reason one can see. A forgotten device leaves every profile.
- **Each device keeps its own settings.** A profile says only who gets reports, not what they get.
- **MyCato asks before the pointer is lost:** when a change leaves out a connected device whose pointer is on. The person
  may be using that very pointer. Other changes are made at once.
- **The other tabs say whom the profile leaves out,** so that a setting that seems to do nothing explains itself.

## Alternatives considered

- **Switching the HID settings of each device from MyCato:** it needs MyCato for every change, loses the settings each device
  had, and leaves a mixture if the link is lost halfway.
- **Disconnecting the others:** they would try to connect again all the time, and coming back would take seconds.
- **Settings of its own for each profile:** far more to set up and keep on the Cato. It can be added later.
- **Going back by itself unless confirmed,** as for a screen's resolution: whoever means to move from the computer to the TV
  could not confirm it with a pointer that has stopped.

## Consequences

- Someone who works the computer with the Cato's pointer can leave it, but needs another way back. A tap or gesture that changes
  the profile would give one.
- Firmware from before 0.29.1 has no profiles; the tab says so.
