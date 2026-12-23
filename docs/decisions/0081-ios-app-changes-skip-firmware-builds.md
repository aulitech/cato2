# 81. Changes to the iOS app don't build the firmware

- **Status:** Accepted
- **Date:** 2026-12-23
- **Part:** Build
- **Source:** firmware.yml (no version change)

## Context

The firmware workflow skipped pushes that change only the web app, its
server functions, tools, brand files and documents, but not the iOS app
(mobile/). Each web release raises the iOS app's version too, so web-only
releases (0.28.0, 0.29.0) built the firmware. On main, a build with an
unchanged version replaces the current release's files, so firmware 0.22.0
was rebuilt from a later commit: the same version as a different image.

## Decision

- mobile/** joins the paths the firmware workflow ignores. A push that
  changes only the iOS app, the web app or the other ignored paths builds
  and publishes no firmware.

## Consequences

- A web-only release leaves the firmware release's files as they are.
- A push that also changes a firmware file still builds, as before.
