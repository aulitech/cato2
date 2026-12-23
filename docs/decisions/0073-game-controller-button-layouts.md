# 73. Each device has its own game controller buttons

- **Status:** Accepted
- **Date:** 2026-12-23
- **Part:** Firmware and MyCato
- **Source:** firmware 0.21.1, web app 0.26.1
- **Changes:** [69](0069-game-controller.md) (Tapper and gesture actions pressed the buttons)

## Context

The user asked for the game controller's buttons to be configurable, with
standard defaults, sending a HID report whenever appropriate. Until now a
button was pressed only by a Tapper or gesture action ("Game controller
button"). That meant changing a device's taps, which it also needs for
clicking when its pointer is on, and nothing was set up from the start.

Asked where the settings should live, the user chose a layout of the game
controller's own over sharing Tapper's and Gestures' settings.

## Decision

- **A layout for each device** (`src/pad.c`, "pad/peer/<slot>"): for each of
  the 16 buttons, the tap (1 to 4) or gesture that presses it, or none.
- **Used while the device's game controller is on.** Its taps and gestures
  then press its buttons: a report with the button down, then one with it
  up, as Tapper sends any press. Its Tapper and gesture actions wait for when
  its pointer is on. Since the two are never on together (record
  [71](0071-pointer-or-game-controller.md)), the device's taps mean one thing
  or the other, never both.
- **Standard defaults**, numbered as the usual gamepad layout:

  | Buttons | Pressed by |
  |---|---|
  | 1 to 4, the face buttons | 1 to 4 taps |
  | 5 and 6, the bumpers | head tilt left, right |
  | 7 and 8, the triggers | roll and hold left, right |
  | 9 Back, 10 Start | shake, double nod |
  | 11 and 12, the sticks pressed | none |
  | 13 to 16, the pad | double flick up, down, left, right |

  Double flicks were chosen for the pad because they're deliberate, where
  single flicks and look-and-hold happen while steering the stick.
- **One button per trigger.** Giving a tap or gesture to a button takes it
  from any other, and the Cato and MyCato say so. A device without a layout
  of its own follows the standard one, so a later change of the standard
  reaches it.
- **Detection follows the layout.** Taps and the gestures it uses are
  detected while the device's game controller is on, whether or not its
  Tapper or gestures are.
- **MyCato:** the Game controller tab has a row per button with what presses
  it, and **Standard buttons**. Clicking a button in the picture finds its
  row, and hovering over it says what presses it. The Cato settings tab
  lists the layouts. The Tapper and Gestures tabs no longer offer **Game
  controller button**, which could no longer press anything.

## Consequences

- A device turned into a game controller has working buttons at once.
- `pad <1-16>` actions set under 0.20.x do nothing now; they still show.
- Gestures that move the head also move the stick a little before they're
  recognised. The defaults avoid single flicks and look and hold for that
  reason, but a nod or shake still nudges the stick.
