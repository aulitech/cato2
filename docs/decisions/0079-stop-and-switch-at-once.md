# 79. Stopping and switching Catos happen at once, and reconnecting listens all the time

- **Status:** Accepted; the same for a Cato chosen in the browser's list, and for +: [117](0117-a-new-browser-waits-and-is-told-why.md); Forget is on a grey mark too: [128](0128-a-cato-that-does-not-answer.md)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web app 0.28.3
- **Changes:** [58](0058-several-catos.md)

## Context

The user found reconnecting slow and bad to use. Each look for a Cato that
had gone listened for it for up to 5 seconds, then MyCato waited 3 more
before listening again, so a Cato coming back could wait 3 seconds unheard.
Pressing the Bluetooth mark of a Cato being connected to asked "Stop
connecting, or forget?", and was ignored while a tab's connection was under
way. Pressing another Cato's tab was ignored while one was being connected
to, and otherwise waited for any look under way (up to 5 seconds of
listening, and a connection attempt) before starting.

## Decision

- Reconnecting listens for the Cato all the time where the browser can
  listen: a look that heard nothing for its 5 seconds is followed at once by
  the next, and the Cato is connected to as soon as it is heard. Only after a
  look that ended at once (the browser cannot listen, or the Cato refused)
  does MyCato wait 2 seconds, counted down in the top bar (decision 78).
- Pressing the Bluetooth mark of a Cato being connected to (its tab pressed,
  or reconnecting by itself) stops at once, without asking. Its listening
  ends, a connection being opened is closed, and it is not reconnected to
  until its tab is pressed. Forget stays on the mark of a connected Cato.
- Pressing another Cato's tab while one is being connected to gives that up
  at once and takes the one pressed: shown straight away if it is connected
  behind, else connected to as soon as the given-up looks have closed, which
  they do at once. The looks for the Catos behind are given up too.

## Consequences

- A Cato that comes back is connected to within about a second of being
  heard, rather than up to 3 seconds later.
- Two connections to one Cato are still never opened together: a new
  connection waits for the given-up ones to close, which now takes moments.
- While MyCato is reconnecting, the browser listens for the Cato without a
  break.
