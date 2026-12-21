# 51. Find on the web: app icons from the App Store search, through MyCato's server

- **Status:** Accepted; top 3 and their place changed by [53](0053-tv-web-logos-five-at-a-time.md); TV shows added by [55](0055-tv-web-logos-tv-shows.md)
- **Date:** 2026-12-21
- **Part:** MyCato, site
- **Source:** web app 0.24.8

## Context

The app button editor offers only the logos MyCato has
([50](0050-tv-logo-choice-and-duplicate.md)), so Plex, Tubi, Pluto TV,
Crunchyroll and every other app showed their names as text. The user asked
for the top 3 logo choices from the web. Ways to look a logo up by name:
logo services (Brandfetch, logo.dev) need an API key and an account; site
icons (favicons) need the app's web address and are often tiny; Wikidata has
logos for some brands, as SVG of mixed licences; Apple's iTunes Search API
needs no key, finds apps by name, ranks them well, and every result has the
app's own icon, which is what a TV shows for it too.

## Decision

- The editor's Logo row has **Find on the web**. It sends the name, and the
  browser's country (from its language, such as en-GB; US otherwise), to
  `/api/logo-search`.
- That server function asks the App Store search (iOS apps, up to 15),
  keeps those whose name or maker has a word of the name in it (those with
  every word first), and returns the top 3 icons as 128 px PNG data URLs,
  fetched by the server. Apple sees only the server. Nothing is kept there;
  the answer may be cached for a day.
- The icons come first among the choices. One chosen is saved with the button
  as its picture (image), which wins over a logo; choosing a logo or None
  drops it. A changed name drops it too, unless it was chosen by hand.
- The privacy policy says what is sent, and to whom.

## Consequences

- Any app in the App Store can have its own icon on its button, in about
  10 kB of the browser's storage.
- The icons belong to their apps' owners. They are fetched only when the user
  asks, shown only on the user's own button to say which app it opens, and
  never published or kept by MyCato's server.
- Apps not in the App Store of that country aren't found; the built-in logos
  and None still are there.
