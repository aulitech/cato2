# 175. Every HID report starts off

- **Status:** Accepted
- **Date:** 2026-12-31
- **Part:** Firmware, MyCato
- **Source:** firmware 0.32.1: src/hid.c (`hid_old_settings()`), src/main.c; web app 0.41.1: web/controls.js (`quietReports()`)

## Context

What a paired device gets from the Cato (mouse, keyboard, motion, consumer control, game controller) is switched on for each
device. The user asked that all of it be off by default. It was meant to be, with two exceptions nobody had chosen:

- Firmware before 0.3.1 had one set of settings for all devices. On a Cato upgraded from it, that set was the default, so each
  device paired later began with its reports on.
- Tune's first step switched off every report but Orientation, and switched that one on for every device. Tune once needed it.
  Since the Admin Link, MyCato gets the orientation from the Cato itself.

## Decision

- **Every report is off for a newly paired device,** whatever the Cato ran before.
- **What is in use stays on.** At the first start with 0.32.1, devices paired already that went by the old set get it as
  settings of their own. Then the set is deleted.
- **Tune's first step switches everything off,** Orientation too.
- **Pairing a TV still switches on consumer control and keyboard for that TV.** Someone asked for its remote, which needs both.
- **Enable pointer still switches on the mouse report,** and choosing the game controller its own.

## Alternatives considered

- **Switching everything off at the upgrade:** pointers and remotes in use would stop without a word.
- **Deleting the old set only:** shorter, but a device that still goes by it would lose its reports.

## Consequences

- An app that reads the Cato's motion needs **Orientation** ticked on the HID tab, for its device.
- A device that got Orientation from Tune before keeps it until it is unticked, or Tune's first step is done again.
- If the old set can't be moved, for lack of room, it stays until the next start. A device paired in between is then taken for
  an old one.
