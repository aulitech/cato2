# 193. Search to Guide are above the arrows on the upright TV remote

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.5: web/index.html (`#tv-pad`)

## Context

On the upright remote, Search, Voice, Info and Guide were below the playing keys, just above the apps
([decision 171](0171-the-tv-remote-on-its-side.md)). The user asked for that row above the Up arrow.

## Decision

- **Upright, the row comes after Back, Home and Menu,** and the arrows after it. The playing keys are now the last row before
  the apps.
- **On its side the remote looks as before:** Search to Guide at the left below the arrows, the playing keys at the right.
- **The Tab key and screen readers go in the upright order** in both forms.

## Consequences

- Upright, everything from the arrows to the playing keys is one row lower than before. The apps stay where they were.
- On its side, the Tab key goes to Search before the arrows, though it is drawn below them.
