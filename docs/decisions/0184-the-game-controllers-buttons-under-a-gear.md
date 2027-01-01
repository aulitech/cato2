# 184. The game controller's buttons fold away under a gear

- **Status:** Accepted; extends [152](0152-the-pointers-settings-under-a-gear.md)
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/index.html (`#pad-gear`, `#pad-folded`), web/controls.js (`foldUnder()`)

## Context

The Game controller tab always showed what presses each of the 16 buttons, which is set once. The Pointer and Tapper tabs have
what is seldom changed under a gear beside the button that turns them on. The user asked for the same here.

## Decision

- **A gear right of Enable game controller opens and shuts the list of buttons** and **Standard buttons**. It is shut to begin
  with, and then as it was left in this browser. There is no gear with firmware that has no such list.
- **Clicking a button in the picture still finds its row,** and opens the list if it is shut.
- **Dead zone, Full stick at and Center stay in view** while the game controller is on, as they are tried while playing.
- **The list opens right below the gear** ([decision 185](0185-settings-open-right-below-their-gear.md)).
- **A role that only reads the tab can open it.**

## Alternatives considered

- **Everything but the on button under the gear:** Center is used during a game.

## Consequences

- A change to a button is one press further away.
