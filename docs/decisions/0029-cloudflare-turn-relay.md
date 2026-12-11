# 29. Cloudflare's TURN relay when browsers cannot connect directly

- **Status:** Accepted
- **Date:** 2026-12-11
- **Part:** MyCato, Netlify Functions
- **Source:** commit a180c00 (PR #88)

## Context

The first real test of a helper session failed: two browsers that cannot
reach each other (a network that blocks it, a setting that hides local
addresses) need a relay. We asked whether Netlify could relay on similar
terms.

## Decision

- Use Cloudflare Realtime's TURN service. `/api/helper`'s `ice` action gives
  a signed-in page relay credentials good for 6 hours, where the site has
  `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_KEY_API_TOKEN`. Without them,
  STUN only.
- When connecting still fails, each side's note says which ways were tried
  (this network, the internet, the relay), and the log has the details for
  a report.

## Alternatives considered

- **Netlify:** its functions answer short HTTP requests only, and Netlify
  Server takes no UDP, was in early access and is billed per hour.
- **Running our own TURN server:** a machine to keep up and secure.

## Consequences

- Cloudflare's free allowance (1,000 GB a month) covers expected use. Ask
  before any change that could cost more than $10.
- The relay passes on the session's encrypted data without being able to
  read it.
- Only signed-in pages get credentials, and they expire, so the relay is
  not open to anyone who finds the site.
