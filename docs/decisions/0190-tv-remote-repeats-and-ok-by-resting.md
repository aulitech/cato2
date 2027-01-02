# 190. The TV remote: arrows, volume and channel repeat, and Left, Right and OK need no click

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.3: web/tv.js (`press()`, `repeat()`, `rest()`, `HOVERS`, `WAITS`)

## Context

A button held on the remote was held down on the TV, and repeating was left to the TV. Not every TV does that for a Bluetooth
remote: there, holding the volume gave one step. From the keyboard nothing could be held. And someone with a head mouse often
can't hold a button down at all: the pointer rests on a key and is clicked there once, so that nothing repeated and OK could
not be held. The user asked for the arrows, volume and channel to repeat, also while the pointer only rests on them; for OK to
go down once the pointer has been on it for half a second and up when it leaves, without clicks; and for Left and Right to
repeat without clicks too. On a real TV half a second turned out too short for OK, and the repeating began too soon; the user
asked for both to be settings.

## Decision

- **Arrows, volume and channel are pressed again and again while held:** once at once, and after the wait below at the speeds in
  [decision 191](0191-the-cato-repeats-keys-itself.md). OK and the other buttons but Power stay down while they are held, as
  before.
- **Up, Down, volume and channel also repeat while the pointer stays on them after a click:** after the same wait, 20 times at
  most. That leaves time to move away after a single press. Whoever held the button until it repeated, and let go, is done.
- **OK goes down when the pointer has rested on it, and up when it leaves.**
- **Left and Right are pressed when the pointer has rested on them, and repeat after the wait until it leaves,** 300 times at
  most, for a pointer left there and forgotten.
- **Three times can be set, 0.2 to 5 s, under the gear beside the TV's brand:** how long to rest on OK (1 s as it comes), on
  Left or Right (1 s), and from any key's first press until it repeats (1.5 s). They are kept in the browser, not on the Cato
  as the speeds are: they suit the pointer used with that browser, and a helper's mouse needs others than a head mouse.
- **A mouse's clicks on these three do nothing.** An outline comes up meanwhile, so that crossing one on the way to
  another sets nothing off. Only moving the pointer onto one starts it: the remote coming up under a pointer at rest does not.
- **A finger and the keyboard press these three as any other button,** as they don't hover. Enter and the space bar now hold,
  on every button. Another key, or leaving the button, ends it. A click from a screen reader or voice control is one short
  press.
- **All of it ends when MyCato's window loses the focus or is hidden.**

## Alternatives considered

- **Leaving it to the TVs that do repeat:** which ones do is not known for each brand and model.
- **A box to switch repeating at rest on:** tried, and removed at the user's request. The limit of 20 is there for whoever
  clicks Volume up and leaves the pointer on it.
- **Resting on OK after a click as a long press:** the click has pressed OK by then, so the long press would land on whatever
  that opened.

## Consequences

- A quick click on OK, Left or Right with a mouse, away again before the time is up, does nothing.
- A pointer moved onto OK and left there keeps it down, which some TVs take as a long press. So for a plain OK, move away
  soon.
- Arrows, volume and channel held with a finger or a key wait 1.5 s too, longer than most remotes do.
- The waits are not in a Cato's backup, and each browser starts with those above.
- Volume up clicked once, with the pointer left on it, goes up by 21 steps.
- [Decision 165](0165-a-second-press-on-the-tv-remote-by-mistake-is-none.md) otherwise stands.
