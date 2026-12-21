# 54. Logos found on the web from media apps only

- **Status:** Accepted
- **Date:** 2026-12-21
- **Part:** MyCato, site
- **Source:** web app 0.24.11

## Context

Find on the web ([51](0051-tv-logos-from-the-app-store.md),
[53](0053-tv-web-logos-five-at-a-time.md)) searched all App Store apps, so a
name could find business, utility or fitness apps that no TV opens ("Plex"
found Plex Mobile, a Business app; "Kayo" in Australia found a food tracker
before Kayo Sports). The user asked for the search to focus on media
properties.

## Decision

`/api/logo-search` keeps only apps whose main App Store genre is a media one:
Entertainment, Photo & Video, Music, Sports or News. The word match and
paging are unchanged.

## Consequences

- Every icon offered is a streaming, video, music, sport or news app's.
- An app filed under another main genre (a kids' app under Education, say)
  is no longer found; its name still shows as text, or a picture can be
  chosen.
