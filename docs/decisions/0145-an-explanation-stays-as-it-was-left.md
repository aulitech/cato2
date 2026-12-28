# 145. An explanation stays as it was left

- **Status:** Accepted; changes [77](0077-long-explanations-behind-info.md)
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.8: web/infotips.js (`OPEN`, `STORE_KEY`), web/index.html, web/controls.js

## Context

Every explanation behind an (i) was hidden again each time the page loaded. The Pointer tab had no (i): a fold, **How the
pointer and its buttons work**, held four long paragraphs. The user asked for a short (i) there instead of the fold, for the
explanations of Pointer, Tapper, Gestures and Movement to be open from the start, and for a change to last through a reload.

## Decision

- **Open to begin with:** the whole tab's explanation on Pointer, Tapper, Gestures and Movement, whose controls say least by
  themselves. All others start hidden, as before.
- **Each (i) in the page stays as it was left,** in this browser (`cato-info`). A question's own (i), such as the one beside the
  colour question, starts hidden each time.
- **Pointer's (i) says in four sentences** what the tab does, and where the rest is. All that the fold said is in the user guide.

## Alternatives considered

- **Remembering only those four.** An (i) that forgets, next to one that does not, would seem broken.

## Consequences

- The four tabs start with a few lines of text above their controls, until their (i) is pressed once.
- If an explanation's heading is renamed, it is forgotten whether that one was open.
