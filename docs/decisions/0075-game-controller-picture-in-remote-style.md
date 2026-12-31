# 75. The game controller's picture is drawn in the TV remote's style

- **Status:** Accepted, changed by [173](0173-no-name-on-the-controllers.md) (no name on it)
- **Date:** 2026-12-23
- **Part:** MyCato
- **Source:** web app 0.28.1

## Context

The user asked for the Game controller tab's picture (decision 72) to match
the TV remote (decision 74), so the two drawn devices look like one family.

## Decision

- The controller uses the remote's colours: its dark body, the same rubber
  keys sitting on a dark edge, and "CATO" on the body as at the remote's foot.
- A button pressed shows as a held key does on the remote: it sinks onto its
  edge and turns blue, with a light-blue rim so it stands out at a glance. It
  no longer glows.
- The pad's four keys sit on a raised ring, as the remote's directions do.
  The sticks are caps in dark wells, shaded like the remote's OK key.
- The face buttons keep their own colours, shaded as the remote's red Power
  key is. None is blue, so blue always means held: button 3 is purple.
- Only the drawing changed. The picture's numbers, its live updates, the
  readout in words and clicking a button to find its row work as before.

## Consequences

- Like the remote, the controller looks the same in light and dark themes.
