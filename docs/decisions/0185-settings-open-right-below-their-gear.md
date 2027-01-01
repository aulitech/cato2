# 185. Settings open right below their gear

- **Status:** Accepted; changes [152](0152-the-pointers-settings-under-a-gear.md) and [172](0172-a-wide-tab-in-columns.md)
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/index.html (`#pointer-settings`, `#tap-settings`, `#pad-folded`)

## Context

In a wide tab, what the gear opens on the Pointer, Tapper and Game controller tabs was in a column of its own at the far right,
with the picture or the actions between the two. The room for it was kept while it was shut, and as much was left empty at the
left. The user asked what the empty column was for, and then for the settings to open under the gear.

## Decision

- **On these three tabs the settings open right below the gear's row, at every size.** What was there moves further down.
- **No column is kept empty.** The settings, and the picture or the actions beside them, are in the middle of the tab.
- **The gear, all above it, and what is beside it stay where they are** as the settings open and shut.
- **The Tapper tab's line with the last taps is there too,** below Longest wait and Hardness, which one tries by tapping. It was
  in the tab's heading. Being last, it moves nothing as it changes.

## Alternatives considered

- **The list at the left of the gear, or everything at the left edge:** offered, and not chosen.
- **A panel that floats over the page:** nothing would move, but it would hide what one tries a setting with.

## Consequences

- Center, and the game controller's Dead zone and Full stick at, are further down while the settings are open.
- With the gear shut, the Tapper tab does not show that a tap was noticed.
