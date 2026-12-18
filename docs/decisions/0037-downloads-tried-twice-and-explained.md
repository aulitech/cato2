# 37. Downloads for upgrades are tried twice, and a failure is explained

- **Status:** Accepted
- **Date:** 2026-12-17
- **Part:** MyCato
- **Source:** web app 0.23.2

## Context

Reverting Cato_CB2E to the legacy firmware failed in a user's MyCato with
"Could not revert (Failed to fetch)", while the same download worked from
other browsers. "Failed to fetch" is all a browser tells a page when a
request gets no answer at all, whatever the reason: no connection, an
extension or firewall blocking it, the service worker failing. Nothing was
kept to tell which.

## Decision

- Files MyCato downloads to install (the firmware catalog's files and
  `recovery.uf2`) go through one function, `download()` in app.js.
- A request with no answer is tried once more after 1.5 s, past the service
  worker (a `direct` query, which sw.js leaves alone) and the browser's
  cache.
- Each failure is written in full in Upgrade's log (the address, the
  browser's error, how long it took, online or not, through the service
  worker or not) and in the page's log. The latest is also kept in this
  browser (`cato-download-trouble`), so a report or MyCato's diagnostics
  have it after a reload.
- If both tries fail, the message says what to check: the connection, and
  anything that blocks downloads.

## Consequences

- A download that failed once for a moment no longer stops an upgrade.
- The next failure can be told apart: a few milliseconds and online points
  to something on the computer refusing it, a long wait to the network.
- A failed download takes 1.5 s longer to report.
