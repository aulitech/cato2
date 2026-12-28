# 143. Only the two newest releases are offered

- **Status:** Accepted; changes [11](0011-build-variants-and-the-release-catalog.md)
- **Date:** 2026-12-28
- **Part:** MyCato, Tools
- **Source:** web app 0.36.8: web/history.js; .github/workflows/catalog.yml; tools/catalog_mirror.py

## Context

Select different version listed every release since 0.7.0, more than twenty, under Previous releases. The eight newest could be
chosen; the others were listed for nothing. Older firmware lacks later fixes, and may misread settings that a newer one saved
([21](0021-no-downgrade-compatibility-until-2.md)). The user asked that every build beyond the two most recent always be
obsolete.

## Decision

- **The two newest stable releases are offered,** the latest and the one before it, to go back to. Each new release makes the
  third one obsolete by itself.
- **An obsolete release is not listed in MyCato,** and its files leave the `firmware` branch, from which MyCato installs.
- **Both are listed directly.** The fold Previous releases is gone.
- **The preview build and a local build are not counted.** There is only ever one of each, for testing.
- **On GitHub nothing is deleted.** Obsolete releases stay on its page of releases, with their notes and files.
- **A Cato that runs an obsolete version works as before,** and is offered the latest one.

## Alternatives considered

- **Deleting obsolete releases on GitHub.** It can't be undone, and takes away the notes and the files needed to look into a
  fault in an older version.
- **Listing them, marked obsolete.** A long list of things that can't be chosen, to be passed over with the pointer each time.

## Consequences

- Going back further than one release takes the file from GitHub and a flash over USB.
- The number stands in two places, the workflow and web/history.js, each naming the other.
- The files leave the branch as soon as the workflow with the new number first runs, from preview too. Until the main site has
  this version of MyCato, it still lists the older releases there, without Choose.
