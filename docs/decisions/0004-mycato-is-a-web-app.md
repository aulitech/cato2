# 4. MyCato is a web app

- **Status:** Accepted
- **Date:** 2026-11-24
- **Part:** MyCato
- **Source:** commits cc4f442, 7e0820b

## Context

People set up their Cato from whatever computer or tablet they have, often
with help, and often without the rights to install software.

## Decision

- MyCato is a web page using Web Bluetooth, installable and usable offline
  (a service worker caches it). Its libraries (xterm.js) are bundled in
  `web/vendor`, with no build step.
- Netlify serves it from `web/` (site auli-ng): `main` at cng.auli.tech,
  `preview` at preview.cng.auli.tech.
- Work that needs secrets runs in Netlify Functions under `/api`.

## Consequences

- MyCato works only where the browser has Web Bluetooth: Chrome and Edge on
  desktop and Android. Safari on iOS has none, hence the iOS app
  ([23](0023-mycato-on-ios-wraps-the-web-app.md)).
- One code base serves the browser and the iOS app.
