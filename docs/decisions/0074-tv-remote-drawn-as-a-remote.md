# 74. The TV tab's remote is drawn as a remote

- **Status:** Accepted, changed by [171](0171-the-tv-remote-on-its-side.md) (on its side where the window is low and wide) and [173](0173-no-name-on-the-controllers.md) (no name on it)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web app 0.27.1

## Context

The user asked for the TV remote to be skeuomorphic, without an infrared
window: the Cato talks to the TV over Bluetooth, not infrared.

## Decision

- The same buttons, in the same places, in a dark remote's body with "Cato"
  at its foot. Only the styling and three decorative labels changed, so the
  brands' button lists, holding, and shortcuts' steps work as before.
- The app buttons (the user's own, editable) sit in the remote too, under
  its keys, as the app keys of a real remote do: each its service's tile,
  raised like a key, with Edit below them. The remote's key styles and its
  holding (tv.js) apply to the TV keys only (`button[data-tv]`), so the app
  buttons and their editing tools behave as before.
- The keys look like rubber keys that press in. A key held on the TV shows
  pressed and blue.
- The directions are a ring of four keys round a raised OK. Volume and
  channel are rockers, + above − with VOL or CH between. The media keys are
  round, and Power is round and red.
- Keys stay at least 40 px, most 44 px, for a head mouse. Focus shows a ring.
  Each key keeps its spoken name; the decorative labels are hidden from
  screen readers.

## Consequences

- The remote looks the same in light and dark themes: it's a dark object on
  either page.
- At 320 px the body fills the width and the rows wrap rather than overflow.
