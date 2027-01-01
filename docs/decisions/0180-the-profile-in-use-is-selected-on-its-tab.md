# 180. The profile in use is selected on its tab

- **Status:** Accepted; changes [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md)
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/profiles.js (`select()`, `draw()`)

## Context

Each profile on the Profiles tab had a gear, which opened its name and devices below it. Pressing the profile itself did the same,
and nothing was open at first. The user asked to remove the gear, and to open the tab with the active profile selected.

## Decision

- **A profile's line is the button.** The one pressed is selected, and its name and devices show below it, or beside the list
  where the tab is wide. One is selected at a time, and pressing it again leaves it so.
- **The tab opens with the profile in use selected,** also when that is "All devices"
  ([decision 182](0182-all-devices-is-in-the-list-of-profiles.md)).
- **When another profile comes into use, it is selected,** unless a name is being typed.
- **After a profile is deleted, the one in use is selected.** If its name was being typed, the typing ends: the rest is not for
  another profile's name.
- **Selecting a profile does not put it in use.** That stays at the top of the page
  ([decision 174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md)). The name of the one in use is coloured and ends in
  "(active)"; only the selected one has an outline. At first the one in use had a coloured line and outline too, and the user found
  the two confusing.

## Alternatives considered

- **Selecting puts it in use:** to change a profile for work, one would have to leave the one for home, and devices would be
  disconnected.
- **Keeping the one last selected:** the tab would open on a profile that is not at work.

## Consequences

- The keyboard has one stop for each profile, not two.
