# 141. Movements of the Cato have a tab of their own

- **Status:** Accepted; changes [43](0043-gestures-act-like-taps.md)
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.8: web/gestures.js, web/index.html, web/layout.js (`SPLIT`), web/roles.js (`split()`),
  web/helper.js, web/settings.js

## Context

The Gestures tab mixed two kinds: what a head does, and what happens to the whole Cato as it is dropped, leaned or carried.
The user asked for a **Movement** tab with Free fall, Tilt, Significant motion and Steps, moved from Gestures.

## Decision

- **A Movement tab after Gestures,** with the same boxes, icons, counts, **Seen** and **Defaults**, all its own, and
  its own pause and reset ([144](0144-looking-for-gestures-can-be-paused.md)).
- **To the Cato they stay gestures:** the same commands, the same saved settings, one watch for both tabs. Going from one tab
  to the other does not stop it.
- **Neither tab says that it is watching,** nor by which axis. The user asked for that line to go: a box that lights up says
  the first, and the Cato settings tab and the Orientation panel the second.
- **Each tab counts and lists only its own,** and counts only while it shows. The Cato logs the last 16 of both together, so
  the page keeps each tab's own as it reads them: a minute of nodding does not empty the Movement tab's list.
- **Defaults is one tab's.** `gesture defaults` puts back every value, and someone's settings for their head would have gone
  with those for a fall. The page reads the values, and sets those of its tab that are not at their defaults.
- **Steps is there too.** The user first named the other three, and then Steps. It shares its number with Significant motion
  ([137](0137-how-many-steps-make-a-significant-motion-is-set-in-mycato.md)), and each says so.
- **It comes just after Gestures in a tab order remembered from before,** and a role that says nothing of it gives it as it
  gives Gestures. So nobody who had these four loses them. Tabs added until now went last, and were hidden by a role made
  before them: they were new, and this is a part of another.
- **A helper may set gestures** with a role that can change either tab.

## Alternatives considered

- **Two headings on the Gestures tab.** The user asked for a tab.
- **A command in the firmware for one tab's defaults.** The page does it with commands that every firmware has.
- **Watching only for the chip's gestures on the Movement tab.** It would save a little battery while the tab is open, and
  need new firmware.

## Consequences

- The page holds the defaults, as it held the limits: a change of either in `src/gesture.c` goes into `web/gestures.js` too.
- A setting changed from the console, or in another MyCato, is put back by Defaults as well.
- The row of tabs is longer by one, about 890 pixels without Developer mode. That is more than the content under it has, so it
  is centered over it, as it was in Developer mode ([133](0133-a-tabs-content-is-a-centered-block.md)).
