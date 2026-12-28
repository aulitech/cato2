# 144. Looking for gestures can be paused, and its counts reset

- **Status:** Accepted
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.8: web/gestures.js (`watching()`, `showPause()`, `GESTURE_ICONS`), web/index.html, web/guidepics.js

## Context

While the Gestures or the Movement tab showed, the Cato always looked for gestures. Moving the pointer with the head to a
button there was seen as gestures too, and changed the counts one wanted to read. **Clear**, a word among buttons, emptied them.
The Steps box had a second number, the steps since the tab opened. The user asked for icons to start or pause and to reset at
the top of both tabs, instead of Clear, and for the number in the Steps box to go.

## Decision

- **Two icons at the top of each tab:** Pause, which is Start while paused, and Reset the counts. Each is 36 pixels square, as
  the icons in the boxes are, and keeps its place. Start is in the accent color, so that a paused tab can be told from a
  quiet one.
- **A tab looks as soon as it opens, as before.** Pause is there for who wants it; nobody has to press Start first.
- **While a tab is paused the Cato stops looking,** unless a gesture has an action to do. What is seen meanwhile is neither
  counted nor listed, also not after Start.
- **Pause is one tab's.** It stays through a change of tab or a lost link, until Start or until the page is loaded again.
- **Reset empties one tab's counts and its Seen list,** as Clear did, and leaves it paused or not as it was.
- **Defaults stands apart from them.** It changes settings on the Cato; they do not.
- **A gear's window says that the tab is paused,** as nothing would show there.
- **Steps has its count in the corner like the others,** and no line of its own.

## Alternatives considered

- **One Pause for both tabs.** Paused on one, the other would seem not to work.
- **Counting what was seen while paused, after Start.** Not to count it is what Pause is for.

## Consequences

- An action set for a gesture goes on while paused. To stop it, switch it off with the gesture's first icon.
