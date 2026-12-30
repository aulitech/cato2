# 166. No input while the Cato is waited for, and Cancel

- **Status:** Accepted
- **Date:** 2026-12-30
- **Part:** MyCato
- **Source:** MyCato 0.39.6: web/waiting.js, web/shell.js (`cancel()`), web/app.js (`onGiveUp()`)

## Context

Most answers of a Cato come within a tenth of a second, but a weak link or several commands in a row take seconds. MyCato said
nothing then, and took more presses on something that was about to change. The user asked to always disable input while waiting
for a response, to show a short message that explains it, and to offer Cancel.

## Decision

- **The tab or window something was pressed on takes no input until the Cato has answered,** from the first moment. Other tabs
  can be opened.
- **After half a second a message says what is waited for, with Cancel.** Sooner, it would only flash. It floats right below what
  was pressed, so nothing on the page moves.
- **Cancel gives up at once.** What was not sent is not sent. What was sent may have been done, so the tabs read again what the
  Cato has. The late answer is still awaited behind the scenes, so that the next command doesn't take it for its own.
- **Input is stopped on its way in; nothing is disabled or inert.** The keyboard's place stays, and nothing flickers.
- **A press that began before the wait counts:** after typing in a field and pressing a button, both are done.
- **Left out:** the TV remote's buttons, which must notice being let go; the Pointer tab's mouse buttons, which show their own
  waiting and are called off by a second press; an app button's steps, which have Stop; and what is read by itself.

## Alternatives considered

- **Disabling the controls:** the focus is lost, and a tab greys and comes back at every press.
- **The message at the top of the tab or in the top bar:** can be out of sight, and is far from the pointer.
- **Showing it at once:** a flash at every press.
- **Undoing what was sent:** the Cato can't say whether it was done, and undoing may fail the same way.

## Consequences

- Typing in the tab during a wait is lost. Waits are short, and the tab is greyed once the message shows.
- The upgrade, file transfers, online backups, reports and the logo search take longer, and have their own Cancel:
  [167](0167-cancel-for-what-takes-long.md).
