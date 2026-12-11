# 13. Problem reports: public issues, private files and email

- **Status:** Accepted
- **Date:** 2026-12-01
- **Part:** MyCato, Netlify Functions
- **Source:** commits 19e09e2, eed050e, b8976ed, 7615f5c, e234c90, a8d4490

## Context

Cato users may find typing hard. Reports should be easy to make by voice,
complete enough to act on, and must not publish anyone's email address.

## Decision

- The Help tab takes a spoken or typed description. Claude drafts the
  issue, asks what is missing, and checks it against the user guide and
  recent issues, offering to add to an existing one.
- The issue goes to the public `aulitech/cato2`. Its files (recording,
  configuration, log, screenshots) and the reporter's email go to the
  private `aulitech/cato2-reports`. The email is never in the issue, and is
  kept only if that repository is private.
- The email is not encrypted. An earlier design that encrypted it was
  dropped as more complex than the risk needed.
- Claude is called with the site's key, or through Netlify's AI Gateway
  where that holds the key. The draft tool is offered with
  `tool_choice: auto`, as the model refuses a forced choice.
- Two tokens with the least rights each: `GITHUB_ISSUES_TOKEN` (Issues on
  cato2) and `GITHUB_REPORT_TOKEN` (Contents on cato2-reports).

## Consequences

- Anyone can read the issues; only the team can reach the files and
  emails.
- The user guide (`web/guide.md`) serves the page and Claude both.
