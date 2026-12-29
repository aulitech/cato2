# 153. The tabs' order is set on the Roles tab, one for every role

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.38.2: web/taborder.js, web/layout.js (`ORDER`, `arrange()`, `remember()`), web/roles.js, web/index.html (`#role-tabs`)

## Context

The tabs could be put in order by dragging them in their row. That is hard work with a head mouse, more so when the row is
wider than the window, and nothing showed that it could be done. The order they came in was the one they were made in, with
technical tabs among the everyday ones. The user asked for drag handles on the Roles tab, and for another default order.

## Decision

- **Each tab's row on the Roles tab has a handle before the name.** It can be dragged up or down. It can also be pressed:
  the row is then picked up, and goes to the row pressed next. The up and down arrow keys move it by one.
- **One order for the browser, whatever the role.** It is the one that dragging in the row of tabs sets, so the two always
  agree. It changes at once.
- **The default order:** General, Pointer, Tapper, Gestures, Movement, Game controller, TV, Archive, Cato settings, Roles, and
  last IMU, Connections, HID, Files and Mic. General stays first, and has no handle.
- **An order the user made is kept.** The new default is for who made none. A button above the handles puts the default back,
  after a question; it shows only when the order is another.
- **The last change holds between windows.** Other windows take a new order over at once. What a window keeps for another
  reason, such as the tab it shows, leaves the order as it finds it.

## Alternatives considered

- **An order for each role:** the three roles that are always there can't be changed, so most people could not set one, and
  dragging in the row of tabs would have to change a role without saying so.
- **Buttons up and down in each row:** two more targets in each of 14 rows, and a press for every place moved.
- **Dragging only:** a drag is the hardest thing to do with a head mouse.

## Consequences

- The Roles tab shows with Developer mode on. Without it, the order is still changed by dragging in the row of tabs.
- The handles stand among a role's settings, but set the order for every role. The tab's (i) says so.
