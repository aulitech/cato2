# 162. Each TV has its own app buttons, with common logos

- **Status:** Accepted; changes [122](0122-tv-buttons-are-kept-on-the-cato.md) and [139](0139-each-tv-keeps-its-own-brand.md)
- **Date:** 2026-12-29
- **Part:** MyCato, site
- **Source:** web app 0.39.5: web/tvstore.js (`tvs`, `logos()`), web/tvshortcuts.js, web/tv.js, web/helper.js;
  netlify/lib/archive.mjs (`tvOf()`)

## Context

All TVs of a Cato had the same app buttons. What opens an app differs from TV to TV, and so do the apps on it. Since several TVs
can be paired ([156](0156-several-tvs-one-remote.md)), a button made for one was wrong on the other. The user asked for app
buttons for each TV, and for the logos to be kept in one place for all.

## Decision

- **The list on the Cato has a set of buttons for each TV,** beside the common one that every TV starts with. A TV gets its own set
  at the first change made for it.
- **With one TV, the common set is changed.** Its file stays as it was, so an earlier MyCato can still change it. A second TV
  then starts with the first one's buttons.
- **A TV is known by a checksum of its address,** so that the file and its backups don't hold the address.
- **A logo found on the web is kept once,** whatever TVs show it. The editor offers those there are under **Your logos**. It is
  deleted when no button of any TV has it.
- **Nothing is changed until the Cato has said which TV its remote is for.** An editor or question left open while another TV is
  chosen changes nothing, and says so.
- **The buttons of a TV that is not paired any more are kept,** in case it is paired again, until their room is needed.
- **A helper** sees and changes those of the TV the user's remote is for, and has the same logos to choose from.
- An online backup has the buttons of every TV, and all the logos.

## Alternatives considered

- **A file for each TV.** A change to one would not touch the others', but a backup, a restore and its undoing would each need
  several files put in place at once, and the Cato does that for one.
- **A set for each TV from the start.** Every Cato's file would change its format, also where there is only one TV.
- **Keeping logos that no button has.** They would add up unseen, and take room on the Cato.

## Consequences

- MyCato from before 0.39.5 shows the common buttons only, once a TV has its own, and can't change them.
- The whole list is still one file: if two browsers change it at the same time, for different TVs too, the one already on the
  Cato counts, and the other says that its change is gone.
- The limits are for all TVs together: 48 kB for the buttons, and 256 kB with the logos.
