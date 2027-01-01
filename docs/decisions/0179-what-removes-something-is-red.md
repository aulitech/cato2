# 179. A button that removes something is red

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/dialog.js (`danger`, `alternativeDanger`)

## Context

Most questions before a deletion had a red button. Some did not: taking a TV off the list, the default app buttons, and undoing
a restore. Where a question has two answers besides Cancel, the second one could not be red at all, such as "Turn off and delete
them". The user asked that every confirming button that results in a removal be red.

## Decision

- **A confirming button is red if something is removed by it:** deleted, forgotten, taken off a list, or changed in a way that
  loses what was there.
- **That goes for the second answer too.** "Forget" beside Disconnect is red, though MyCato asks once more after it.
- **Where the main answer is the red one, Cancel has the focus,** so Enter removes nothing.

## Alternatives considered

- **Red only for what cannot be brought back:** then one has to know which is which to read the colour.
- **Red for restoring a backup too:** it can be undone afterwards, and its question lists what changes.

## Consequences

- A new question that removes something needs `danger`, or `alternativeDanger` for its second answer.
