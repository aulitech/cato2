# 14. The Admin Link: MyCato's own unpaired way to the Cato

- **Status:** Accepted
- **Date:** 2026-12-02, finished 2026-12-05
- **Part:** firmware, MyCato
- **Source:** [docs/control-channel.md](../control-channel.md); commits
  695ce6d, c75625a, 00603c4, 8e58065, 9bbb63f, 08ce837, 0cfefb5, 4d600a8
  (PR #19)

## Context

MyCato reached the Cato through Bluetooth pairing. On Windows, Chrome keeps
its own record of a device; once Windows pairs the Cato in its settings,
Chrome often cannot reach it until Chrome restarts. MyCato also had several
ways in (USB console, paired Bluetooth, an HID channel), each with its own
gaps.

## Decision

- The Cato has a second Bluetooth identity, the Admin Link, used only by
  MyCato and never paired. It advertises the Cato's own name without the
  discoverable flag, so systems' pairing lists leave it out; MyCato's
  chooser finds it by its service.
- With no Bluetooth encryption, the channel does its own: a key per browser
  set up by ECDH P-256, a session key per connection (HKDF), every frame
  sealed with AES-128-GCM. The browser keeps the key in IndexedDB, usable
  but not readable by the page.
- Everything MyCato does goes over it: console, upgrades, files,
  orientation, battery, 6D position, microphone, change notices.
- Removed: MyCato's pairing, the HID control channel, the Bluetooth
  console and MCUmgr on the usual identity, the USB console as a way in,
  and the Windows workarounds.

## Alternatives tried

- **HID control channel** (firmware 0.7.1): the shell and MCUmgr over a
  vendor HID report, through the computer's own HID connection (WebHID).
  It worked on Windows, but only on a computer the Cato is paired with as
  its mouse and keyboard, and it was one more path beside the others.
  Replaced once the Admin Link covered everything.
- **Keep pairing, add workarounds:** forgetting the device in Chrome, a
  restart prompt. Fragile and confusing.

## Consequences

- Chrome on Windows reaches the Cato every time, with no pairing prompts.
- One connection of the Cato's six is kept for MyCato, and one more for a
  second MyCato taking over ([16](0016-one-mycato-at-a-time.md)).
- Key setup needs its own guard ([15](0015-confirming-a-new-browser.md)).
