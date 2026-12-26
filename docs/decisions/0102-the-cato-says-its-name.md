# 102. A Cato's name is what the Cato says, not the browser

- **Status:** Accepted
- **Date:** 2026-12-25
- **Part:** MyCato
- **Source:** web/app.js, web/shell.js (web 0.32.1)

## Context

The Catos' tabs showed old names after a rename. A browser keeps the name a
Cato had when it first saw it, and MyCato wrote that name on the tab each time
it connected. The Cato shown was put right a moment later, when the General
tab read its name; the others were not. Since a rename makes MyCato reconnect
([100](0100-reconnect-after-a-rename.md)), each rename brought this about.

## Decision

- The browser's name for a Cato is used only until the Cato has said its own.
- Each Cato is asked its name once on each connection, also those not shown.
  One renamed from another computer reconnects, and so is asked again.
- Not while Upgrade all runs, which has the links to itself.

## Consequences

- Names kept wrong by earlier versions are put right at the next connection.
- The tab of a Cato that is not connected shows the name it last said.
- With firmware before 0.23.2, which does not reconnect after a rename, a
  Cato renamed from elsewhere shows its old name until its next connection,
  or until its tab is chosen.
