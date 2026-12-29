# 130. The user guide shows a section at a time, with drawn pictures, and stays one Markdown file

- **Status:** Accepted; added to by [147](0147-the-user-guide-opens-where-it-was-left.md)
- **Date:** 2026-12-28
- **Part:** MyCato, Netlify Functions
- **Source:** web app 0.36.3: web/guide.md, web/guide.js, web/guidepics.js, web/notes.js,
  netlify/functions/report-assist.mjs

## Context

The user asked for a user guide that is easy to read: distinct headings for sections and paragraphs, parts that fold where
that suits, and reference illustrations, pictures or models. It was one long page of long paragraphs, with few headings in
its sections and no pictures.

Three readers share the file `web/guide.md`: MyCato's page, GitHub, and Claude on the Help tab. Claude was given only its
first 60,000 characters. The rest never reached it: half of the Archive tab, the Mic, TV, Cato settings, Help and Roles tabs,
the console, helper sessions, Settings, and all of the common questions.

## Decision

- **One Markdown file still.** `##` begins a section and `###` a part of one. What Markdown can't say is in comments, which
  don't show on GitHub and are taken out for Claude: groups of sections, parts that fold, pictures, icons and lights.
- **What most people need shows, and the details fold,** each under a heading that says what is in it.
- **One section shows at a time** in a wide window, beside the list of them all, with large **Back** and **Next** buttons
  under it. All the sections in one page were 45 screens tall: too much to scroll with a head mouse. In a narrow window each
  section folds instead, as before.
- **Pictures are drawn in code, or are the app's own:** its icons, the Pointer tab's mouse, the game controller, the light,
  and the 3D model of the Cato. They follow light and dark, take no files of their own, and those taken from the app change
  with it.
- **The text says everything the pictures show.** They are hidden from screen readers. If they can't be loaded, the guide
  shows without them.
- **Claude reads all of the guide,** and can point at a part as well as at a section. A limit stays, at twice the guide's
  length, and the function's log says so if it is ever reached.
- The browser's own search also finds what is folded or in another section, and opens it.

## Alternatives considered

- **Screenshots.** Each change to the app would make some of them wrong. They would be needed twice, for light and dark, are
  too small to read on a phone, and can show someone's name.
- **A guide in HTML, or a site generator.** Two copies to keep the same, or a build step, which `web/` does not have.
- **All sections in one page beside the list.** That is how it was first made: see above.
- **Everything folded.** Then every answer takes a click, and nothing can be read by scrolling.

## Consequences

- A picture, icon or light named in the guide has to be in `guidepics.js`. If the app loses a button, its icon is left out of
  the guide, and the sentence stands without it.
- A heading is also a link. Renaming one breaks the links to it in the guide, which have to be changed with it.
- A report costs a little more: Claude reads about 25,000 tokens of guide instead of 15,000. They are cached between requests.
- `notes.js` also shows the release notes. Lists inside lists now show as such there too.
