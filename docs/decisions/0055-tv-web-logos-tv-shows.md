# 55. Find on the web finds TV shows' pictures too, from TVmaze

- **Status:** Accepted; films added by [56](0056-tv-web-logos-films.md)
- **Date:** 2026-12-21
- **Part:** MyCato, site
- **Source:** web app 0.24.12

## Context

Find on the web ([51](0051-tv-logos-from-the-app-store.md),
[53](0053-tv-web-logos-five-at-a-time.md),
[54](0054-tv-web-logos-media-only.md)) found App Store icons only. A TV app
button's steps can open a show (Home, Search, its name, Enter, OK), and the
user asked to look beyond the App Store and find shows' thumbnails.

## Decision

- `/api/logo-search` also asks TVmaze's show search
  (`api.tvmaze.com/search/shows`), with no key, and adds each show with a
  picture whose name has a word of the search: its name, network (or web
  channel) and first year, and its 210 px wide picture as a JPEG data URL,
  fetched by the server like the icons. Results carry `kind` ("app" or
  "show") and `year`.
- One list, in a fixed order so paging works: the name itself first ("Plex"
  for "Plex: Find Movies and TV Shows"), then every word, then some; in each,
  apps and shows in turn, the kind with the name itself first.
- An app is one per name; a show is one per name and network, as several
  share a name (The Office on NBC, BBC Two, …). The editor labels a show
  "name (year), on network" and keeps the same rule.
- TVmaze's data is CC BY-SA, credited by a link: the editor shows "Show
  pictures from TVmaze", linked, while any show's picture is among those
  found, and the guide and privacy page name it.
- If one search doesn't answer, the other's results still come, cached for
  5 minutes instead of a day; if neither does, 502.

## Alternatives

- TMDB: needs a key and its own attribution terms; TVmaze needs neither key
  nor sign-up.
- The iTunes Search API's TV seasons: one result per season and box set, not
  per show.

## Consequences

- A button that opens a show can show the show.
- A show's picture is a portrait poster, cropped to the button's square.
- Films aren't found.
