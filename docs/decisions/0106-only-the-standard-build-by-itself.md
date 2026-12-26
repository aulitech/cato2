# 106. Only the Standard build by itself

- **Status:** Accepted
- **Date:** 2026-12-26
- **Part:** firmware, CI
- **Source:** .github/workflows/firmware.yml
- **Changes:** [11](0011-build-variants-and-the-release-catalog.md)

## Context

Every firmware release built three variants: standard, remote (no microphone)
and core (no microphone, no TV remote). That takes about twice as long as one,
and the other two were also built to check changes.

## Decision

- Only Standard is built, for `main` as for `preview`, and when checking a change.
- Remote and Core stay in the repository and are built when asked for: the
  workflow, run by hand, takes `variants=all`.

## Consequences

- Releases from now on have one build. Those already published keep theirs.
- A Cato running Remote or Core gets newer firmware by choosing Standard under
  Other versions, or from a build made on request.
- A change can break the other two unnoticed until one is built.
