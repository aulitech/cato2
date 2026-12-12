# 31. Helper sessions: audio, video and screen on the same connection

- **Status:** Accepted
- **Date:** 2026-12-11
- **Part:** MyCato
- **Source:** commit c16d2cd (PR #89)

## Context

Helping is easier when the two can talk, and the helper can see the Cato
being worn and the user's screen.

## Decision

- Microphone, camera and the user's screen join the session's own WebRTC
  connection. Either side turns each on or off; both can run at once.
- Changes are negotiated over the data channel by "perfect negotiation",
  with the helper's page as the polite side, so offers that cross do not
  break the session.
- Screen sharing is view-only: the helper sees the screen but does not
  control the computer.
- Nothing is recorded or kept.

## Consequences

- Goes through the relay like the rest, when the relay is needed.
- Open: a head mouse that uses the camera may keep the browser from
  sharing it; iOS has no screen sharing.
