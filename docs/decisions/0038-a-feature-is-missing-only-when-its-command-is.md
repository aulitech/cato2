# 38. A feature is missing only when the shell says its command is

- **Status:** Accepted
- **Date:** 2026-12-20
- **Part:** MyCato, firmware
- **Source:** web app 0.23.3, firmware 0.18.2

## Context

MyCato's Sleep button said "Needs firmware 0.15.2" to a Cato on 0.18. It
read Snooze from `hid`, which fails until a paired device is chosen: none
paired, or several and none chosen. MyCato took any failed command as the
firmware not having the feature. Most of its other feature checks did the
same (the crash log, Tapper and its buttons, broken links, keys, Link
buffers, Calibrate, Gestures, TV, Files), and the Mic tab took any failure
to open its stream as a build without the microphone.

There was a second way to go wrong. MyCato took a command as failed if
anything in the shell's error colour came back while it ran. The firmware's
own error log lines come over the same console in that colour, so one
logged elsewhere mid-command failed the command.

## Decision

- **Errors:** only a command's own output in red fails it. Log lines are
  left out (`shell.js`, `failed()`).
- **Missing features:** a feature counts as missing only when Zephyr's
  shell says the command is: "command not found", "Please specify a
  subcommand", or "wrong parameter count" (`isMissing()`). Any other error
  is shown as the error it is.
- **The Mic tab:** it says the firmware has no microphone only when the
  Bluetooth service or stream is not there (`NotFoundError`).
- **Snooze:** `sleep` alone (firmware 0.18.2) says `snooze on|off`,
  whatever is paired. MyCato reads that first, then `hid`. If `hid` fails
  for another reason, Snooze is taken to be there and not snoozing.

## Consequences

- No more "needs firmware" or "has no ..." for a Cato that has the feature
  but cannot answer just then. The real reason shows instead.
- On firmware older than a feature, the subcommand forms (`tap panel`,
  `bonds broken`) depend on how that firmware answered an unknown word.
  Older firmware is not supported until 2.0.0, so this is left as it is.
