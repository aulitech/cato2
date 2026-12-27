# 125. The console shows how much of each memory is free

- **Status:** Accepted
- **Date:** 2026-12-27
- **Part:** firmware, MyCato
- **Source:** src/free.c (firmware 0.27.1), web/index.html, web/console.html, web/app.js, web/layout.js (web app 0.35.2)

## Context

`files` said how much room there is for files. How full the other memories are was only in a build's report, and
for the settings nowhere.

## Decision

- One command, `free`, gives a line for each memory: the share that is free, then the amount.
- **ram**: what the firmware has not set aside for itself, less what it has asked for since. A stack counts as used in full.
- **files**: as the file system counts it.
- **settings**: the settings as they are now. Their earlier values stay in the flash until their room is needed, and
  don't count as used. One of the 12 pages is always kept free for that, and is not counted at all.
- **flash**: the firmware's part of the flash, less the firmware.
- The console has a button for it, on the page and in a window of its own. It runs the command where its answer shows.
- The command changes nothing, so MyCato's diagnostics may run it too. A helper's page has no console, and so no button.

## Alternatives considered

- **Bars on a tab.** More to look at than something that is needed now and then deserves.
- **The settings' room as the store counts it.** It compares every entry with every other, so it takes longer the
  more has been written.

## Consequences

- A button in the console's heading, for people who use the console. Others never see it.
- The shares of RAM and flash hardly change on a Cato. They change with its firmware.
