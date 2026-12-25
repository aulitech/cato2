# 96. Every text field is trimmed and cleaned

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato and its functions
- **Source:** web/textclean.js, web/shell.js, netlify/lib/common.mjs (web 0.31.2)

## Context

Each field cleaned its text its own way, or only trimmed it. Pasted text can
hold characters nobody sees: control characters, which edit a line in the
Cato's shell, and marks that turn text around to disguise it. A paired
device named "Spero's iPad" lost its apostrophe, which the shell took for a
quote.

## Decision

- web/textclean.js cleans every text field when it is left or Enter is
  pressed, with one listener for the page, so new fields are cleaned too:
  trimmed, one space for several, no control, direction or zero-width
  characters, accents in one form, no half characters. Text of several lines
  keeps its lines. The joiners that Persian and emoji need stay.
- `data-clean="ascii"` marks a field whose text goes to the Cato or is typed
  on a device: printable ASCII only, curly quotes made straight, é made e.
  `"typed"`, for text typed on a device, also keeps its inner spaces.
- What reads a field while it is being typed in cleans it the same way.
- The shell runner refuses a command with a control character, whatever it
  was made from: a line break would start a second command.
- A paired device's name is sent in quotes. A register's address and value
  must be numbers from 0 to 0xff.
- The site's functions clean reports themselves: anyone can call them.

## Consequences

- Text to type on a device (HID tab, TV shortcuts) cannot begin or end with
  a space.
- The console is not cleaned: what is typed there goes to the Cato as typed.
