# 177. A long reply waits for the link

- **Status:** Accepted
- **Date:** 2026-12-31
- **Part:** Firmware, MyCato
- **Source:** firmware 0.33.1: src/control.c (`shell_write_fn()`); MyCato 0.42.1: web/archive.js (`sealed()`)

## Context

What a command prints goes into a buffer of 4 KB, from which the Admin Link takes it. Text that did not fit was dropped. The
Cato prints faster than the radio sends, so this hit replies longer than 4 KB while the link was busy.

The message for an online backup is such a reply. A Cato with six paired devices makes one of about 5.1 KB, and it grows
with each device. With four devices connected and the pointer moving, its end was lost, and with it the prompt that tells MyCato
that the reply is complete. The backup then failed with "No reply".

## Decision

- **The command waits for room in the buffer.** Nothing is dropped while the link takes something.
- **It does not wait for ever.** After 5 seconds in which nothing was taken, the rest is dropped as before, until there is room
  again. Some commands print while they hold a lock that Bluetooth needs too. The longest wait measured on a busy Cato was 2.9 s.
- **The end of a session ends the wait,** and the next session gets none of that write. A Cato that is going down never waits.
- **MyCato waits 20 seconds for a backup's message, not 10, and asks once more.** That helps with older firmware. If it fails
  again, it says that firmware before 0.33.1 can cut the backup short.

## Alternatives considered

- **A larger buffer:** the largest message is about 14 KB of text, and the Cato has 52 KB of RAM free. It would be used for
  seconds a day.
- **Sending the backup in parts, each asked for by itself:** more to go wrong, and the Cato would have to keep it meanwhile.
- **Only trying again in MyCato:** it fails again for as long as the link is busy.

## Consequences

- Any long reply arrives whole on a busy link, such as a list of files.
- A command with a long reply can take longer on a weak link.
