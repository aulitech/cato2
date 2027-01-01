# 187. What a paired device says of itself is kept with its bond

- **Status:** Accepted
- **Date:** 2027-01-01
- **Part:** Firmware, site, MyCato
- **Source:** firmware 0.33.2: src/peerinfo.c, src/bonds.c (`bonds info`), src/backup.c (`SIZE_MAX_B`), prj.conf
  (`CONFIG_BT_ATT_RETRY_ON_SEC_ERR`); netlify/lib/archive.mjs (`MESSAGE_MAX`); MyCato 0.42.2: web/archive.js, web/privacy.html

## Context

Of a paired device the Cato knew its address and name. Most computers, phones and TVs also have the Device Information Service:
maker, model, versions and more, which tell apart two devices with the same name, and help when one behaves unlike the others.
The user asked for all of it to be read after pairing, kept with the bond and reported by `bonds`, and to be in the backups;
and for a device without the service to be noted, and for what is missing of one that has it to be filled in on connection.

## Decision

- Three seconds after a device has paired, the Cato reads all ten things the service can offer, one after another, over the
  encrypted link. They are stored under `app/info/` until the bond goes. A device already paired is read when it next connects.
- It looks for the service first. A device that has none is noted as that, and not asked again until it pairs anew.
- Of one that has it, whatever it refused or left empty is noted as missing, and only that is asked for at each connection,
  until it is given. The same goes for all of it if the service had nothing in it. What was given before is kept.
- `bonds info [<number>]` shows them. `bonds` itself stays as it was.
- The stack no longer answers a refusal by asking for a better pairing.
- They are in the online backups. A Cato's backup may now be 14 kB, and a message to the site 16 kB.

## Alternatives considered

- **More lines in `bonds`.** The published MyCato refuses a list with anything more in it, and would show no devices at all.
- **Reading them at every connection.** They hardly ever change, and it would add traffic just as a device comes back. The
  price: a version shown is the one from when the device paired.
- **Leaving them out of the backups,** as they can be read again. The user wants them there.

## Consequences

- Serial numbers of paired devices, where given, are now on the Cato, in its backups, and shown to whoever may use `bonds`, a
  helper included. The privacy policy says so for the backups. A problem report does not have them.
- The site has to take the larger message before firmware that sends it is released: both go out in the same release.
- A device that wants a better pairing than a Cato can give, before it names itself, stays without a name and details.
- One that always refuses something is asked again at every connection: a few small packets, and nothing is written.
