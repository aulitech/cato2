# 5. Two version numbers, and work through the preview branch

- **Status:** Accepted
- **Date:** 2026-11-25, branch flow from 2026-12-05
- **Part:** process
- **Source:** commits 7e0820b, 9809837, 0007b35 (PR #17); CONTRIBUTING.md

## Context

The firmware and MyCato change at different rates. A report, a log or a
Cato's `version` must say exactly which code was running, and testers need
to tell preview builds apart.

## Decision

- Two versions: the firmware's in `VERSION`, MyCato's in `web/version.js`.
  Each moves only when its own files change. `netlify/` and `netlify.toml`
  count as MyCato, since they deploy with it. The iOS app's version follows
  MyCato's.
- Each commit raises the patch number of the part it changes; each release
  to `main` raises the minor number. Docs-only commits raise neither.
- New work goes on a branch off an up-to-date `preview` and reaches it by
  pull request. `preview` reaches `main` by pull request. Nobody commits to
  `main`.
- MyCato's version also names its service worker cache, so a new version is
  always fetched.

## Consequences

- Preview builds have their own numbers, and `main` moves in minor steps.
- Firmware CI runs only on pushes that change firmware
  ([11](0011-build-variants-and-the-release-catalog.md)).
