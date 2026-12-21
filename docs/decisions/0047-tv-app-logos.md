# 47. App buttons show the service's logo

- **Status:** Accepted; changed by [50](0050-tv-logo-choice-and-duplicate.md): a logo can be chosen apart from the name
- **Date:** 2026-12-21
- **Part:** MyCato
- **Source:** web app 0.24.4

## Context

The TV tab's app buttons ([46](0046-tv-app-buttons.md)) showed each app's
name as text. A small logo is quicker to find and press, the way a TV
remote's app buttons look. Logos are trademarks, and their artwork may be
under copyright. Simple Icons (https://simpleicons.org) publishes brand marks
as SVG under CC0, and drops a brand when its owner asks. It has marks for
YouTube, Netflix, Apple TV and Paramount+. It has none for Disney+, Hulu,
Prime Video or Peacock. Its HBO Max mark reads only "max".

## Decision

- An app button whose name is a known service shows a small tile in the
  service's colours: its Simple Icons mark for YouTube, Netflix, Apple TV and
  Paramount+, and its name in its colours for Disney+, HBO Max, Hulu, Prime
  Video and Peacock. No other artwork is drawn or copied.
- The match is on the button's name, ignoring case, spaces and "+", so a
  button renamed to another service shows that service, and one renamed to
  anything else shows its name as text.
- The button's accessible name and tooltip stay the app's name. While it runs,
  it shows "Stop <name>" as text.
- The marks are kept in web/applogos.js, so no request goes to another site.

## Consequences

- App buttons look like a remote's, and take less room.
- The marks are shown only to say which app a button opens. If a brand asks
  for its mark to be removed, its button goes back to its name.
