# 113. The release notes go by the workflow's list of what is not firmware

- **Status:** Accepted (the notes of the older releases were corrected too, later the same day)
- **Date:** 2026-12-26
- **Part:** CI
- **Source:** tools/release_notes.py (`firmware_paths()`)

## Context

Two lists said which files are not firmware: the workflow's `paths-ignore`, which decides
whether a push is built, and one in the script that writes the release notes. The iOS app
joined the first ([81](0081-ios-app-changes-skip-firmware-builds.md)) but not the second.
Each release of MyCato raises the app's version, so each was listed as a change to the
firmware: 5 of the 7 changes in the notes of 0.26.0.

## Decision

- The script reads the workflow's list. It adds only the files that are not firmware
  although a change to them builds it again: the workflows, and the packages the site's
  functions need.
- If it can't find the list, it stops, and nothing is published.

## Alternatives considered

- **Adding the iOS app to the second list.** The next folder could be forgotten the same way.

## Consequences

- The notes of 0.26.0 were written again with it. Those of older releases were not.
- Whoever changes how the workflow writes its list sees the build for preview fail,
  before one for main.
