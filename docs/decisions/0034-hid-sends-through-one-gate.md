# 34. HID reports go out through one gate the work queue waits for briefly

- **Status:** Accepted; extended by [44](0044-hid-joins-and-leaves-off-the-lock.md) (joins and leaves too)
- **Date:** 2026-12-14
- **Part:** Firmware
- **Source:** firmware 0.17.3

## Context

Record [33](0033-bluetooth-tx-notify-on-its-own-work-queue.md) moved
Zephyr's TX notify work off the system work queue, but Cato_A67E still
restarted on 0.17.1 with the pointer on. Firmware 0.17.2's crash log records
what the work queue waits for. Looked up in the build's ELF, it showed:

- **The sensor thread** (`hid_sensor_tid`): `pointer_send` → `send_to` →
  `bt_hids_inp_rep_send`. This holds the HID service's lock
  (`bt_conn_ctx_get`) through `bt_gatt_notify_cb` → `bt_att_chan_create_pdu`
  → `net_buf_alloc`, which outside the system work queue waits for a send
  buffer with no time limit.
- **The system work queue:** `d6d_send` → the HID service's notify-all →
  `bt_conn_ctx_get_by_id` → waiting for that same lock.

What record 33 missed: for hosts that take several notifications in one
packet (Apple's do, `CONFIG_BT_GATT_NOTIFY_MULTIPLE`), Zephyr packs them into
one buffer per link. It sends that buffer from a work item on the system work
queue, 1 ms later. With the work queue stuck, those buffers were never sent,
so the sensor thread never got one.

## Decision

- Every HID input report goes out through one mutex of ours, `send_lock` in
  `src/hid.c`, around both calls into the HID service (`send_to()` and
  `d6d_send()`).
- On the system work queue it is waited for 50 ms at most
  (`SEND_LOCK_WORK_MS`). Not had in time, the send fails with `-EAGAIN`, which
  callers already treat as no buffer free: the 6D report retries every 20 ms
  and the TV remote's release retries. Other threads wait as before.
- The wait is not zero. The work queue's priority is above the sensor
  thread's, so it may catch the sensor thread in the middle of an ordinary
  send. While the work queue waits, the sensor thread inherits its priority
  and finishes at once.
- `CONFIG_BT_CONN_TX_NOTIFY_WQ` from record 33 is removed: it was not the
  cause, and Zephyr marks it experimental.

## Alternatives considered

- **Turn packing off** (`CONFIG_BT_GATT_NOTIFY_MULTIPLE_FLUSH_MS=0`): the
  packed notifications would go at once instead of from the work queue. But
  packing fits several reports into one connection event on Apple hosts, and
  a work item would still wait on the HID service's lock for as long as a
  weak link takes to free a buffer.
- **Move every work item that sends a report off the system work queue**
  (6D, Tapper, the TV remote): easy to miss one now or add one later.
- **Never wait for a buffer in the sensor thread**, by counting our own
  reports in flight: this needs every sent callback to arrive, disconnects
  included.

## Consequences

- The system work queue now waits at most 50 ms for a HID send, never for
  the HID service's lock, so it keeps sending the packed notifications that
  free the buffers.
- While every buffer is taken, a work item's report can fail where before it
  would have hung the Cato. The 6D report and the TV remote's release retry.
  Tapper's presses and releases do not: one can be lost while the buffers
  are all taken, as before this change with no buffer free. Left open.
- `link buffers` counts a send that gave up on the gate as "no send buffer".
