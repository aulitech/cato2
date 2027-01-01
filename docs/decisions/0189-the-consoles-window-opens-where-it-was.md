# 189. The console's own window opens where it was

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/layout.js (`notePlace()`, `popOut()`), web/console.html

## Context

Beside the tabs or below them, the console came back on the same side and at the same size. Its own window always opened at
760 x 480, wherever the browser put it. The user asked for its size and position to be remembered.

## Decision

- The window's place and size are kept with the tabs' layout in this browser. They are noted while it is open and when it
  closes, and it opens the same way next time.
- **Reset** beside "Tab and console arrangement" in Settings forgets them with the rest.

## Consequences

- After MyCato is loaded again the console is in the page, as before: a browser lets a page open a window only at a press.
- If the screen it was on is gone, the browser moves the window onto one that is there.
