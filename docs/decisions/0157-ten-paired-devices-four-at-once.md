# 157. Ten paired devices, four connected at once

- **Status:** Accepted; changes [3](0003-who-may-pair.md); changed by [161](0161-a-profile-makes-room-for-its-devices.md): a profile's
  devices don't wait for the others
- **Date:** 2026-12-29
- **Part:** Firmware, site
- **Source:** firmware 0.29.1: prj.conf (`CONFIG_BT_MAX_PAIRED`), src/backup.c (`SIZE_MAX_B`), src/profile.c;
  netlify/lib/archive.mjs (`MESSAGE_MAX`)

## Context

A Cato remembered five devices. With profiles ([155](0155-profiles-choose-who-gets-reports.md)) and several TVs
([156](0156-several-tvs-one-remote.md)) that is soon full: two computers, a phone, a tablet and one TV. The user asked for room
for ten, with four connected at a time, which is what the Cato could hold already.

## Decision

- **Ten pairings are kept.** Everything kept for each device (its name, reports, pointer, taps, gestures, game controller
  buttons and TV brand) has room for as many.
- **Four are connected at once,** as before, with two more connections for MyCato. A device beyond the four waits until one of
  them disconnects.
- **An online backup holds up to 10 KB of settings** instead of 6, and the site takes messages of 12 KB instead of 8. Ten
  devices with every setting, and eight profiles, come to about 8.5 KB.
- **A stored profile has its devices last,** so that firmware with room for more reads what this one stored.

## Alternatives considered

- **More connections too.** Each takes radio time from the others, and memory: the pointer would get slower on all of them.
- **Eight, as many as the radio itself can recognise by their changing addresses.** Beyond eight such devices the Bluetooth
  software does that instead. It has a little more to do when a device connects, and nothing after that.

## Consequences

- About 7 KB more RAM is used, over half of it for the backup.
- A site from before this refuses a backup of more than 8 KB. So the site is to be published with this firmware or before it.
- With four connected, the Cato can't be found by a fifth device, paired or not.
