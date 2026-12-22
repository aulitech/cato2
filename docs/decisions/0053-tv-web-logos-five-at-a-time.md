# 53. Logos found on the web in a group of their own, 5 at a time, none twice

- **Status:** Accepted; changed by [54](0054-tv-web-logos-media-only.md) (media apps only)
- **Date:** 2026-12-21
- **Part:** MyCato, site
- **Source:** web app 0.24.10

## Context

Find on the web ([51](0051-tv-logos-from-the-app-store.md)) put the top 3 App
Store icons first among MyCato's own logos, in one row of choices, with no
way to see more. The user asked for the logos found to be kept apart from
the ones MyCato has, 5 at a time, with an offer to find more, and nothing
shown twice.

## Decision

- The editor's Logo row has two groups: **MyCato's logos** (those the name
  suggests first, then the rest, then None), and under them **Found on the
  web** (the button's icon now, if it has one, then those found), with the
  find button under that.
- The button reads **Find on the web** for a new name, **Find 5 more** while
  there are more for the same name, and **No more found** (off) at the end.
  A new name starts again.
- `/api/logo-search` takes `from` and answers `{ results, next }`: up to 5,
  from a fixed order of up to 50 App Store results (every-word matches
  first), trying a few spare when an icon fails; `next` is null when there
  are no more. A word of the name must begin a word of the app's name or
  maker ("Plex" finds Plexamp, not "Complex"), or be in the name run
  together.
- No app or icon twice: the server skips repeated names and icons in a page,
  and the editor skips any name or icon it has already shown, including the
  button's icon now.

## Consequences

- As many choices as the App Store has, without a long wait for each.
- Later pages are looser matches (for "Pluto TV", other TV apps).
