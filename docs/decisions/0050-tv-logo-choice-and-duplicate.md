# 50. App logos are chosen in the editor, suggested from the name; buttons can be duplicated

- **Status:** Accepted; extended by [51](0051-tv-logos-from-the-app-store.md)
- **Date:** 2026-12-21
- **Part:** MyCato
- **Source:** web app 0.24.7

## Context

An app button showed a logo only when its name was exactly a known service
([47](0047-tv-app-logos.md)), so "Netflix kids" showed text, and there was no
way to see or choose the logo while editing. Making a second button like an
existing one meant setting all its steps again.

## Decision

- An app button's editor has a **Logo** row: every logo, those the name
  suggests first, then **None** (the name as text). A name suggests a logo
  when it is the service's name, begins it or contains it, or when any of its
  words does ("Netflix kids" suggests Netflix).
- For a new app or a changed name, the best suggestion is chosen as the name
  is typed, until a logo (or None) is chosen by hand.
- The chosen logo is saved with the button (logo: its id, or "" for none).
  Buttons saved before this, and the default ones, have none saved and still
  go by their name.
- In edit mode a **Duplicate** icon sits beside Edit above the chosen button.
  The copy, named "<name> copy", goes just after it and becomes the chosen
  one. An app's copy keeps its logo.

## Consequences

- Any app button can have any logo, whatever its name.
- A saved logo no longer follows a rename made outside the editor; renames
  happen only in the editor, which suggests anew.
