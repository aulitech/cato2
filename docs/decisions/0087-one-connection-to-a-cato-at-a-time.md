# 87. MyCato connects to one Cato at a time

- **Status:** Accepted; uploads take the same turn since [90](0090-links-not-let-go-mid-lookup.md)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web/links.js, web/app.js (web 0.29.5)

## Context

At page load MyCato connected to the Cato shown and to the Catos behind at
the same time. The computer catches each Cato's advertisement in the gaps
between its other links, and connections made together share those gaps:
the shown Cato's reconnect, made beside two others, took 21.9 s, against 7
to 11 s alone. With the Mac busy with other links, one connection took 7.5 s
in the middle, against 3.8 s with it quiet (decision 86).

## Decision

- Every connection to a Cato, the one shown and those behind, waits for its
  turn for the radio connection: from asking the browser to connect until
  the Admin Link's channel is found. Listening for Catos stays all at once
  (decision 85); the hello, setting up a key and the session do not hold up
  the next.
- A connection given up while waiting (a Cato's tab pressed meanwhile) ends
  without connecting. Pressing a tab still gives up the looks under way at
  once, so its Cato is next.
- The connection log says how long a connection waited, when it did.

## Consequences

- Connections no longer slow each other down; with several Catos coming
  back together, each waits for the one before (about 1 to 4 s each).
- A connection that hangs holds the others up until its time-out, unless a
  tab is pressed.
