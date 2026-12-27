# 46. The TV tab's app buttons are editable shortcuts

- **Status:** Accepted; extended by [47](0047-tv-app-logos.md); per-button Edit changed by [48](0048-tv-edit-mode.md); the Shortcuts row removed by [52](0052-tv-apps-grid-only.md); kept on the Cato since [122](0122-tv-buttons-are-kept-on-the-cato.md)
- **Date:** 2026-12-20
- **Part:** MyCato
- **Source:** web app 0.24.3

## Context

TV remotes have buttons that open Netflix, YouTube, Disney+ and other apps.
The Cato's TV remote had none. No Bluetooth (HID) code opens an app on every
TV. Google TV remotes send consumer controls 0x077 (YouTube), 0x078 (Netflix)
and 0x079 (Disney+), and Google TV opens those apps from its own remotes. Other
brands' remotes use infrared or codes of their own, and no codes are published
for HBO Max, Hulu, Prime Video and the rest. Whether a TV acts on Google's codes
from the Cato depends on how the TV maps keys from devices it doesn't know.

## Decision

- An **Apps** row on the TV tab. Its buttons are shortcuts marked as apps, so
  each one can be edited, deleted or added with the shortcut editor.
- They are put in the first time: YouTube, Netflix and Disney+ send Google's
  codes as a new **Media key** step (any consumer control); HBO Max, Hulu,
  Prime Video, Apple TV, Peacock and Paramount+ search for the app by name
  and open the first result.
- **Default apps** puts the app buttons back as they came. Shortcuts are left
  alone.
- They are kept in this browser, like shortcuts.

## Consequences

- One press for an app, and a way to fix any that a given TV ignores.
- Untested on TVs so far. The search steps need a Search button, which
  Samsung and LG have no equivalent of here, so on those TVs app buttons need
  editing (arrow presses from Home).
