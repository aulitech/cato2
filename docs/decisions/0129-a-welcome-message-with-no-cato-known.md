# 129. With no Cato known, a welcome message says how to connect the first one

- **Status:** Accepted; changes [117](0117-a-new-browser-waits-and-is-told-why.md); added to by
  [131](0131-mycato-is-off-until-its-privacy-box-is-ticked.md), with a box to tick first, and by
  [134](0134-the-browsers-back-goes-through-what-was-shown.md): the browser's Back brings the message back
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.2: web/index.html (`#welcome`), web/app.js (`showWelcome()`), web/layout.js (`setBare()`,
  `tabsAway()`), web/menu.js

## Context

The user asked for a welcome message when there are no Catos' tabs. A new browser showed an almost empty page: a **+**
without words, two dimmed tabs, and one small grey line, "Press + (Add a Cato) to scan for Cato devices, or select
General, then Upgrade, if your device isn't found."

The same line showed in two places where it was wrong. With Catos known and only away, the Cato's tab is what to press:
**+** is for adding one, and leaves a second tab for a Cato that was reset ([128](0128-a-cato-that-does-not-answer.md)).
A browser without Bluetooth has no **+**.

## Decision

- While MyCato knows no Cato, a welcome message shows. It says what MyCato is for and how to connect a Cato, in two steps:
  wake it, then press **Add a Cato** and choose it. A large **Add a Cato** button does what **+** does.
- It shows in the place of the page's tabs and of **+**, as the user asked: neither shows beside it.
- The tabs that work without a Cato (Help, Archive, and Roles in Developer mode) are in the menu meanwhile, after the user
  guide. Someone who can't connect needs Help most. General is not: only its Upgrade works then, and the message has that.
- Under the button is what helps if the Cato is not in the list: the user guide, opened at Connecting, and Upgrade, for an
  older Cato. Upgrade is offered only where the browser can write to a drive, and the role in use allows General with no
  Cato connected.
- The message gives way once a Cato connects, or a tab is opened: the tabs and **+** then show as always. When the last Cato
  is forgotten, or reset to factory defaults, the tab showing is shut, so that the message is seen. A tab opened after that
  stays open.
- What is said about connecting shows right under the message's button while the message shows, else under **+** as before.
  In a low window, the page scrolls until all of it is in sight.
- Without Bluetooth, the message only greets and offers the user guide. The box above it says which browsers work. A
  helper's page does not show it: the Cato there is someone else's.
- In a narrow window the console, which is empty then, is hidden while no Cato is known. It would cover the button.
- With Catos known and none connected, the grey line says to press a Cato's tab, or **+** to add another.
- **Add a Cato** and **+**, pressed while a Cato is still being let go of, wait for that and then open the browser's list.
  They were ignored before, and the message comes up just then.

## Alternatives considered

- **Beside the tabs and +, as it was first made.** **Add a Cato** was there twice, and the tabs had little to do.
- **A window that opens by itself.** One more thing to close with a head mouse, and it covers the page it speaks of.
- **In the place of the Catos' tabs, at the side.** That is 190 px wide: too narrow for the steps and a large button.
- **A button in the message for each tab that works without a Cato.** They would be the tabs again, under another name.
- **Saying that colours may have to be entered.** A new Cato lets the first browser in without. If they are needed, the
  question says how.

## Consequences

- With a tab opened from the menu and no Cato known, the message is gone until the page is loaded again. **+** is there then.
- A keyboard's place moves from the message's button to **+** when a Cato connects.
