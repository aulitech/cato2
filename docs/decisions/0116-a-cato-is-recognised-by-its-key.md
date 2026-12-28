# 116. A Cato is recognised by its key when the browser's id for it changes

- **Status:** Accepted; changes [58](0058-several-catos.md); after a reset the first name counts too: [128](0128-a-cato-that-does-not-answer.md)
- **Date:** 2026-12-26
- **Part:** MyCato
- **Source:** web app 0.34.2: web/links.js (`greet()`), web/app.js (`keysToTry()`, `sameCato()`), [docs/control-channel.md](../control-channel.md#2-security)

## Context

MyCato keeps a Cato's key, its tab and its battery history under the id that the browser gives
the Cato (`BluetoothDevice.id`). Chrome makes that id up, and keeps it only until Chrome is
closed, unless the flag `enable-web-bluetooth-new-permissions-backend` is on. It is off to
begin with on every system. On an Android phone, Chrome is closed often, also by Android itself.

With a new id, MyCato had no key for a Cato it knew. It set up another one, so the user had to
enter the colours again. A second tab with the same name appeared, the battery history began
again, and the old key stayed on the Cato, which has room for eight. If another MyCato had the Cato, this one
could not take over, though it had a key for it. The Mac used to develop MyCato has the flag on, so it never showed there.

## Decision

- The user chooses a Cato in the browser's list, and this browser has no key under its id. MyCato
  then asks the Cato about its other keys, one `hello` each, on the same connection. The Cato
  answers each one, and the first key it knows opens the session.
- The likeliest come first: the key of the tab that was pressed, then those of Catos with the same
  name, then the others, the newest first. At most 16 are tried. The keys of Catos that the browser
  has given an id since it started are left out: those are other Catos.
- The key, the tab, the battery history and what else is kept for the Cato then move to the new
  id. The key under the old id goes last, so a move that is cut short is finished at the next connection.
- If another MyCato has the Cato, a likely key (its tab was pressed, or the name is the same) is
  enough to offer taking over.
- If the Cato knows none of the keys, one is set up as before. If its tab was pressed and
  a Cato with the same name was chosen, that Cato has been reset: it keeps its tab.
- This is done only after a press, never when MyCato reconnects by itself.

## Alternatives considered

- **The Cato's address or serial number as its id.** A page can't see the address. A serial number
  that anyone nearby can read would let anyone follow the Cato, and it needs new firmware.
- **The name alone.** Two Catos can have the same name, and a name can be changed.
- **One key for all Catos.** Whoever got it could open them all, and one Cato could not be
  taken back without the others.
- **Asking the user which Cato it is.** They know only the name. The Cato knows for certain.

## Consequences

- After Chrome was closed, pressing the Cato's tab and choosing it in the list is enough. No colours.
- A key's id is sent unencrypted, as in every `hello`. Someone listening nearby, or the owner of
  another Cato that is connected to, could see the ids of up to 16 keys. They are random, and open nothing without the key.
- Each question takes a small part of a second.
- A browser with keys for more than 16 Catos may have to set one up again.
- Keys left on Catos by earlier versions stay there until they are removed on the Connections tab,
  or replaced as the least recently used.
