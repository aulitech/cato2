# 77. Long explanations are behind an (i)

- **Status:** Accepted; extended by [120](0120-the-colour-question-in-a-line.md); added to by [133](0133-a-tabs-content-is-a-centered-block.md); changed by
  [145](0145-an-explanation-stays-as-it-was-left.md)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web app 0.28.3

## Context

The user asked for long explanations to be hidden behind an (i) icon. Many
tabs opened with a paragraph or two of explanation before their controls.

## Decision

- A fixed explanation (a note in the page without an id) longer than 110
  characters is hidden when the page loads. An (i) button shows it in its
  place, and hides it again.
- The (i) goes at the end of the heading of the part it explains: the nearest
  heading before it, else its tab's or page's heading. In Settings it follows
  the setting's name. A heading with more than one explanation has one (i)
  for them all.
- Short notes, units and live messages (those with an id) stay in view.
  Explanations already in a disclosure (Pointer's "How it works") stay there.
- The (i) is 28 px across, for a head mouse, is coloured while open, and says
  what it is about to a screen reader ("About Tapper") with its open state.
  A read-only tab never disables it, as it only shows text.
- It is done once, by infotips.js, rather than by editing each note, so new
  long explanations are hidden the same way.

## Consequences

- An explanation starts hidden each time the page loads.
- An explanation added later by a script is not hidden; those are live
  messages, which should stay in view.
