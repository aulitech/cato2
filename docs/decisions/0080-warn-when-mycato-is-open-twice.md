# 80. The top bar says when MyCato is open twice in one browser

- **Status:** Accepted; its place changed by [88](0088-top-bar-messages-centred.md)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web app 0.28.3

## Context

Cato_F9A4 TV stopped reconnecting: MyCato connected to its Admin Link over
and over but never opened a session, and the Cato let each connection go.
The Mac itself could read the Admin Link at once. Closing the other MyCato
pages and quitting Chrome fixed it. Pages of one browser share its one
Bluetooth connection to a Cato, so two MyCato pages can stop each other
opening it, and nothing told the user there were two.

## Decision

- While MyCato is open in more than one tab or window of the same browser,
  each says so in the top bar, in the warning colour: "MyCato is open twice:
  close one" (or "open 3 times: close the others"). It goes as soon as only
  one is left. Screen readers hear it once, when it shows.
- Each page holds a Web Lock of its own while it is open, and counts the
  others' locks. The browser lets go of a page's lock when it closes,
  reloads or crashes, so no page has to keep saying it is still there, which
  a hidden tab could not do on time (its timers slow to once a minute). A
  page opening or closing tells the others on a BroadcastChannel so they
  count again at once; a page showing also counts every 3 seconds.
- Only pages of the same site are seen: cng.auli.tech and
  preview.cng.auli.tech open together are not counted as two.

## Consequences

- Browsers without Web Locks (none MyCato runs in) say nothing.
- The guide tells the user to quit the browser if a Cato still won't
  connect with only one MyCato open.
