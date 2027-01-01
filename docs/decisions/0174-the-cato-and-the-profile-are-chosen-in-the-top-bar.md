# 174. The Cato and the profile are chosen in the top bar

- **Status:** Accepted; changes [58](0058-several-catos.md), [89](0089-message-row-only-when-crowded.md),
  [155](0155-profiles-choose-who-gets-reports.md) and [164](0164-the-profile-is-chosen-on-each-tab.md);
  changed by [180](0180-the-profile-in-use-is-selected-on-its-tab.md) and [182](0182-all-devices-is-in-the-list-of-profiles.md)
- **Date:** 2026-12-31
- **Part:** MyCato
- **Source:** web app 0.41.1: web/catos.js, web/profiles.js (`drawChoice()`), web/topmessages.js, web/waiting.js,
  web/index.html (`.picks`, `#top-said`)

## Context

The Catos were tabs at the side, which took 190 px from every page, also with one Cato. The profile was chosen in two
places: with radio buttons on the Profiles tab, and in a list at the top of seven others. The user asked for one selector
with all remembered Catos right of "MyCato", then one for the profile, in the place of all of those. A + beside the first was
planned too; the user then asked for **Add a Cato** in the list instead.

## Decision

- **The top bar has the Cato shown:** its Bluetooth mark, name, colours and an arrow. A press opens the list of all Catos,
  each with the same and its connection in words. Choosing one shows it. The mark still connects, disconnects or forgets.
- **Add a Cato is the last line of the list,** set apart from the Catos, and stays in sight when a long list scrolls. So there
  is a list with one Cato too. With no Cato known, while a tab is open, the bar has **Add a Cato** itself.
- **The profile in use follows,** on every tab, once the Cato has a profile. Who can't change the Profiles tab can't change it.
- **The Profiles tab only makes, changes and deletes profiles.** The one in use has a coloured outline. "All devices" is no
  line there, as it has nothing to change.
- **What is said of either shows right under the bar:** why a Cato did not connect, or that a profile has no devices.
- **While the profile changes,** neither its list nor the open tab takes input, as the tab's lists are about to change.
- **In a window of 860 px or less** the two are on a line of their own, under the logo and the icons.
- **The bar's messages** (Reconnecting…) stay in its middle if they fit there. If not, they are in the middle of the free
  room between the profile and the icons, and only without that on a row of their own.

## Alternatives considered

- **The paired computers, tablets and TVs as the "devices":** asked, and the user chose the Catos. Those lists stay on the tabs.
- **The browser's own list (`<select>`) for the Catos:** can't hold the mark, which is a button, and the colours only in some
  browsers.
- **A + beside the Cato:** a press less, but one more button in the bar for something done once for each Cato.

## Consequences

- Every tab is 190 px wider on a computer.
- Showing another Cato takes two presses, not one, and the others' connections are seen only in the open list.
- What is said under the bar moves the page down while it shows.
- The profile can be changed from every tab, also from those that don't depend on it.
