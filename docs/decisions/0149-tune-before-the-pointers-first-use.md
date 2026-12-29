# 149. Tune comes before the pointer's first use

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.38.1: web/pointerfirst.js, web/controls.js (`tuneFirst()`, `takeTuning()`), web/index.html
- **Changes:** [65](0065-calibrate-from-the-pointer-tab.md) (where the Tune button is)

## Context

A pointer that was never tuned starts with the firmware's own settings, which are made for nobody, and with a guess at
which side of the Cato faces the screen. It may hardly move, or move the wrong way. Tune was a large button at the top of
the Pointer tab, easy to pass over, and in the way once it was done. The user asked for it to be required before the pointer is
first used on a device, and after that to be a small button at the end.

## Decision

- **Until then Tune takes the place of Enable pointer,** and the pointer's settings do not show: there is one thing to press.
  The choice of device, Sync and Moves by stay.
- **After that, Enable pointer and the settings show,** and Tune is a small button at the end of the tab.
- **A first use is one with the firmware's own settings** for that device, its pointer off, and never seen on in this browser.
  Someone who uses the pointer, or has set it by hand, is not kept from it, also after Tune's first step has turned it off.
- **A device paired after the Cato was tuned takes over another device's settings** as its pointer is enabled, and MyCato
  says whose. Tuning again would turn off the pointer, and replace the settings, of every device. If no device has any,
  Tune comes first again.
- **For the joystick the third step is enough:** it goes by where the screen is, not by how fast the head turns. Someone who can't
  do the fourth step can still use the pointer.
- **Firmware that does not keep the steps done is never held back.**
- The browser keeps a short code for each device whose pointer was on, not its Bluetooth address.

## Alternatives considered

- **Enable pointer shown, but not working until then.** Two buttons, of which one does nothing.
- **Tuning for each device.** It is about how someone's head moves, which is the same for each.
- **Keeping to this in the firmware.** Whoever can't do the steps would have no way round it.

## Consequences

- `hid pointer on` in the console works without it.
- Someone who used the pointer with the firmware's own settings, has it off now, and opens MyCato in a new browser or for the
  first time since this change, is asked to tune the Cato once.
- The settings taken over were measured for another screen. Tuning again, from MyCato on that device, sets them for its own.
