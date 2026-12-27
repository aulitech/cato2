# 33. Bluetooth's sent-packet work on a work queue of its own

- **Status:** Superseded by [34](0034-hid-sends-through-one-gate.md)
- **Date:** 2026-12-14
- **Part:** Firmware
- **Source:** firmware 0.17.1

## Context

Cato_A67E restarted again and again on firmware 0.17.0. Watching it through
remote diagnostics caught one restart. The watchdog had found that the
system work queue had not run for 8 s. The restart came 22 s after
`hid pointer on` for one host. In that time the Cato sent 891 mouse reports and
all 8 send buffers were taken ("ATT send buffers: 0 free of 8"). A second,
weak link was also connected.

It was a deadlock:

1. The sensor thread sends reports with `bt_hids_inp_rep_send()`. Nordic's
   HID service holds its connection-context lock for the whole call. Outside
   the system work queue, Zephyr waits for a send buffer without a time
   limit, so with none free the thread waits holding the lock.
2. Work items that send HID reports, such as the 6D position, Tapper and the
   TV remote, then wait for that lock on the system work queue.
3. Zephyr frees a sent packet's TX context in "TX notify" work, which by
   default runs on the system work queue. With that queue stuck, no context
   was freed, so nothing more was sent and no buffer came back.

## Decision

Set `CONFIG_BT_CONN_TX_NOTIFY_WQ=y`. TX notify work then runs on a work queue
of its own (2 KB stack, cooperative priority 8), so buffers free as the
radio sends them, whatever the system work queue is doing.

## Alternatives considered

- **Keep every HID send off the system work queue:** the 6D report, Tapper,
  the TV remote and others send from work items. Finding and moving every
  one is easy to get wrong, and a new one would bring the deadlock back.
- **Limit our own reports in flight**, like the Admin Link's 4 slots: this
  depends on every sent callback arriving, disconnects included, or the
  count leaks. It may still be worth doing so that the sensor thread never
  waits.
- **More send buffers:** a weak link fills any number in time.

## Consequences

- The circle is broken: a lock holder waiting for a buffer gets one once the
  radio sends.
- Zephyr marks the option experimental, and the build warns about it.
- The sensor thread can still wait for a buffer while holding the lock, so
  work items that send HID reports can wait too. The wait now ends once the
  radio sends. A link that sends nothing is dropped after its 6 s
  supervision timeout, still within the watchdog's 8 s.
- The new queue uses 2 KB more RAM.
