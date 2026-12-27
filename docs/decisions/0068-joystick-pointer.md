# 68. A joystick pointer: tilt from rest sets the speed

- **Status:** Accepted
- **Date:** 2026-12-22
- **Part:** Firmware and MyCato
- **Source:** firmware 0.20.2, web app 0.25.3

## Context

The user asked for joystick functionality and chose both a joystick pointer
and a game controller (record 69). Until now the pointer could only follow
the head's turns: it moves as fast as the head turns and stops when the head
stops. Some wearers find it easier to hold a tilt than to turn smoothly and
stop exactly where they want.

## Decision

- **A second pointer mode** (`hid pointer mode joystick`). The pointer moves
  while the head is tilted away from where it rests, faster the further, and
  stops when the head comes back.
- **The tilt is the turning since the head last rested**, integrated from
  the gyroscope in the pointer's own directions (the same automatic or fixed
  axes as turning). It means the same however the Cato is worn, and up/down
  and left/right agree with turning. Gravity alone could give a drift-free
  tilt, but not left and right about the vertical, which is the natural way
  to look across a screen.
- **Drift is handled by re-centring at rest.** Inside the dead zone nothing
  moves, and the rest position follows the head over about 4 s. Whatever
  drift the gyroscope had goes whenever the head rests near the middle, and
  it can only build up while the head is held tilted. The joystick also
  re-centres when it starts, on waking from snooze, with `hid pointer center`,
  and with a new **center** action for taps and gestures. The command and
  the sensor thread meet through an atomic generation count, not a lock.
- **Its own settings**, in the peer's profile (format 4): dead zone in
  degrees (default 5.0), speed in counts/s per degree past it (default 60),
  quadratic acceleration as the tilt at which that speed applies (default
  10°; 0 for none), and the game controller's range. The pointer's floor
  and ceiling apply to both modes. Smoothing doesn't apply: the tilt is an
  integral, already smooth. Sync copies these settings like the rest.
- **MyCato:** a **Moves by** choice (Turning, Joystick) on the Pointer tab,
  which swaps in the joystick's settings and a **Center** button.

## Consequences

- Wearers can choose the mode that suits them, per device.
- Format-3 profiles from firmware 0.20.1 are read with the joystick's
  defaults.
- Calibrate still fits the turning settings only. A wearer using the
  joystick sets its few settings by hand.
- A tilt held on purpose may look like a nod or head tilt to the gestures.
  The guide says to choose gestures away from the tilts used.
- Not yet tried on a Cato: the defaults are starting points to tune by feel.
