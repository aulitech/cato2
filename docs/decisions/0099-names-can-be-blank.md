# 99. The names on General can be blank

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato and firmware
- **Source:** web/start.js, web/controls.js, src/main.c (web 0.31.2, firmware 0.23.1)
- **Changes:** [64](0064-calibrate-as-a-guided-setup.md)

## Context

An emptied "Your name" or "Cato's name" was refused with an error, and the
old name put back. A name once given could not be taken away.

## Decision

- **Your name** and **Helping you** can both be blank. Calibrate says when the
  wearer's name is, and goes on without it.
- **Cato's name**, left blank, becomes the name the Cato first had: Cato_ and
  the last 4 digits of its serial number. The firmware does it (`name ""`),
  as only it knows the number. A Cato with no name at all could not be told
  apart in a computer's Bluetooth list, or in the browser's.

## Consequences

- With firmware before 0.23.1, a blank Cato's name is refused, and MyCato
  says to upgrade.
