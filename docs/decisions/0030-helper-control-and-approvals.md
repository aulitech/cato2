# 30. Helper sessions: one side in control, checks on every command

- **Status:** Accepted
- **Date:** 2026-12-11
- **Part:** MyCato
- **Source:** commits ba0e1e7 (PR #86), c16d2cd (PR #89); `web/helper.js`

## Context

Two people changing one Cato at once would undo each other's changes, and
the user must stay in charge of their own Cato.

## Decision

**Control**

- One side has control at a time. Either side can ask for it or give it.
  The user can take it back at once.
- Control has a turn number. Each command carries the turn it was sent in,
  and a command from an earlier turn is refused.
- Taking control back waits for a change under way: the helper's
  multi-device changes hold the user's page's turn at `hid peer` for at
  most 10 s, and both pages follow the Cato's choice.
- The side without control has read-only tabs.

**Checks in the user's page, on every command**

- Reads always run.
- The user's alone, never run for a helper: `bootloader`, `files` and
  `mic <gain>`. The helper's page leaves out Files, Mic and Roles.
- Asked of the user first (Allow or Refuse, a minute at most, checked again
  after the answer): restart, switching off or napping, forgetting devices
  or keys, factory reset, and a few technical commands.
- The rest only while the helper has control, in the current turn, and when
  the role the user gave the helper (Standard by default) lets them change
  a tab that sends the command.
- Helper commands wait while firmware installs. A firmware install is asked
  for by the helper and runs in the user's page, once allowed.
- Start steps 3 to 5 can be started from the helper's page, but run on the
  user's screen.
- Every change, approval and handover goes on the user's Activity list.

## Consequences

- Closed: interleaved commands (one queue), stale commands (turn numbers),
  take-back mid-change (the hold), two answers to an invitation (the first
  wins), approvals answered late (checked again), media offers crossing
  (perfect negotiation, [31](0031-helper-audio-video-and-screen.md)).
- Open: a command already sent cannot be recalled; a lone read may briefly
  show another device mid-change; a command typed in the USB console can
  still choose `hid peer`.
