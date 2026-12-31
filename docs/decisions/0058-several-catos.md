# 58. Several Catos: all stay connected, chosen from vertical tabs

- **Status:** Accepted; chosen in the top bar, not from tabs, since [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md); stopping and switching changed by [79](0079-stop-and-switch-at-once.md); reconnecting the Catos behind changed by [85](0085-listen-for-all-catos-at-once.md); a Cato with a new id keeps its tab: [116](0116-a-cato-is-recognised-by-its-key.md); after a reload a tab opens the browser's list: [117](0117-a-new-browser-waits-and-is-told-why.md); one that does not answer, and a grey mark: [128](0128-a-cato-that-does-not-answer.md)
- **Date:** 2026-12-22
- **Part:** MyCato
- **Source:** web app 0.24.15

## Context

MyCato connected to one Cato at a time: connecting another meant
disconnecting, choosing it in the browser's list, and waiting. The user
asked for MyCato to connect to several Catos and choose between them. Two
ways were offered: stay connected to all, so choosing one is instant, or
one at a time, switching in 5 to 10 seconds. The user chose to stay
connected to all, with the Catos as vertical tabs.

Everything in MyCato (every tab, the console, MCUmgr) works over one Admin
Link, `state.cc`, and every handler on a link already checks that it is
`state.cc`'s, so other links can stay open and be ignored. The firmware
does not time out an open session.

## Decision

- MyCato keeps the Catos this browser knows (`catos.js`, localStorage
  `cato-catos`: id, name, blink pattern, paused), and shows them as
  vertical tabs beside the page's tabs, styled like them (the others
  dimmed, the one shown outlined, its name in the accent colour), on the
  side away from the console;
  along the top when the console is underneath or the window is narrow.
  Each shows its Bluetooth mark, small, coloured by how the Cato is
  connected (blue: connected; pulsing amber: connecting; grey: not
  connected), then its name and its colours (a vertical bar each, as the
  Cato's light looks, as tall as the text, as in every blink pattern), with
  + (Add a Cato) under them. They show with no Cato known too, as Add a Cato
  is the way to connect one.
- A Cato's Bluetooth mark is a button of its own: connected, it asks
  "Disconnect or forget?"; connecting, "Stop connecting, or forget?"; not
  connected, it connects the Cato and shows it, as its tab does. This works
  for any Cato, shown or behind. Forget asks again; a Cato connected behind
  is shown while its key for this browser is removed over its own link, and
  the one shown before is shown again after.
- The Cato shown is `state.cc`. The others connected are kept "behind":
  their links open, their handlers cleared. Choosing a tab moves the Cato
  shown behind and shows the chosen one: at once if it is connected (the
  page sees the one go and the other come, so every tab reads afresh, but
  stays on the tab it is on), else once it connects.
- Catos not connected, not shown and not paused are looked for every 10 s
  (2 s after the page opens), one at a time, as reconnecting by itself does
  (heard first, never setting up a key), and kept behind when found. Not
  during an upgrade or a helper session; a Cato another MyCato has is left
  for a minute.
- The tabs replace the top row's identification: the Bluetooth button and
  the Cato's name and colours there are gone (the name still shows in a
  helper's page, which has no tabs). Add a Cato opens the browser's list
  without disconnecting; a Cato chosen there that is connected behind is
  shown, not connected twice.
- Disconnect (or Stop connecting) lets go of the Cato and pauses it: it
  isn't connected again by itself, even after a reload, until its tab or
  mark is pressed.
- No switching during an upgrade or a helper session; a helper's own Catos,
  behind too, are let go while they help. Forget the Cato (Settings) and a
  factory reset take the Cato off the list.
- The tabs are drawn again only when something changes, so as not to cut
  short a head mouse's dwell on one.
- 2026-12-27 (web app 0.35.2): restarting, resetting, napping, sleeping and removing paired
  devices are only ever sent to the Cato that was shown when they were asked for. If another
  is shown by the time the command is sent, it isn't.

## Consequences

- Choosing a connected Cato is instant; each Cato connected holds its Admin
  Link, so MyCato elsewhere must take it over, and spends a little battery.
- Chrome on Windows can't list devices (getDevices), so after a reload the
  Catos behind are reconnected only when their tab or the Bluetooth button
  is pressed.
- Only the Cato shown is read (battery, name changes, notices); the tabs
  show what was last known of the others.
