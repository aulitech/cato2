# 140. A gesture's action and settings open from icons after its name

- **Status:** Accepted; changes [43](0043-gestures-act-like-taps.md)
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.8: web/gestures.js (`GESTURE_ICONS`, `tool()`), web/index.html, web/guidepics.js

## Context

Each gesture's box had two buttons under its name, **Does…** and **Tune…**, below what was seen last. As the first gesture was
seen, that line came and pushed both buttons down, and the boxes below with them. With a head mouse, moving to a button is
itself a movement that may be seen as a gesture. The user asked for an icon that stands for an action, and a gear, both
right after the name.

## Decision

- **Name, action, gear, count,** in one line at the top of the box. The action's icon is a pointer that clicks.
- **Nothing in a box moves as gestures are seen.** The count (up to 999) and the line for what was seen last
  have their room from the start, and that line is the box's last.
- **Each icon is 36 pixels square,** 6 apart. Its label comes up at once under the pointer, inside the box, so that no edge of
  the window cuts it off. It names the gesture, for screen readers and voice control too: "Choose what Nod does", "Make Nod
  easier or harder to set off".
- **Boxes are as wide as the tab's longest name needs:** two beside each other next to the docked console, one on a phone. In
  less, a name takes two lines and the icons stay beside it.
- **A gesture with nothing to set there has no gear.** So it is for Tilt, for Significant motion and Steps, whose one setting is
  a slider in the box itself ([137](0137-how-many-steps-make-a-significant-motion-is-set-in-mycato.md)), and for a value that the
  Cato's firmware does not have.
- **The user guide shows the same two icons** where it speaks of them.

## Alternatives considered

- **A bolt for the action.** MyCato's battery shows one as it charges.
- **A play triangle.** It would seem to do the action now.
- **Icons without room kept for the count and the last gesture.** The first gesture seen would move what is below it.

## Consequences

- On a phone the Gestures tab's nine boxes take one column, where the fourteen before took two.
- Two icons say less than two words. The (i) at the top of the tab, the labels and the guide say what each is for.
