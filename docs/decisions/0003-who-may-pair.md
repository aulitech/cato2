# 3. Who may pair: encrypted links, a few bonds, no PIN

- **Status:** Accepted (changed by firmware 0.8.1, and by [157](0157-ten-paired-devices-four-at-once.md): ten bonds)
- **Date:** 2026-11-24, changed 2026-12-04
- **Part:** firmware
- **Source:** commits 9f1c9d9, 139193f

## Context

A Cato acts as a mouse and keyboard, and its console can change anything on
it. It has no screen or keypad, so a PIN cannot be shown or typed.

## Decision

- Bluetooth pairing is "Just Works", and every service that changes the Cato
  needs an encrypted link.
- Bonds are limited: five at most, and four devices connected at once
  besides MyCato.
- Firmware 0.8.1 dropped the "Allow new devices to pair" switch: pairing is
  always allowed while a bond is free, and a new browser may always set up
  an Admin Link key ([14](0014-the-admin-link.md)), which MyCato uses
  instead of pairing.

## Consequences

- Anyone within range can pair while a bond is free. The limit on bonds, and
  removing unused bonds, is the guard.
- MyCato's own access is gated separately, by its key setup
  ([15](0015-confirming-a-new-browser.md)).
