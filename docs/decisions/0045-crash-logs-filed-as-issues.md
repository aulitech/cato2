# 45. Crash logs are filed as GitHub issues by MyCato

- **Status:** Accepted
- **Date:** 2026-12-20
- **Part:** MyCato, site
- **Source:** web app 0.24.2

## Context

A Cato keeps its latest crash, and MyCato shows it in Developer mode, but
nobody saw one unless they opened the General tab and reported it by hand.
Cato_A67E's watchdog crash from firmware 0.17.3 sat there unread until
someone asked for it.

## Decision

- In Developer mode, whenever MyCato reads a crash log that isn't empty, it
  sends the log to `/api/crash-report` by itself, as long as the user is
  signed in. If they aren't signed in, the crash log says that signing in
  files it.
- The site files one issue for each distinct crash in `aulitech/cato2`,
  labelled `crash` and `bug`. Its signature is a hash of the log without the
  uptime, so the same fault in the same firmware finds its existing issue.
  Each further time it's seen is a comment, including on a closed issue.
- Each crash has an id (a hash of the Cato's name and its log). The server
  counts an id once, and the browser sends it once and only one at a time.
- The issue holds only the log, the firmware (at the crash and now), the
  build and the MyCato version: no name, address or login. The repository is
  public.

## Consequences

- Crashes reach the team without anyone filing them.
- A crash is filed only from a browser signed in with Developer mode on, so
  crashes on other users' Catos still need a report.
- GitHub's search takes a moment to index a new issue. The same new crash
  sent from two places within that moment can make two issues, which can be
  closed as duplicates.
- Issues carry the steps for decoding the code addresses with the build's
  `elf` artifact. Decoding them automatically is left for later.
