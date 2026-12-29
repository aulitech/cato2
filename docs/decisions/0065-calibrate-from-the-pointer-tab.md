# 65. Calibrate opens from the Pointer tab, in a window of its own

- **Status:** Accepted, changed by [149](0149-tune-before-the-pointers-first-use.md)
- **Date:** 2026-12-22
- **Part:** MyCato
- **Source:** web app 0.25.1
- **Changes:** [64](0064-calibrate-as-a-guided-setup.md) (Calibrate is no longer a tab)

## Context

The user asked for a Calibrate button on the Pointer tab, and for Calibrate
not to show as a tab. Calibrate is mostly about the pointer, and as a tab it
sat among the everyday ones although it is done once, at setup, or when the
pointer feels wrong.

## Decision

- **A Calibrate button at the top of the Pointer tab**, above its help, with
  one line saying what it does. It is enabled like the tab's other controls.
- **The guided setup opens in a large modal window** (`<dialog id="calibrate">`,
  nearly the whole of MyCato's window), with the same screens, Back and Next.
  Its × or Esc closes it: a check under way stops and full screen ends; what
  is done is kept on the Cato, so it opens again where the wearer left off.
- **The window is what goes full screen** for steps 2 to 4, and the circles
  are inside it, so they show above the backdrop.
- **All done** has **Close** instead of **Go to the Pointer tab**, since the
  Pointer tab is under it.
- **No Calibrate tab.** A layout saved with it shows the Pointer tab instead,
  and the tab order drops it (`REMOVED` in layout.js). The built-in roles no
  longer name it; permission goes with the Pointer tab, for the user and for
  a helper (who starts steps on the Pointer tab's role level).

## Consequences

- One tab fewer, and calibrating is found where its result is used.
- A custom role that gave Calibrate but not Pointer write access no longer
  lets that person calibrate. The built-in roles give both together, so none
  of them changes.
- A helper's commands that changed the Calibrate tab (`start …`) now need the
  General or Pointer tab instead.
