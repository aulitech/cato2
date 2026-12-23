# 76. A Cato running the latest version is up to date, whichever build of it

- **Status:** Accepted
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web app 0.28.2

## Context

The General tab offered an upgrade to a Cato that already ran the latest
version, 0.22.0. MyCato counted a Cato up to date only when it ran the very
image published. The same source built again (the preview build of a release,
or a local build) is a different image, because the build records its commit,
so it looked out of date.

## Decision

- A Cato is up to date when it runs the published image, or the same version
  of the same build (standard, say) as the published one. Other versions
  already marks a release as the one on the Cato this way.
- Until MyCato has read which build the Cato runs, only the very image counts.
- A build chosen in Other versions still counts only as the very image, so
  choosing one can always install it.

## Consequences

- No upgrade is offered that would install the same version again. To install
  it anyway, choose it in Other versions.
