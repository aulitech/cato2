# 91. A battery reading at each change, for every connected Cato

- **Status:** Accepted
- **Date:** 2026-12-24
- **Part:** MyCato
- **Source:** web/battery.js, web/app.js (web 0.31.1)

## Context

MyCato keeps a history of the Cato's battery level for the chart behind the
gauge. It stored a reading at each change of 1%, and every 10 minutes when
the level stayed put, but only for the Cato shown: the Catos connected
behind (decision 58) had gaps. It did not store whether the Cato was
charging, although the level reads high then.

## Decision

- MyCato stores a reading each time the level changes by 1%, and each time
  charging starts or stops, for every Cato it is connected to.
- It stores one when a connection starts too, unless the last one ended less
  than 3 minutes before and nothing changed.
- There are no more readings at set times. Instead MyCato notes every minute
  which Catos are connected, so that the chart can tell a level that held
  from a time with no connection.
- The chart draws steps, breaks the line where there was no connection, and
  shades the time spent charging. The CSV file has a charging column.

## Alternatives considered

- One reading every 15 minutes: even, but a change, such as the charger
  being plugged in, would show up to 15 minutes late.

## Consequences

- Nothing more is sent over Bluetooth: each Cato already sends its level and
  charging state to MyCato when either changes, also behind.
- A level that wavers between two values stores a reading each time. If the
  browser's storage fills up, the oldest readings go first.
- Firmware before 0.16.4 does not say whether it charges: the column is
  empty and nothing is shaded.
- The end of a connection is known to within about a minute.
