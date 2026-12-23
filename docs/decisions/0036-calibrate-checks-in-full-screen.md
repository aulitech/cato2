# 36. Calibrate's checks run in full screen

- **Status:** Accepted, changed by [64](0064-calibrate-as-a-guided-setup.md): a step done stays, with Next
- **Date:** 2026-12-15
- **Part:** MyCato
- **Source:** web app 0.23.1

## Context

Calibrate steps 2 to 4 (fit, screen, pointer) put green circles to look at
over MyCato's window. The pointer step measures how far the head turns
between circles a known distance apart, so the further apart they are the
better. A small window, and the tabs, console and other windows around it,
also draw the eye.

## Decision

- Pressing a step 2 to 4 button puts the Calibrate tab alone in full screen
  (the tab is the full-screen element, so the top row, the tabs and the
  console are not shown), and of it only that step. The step waits for the
  window to take its new size (its resize, 600 ms at most) before it starts.
- A step done moves full screen on to the next step, shown ready to start;
  after step 4, MyCato leaves full screen. A step that fails or is stopped
  stays, to try again. **Leave full screen**, under the step, or **Esc**
  leaves at any time, and every step shows again.
- The circles move into the tab while it is in full screen, where they can
  show, and back out after.
- Browsers allow full screen only from a press. A step a helper starts runs
  in full screen only if the user's page is in it already; on an iPhone (no
  full screen for pages) the steps run in the window as it is.
- Step 1 (Quiet) does not go full screen: it shows nothing to look at.

## Consequences

- The circles are further apart on a laptop, so turns are measured more
  finely, and nothing else is in view.
- The window changes size when full screen starts and ends, not between
  steps. The pointer step reads each circle's place as it is looked at, so
  a size change part way (Esc) only makes that one measurement less exact,
  as before.
