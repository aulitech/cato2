# 134. The browser's Back goes through what was shown

- **Status:** Accepted; adds to [129](0129-a-welcome-message-with-no-cato-known.md)
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.7: web/back.js, with what it needs in web/layout.js, app.js, guide.js, archivefind.js and firstscreen.js

## Context

MyCato is one page with one address, so the browser's Back button left it, wherever one was: with Settings open, or in the
middle of the user guide. The user asked for Back to work. For a head mouse it is a good button, as it is always at the
same place. A mouse's own Back button and a phone's back gesture do the same.

## Decision

- **Back shows what was shown before:** the Cato, its tab, a page or a question over it, the section of the user guide, or
  the list that one Cato's backups were opened from (Find a Cato). Forward goes on again. From the first place, Back
  leaves MyCato, as it leaves any site.
- **Only what someone does is a step.** What happens by itself, such as a Cato that drops out and comes back, changes the
  place they are at. Tabs passed quickly with the arrow keys are one step.
- **Back closes a page or a question as Escape does.** A question is answered with **Cancel**. An upgrade under way does
  not close, and Back then changes nothing.
- **A question that came up by itself is closed alone.** One that came up less than 0.7 seconds before is left open: it
  cannot have been seen yet.
- **Closed with its own button, a page leaves nothing to press twice.** Back passes over it.
- **What can't be shown any more is passed over:** a tab that the role in use hides, or a Cato that is not connected. Back
  never makes MyCato look for a Cato, and neither Back nor Forward asks a question again.
- **What is being typed is kept,** as when another tab is pressed, and goes to the Cato it was typed for.
- **The address stays as it is.** The browser keeps the places with its tab: names of tabs and pages, and its own number
  for the Cato. They are gone when the tab is closed.

## Alternatives considered

- **An address for each tab.** It could be kept as a bookmark or sent to someone. But what a tab shows depends on the
  Cato, which an address can't bring along.
- **Going back by script when a page is closed with its own button,** so that no empty step is left. The browser does that
  a moment later, and would undo a press made in that moment.
- **The browser's newer Navigation API.** It can refuse Back during an upgrade, but only if something was pressed on the
  page first. The way chosen here would be needed all the same.

## Consequences

- A step can't be taken out of the browser's history. A closed page leaves an empty one, which the next place takes over.
  Pressing and holding the browser's Back button shows them, all named MyCato.
- A new dialog is a place without anything being done for it. Something new that opens further in on a tab has to say so:
  `nowAt()` and `backTo()` in back.js.
- With no Cato known, Back brings the welcome message ([129](0129-a-welcome-message-with-no-cato-known.md)) back after a
  tab was opened from the menu.
- The iPhone app has no Back button. Nothing changes there.
