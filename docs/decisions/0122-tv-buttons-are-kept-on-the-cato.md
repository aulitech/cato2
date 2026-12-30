# 122. The TV tab's app buttons and brand are kept on the Cato

- **Status:** Accepted; changes [46](0046-tv-app-buttons.md); the brand changed by [139](0139-each-tv-keeps-its-own-brand.md),
  the buttons by [162](0162-each-tv-has-its-own-app-buttons.md)
- **Date:** 2026-12-27
- **Part:** MyCato
- **Source:** web/tvstore.js, web/transfer.js, web/tvshortcuts.js, web/tv.js, web/helper.js (web app 0.35.2)

## Context

The app buttons and the TV's brand were kept in each browser, the same ones for every Cato. Someone
with a computer and a phone had to make them twice. A helper's page showed the helper's own. Clearing the
browser's data lost them, and no online backup had them.

## Decision

- They are files on the Cato ([9](0009-files-on-the-qspi-flash.md)), so this needs no new firmware:
  `tv-buttons.json`, with the brand and the list of buttons, and a small JPEG for each picture, named
  by its own checksum (`tv-<CRC-32>.jpg`). What is under such a name never changes.
- Each browser keeps a copy. It shows at once, and when a Cato connects MyCato asks only for the
  list's checksum.
- A change shows at once, and goes to the Cato 0.7 s after the last one: the pictures first, then the
  list, which the Cato puts in place in one step. So a list never names a picture that is still to come.
- Nothing can be changed before the Cato's own list has been read on this connection.
- If the connection ends first, the change stays in the browser and goes when the Cato is back. If the
  list on the Cato has been changed from elsewhere meanwhile, that one counts, and MyCato says so.
- A list in a newer format than MyCato knows is shown, and can't be changed.
- At most 60 buttons. With a picture on each they take up to 256 kB.
- **The buttons a browser had before** go by themselves to each Cato that it knew at the update, or to the
  first to connect if it knew none, when the TV tab is first opened or the Cato is next backed up. They don't if
  they were only the default ones. If the Cato has others by then, those stay, and the tab offers this browser's once.
- **A helper** sees and changes the user's. The user's page reads and writes the files for the helper's,
  since files stay out of a helper's reach ([30](0030-helper-control-and-approvals.md)). The role's TV tab and
  who has control decide, asked again right before a change. Each change is in the Activity list.
- **A factory reset** erases them with everything else on the Cato ([124](0124-a-factory-reset-erases-everything.md)),
  and MyCato forgets this browser's copy.
- What is only about one browser stays in it, such as **Dwell** on the Pointer tab.

## Alternatives considered

- **Leaving them in each browser**, and putting them in the online backup from there. It would still take
  setting up each computer and phone.
- **In the Cato's settings.** All of them together have to fit in the 6 kB of a backup's message, and
  it would have needed new firmware.
- **One file with the pictures in it.** Moving a button would send all of them again.
- **Merging two changed lists.** Nobody could say what would come of it. The Cato's own counts, as it is
  the one that every other browser shows.

## Consequences

- Every computer and phone shows the same buttons. The first time, a browser takes a few seconds to read them.
- The Cato's light shows a file transfer for a moment at each change.
- A change made less than 0.7 s before another Cato is shown waits until the first one is shown again.
- An older MyCato still open in a browser goes on showing the buttons kept there.
