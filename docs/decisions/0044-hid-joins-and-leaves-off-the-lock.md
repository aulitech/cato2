# 44. HID joins and leaves wait their turn, not on the work queue

- **Status:** Accepted
- **Date:** 2026-12-20
- **Part:** Firmware
- **Source:** firmware 0.19.2

## Context

Nordic's HID services hold a lock of their own, one for each service,
through each report sent. With the pointer or motion reports on, the sensor
thread sends from its own thread, so when every send buffer is taken it waits
there for one, with no time limit, while holding that lock. Send buffers come
free on the system work queue.

[34](0034-hid-sends-through-one-gate.md) stopped work items that send
reports from waiting long for that lock. Joining a connection to the HID
services (`bt_hids_connected()`) and taking it out (`bt_hids_disconnected()`)
take the same lock, with no time limit. They ran in the connected and
disconnected callbacks, which run on the system work queue. Cato_A67E's crash log
(firmware 0.17.3, after 33 hours) shows the result. A device disconnected
while the sensor thread was waiting for a buffer, and the work queue waited
for the lock. No buffer could come free, so the watchdog restarted the Cato.
0.19.1 still had this.

## Decision

- The callbacks only queue the change, a join or a leave, each holding a
  reference to its connection.
- A work item makes the changes in order. For each one, it needs both
  services' locks within 50 ms (the time the gate in 34 allows). If it can't
  get them, it lets the work queue run on and tries again 10 ms later.
- The held reference keeps the connection object from being reused for
  another connection until its change is made. A later connection therefore
  never meets an earlier one's leftover state.

## Consequences

- The system work queue never waits long on the HID locks, so send buffers
  keep coming free and the sensor thread's send ends.
- A connection joins the HID services a moment after it connects, not during
  the callback. Nothing can use HID before the link is encrypted, which takes
  longer.
- The queue holds two changes for each possible connection, which covers
  every connection object: one join and one leave each. If it were ever full,
  the change would be logged and dropped.
