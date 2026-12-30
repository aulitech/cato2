# 167. Cancel for what takes long, until it would do harm

- **Status:** Accepted
- **Date:** 2026-12-30
- **Part:** MyCato
- **Source:** MyCato 0.39.6: web/stop.js, web/app.js (`upgrade()`, `cancelUsb()`), web/upgradeall.js, web/transfer.js, web/files.js,
  web/archive.js, web/archivefind.js, web/report.js, web/tvshortcuts.js, web/history.js

## Context

The short waits for an answer got Cancel in [166](0166-no-input-while-the-cato-is-waited-for.md). Upgrades, files, online backups,
reports and searches take seconds to minutes, and could only be ended by reloading the page. The user asked for Cancel there
too. Ending some of them at the wrong moment would leave a Cato without firmware, or half restored.

## Decision

- **Each has a Cancel beside its progress,** well apart from the button that started it. In the Upgrade window it is at the left
  end of the bottom row, for all three kinds of upgrade.
- **Each has a point after which it can't be stopped.** Cancel is off from there, or gone:

| What | Until |
|---|---|
| Upgrade over Bluetooth, one or all | the Cato is told to install what it received |
| Upgrade over USB | the first byte is written to its drive |
| Sending a file | the Cato checks it and puts it in place |
| Restoring a backup | the Cato puts it in place |
| A report | the report itself is asked for, after its files |

- **What was not begun is not begun, and nothing half done counts.** The Cato keeps its firmware and its files. A backup being
  turned on is off again. A reset that waits for its backup is not done.
- **What was sent to a server may have been done.** The page is read again, and says what is.
- **A press within 0.4 s of the start doesn't count:** it may be the second half of a double press.
- **MyCato says what is left to do or was left behind:** a Cato in update mode needs one press of its white button, and the files of
  a cancelled report that had arrived stay with the team.

## Alternatives considered

- **Cancel at any time, with a warning:** a Cato with half its firmware has to be rescued over USB.
- **Erasing what a Cato has received so far:** takes time and isn't needed. It is never started, and the next upgrade can go on
  from it.
- **Taking the files of a cancelled report out again:** they are in a repository with a history, so they would not be gone.
- **Leaving update mode by itself:** without Bluetooth, MyCato can't reach the Cato. Only its button can.

## Consequences

- In All connected Catos, one press stops every Cato that still can be; those past the point go on.
- A new long job needs its own point of no return: `stop.can(false)`.
