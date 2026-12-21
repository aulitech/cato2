# 57. A Cato running firmware newer than the latest release is not offered the release

- **Status:** Accepted
- **Date:** 2026-12-21
- **Part:** MyCato
- **Source:** web app 0.24.14

## Context

Upgrade (General tab) compared only the hash of the build the Cato runs with
the latest release's: any other build counted as older. A Cato with preview
firmware 0.19.2 was offered release 0.19.0 as "A newer firmware is
available", with the General tab's dot.

## Decision

- When no build is chosen in Other versions, and the Cato's firmware version
  (from its image list, else its `version` command) is later than the latest
  release's, Upgrade says "The Cato runs firmware 0.19.2, newer than the
  latest release (0.19.0). To install another, choose it in Other versions."
  The badge reads "Newer than release": no dot on the General tab.
- Upgrade over Bluetooth is hidden, and Upgrade over USB is off, for it, as
  installing the release would go back to older firmware, which settings
  aren't kept for (older firmware is ignored until 2.0.0).
- A build chosen in Other versions, older ones included, installs as before.

## Consequences

- Preview and development builds aren't pushed back to the release.
- The same version with a different hash (a local build of a release) is
  still offered the release, as before.
