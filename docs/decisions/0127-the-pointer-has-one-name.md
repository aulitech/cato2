# 127. The pointer has one name, and no other is taken

- **Status:** Accepted
- **Date:** 2026-12-27
- **Part:** firmware, MyCato, docs
- **Source:** firmware 0.27.2, web app 0.35.3

## Context

Turning the Cato moves the pointer. MyCato has a **Pointer** tab for it, but the firmware, its commands, the README and
some of MyCato's own text called it something else. Whoever read the console or the code met two names for one thing.

The user asked for one name everywhere, without looking after older versions: the Catos in use are test devices, and are
upgraded along with MyCato.

## Decision

- **It is the pointer, everywhere.** The command is `hid pointer`. `hid` says `pointer on, …`, `pointer joystick …`,
  `pointer sync …` and `pointer synced with …`. The code, the page's ids and the documents use the same word. Older
  records had the word changed too, and nothing else.
- **No second name is taken.** The Pointer and Game controller tabs and Calibrate need firmware 0.27.2. With older
  firmware they say so. Calibrate does at every step, before it switches anything off or asks the wearer to look at
  anything: its first step would otherwise leave the pointer off, with no way in MyCato to turn it on again.
- **A word `hid` does not know is an error.** The shell passed over extra words, so an old command would have shown the
  settings and changed nothing, as if it had worked. `hid pointer` refuses them too.
- **Pointer settings from firmware before 0.3.1 are not read.** It kept one set for all devices, under the old name.
  Later ones are stored by their place in the device's record (`hid/peer/<slot>`), not by name: an upgrade keeps them.
- **Calibrate has nothing for firmware without recording** ([63](0063-pointer-calibration-from-recorded-turns.md)): such
  firmware does not have `hid pointer` either.

## Alternatives considered

- **Taking both names for a while.** Both would then stay in the code, and someone has to take the old one out one day.
- **Changing only what people read,** not the commands. The console and MyCato would still disagree.

## Consequences

- MyCato before 0.35.3 says that a Cato with firmware 0.27.2 has no pointer. The pointer itself works as set.
- A Cato that ran firmware before 0.3.1 and was never reset loses that one old set. It counts only for devices that have
  no settings of their own, which then start with the standard ones.
- An online backup from such a Cato may still hold the old set. Restored, it is kept and not read.
