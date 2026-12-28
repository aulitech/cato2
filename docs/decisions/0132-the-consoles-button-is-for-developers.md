# 132. The console's button shows in Developer mode, or while the console does

- **Status:** Accepted
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.5: web/index.html (`#console-toggle`), web/layout.js (`initLayout()`)

## Context

The console is the Cato's command line. Most people never type a command, but its button was always in the top row, for
every role that has a console. The user asked that it only show in Developer mode, or if the console is present.

"Present" is taken as on the screen: in the page, or in a window of its own. Without the button there would be no way to
hide a console that shows, other than the small one in its heading.

## Decision

- The button shows with Developer mode on, or while the console does. A role without a console has no button either way,
  as before.
- Without Developer mode, hiding the console takes the button with it. Its tip, and that of the button in the console's
  heading, say so before it is pressed: "Hide the console. To bring it back, turn on Developer mode in Settings."
- Hidden with the button itself, the button stays until the pointer leaves it, or the keyboard goes on. The buttons
  before it move up when it goes. Under a head mouse at rest, the battery gauge would take its place and be pressed by
  the next click. It also means that a wrong press is undone by pressing again.
- On a touch screen nothing rests on the button, so it goes at once.
- **Reset**, beside **Tab and console arrangement** in Settings, brings the console back too, without Developer mode.
- The button is not drawn until MyCato knows whether it belongs there, so it is never seen for a moment as the page
  loads.

## Alternatives considered

- **Only in Developer mode.** The console could then not be hidden from the top row by those who see it.
- **An empty place where it was.** Nothing would ever move, but the gap looks like a fault.
- **The console hidden from the start without Developer mode.** Not asked for. New browsers still begin with it open.
- **A switch for the console in Settings.** One more setting, for something Developer mode already gives.

## Consequences

- Someone without Developer mode who has hidden the console no longer sees that there is one.
- Whoever is asked to look at the console, by a helper say, may have to turn on Developer mode first.
