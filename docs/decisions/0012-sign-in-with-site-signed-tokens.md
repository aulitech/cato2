# 12. Sign-in with GitHub or Google, and tokens the site signs

- **Status:** Accepted
- **Date:** 2026-12-01
- **Part:** MyCato, Netlify Functions
- **Source:** commits 19e09e2, 428af05

## Context

Problem reports, and later helper sessions, need to know who someone is by
a verified email address. We did not want a user database or passwords.

## Decision

- Sign in with GitHub or Google. The server gives back a token it signs
  itself (`SESSION_SECRET`), holding the user's name and verified email
  addresses. Nothing is stored on the server.
- A token is good for 30 days. The page swaps one more than a day old for a
  new one (`/api/auth-refresh`), so sign-in lasts until the user signs out.
  Only a refusal signs the user out, not an unreachable server.
- Changing `SESSION_SECRET`, or setting `ACCOUNT_NOT_BEFORE`, signs
  everyone out.
- Browser tabs share sign-ins, renewals and sign-outs through storage.

## Consequences

- No account records to keep or protect, but no way to sign out one person
  alone either.
- Google's consent screen requires the privacy policy, linked from the home
  page.
