# 188. Typing in the console and MyCato's own questions take turns

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** MyCato
- **Source:** MyCato 0.42.2: web/shell.js (`type()`, `free()`, `giveBack()`), web/app.js (`sendInput()`)

## Context

The console and the tabs share the Cato's one command line. MyCato asks the Cato things by itself, without showing it: when a
device connects or drops, and every few seconds on some tabs. Before each it cleared the line (Ctrl-U), so that it would not be
added to something half typed. What someone was typing just then was gone on the Cato, yet still on the screen, and Enter gave a
new prompt and nothing else. The slower the typing, the more often: with a head mouse, nearly always. A reply that came while
MyCato was asking was hidden with MyCato's own.

## Decision

- What is typed goes through the same queue as MyCato's commands.
- MyCato's command waits for the reply to what was entered, for 4 seconds at most: some commands run on and on.
- What is typed while MyCato's command runs is sent right after it.
- A line typed halfway is put back on the Cato after MyCato's command. On the screen nothing changes.
- A line edited with the arrows, Tab or the history can't be put back, as MyCato does not know what it says. MyCato waits
  until it is entered, or until 5 seconds after the last key. Then it is cleared, and a new prompt shows that.

## Alternatives considered

- **No questions while the console is open.** The tabs beside it would show old values.
- **Typing into a field of MyCato's, sent as a whole with Enter.** Simple and sure, but without Tab and the history, which the
  Cato does.
- **A second command line on the Cato for MyCato.** The cleanest, but it takes memory there and new firmware on every Cato.

## Consequences

- Slow typing works, with any firmware.
- The tabs can lag a little while someone types.
- A command that runs for more than 4 seconds can still lose part of its output to a question of MyCato's.
