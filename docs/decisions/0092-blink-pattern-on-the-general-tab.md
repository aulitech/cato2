# 92. The blink pattern on the General tab, what the light means behind its (i)

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web/index.html, web/infotips.js, web/controls.js (web 0.31.2)
- **Changes:** [10](0010-roles-shape-the-page.md), [35](0035-upgrade-and-names-on-the-general-tab.md)

## Context

The LED tab held two things: the blink pattern, set once in a while, and
What the light means. The pattern identifies a Cato as its name does, and
the two show side by side in the Catos' tabs. The user asked for the pattern
under the name on General, with the light's meanings behind an (i).

## Decision

- The pattern shows in the Cato's name box, right after the name, as in the
  Catos' tabs.
- **Blink pattern** is a line on General, under Cato's name: the colour
  buttons, and a delete icon right of white.
  The letters the Cato's command uses (such as `rgc`) are not shown.
- Each press is saved at once, with no Apply, as the names save themselves.
  Only what went wrong is said: the Cato's light shows a pattern saved.
  One save runs at a time, then the newest pattern. Each is tied to the link
  it was made on, so it never reaches another Cato chosen meanwhile. An empty
  pattern is not sent: the Cato takes 1 to 6 colours.
- An (i) on that line shows and hides the pattern's explanation and What the
  light means. It works with no Cato connected, and on a read-only tab.
- The LED tab is gone. A browser that remembers it shows General.
- Roles: the pattern follows General's level, and a custom role's old LED
  level is dropped. Standard and Limited, which had no LED tab, can now
  change the pattern; so can a helper whose role can change General.
- infotips.js takes an explanation of more than one paragraph, marked in the
  page with `data-info`, beside the notes it finds by itself (decision 77).

## Consequences

- One tab fewer.
- The colour buttons do not move under the pointer as colours are added: the
  pattern is on the line above. It moves along as the name is typed.
- The patterns on the way to the one wanted are saved too, a small write to
  the Cato's flash each.
- A pattern can no longer be typed; the console's `blink pattern` still can.
