# 137. How many steps make a significant motion is set in MyCato

- **Status:** Accepted
- **Date:** 2026-12-28
- **Part:** Firmware, MyCato
- **Source:** firmware 0.28.1: src/imu.c (`motion_steps_set()`, `motion_steps_apply_locked()`,
  `imu_arm_significant_motion()`), src/gesture.c, src/sleep.c; web app 0.36.8: web/sleepmenu.js, web/gestures.js

## Context

The motion chip has a "significant motion" of its own: the Cato was carried some steps. It ends a nap, and it is one of the
gestures. How many steps was the chip's 6. The user asked for that threshold, its register `SM_THS`, to be settable, for a
nap and then for the gesture too.

ST's [note on the LSM6DSL](https://mil.ufl.edu/4744/docs/uPAD/LSM6DSL%20(Accel,%20Gyro)%20Application%20Notes.pdf) (AN5040),
a chip with the same registers, says that the threshold is a number of steps. It does nothing by itself below the number
that the chip leaves uncounted at first (`PEDO_DEB_REG`, also 6). Both sensors have to be off while these registers are
written. A Cato on a desk, its chip pushed by its own self-test as if by steps, showed more:

- With both at 6, a nap ended at the seventh step.
- Steps from before the nap counted for it.
- Both registers keep their values through the chip's software reset. A restart of the Cato takes the chip's power for a
  moment, and they begin at 6 again.
- The chip's signal lasts 0.15 ms. When the last step came just before the Cato was off, the signal was lost, and the Cato
  napped on.

## Decision

- **1 to 9 steps, 6 unless told.** It comes at that very step: the steps left uncounted are lowered along with the
  threshold.
- **A nap and the gesture each have their own number.** `sleep nap [steps]` takes a nap's, and its count begins at none.
  `gesture set steps` sets the gesture's, kept on the Cato with the gestures' other values.
- **The gesture's number is that of Steps as well.** The chip leaves the same steps uncounted for both, so Steps begins to
  count at that step, or at the seventh at the latest. In MyCato, each of the two says that it changes the other.
- **Changing the gesture's number stops both sensors for a quarter of a second,** as ST asks. The pointer rests meanwhile,
  and nothing that the sensors give as they start again counts as a tap or a fall. The number is set at each start too,
  before the sensors are on.
- **The last step of a nap is not lost.** The signal is kept until it is read, so steps completed as the Cato powers down
  wake it at once.
- **In MyCato** a slider under Nap, **Steps to wake**, is kept in the browser, as Snooze's Wake effort is, and goes along with
  each nap. **Steps in a row** is a slider like it, in sight in the boxes of Significant motion and of Steps on
  the Movement tab ([141](0141-movements-have-a-tab-of-their-own.md)). The two move together. With older firmware the
  sliders are off and say why.
- **Both sliders of the Sleep menu have its whole width,** under their name and value. Beside them, the nine places were 7
  pixels apart, too close for a head mouse. Now they are about 25.

## Alternatives considered

- **All that the register takes,** up to 255. It was built so at first, and the user limited it to 9. Nine steps are a few
  seconds of walking. A Cato that should stay off while it is carried has Sleep.
- **One number for both.** How soon a nap should end says nothing about what a gesture is good for.
- **A nap's number kept on the Cato.** Only MyCato and the console start a nap, and both can say the number.
- **Only the threshold,** without the uncounted steps. Everything below 7 would have done the same.
- **Counting the gesture's steps in the firmware,** so that Steps would not share its number. The chip would still keep the
  first ones to itself.
- **Writing the registers while the sensors run,** without the pause. ST's note rules it out.

## Consequences

- At 6, both gestures come one step sooner than before: the chip's own numbers meant the seventh.
- The chip counts whatever feels like a step. At 1 or 2, a nod or a bump may be enough. At 1 on a desk, the Cato slept on
  undisturbed.
- Walking with it was not tried, only the self-test.
- For a sleep that ends at any movement there is still `sleep motion`, in the console.
