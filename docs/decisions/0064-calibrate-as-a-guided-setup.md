# 64. Calibrate as a guided setup, one screen at a time

- **Status:** Accepted, changed by [65](0065-calibrate-from-the-pointer-tab.md) (it opens from the Pointer tab, not as a tab) by [99](0099-names-can-be-blank.md) (the wearer's name can be blank) and by [150](0150-tune-has-back-start-and-skip.md) (its buttons)
- **Date:** 2026-12-22
- **Part:** MyCato
- **Source:** web app 0.25.1
- **Changes:** [36](0036-calibrate-checks-in-full-screen.md) (a step done no longer moves on by itself)

## Context

The user found the Calibrate tab confusing and asked for a new user to be
guided through it simply, one step at a time, with a warning before full
screen. All four steps showed at once, each with a paragraph of
explanation, and full screen began, and moved from step to step, without
warning.

## Decision

- **One screen at a time**: a welcome, the four steps and an end
  (`SCREENS` in start.js). Only the screen on shows.
- **A progress bar** above, naming the four steps (Pointer off, Put it on,
  Find the screen, Set the pointer): those done, and the one on.
- **Each step**: a title ("Step 2 of 4: Put the Cato on"), a sentence or two
  of what will happen, in large type, and one big button. The steps'
  buttons say what they do (**Turn off the pointer**, then **Start**), and
  become **Try again** after something went wrong, or **Do it again** once
  done.
- **Back** and **Next** under it. Next shows once the step is done (now or
  before, as the Cato keeps it); on step 4 it says **Finish**.
- **Warned before full screen**: steps 2 to 4 have a **Heads up** box,
  before Start, saying the screen will fill and how to come back (Esc, or
  Leave full screen). It is hidden once in full screen.
- **In full screen**, a step done stays, with what it found and Next, rather
  than moving on to the next step by itself (record 36). Next goes on to the
  next step in full screen; Finish, Back to a step that is not a check, or
  the end, leave it.
- **Where the wearer left off**: the tab opens at the first step not done,
  or at the end if all are; at the welcome if none is.
- **The welcome** says how long it takes and what is needed, and, while the
  wearer's name is not in, asks for it, with **Go to the General tab**.
- **The end** (All done) has **Go to the Pointer tab**, to turn the pointer
  on, and **Start again**.
- What each step says when done is one plain sentence first ("Done. The
  Cato stayed in place."), any detail after.

## Consequences

- A new user sees one thing to do at a time, and is not surprised by full
  screen.
- One more press per step (Next). A head mouse user presses fewer, larger
  targets per screen.
- The steps' ids, messages and countdowns are as before, so a helper's page
  still mirrors them.
