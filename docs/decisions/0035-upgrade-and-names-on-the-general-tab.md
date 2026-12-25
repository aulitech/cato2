# 35. Upgrade and the names on the General tab; Start becomes Calibrate, Blink becomes LED

- **Status:** Accepted; the LED tab moved into General by [92](0092-blink-pattern-on-the-general-tab.md); the names' reset button changed by [97](0097-put-back-arrow-only-when-changed.md)
- **Date:** 2026-12-15
- **Part:** MyCato
- **Source:** web app 0.23.1

## Context

MyCato had fifteen tabs. Upgrade was one, used only now and then. The Start
tab mixed who is there (the names) with the calibration steps. The Blink
tab set the light's pattern, but nowhere said what the light's other
patterns mean.

## Decision

- **Upgrade moves into the General tab.** An **Upgrade** button, above Reset
  to factory defaults, shows the old Upgrade tab's contents under it, and
  **Hide upgrade** hides them. They open by themselves when an upgrade
  starts (a helper can start one), when the USB panel shows, and when
  MyCato finds a Cato in update mode or plugged in over USB.
- **General works with no Cato connected**, in Full access and Standard, as
  Upgrade did ([17](0017-usb-is-only-the-update-drive.md)), so a Cato that
  cannot connect can still be upgraded over USB. Its other controls stay
  disabled until a Cato connects. The dot for an upgrade on offer goes on
  the General tab.
- **Roles:** Upgrade follows General's level. A custom role's old Upgrade
  level is dropped. The Limited role now has Upgrade, through General. A
  helper may ask for an upgrade if their role can change General.
- **The names** move to the top of General, with no heading of their own,
  nor one for the Cato's part under them.
- **The three names save themselves** when their field is left, with no
  Save or Rename button (namefield.js). Each is cleaned first to what the
  Cato takes (the Cato's name: printable ASCII, 26 at most; a person's: no
  control characters, quotes or backslashes, 40 characters and 63 bytes at
  most), and a small reset button beside it puts back, and saves, what it
  had when the General tab was shown. Each field is as wide as the smaller
  of its limit and 32 characters.
- **The Start tab becomes Calibrate**, with four steps: quiet, fit, screen
  and pointer.
- **General is the first tab**, pinned there in place of Start: who wears
  the Cato comes before calibrating it. Calibrate follows it in a new
  layout. A helper starting a Calibrate step still brings that tab up.
- **Blink becomes LED**, with **What the light means**: an animated dot for
  each other pattern the light shows, at its own pace, and a line on what
  it means.
- **No Refresh buttons** (General, the crash log, Files): since firmware
  0.9.4 the Cato says what changed and MyCato reads it again by itself. The
  crash log is read again each time General is shown, the file list each
  time Files is.
- The tabs keep their internal names (`device`, `start`, `blink`), so
  remembered layouts, roles and helper sessions carry on. A remembered
  `firmware` tab becomes `device`.

## Consequences

- One tab fewer, and the Cato's basics (who wears it, its name, its
  firmware) are in one place.
- General's controls are no longer all enabled and disabled together with
  the connection: the names (start.js) and Upgrade (app.js) are marked
  `data-own-state` and set by their own modules.
- Upgrade is one press further away. The dot on General and the automatic
  opening make up for it when it matters.

## Turned down

- **Upgrade in a dialog:** an upgrade over USB with no Cato connected needs
  a place that works offline. A dialog would need its own way in then.
