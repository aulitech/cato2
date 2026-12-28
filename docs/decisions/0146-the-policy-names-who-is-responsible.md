# 146. The privacy policy names who is responsible, and MyCato asks again

- **Status:** Accepted; adds to [131](0131-mycato-is-off-until-its-privacy-box-is-ticked.md)
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.37.1: web/privacy.html, web/firstscreen.js (`POLICY` 2), web/index.html (Developer mode's text)

## Context

The policy that people agree to said what MyCato uses, but not who answers for it by its registered name and address, what
allows each use, or what protects data that leaves Europe. [Article 13 of the GDPR](https://gdpr-info.eu/art-13-gdpr/) asks
for all of these. Nor did it say that MyCato files crash logs as public GitHub issues by itself, with Developer mode on and
someone signed in.

## Decision

- The policy names Autonomous Living Technologies, Inc. and its postal address. It gives a ground for each use, says where
  data goes and what protects it there, asks for a parent's agreement under 16, and lists people's rights.
- It tells of the crash logs, and so does Developer mode's own text in Settings, where the choice is made.
- What it says of other companies' safeguards is what they state themselves, with a link to each statement.
- `POLICY` goes from 1 to 2, so everyone is asked once more. Agreement is to somebody: those who agreed before were not told
  who, by its registered name.

## Alternatives considered

- **Not asking again,** as MyCato collects nothing new. One press for each browser is a small price for an agreement that
  names who it is with.
- **A question before each crash log is filed.** Developer mode is a choice already, and now says what comes with it.

## Consequences

- Everyone finds the privacy box once more, in each browser. Their Catos and settings are kept.
- When a company that MyCato uses is changed or added, the policy's part **Where in the world it goes** changes too.
