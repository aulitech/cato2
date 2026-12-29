# 148. Help floats over the page, and hides for a screenshot

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.38.1: web/helppanel.js, web/help.html, web/layout.js, web/report.js (`takeShot()`), web/guide.js
  (`showGuideIn()`, `moveGuide()`), web/index.html

## Context

Help was a tab like the others. Opening it hid the tab that a report was about, and **Take a screenshot** took a picture of Help
itself. The user asked for a floating panel that can be moved, and that hides while a screenshot is taken. The user guide, opened
from Help, covered the page with a window of its own; the user asked for it to open within Help's panel, at the tab that shows,
and for Help to be an icon in the top row instead of a tab.

## Decision

- **A question mark in the top row opens Help in a panel over the page,** whichever tab shows. The page behind it can be used.
  Pressed again, it closes the panel. It is beside the menu, so that nothing that comes and goes in the row moves it.
- **It is no tab any more,** as it does not take the place of one.
- **It does not depend on the role in use,** as the user asked. It is there, and can be used, with any role, in a helper session
  too, and with or without a Cato. The Roles tab has no row for it, and what a role from before says of it does not count.
- **It can be moved without dragging.** Two buttons put it at the left or right of the window, for those who find dragging hard,
  as with a head mouse. It can be dragged by its heading too, and sized by its corner. All of that is remembered. It starts at
  the right, where the console is as a rule, and is always wholly in the window.
- **It is out of sight from before the browser asks what to share** until the picture is taken, refused or fails. The browser's
  own question shows a preview of the page, which is then right as well.
- **A second press meant for a button that has just moved or gone does nothing,** for half a second. It would land on whatever was
  behind the panel.
- **Closing it keeps what was written,** until the page is loaded again. A recording stops, and is kept: nothing is recorded out
  of sight.
- **The user guide opens inside it,** from **Open the user guide** and from the sections that Claude names. Its steps can then
  be followed on the page beside it. It opens at the section about the tab that shows, which is named after the tab, and at
  the place in it that was read last, if there is one. **‹ Help** goes back to Help as it was, and a button opens the guide in
  its large window at the same place. The menu, the welcome message and the first screen go on opening the large window.
- **In the panel its sections fold,** as on a phone, however wide the panel is. The list with its search needs the large window.
- **Closed with the guide in it, the panel opens with Help** the next time. The guide remembers its own place
  ([147](0147-the-user-guide-opens-where-it-was-left.md)).
- **It can go to a window of its own and back,** as the console can: the user asked for it. It is the same Help, moved, so that
  what was written, a draft and the guide's place go with it. The window opens at its last size and place, and the first time at
  the panel's size. A recording stops, and is kept. Closing the window closes Help. The
  question mark in the top row brings the window to the front. It closes with MyCato's page, as nothing in it would work.
- **In that window, a screenshot is chosen from the browser's list:** "this tab" would be Help itself. MyCato says which to choose.
- **The browser's Back closes it,** as it closes a page such as Settings. It does not open by itself when MyCato starts.

## Alternatives considered

- **A tab in the row that opens the panel.** It was built so first. A tab that shows nothing of its own is a surprise, and it can
  be scrolled out of sight in a narrow window.
- **Always the guide's section about the tab, from its start.** Whoever follows its steps goes back and forth, and would lose
  their place.
- **Only a window of its own.** Browsers may block those, and phones have none.
- **A second page with its own Help in that window.** What was written, a recording and the guide's place would have to be sent
  to and fro, and there would be two of everything.
- **A window that stays over all others** (Chrome's picture in picture). Only Chrome has it, and it can't be put aside.
- **A second copy of the guide for the panel.** Two would share their links' names and the memory of the place. There is one,
  moved between the panel and its window.
- **Cutting the panel out of the picture.** What is behind it would be missing.

## Consequences

- A picture taken with the computer's or phone's own keys shows the panel: MyCato can't know of it. It has to be closed first.
- A dialog, such as Tune, is over the panel. For a picture of one, use the device's own keys and **Add an image…**
- With no Cato known, Help no longer takes the welcome message's place.
- The top row has one button more. For it to stay in one line on a phone, it shows the logo there without the name MyCato.
