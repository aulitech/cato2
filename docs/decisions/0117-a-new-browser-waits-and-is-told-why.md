# 117. A new browser waits for the other MyCato, and what is said of connecting shows under the tabs

- **Status:** Accepted; changes [16](0016-one-mycato-at-a-time.md), [58](0058-several-catos.md) and [79](0079-stop-and-switch-at-once.md); a Cato that does not answer: [128](0128-a-cato-that-does-not-answer.md); with no Cato known, what is said may show in the welcome message: [129](0129-a-welcome-message-with-no-cato-known.md)
- **Date:** 2026-12-26
- **Part:** MyCato
- **Source:** web app 0.34.2: web/links.js (`whenBusy()`), web/app.js (`sayCato()`, `chooseAgain()`, `waitForOther()`)

## Context

The user reported that MyCato on an Android phone would not connect, and gave no reason. Both of their Catos
were connected to MyCato on a Mac, and knew only that browser. Taking over needs a key
the Cato knows ([16](0016-one-mycato-at-a-time.md)), so a new browser is refused.

MyCato did say so, but in the log of the Upgrade window, which was closed. So were these, unseen:
Chrome not being allowed to use Bluetooth, Bluetooth being off, a connection that failed, and another MyCato taking the Cato over.

Chrome gives a page a list of the devices it may use only with a flag on
([116](0116-a-cato-is-recognised-by-its-key.md)). Without it, a page that was loaded again can't
find a Cato by itself. It said "Reconnecting…" all the same, and pressing the Cato's tab did nothing that could be seen.

## Decision

- What is said about connecting shows under the Catos' tabs and **+**, right below what was
  pressed. It says why, and what to do. It goes at the next press, or when that Cato connects.
  A report has it too.
- A new browser, when another MyCato has the Cato, says "First, disconnect g from MyCato on macOS, Google Chrome", and
  how to. It stays connected as the second one, which the Cato tells as soon as its turn has come,
  and then goes on by itself. The Cato lets a second one go after a minute, so it connects again,
  for up to 10 minutes.
- The question whether to take over also closes by itself if the other MyCato goes first.
- A Cato's tab opens the browser's list at once when the page can't find that Cato by itself. When the
  page opens, MyCato says to press the tab.
- While MyCato is reconnecting and another MyCato has the Cato, it says which one, and counts down to when it will
  really try again.
- A Cato chosen in the list shows "Connecting…" too. Its mark stops that, and another tab or **+**
  gives it up at once.

## Alternatives considered

- **Letting a new browser take over once the colours are entered.** This is as safe as setting up a key, and saves the
  walk to the other computer. It needs new firmware on every Cato, so it is left for later.
- **A window for each message.** One more press each time, with a head mouse.
- **The middle of the top bar.** It has room for a few words only, and is far from what was pressed.

## Consequences

- The row of tabs is the same whether or not something is said: the message comes last, and no tab moves, nor does **+**.
  In a narrow window, what is below it moves down.
- While a new browser waits, a third MyCato can't connect: the Cato takes two.
- The other MyCato does not show that someone is waiting.
