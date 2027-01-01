# 182. "All devices" is in the list of profiles

- **Status:** Accepted; changes [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md)
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/profiles.js (`shownAt()`, `pairedRow()`, `forget()`), web/controls.js (`forgetDevice()`)

## Context

Since decision 174, "All devices" was no line on the Profiles tab, as there is nothing to change in it. Then nothing on
the tab was shown as in use while it was, and nothing was selected when the tab opened. The user asked for it in the list,
read-only, and then for bins in place of the dimmed tick boxes.

## Decision

- **"All devices" is the first line, always,** also before there is a profile. It is marked "(active)" while in use, as
  the others are.
- **It can be selected like the others,** and is when the tab opens with it in use.
- **It can't be renamed or deleted, and no device can be left out of it.** So its devices have no tick boxes.
- **Each of its devices has a red bin instead, which has the Cato forget that device.** The list is every pairing there is, and the
  Connections tab shows only in Developer mode ([decision 186](0186-the-connections-tab-is-for-developer-mode.md)). A line below
  says what the bin does, and how to pair again.
- **The bin asks first.** It says that the device leaves every profile, if it is connected now, and if the Cato's pointer on it
  stops.
- **The device is looked up by its address just before it is removed.** The Cato removes by a number in its list, and the numbers
  change as devices come and go. The Connections tab does the same now.
- It is put in use at the top of the page, as every profile is.

## Alternatives considered

- **A line that can't be pressed:** it would look like the others and do nothing.

## Consequences

- One profile is always selected on the tab, and one always shown as in use.
- MyCato makes this line itself. The Cato keeps no such profile, so it takes none of the 8 places.
