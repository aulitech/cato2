# 101. Upgrade all uses USB for the Catos plugged in

- **Status:** Accepted
- **Date:** 2026-12-25
- **Part:** MyCato
- **Source:** web/upgradeall.js, web/usb.js, web/app.js (web 0.32.1)
- **Changes:** [82](0082-upgrade-all-connected-catos-at-once.md), [84](0084-upgrade-all-uploads-one-at-a-time.md)

## Context

Upgrade all sent the firmware over Bluetooth to every Cato, also to those
plugged into the computer. USB is quicker, leaves the radio to the others,
and can change the flash layout. But for it a Cato restarts in update mode,
where it has no Bluetooth, and stays there until it has firmware or its
button is pressed. On a charger, or with a drive the browser may not open,
it would be stranded; and many who use a Cato can't press its button.

## Decision

- A Cato that a computer is talking to over USB is upgraded over USB, one
  after another, beside the Bluetooth uploads. The list says which way each
  goes, and a switch, remembered, turns USB off.
- Whether it is a computer is read from the chip with `devmem`: the address
  the computer gave it (USBADDR), and a frame counter that moves
  (FRAMECNTR). On a charger the counter stands still; the address alone can
  be left from before. The Cato is asked again just before update mode. This
  needs no new firmware.
- In any doubt before update mode it goes over Bluetooth: no computer, no USB
  file, another Cato's drive showing, a refusal, or any error at all.
- A drive new to the browser has to be chosen by the user, with a button on
  the Cato's line. A Cato with a device connected may be that user's pointer:
  it goes over USB only if the browser knows its drive already (by the name
  kept for that Cato, or both names the drives have).
- Once one is left in update mode, no other is put there in that run. One
  whose button is pressed comes back, and goes over Bluetooth.
- The end is checked as over Bluetooth: the Cato is back, and runs the image.

## Consequences

- A Cato plugged into another computer is not told apart. It is left in
  update mode, and its line says to press its button: the switch is for that.
- Catos whose layout needs USB can now be part of Upgrade all.
- If a later firmware or chip loses `devmem` or these registers, Catos go
  over Bluetooth.
