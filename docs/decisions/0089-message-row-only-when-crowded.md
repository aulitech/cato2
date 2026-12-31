# 89. The top bar's messages get a row of their own only when it is crowded

- **Status:** Accepted; added to by [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md): beside the middle first
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web/topmessages.js, web/index.html (web 0.30.2)
- **Changes:** [88](0088-top-bar-messages-centred.md)

## Context

In a window narrower than 1000 px, the top bar's messages always took a row
of their own, moving the page down, also when there was plenty of room for
them in the middle of the bar. How much room there is depends on more than
the window: which buttons show for this Cato, Developer mode, and the text.

## Decision

- MyCato measures it: the messages stay centred in the bar unless they
  would come within 12 px of the logo, the name, a button or the bar's edge.
  Only then do they get a centred row under the rest.
- It is measured again when the window, or what is in the bar, changes size,
  and when a message comes or goes.
- The countdown's changing text can put a message in the row, but not take
  it out again, so the bar doesn't jump up and down each second.

## Consequences

- One message fits in the bar down to about 420 px wide with few buttons,
  and about 800 px with all of them.
- The 40% limit on the messages' width is gone: measuring replaces it.
