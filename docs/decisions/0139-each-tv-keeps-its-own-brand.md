# 139. Each TV keeps its own brand

- **Status:** Accepted; changes [122](0122-tv-buttons-are-kept-on-the-cato.md); changed by
  [162](0162-each-tv-has-its-own-app-buttons.md): each TV has its own app buttons too
- **Date:** 2026-12-28
- **Part:** Firmware, MyCato
- **Source:** firmware 0.28.1: src/tv.c (`tv brand`); web app 0.36.8: web/tv.js, web/settings.js

## Context

What the TV tab's remote sends depends on the TV's brand. There was one brand for the whole Cato, in the file with the app
buttons ([122](0122-tv-buttons-are-kept-on-the-cato.md)). A Cato can be paired with several TVs, and with another TV chosen
the brand had to be chosen again.

The app buttons are in a file because, with their pictures, they are too large for the Cato's settings, and only MyCato
uses them. A brand is one word and belongs to one paired device, as its pointer and its taps do.

## Decision

- **The brand is a setting of each paired device:** `tv brand <name> [number]`, kept under `tv/brand/` and gone with the
  pairing. Every browser and a helper's page show the same, and the Cato's backup has it with its other settings.
- **The Cato makes nothing of the word.** A brand that a later MyCato brings needs no new firmware.
- **While pairing is open, the brand to choose is that of the TV to come.** The Cato keeps it aside, and gives it to the TV
  that pairs, even if the page is gone by then. It begins as the brand of the TV there is, whose remote goes on working.
- **With no TV, it is for the next one,** whether that pairs or is chosen among the paired devices. A device that has a
  brand keeps it when it is chosen.
- **A TV with none of its own has the one in the Cato's file.** So nothing changes with the upgrade until another is chosen.
  With older firmware MyCato still changes that one, for all TVs.
- **The remote waits for the brand.** After another TV is chosen, its buttons are off until the Cato has said which TV it is
  now, and an app's steps that are under way stop. No key goes to a TV by the brand of another.
- What the tab says about the TV and its pairing is right under the brand now, no longer below the remote.

## Alternatives considered

- **In the file with the app buttons,** a brand by device. It would have needed no new firmware. The file would name devices
  by their Bluetooth addresses, also those long forgotten, and as it is changed as a whole, a change to one TV's brand could
  undo another's, made elsewhere.
- **App buttons for each TV too.** Only the brand was asked for, and the same apps are wanted on each.
- **Asking for the brand in a window of its own** when **Pair a TV…** is pressed. One more thing to press each time.
- **Guessing it from the TV's name.** Many names have the brand in them, but a TV can be renamed, and a wrong guess is hard to
  notice.

## Consequences

- A TV that is paired again has the brand chosen while it paired.
- A MyCato from before this, open in another window, still shows and changes the one for all TVs. It counts only for those
  with no brand of their own.
