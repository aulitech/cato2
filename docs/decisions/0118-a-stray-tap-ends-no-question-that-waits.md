# 118. A stray tap ends no question that waits

- **Status:** Accepted
- **Date:** 2026-12-26
- **Part:** MyCato
- **Source:** web app 0.34.3: web/dialog.js (`ask()`)

## Context

A click beside a question's box, on the dimmed page, counted as **Cancel**. For a plain question that
is a habit people know, and costs one press to ask again.

Some questions wait for something, with work under way behind them: the colours of a key's setup, another
MyCato letting go of the Cato, a backup being made before a factory reset. A tap beside the box
ended that work without a word. In a key's setup the connection dropped and nothing was kept. On
Android the Cato then has to be chosen again in the browser's list, and shows new colours.

On a phone this is easily done. The colour buttons are 8 px apart, close to the box's edge, and the question
opens a second or two after the Cato was chosen, when another tap may already be on its way. A
Cato's log showed a phone start its setup five times in ten minutes without finishing, once for 1.6 seconds. The log can't
tell a stray tap from **Cancel**, so this may not have been the cause.

## Decision

- A question that waits for something is ended only by its buttons, by Escape (Android's back gesture is the
  same to a page), or by what it waits for. A click beside it does nothing.
- Any other question is still cancelled by a click beside it.

## Alternatives considered

- **No question closes by a click beside it.** One rule for all is simpler, but plain
  questions lose nothing by it, and closing them so is one large target instead of a small one.
- **Asking "Stop setting up?" after a stray tap.** One more question to answer, for something nobody meant.

## Consequences

- As with [94](0094-cancel-apart-in-dialogs.md), stopping takes a press that is meant.
- The iPhone app's own list of Catos is such a question too: it now closes by **Cancel** only.
- An accidental back gesture on Android still ends the setup.
