# 11. Build variants, and a catalog of releases

- **Status:** Accepted (changed by [106](0106-only-the-standard-build-by-itself.md) and [143](0143-only-the-two-newest-releases-are-offered.md))
- **Date:** 2026-12-01
- **Part:** firmware, CI, MyCato
- **Source:** commits 1eefa7f, 5e55f09, c885fcd, 0cfefb5

## Context

Not every Cato needs the microphone or the TV remote, and leaving them out
saves flash and power. MyCato must find published firmware without a server
of its own.

## Decision

- The core, HID included, is always built. The microphone
  (`CONFIG_APP_MIC`) and TV remote (`CONFIG_APP_TV`) are optional.
  `variants/` lists the published builds (standard, remote, core), and
  `version` names the build a Cato runs.
- CI builds every variant from `main` as a GitHub release per version, and
  the Standard build from `preview` as a rolling prerelease. `catalog.json`
  describes them.
- A mirror workflow copies the releases' files onto the `firmware` branch,
  which pages can read when the GitHub API is out of reach.
- Pushes that change no firmware do not rebuild it, so a web-only merge
  cannot replace a firmware release's notes.

## Consequences

- MyCato's Upgrade tab and Other versions list read GitHub first, then the
  mirror.
- Developer mode, with MyCato served locally, can also install a local
  build from `build/`.
