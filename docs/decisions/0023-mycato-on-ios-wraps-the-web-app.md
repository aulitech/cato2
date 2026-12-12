# 23. MyCato on iOS wraps the web app

- **Status:** Accepted
- **Date:** 2026-12-07
- **Part:** MyCato (mobile/)
- **Source:** commits 0de96d3 (PR #53), 1638751, 49e51ef

## Context

Safari on iPhone and iPad has no Web Bluetooth, and many Cato users have an
iPad.

## Decision

- Capacitor packages `web/` as an iOS app; there is one MyCato code base.
- Its own Bluetooth plugin (`CatoBle.swift`) paces writes without a reply,
  which iOS drops when sent without room. `web/native.js` gives the page Web
  Bluetooth on top of it, and does nothing in a browser.
- Sign-in opens in Apple's sign-in sheet. The server lets the app's origin
  (`capacitor://localhost`) call `/api`.
- The app is signed with AULI's Apple team, and its version follows
  MyCato's.

## Consequences

- Features that need browser APIs iOS lacks are missing there, such as
  screen sharing in helper sessions.
