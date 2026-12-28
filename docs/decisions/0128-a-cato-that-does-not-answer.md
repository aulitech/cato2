# 128. A Cato that does not answer is chosen again from its own tab, and a grey mark offers Forget

- **Status:** Accepted; changes [58](0058-several-catos.md), [79](0079-stop-and-switch-at-once.md),
  [116](0116-a-cato-is-recognised-by-its-key.md) and [117](0117-a-new-browser-waits-and-is-told-why.md)
- **Date:** 2026-12-27
- **Part:** MyCato
- **Source:** web app 0.36.1: web/app.js (`sayUnheard()`, `wasReset()`, `catoLight()`), web/dialog.js (`ask()`)

## Context

The user could not connect a Cato that had been reset to factory defaults over USB. A reset gives it a new
Bluetooth address, and MyCato's tab still had the old one. Where the browser lists its devices for the page
([116](0116-a-cato-is-recognised-by-its-key.md)), as on the user's Mac, a tab never opens the browser's own
list. So the page listened for a Cato that could not answer. It said "Reconnecting…" for good, and nothing else.

The way out was **+**. MyCato did not say so, and it left a second tab with the same name. The old tab was hard to get
rid of: the Bluetooth mark offered Forget only on a connected Cato, and a grey one connected at once.

## Decision

- A Cato's tab is pressed, and the page listens for the Cato for 5 seconds, as before. If it hears nothing, it says
  under the tabs that the Cato isn't answering, and what to do: wake it, keep it close, or press its tab again.
  It goes on waiting for the Cato meanwhile.
- The tab pressed again opens the browser's list. It does so only after that was said: once another tab, **+** or the
  mark was pressed, the tab looks for the Cato first again.
- Closing the list goes back to waiting.
- A Cato chosen in that list keeps the tab pressed if it has the same name. If it has a tab of its own by now, because it was
  added with **+**, the two become one.
- After a reset a Cato has its first name again, Cato_ and 4 characters. It keeps the tab too, if its key was set up under
  that name. If that is not known, it does so only when the tab's Cato did not answer and the one chosen has no tab.
- A grey mark asks "Connect or forget?", as a blue one asks "Disconnect or forget?". Forget asks once more, as
  before. An amber mark still stops at once, without asking.
- A Cato that is not connected can be forgotten while another one is being connected to.
- One question is open at a time. One that comes up by itself, such as whether to take a Cato over, waits for the one that is open.
  It is not asked if its connection was given up meanwhile.

## Alternatives considered

- **Opening the browser's list at the first press.** Most Catos that don't answer are asleep or away. The list is
  empty then, and does not say what to do. Nor may a page open it by itself after 5 seconds of listening: Chrome allows it only right after a press.
- **Saying it without a press.** It is quite usual for a Cato to be switched off or in another room. The top bar
  says "Reconnecting…" then, and that is enough.
- **+ giving the Cato its old tab.** Two Catos can have the same name, and **+** is for adding one.
- **Knowing the Cato by its serial number.** MyCato would have to ask each Cato for it, and keep it, for a rare case.
- **Forget without a second question.** It is beside Connect. A slip would cost the key, and a new one
  needs the colours or a shake.

## Consequences

- After a reset made elsewhere, the Cato's tab, pressed twice, and a choice in the list are enough. There is no second tab.
- Connecting with a grey mark takes one press more than before. The tab itself still takes one.
- If another Cato of the same name is chosen, it gets the tab. The first one's key is kept: added with **+**, it
  connects without the colours.
- Most browsers can't listen for a Cato, and connecting may take them half a minute to fail. There, MyCato says that the Cato isn't
  answering after 10 seconds without a connection. One that connects later than that still does, and the message goes.
- The key of a Cato that was reset stays in the browser. It opens nothing any more.
