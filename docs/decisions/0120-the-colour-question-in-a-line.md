# 120. The question for a Cato's colours says what to do in a line, and the rest is behind an (i)

- **Status:** Accepted; extends [77](0077-long-explanations-behind-info.md)
- **Date:** 2026-12-27
- **Part:** MyCato
- **Source:** web app 0.34.3: web/colours.js (`confirmSetup()`), web/dialog.js (`ask()`, `more`)

## Context

A browser new to a Cato is asked for the colours on its light. Two paragraphs stood above the colours to choose from:
two fifths of the box on a phone. With large text, the colours were out of sight below them. With the page zoomed, the
box opened at its foot, by **Cancel**, and what to do was out of sight above. Record 77's (i) is for explanations
fixed in the page, so questions had none.

## Decision

- The question says what to do in a line: choose the 4 colours, in order, then **Check**, or shake the Cato,
  within 3 minutes. How the light shows them, how to shake it, and why, are behind an (i) at the end of the question.
- What an answer costs is never behind the (i). Here, that is the key of another browser, when the Cato has no
  room for one more.
- A question with an (i) keeps its top edge in place as the (i) opens or a message comes, so that no button moves
  under the pointer.
- The first colour has the focus, not **Cancel**. As with a stray tap ([118](0118-a-stray-tap-ends-no-question-that-waits.md)), a key pressed by mistake must not end
  the setup: it enters a colour, and **Delete last** takes it back.

## Alternatives considered

- **The explanation below the colours.** They would then never move, but on a small screen it would open
  out of sight.

## Consequences

- On a screen of 360 by 600 pixels, all 7 colours and **Check** show without scrolling with the text at twice its size,
  or the page zoomed to 150%. **Cancel** is then a short scroll below (Android's back gesture cancels too). With the
  page zoomed to 200%, only the first colours show.
- Any other question can have an (i) in the same way. None has one yet.
