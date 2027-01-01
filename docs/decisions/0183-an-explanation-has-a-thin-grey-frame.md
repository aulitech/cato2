# 183. An explanation has a thin grey frame

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/infotips.js (`frames`), web/index.html (`.info-text`, `.profile-edit`)

## Context

What an (i) shows had a thick green bar at its left. Green is also how MyCato shows what is selected or on, and the name and
devices of a profile had the same bar. The user asked for no bar there, and just a very thin grey border for every explanation.

## Decision

- **Every explanation behind an (i) has a frame of one pixel in the grey of other borders,** on all four sides, and no bar: on
  the tabs, in Settings, in questions and windows.
- **Explanations that one (i) shows at one place are in one frame,** not one for each paragraph.
- **A selected profile's name and devices have no bar or frame.** Its line in the list has the only green outline
  ([decision 180](0180-the-profile-in-use-is-selected-on-its-tab.md)).

## Alternatives considered

- **A thin grey bar at the left only:** asks for less room, but does not show where the explanation ends.

## Consequences

- Boxes that are no explanation, such as the Help tab's steps and warnings, keep their coloured edge.
