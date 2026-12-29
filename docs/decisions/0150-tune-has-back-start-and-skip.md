# 150. Tune's steps have Back, Start and Skip

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.38.1: web/start.js (`renderNav()`, `renderFinish()`), web/index.html (`#start-nav`)
- **Changes:** [64](0064-calibrate-as-a-guided-setup.md) (a step's buttons)

## Context

Each step of Tune had a button of its own under its text, with a name of its own on the first, and Back and Next in another
row further down. Next came only once the step was done, so that nobody could go past one. The user asked for the buttons to be
Back, Start and Skip, and for the "Done" beside each step's heading to go.

## Decision

- **One row under every step: Back, Start, Skip,** in the same place from step to step, for those who point with their head.
- **Skip becomes Next once the step is done** (Finish, on the last), and is then the highlighted button. Start becomes Do it
  again, or Try again if it went wrong.
- **Stop takes the place of Skip while a check runs.** It is not where Start was just pressed.
- **A second press at once on Back or Skip does nothing,** as it was meant for what the button was before.
- **A step skipped is not done.** The last screen says which were skipped, and has a button to the first of them. The pointer
  still needs its step before its first use ([149](0149-tune-before-the-pointers-first-use.md)).
- **No "Done" beside the heading.** The bar above shows the steps done, and the result shows under the buttons.

## Consequences

- Someone who only wants to set the pointer again can go straight to that step.
- On a small phone the row is lower than a short text needs, as every step takes the height of the longest.
