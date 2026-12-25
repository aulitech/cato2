# 10. Roles shape the page; they do not lock the Cato

- **Status:** Accepted; Standard and Limited can set the blink pattern, on General, since [92](0092-blink-pattern-on-the-general-tab.md)
- **Date:** 2026-11-29, built-in roles 2026-12-05
- **Part:** MyCato
- **Source:** commit 7353de1; b9552b1, 0316110 (PR #20)

## Context

MyCato has many tabs, most of which a Cato user never needs. A carer or
clinician setting up a Cato for someone wants a simpler page for them.

## Decision

- A role sets each tab hidden, read only, or read and write, whether it is
  active only while connected, and whether the console is there.
- Built in, not editable: Full access, Standard (no Blink, IMU, HID, Mic or
  Roles tabs, no console) and Limited (General, TV, Pointer, Help, Start).
  Roles of one's own are made on the Roles tab in Developer mode.
- Roles are kept in the browser. They shape the page and do not lock
  anything on the Cato.

## Consequences

- A role is a convenience, not a security boundary: anyone with the browser
  can change it. Access to the Cato itself rests on the Admin Link key
  ([14](0014-the-admin-link.md)).
- In a helper session the user's page does enforce the role it gives the
  helper, command by command ([30](0030-helper-control-and-approvals.md)).
