# 181. A tab's explanation stands in its centre

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/infotips.js (`.tab-info`), web/index.html (its style)

## Context

The (i) in a tab's top right corner shows what explains the whole tab, right below it. The text stood at the tab's left edge, while
what the tab holds stands in its centre. On a wide screen the text was far from both the (i) and the rest. The user asked to always
centre its container, with its words from the left.

## Decision

- **The explanation stands in the centre of the tab,** in every tab and at every size, whatever columns the tab has below it.
- **Its words start at the left** of that block.
- **All its paragraphs are in one block,** at most 54 characters wide as before
  ([decision 183](0183-an-explanation-has-a-thin-grey-frame.md)).
- An (i) further down the page, beside a heading or a button, still opens its text right below that, at the left.

## Alternatives considered

- **Centred words:** each line would start somewhere else, which is harder to read.
- **Below the (i), at the right:** near the button, but away from what it explains.

## Consequences

- A new tab gets this without doing anything: infotips.js marks the text.
