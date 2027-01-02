# 192. Restarting the Cato is confirmed in red

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.5: web/controls.js (`#reboot`)

## Context

Red was kept for buttons that remove something ([decision 179](0179-what-removes-something-is-red.md)). **Restart** removes
nothing, and so its question had an ordinary button. But it stops the pointer for a moment, which may be all someone has to
work with. The user asked for it to be red.

## Decision

- **The button that confirms Restart is red,** and Cancel has the focus, as for what removes something.

## Consequences

- Enter no longer restarts the Cato from that question: it cancels.
- Renaming a Cato, which also disconnects it for a moment, keeps its ordinary button.
