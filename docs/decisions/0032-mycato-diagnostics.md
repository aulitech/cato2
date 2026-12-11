# 32. MyCato's diagnostics join by themselves, and only read

- **Status:** Accepted
- **Date:** 2026-12-11
- **Part:** MyCato, Netlify Functions, tools
- **Source:** branch helper-diagnostics; extends [28](0028-helper-sessions.md)
  and [30](0030-helper-control-and-approvals.md)

## Context

We wanted to diagnose a Cato connected over Bluetooth, at home or anywhere,
without its user making an invitation, copying a link or clicking Allow.
A helper session needs all three, and its helper sees only what the tabs
show, not MyCato's log.

## Decision

- A setting, **Let MyCato's diagnostics in**, shown only in Developer mode
  and off by default. While it is on and a Cato is connected, the user's page
  keeps a diagnostics invitation out (30 minutes, made again before it ends)
  and asks the site about it every 20 s.
- Only the accounts named in `HELPER_DIAGNOSTICS_ACCOUNTS` can list those
  invitations or answer them, enforced by the server. The server marks their
  answer, and the user's page lets it in without asking.
- The user keeps control, so the session only reads (helper.js's checks are
  unchanged). A diagnostics session may also ask for what a problem report
  holds; large answers go in pieces.
- The other end is `tools/diagnose`: a MyCato in Chrome, driven by
  puppeteer-core and signed in once by hand, that lists, joins, reads,
  writes a JSON file and leaves.

## Alternatives considered

- **A local link on the same computer** (a program on 127.0.0.1): no
  server and no sign-in, but only for a Cato on the developer's own
  computer. Possible later, for this computer only.
- **Signing a diagnostics token with the site's secret:** would put the
  sign-in secret on a developer's computer.
- **Auto-allowing any helper in Developer mode:** anyone with a code would
  be let in.

## Consequences

- The user's page makes about 3 function calls a minute while the setting
  is on and a Cato is connected, so Developer mode pages cost a little on
  Netlify even when nobody looks.
- Joining takes up to 20 s, the poll interval.
- Diagnostics accounts see the names of the Catos and users waiting.
  The privacy page says so.
- Open: a diagnostics account that is compromised can read every Cato
  waiting, but change none of them without its user giving control.
