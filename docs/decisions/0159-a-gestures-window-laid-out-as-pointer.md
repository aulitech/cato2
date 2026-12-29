# 159. What a gesture does is chosen as on the Pointer tab

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.39.2: web/gestures.js (`openPage()`, `showPage()`, `sendAct()`), web/index.html (`#gesture-dialog`)

## Context

The window for what a gesture or movement does listed every paired device, each with a switch and up to four actions: with ten
devices (decision 157) that is up to forty rows. The Tapper tab had just been laid out as the Pointer tab (decision 158), and the
user asked for the same here. They also asked that Device and Enable belong to the action alone: how easily a gesture is set off
is the Cato's, not a device's.

## Decision

- **The action's window has Device and a large Enable / Disable button** with a light, which names the gesture. The actions for
  that device are beside them, or below on a narrow screen. Device starts as the Pointer tab's; choosing another sends nothing to
  the Cato.
- **The gear's window has the settings only,** as rows of a name, a number and a unit, like the Pointer tab's. Each setting's
  explanation shows when its name is pointed at.
- **The tabs have neither.** Each box lists what its gesture does, one action per line, with the device's name if there are
  several.
- **The gesture is named once,** as the window's title. Its action has a label only where there is one for each way (Up, Down).
- **Done and Cancel, well apart.** What is chosen for devices is sent only at Done. A setting is still set as it is changed, so
  that the gesture can be tried in the window; Cancel puts back what it was. Escape and the browser's Back are Cancel. A click
  outside the window does nothing: with a head mouse it is easily made by accident.
- **A window is held at its top,** so that nothing in it moves as its content changes.
- **A change goes to the device, not to its number,** looked up by address just before, as on the Tapper tab.

## Alternatives considered

- **Every action sent as it is chosen, as on the Tapper tab, and undone by Cancel:** a half-made choice would act, and a lost
  connection would leave it so.
- **Settings held until Done as well:** the gesture could not be tried with them.
- **One window for both, the settings under a gear in it:** beside Device, they looked as if they were that device's.
- **Device at the top of the tabs too:** the boxes would say what their gestures do on one device only, though a gesture acts on
  every connected device it is set for.
- **The slider of Steps in a row under a gear too:** the user asked for it in the box, always in view.

## Consequences

- Two devices' actions can no longer be compared side by side in the window. The box still names them all.
- Either window closes when the Cato is gone.
- Each change of an action asks the Cato one more question first.
- If the connection is lost in the gear's window, a value being tried stays. If it is lost during Done, part may be set; if the
  Cato refuses one, the window says so and Done sends the rest.
