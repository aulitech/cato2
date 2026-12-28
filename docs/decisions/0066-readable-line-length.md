# 66. Readable line length, and no sideways scrolling, at any width

- **Status:** Accepted; added to by [133](0133-a-tabs-content-is-a-centered-block.md)
- **Date:** 2026-12-22
- **Part:** MyCato
- **Source:** web app 0.25.2

## Context

The user asked for content to respect the accessibility guidelines for width
on all screens. On wide windows the explanations on the tabs, and the user
guide, ran to about 90 characters a line. That is hard to follow, especially
for someone moving a head mouse back to the start of the next line.

## Decision

- **No line of running text longer than about 80 characters** (WCAG 2.2,
  1.4.8 Visual Presentation). One rule in index.html caps paragraphs, list
  items, headings, summaries, notes and a few labels at `max-inline-size:
  54ch`. Ordinary text is narrower than the zeros `ch` measures, so 54ch
  holds about 76 characters. Calibrate's large text has the same cap.
- **Content reflows at 320 CSS pixels with no sideways scrolling** (WCAG
  1.4.10 Reflow; the same as 400% zoom on a 1280-pixel window). This already
  held, and was checked again.
- **Checked by measuring, not by eye**: a headless browser opened every tab
  and window (Calibrate, the user guide, Settings, Helper, About, Battery,
  Upgrade) at 320, 768 and 1440 pixels. It counted characters on each
  rendered line and looked for anything wider than the window. None were
  found.

## Consequences

- Text keeps a comfortable width on large screens, leaving space to the
  side. Controls, tables, the console and code are not capped.
- New text inherits the cap without anything extra. A block of text in an
  element the rule doesn't name (a bare `div` or `span`) needs adding to it.
