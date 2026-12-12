# 28. Helper sessions: browser to browser, through the user's page

- **Status:** Accepted
- **Date:** 2026-12-11
- **Part:** MyCato, Netlify Functions
- **Source:** commit ba0e1e7 (PR #86); README "Helper sessions"

## Context

The person assisting with a Cato (named on the Start tab) is often not in
the room. They need to see what the user's MyCato sees and change settings,
without the Cato's Admin Link key ever leaving the user's browser.

## Decision

- The helper uses the Cato through the user's MyCato page: the two pages
  talk directly over a WebRTC data channel, encrypted end to end. The Cato
  stays connected to the user's page only.
- The server only introduces the two pages: `/api/helper` keeps each
  invitation in Netlify Blobs until it is used, cancelled, declined or
  ends. An invitation works once, for 10 minutes; its secret is stored only
  as a hash. The first answer wins (a conditional write).
- The helper must sign in ([12](0012-sign-in-with-site-signed-tokens.md)),
  so the user sees a verified name and email, and presses Allow or Decline.
- The helper's page gets a stand-in for the user's link. Each command runs
  in the user's page's own queue, after the checks in
  [30](0030-helper-control-and-approvals.md).
- Orientation, battery, change notices and console output are forwarded to
  the helper. The orientation stream has holders, so neither side stops
  the other's.

## Alternatives considered

- **A second MyCato on the Cato:** the helper would need a key, so the Cato
  in hand, and would take over the user's session
  ([16](0016-one-mycato-at-a-time.md)).
- **Screen-sharing software:** needs installing, and gives control of the
  whole computer rather than the Cato alone.

## Consequences

- No session data passes through our server; the privacy page says what
  does.
- Some networks block direct connections, hence the relay
  ([29](0029-cloudflare-turn-relay.md)).
