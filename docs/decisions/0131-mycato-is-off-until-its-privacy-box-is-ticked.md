# 131. MyCato is off until its privacy box is ticked

- **Status:** Accepted; adds to [129](0129-a-welcome-message-with-no-cato-known.md); added to by
  [146](0146-the-policy-names-who-is-responsible.md)
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.4: web/firstscreen.js, web/index.html (`#agree-ask`, the classes "asking" and "shutting"),
  web/app.js, web/privacy.html

## Context

The user asked for the check that the GDPR or a comparable law requires, on MyCato's first screen, with the app disabled
unless it is checked. It should slide up, and once checked slide shut and be gone.

MyCato reads how someone moves. That can say something about their health, and data about health may be used only in a
few cases under the [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj), one being explicit consent (Article 9).
Consent must be a clear act of the person's own, never a box ticked beforehand. It must say what is used, what for and
who gets it, be asked apart from other matters, and be as easy to take back as to give (Articles 4(11) and 7).
Washington's [My Health My Data Act](https://app.leg.wa.gov/rcw/default.aspx?cite=19.373) asks for much the same, and
for a separate yes to sharing.

Consent is hardly given freely if a service insists on it for more than it needs (Article 7(4)). What MyCato can do
without is already asked where it is used: signing in, helpers, reports, online backup, diagnostics.

## Decision

- A sheet slides up from the foot of the window, over the dimmed first screen. It has a box to tick: "I agree to this
  use of my data, also where it is about my health". Four short lines above it say what, why, where, and who else gets
  it, with buttons for the privacy policy and the user guide. The box is never ticked for anyone.
- Once the box is ticked and MyCato runs, the sheet slides shut and is gone. It stays up until then, a fraction of a
  second as a rule. If MyCato is slow to start, or can't be loaded, that is said under the box. For someone whose system
  is set to reduce motion, it comes and goes without sliding.
- Until it is ticked, MyCato is off: `app.js`, which starts everything else, is not run. Nothing looks for a Cato,
  nothing is asked of the server, and nothing is kept in the browser. The privacy policy and the user guide can be read.
- Everyone is asked, wherever they are. To ask only where a law says so, MyCato would have to find out where they are.
- That includes those whose browser knows Catos already, once. The sheet tells them that their Catos go on working and
  that everything is kept. It also includes helpers, whose invitation waits in the address, and the iOS app.
- The box covers only what MyCato can't work without. Everything else goes on being asked by itself.
- What is kept is the policy's version and the date, in the browser alone. Sending it to the server would collect
  something about people who have just been told that nothing is sent.
- The same box in Settings takes it back: the sheet's own is gone by then. The page loads again, which lets go of the
  Catos, and asks. Nothing else is deleted, so no question comes first: ticking it again brings everything back. In the
  middle of an upgrade or a file transfer it says to wait. If the app never says that it has let go, the page loads
  again after 3 seconds all the same.
- MyCato's other windows in the same browser follow, both ways. One with an upgrade under way finishes that first. One
  out of view starts only once it is looked at, so that two don't reach for the same Cato.
- A change to the policy that people must agree to anew raises `POLICY` in `web/firstscreen.js`, and everyone is asked
  again.
- For a head mouse, all of the box's row ticks it, and a double press counts as one. What is said under the box takes
  the place of the note there, so the box stays where it is. What is behind the sheet doesn't move either, and as the
  sheet slides shut it takes every press: none reaches the page.
- In a low window the sheet's text scrolls, and the box stays in sight.
- The file that asks is called `firstscreen.js`. Ad blockers come with lists against cookie banners, which block files
  named after consent, and MyCato would then never start. If it can't be loaded all the same, the sheet says so, with a
  button to try again.

## Alternatives considered

- **The app running, with its controls disabled.** It would already be looking for Catos and asking the server, and
  every new part would have to remember the box. What does not run can't forget.
- **A notice that using MyCato means agreeing.** That is not a clear act, and nobody can say no to it.
- **One box for everything, reports and online backup too.** Nobody could then have MyCato without them.
- **A box for each of those on the first screen.** People would decide on things they have not met yet.
- **A question before it is taken back.** One more step than agreeing took, for something that is undone with one press.
- **The box as a part of the welcome message, as it was first made.** It stayed there once ticked, and pushed the steps
  for connecting a Cato down.
- **The sheet sliding shut as soon as the box is ticked.** It would have to come up again if MyCato can't be loaded.

## Consequences

- After this version, everyone finds the sheet once, and the first screen in the place of their Catos' tabs.
- A browser that keeps nothing for the page asks on every visit.
- Whoever changes what MyCato reads, keeps or sends updates `web/privacy.html`, and decides whether to raise `POLICY`.
- `tools/diagnose` ticks the box itself, in its own browser: AULI's, with nobody else's data in it until a user lets it
  in.
- An automated browser with a new profile meets the box first.
