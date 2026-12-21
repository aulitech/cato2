# 56. Find on the web finds films' posters too, from Apple's store for now

- **Status:** Accepted
- **Date:** 2026-12-21
- **Part:** MyCato, site
- **Source:** web app 0.24.13

## Context

Find on the web found media apps' icons and TV shows' pictures
([55](0055-tv-web-logos-tv-shows.md)). The user asked for films too.

- Apple's film search (`media=movie`) answers nothing for any name, but its
  search of all media answers films among audiobooks and episodes (kind
  `feature-movie`), with posters, no key needed. It lacks many big films:
  no Toy Story, Inside Out or Frozen, and "The Godfather" finds only
  lookalikes.
- TMDB has every film, but needs an account and key, its logo and notice
  in MyCato, and is free only for non-commercial use, which TMDB alone
  judges ("directly or indirectly" deriving revenue): a grey area for a free
  app from a company that sells Catos.
- TVmaze has no films; Wikipedia doesn't share film posters (they aren't
  free).

The user chose Apple's films now, and to ask TMDB whether MyCato is
non-commercial; if TMDB agrees, films move to TMDB.

## Decision

- `/api/logo-search` also searches all of Apple's store (100 results, in
  the browser's country, `explicit=No`) and keeps the films whose name has a
  word of the search: name, director and year, and a 210×315 poster as a
  JPEG data URL, fetched by the server.
- A film is one per name and year. Results carry `kind` "film"; the editor
  labels them "name (year), by director: the film's poster, from Apple".
- Order: the whole name first ("Dune": the films called Dune), then the name
  before a colon ("Dune: Part Two"), then every word, then some; in each,
  apps, shows and films in turn, the kind with the best match first.
- If any search doesn't answer, the others' results come, cached 5 minutes.

## Consequences

- A button that opens a film can show its poster.
- Films Apple doesn't sell aren't found until TMDB is used.
