# The archive: online backup and recovery of Catos

**Status: in progress, 2026-12-27.** Built so far: backing up a Cato, restoring a
backup to the same Cato or to another, finding a Cato without having it, seeing who
can, and deleting what is kept ([what is built](#what-is-built)). The other files are still
to come. The Archive tab shows wherever the site has its key ([decision 111](decisions/0111-the-archive-tab-shows-where-the-site-keeps-backups.md)).
Each step gets its own [decision records](decisions/README.md)
as it is made.

## What it is for

A Cato that is reset, broken or lost takes its set-up with it, and its wearer
may not be able to do that set-up again alone. The archive keeps what is
needed to bring a Cato back: online, through a new **Archive** tab in MyCato to
back up, find, recover and delete.

A Cato can only be archived while MyCato is connected to it, and once its backup
is turned on. Those connected before the archive existed are offered it when
they next connect.

## What was decided

1. The chip's unique ID, which the default name is made from, identifies a Cato.
2. All pairings are backed up.
3. Backups are encrypted with the device ID as a key.
4. Anyone with an admin connection to a Cato can restore the backups made since
   its last factory reset. Older ones are only for someone who had an admin
   connection to it before that reset, signed in.
5. The archive and MyCato never display device IDs. The Cato's serial number, which
   is its ID, stays as it is.
6. A backup goes onto another Cato only for someone who has had an admin
   connection to the original.
7. A signed-in person finds only Catos they have had an admin connection to.
   Nobody can search all of them: there is no staff access.
8. Backups are opt-in: nothing is sent until someone connected to the Cato turns
   them on. From then on it is backed up by itself.
9. Its files are included only if that is turned on. The TV buttons, which are kept in files too,
   are part of its set-up, and always included.

"Admin connection" means an open session on the Admin Link
([control-channel.md](control-channel.md)). A helper session is not one: it goes
through the user's page.

## The device ID is not secret

The ID has 64 bits, 16 hex digits. The firmware gives it as the serial number,
and goes on doing so:

- over Bluetooth, in the Device Information Service, to anything that connects,
  unpaired;
- over USB, to any computer the Cato is plugged into;
- in the log at start.

So the ID says which Cato it is, and proves nothing. Whoever knows it must get
nowhere with it:

- **Every key also needs a secret that only the site has.**
- **The Cato proves itself with a secret of its own**: the random number it makes
  at its first start and after each factory reset, 128 bits, which leaves it
  only encrypted for the site, and is never shown.

## What is kept

| Part | From | Restored |
| --- | --- | --- |
| Settings: name, light, wearer, helper, Start steps, taps, gestures and movement, game controller, motion sensor, microphone, TV | the Cato | yes |
| Pointer and report settings of each paired device | the Cato | yes, by the device's address |
| Pairings: each device's address, name and keys, and the Cato's own Bluetooth address and identity key | the Cato, sealed | yes: [tried](#pairings-can-be-restored) |
| Firmware version and build | the Cato | that version or newer |
| TV app buttons, with their pictures | the Cato, by way of MyCato | yes |
| Other files, at most 1148 KB | the Cato | if turned on |

Not kept: MyCato's keys and the Admin Link's own address (a restore that
changed them would cut off the browser doing it), the clock, the crash log,
the battery history, and what is only about one browser, such as **Dwell** on the Pointer tab.

## Keys

Each site, `main` and `preview`, has one secret of its own: the private half of a
P-256 key pair (`ARCHIVE_KEY`). Its public half is in the firmware, and the key
that encrypts what is stored is derived from it, so there is no second one
([decision 105](decisions/0105-one-archive-secret-per-site.md)).

**The Cato proves itself, and hands over its backup, in one message**
([decision 104](decisions/0104-a-backup-is-one-message-for-the-site.md)). The site
sends a random number. The Cato makes a one-time key pair, agrees a key with the
site's public key, and encrypts with it everything it has stored, its ID and its own
secret. The site's number is part of the key, so an old message is no use. It
works once, for a minute. MyCato only passes the message on: it can neither
read nor change it. The TV buttons are the exception
([decision 123](decisions/0123-tv-buttons-go-beside-the-backup.md)): MyCato, which shows them, reads them
from the Cato and sends them beside the message. The first backup tells the site the Cato's secret; from then
on, backups made under it are given only to a Cato that has it.

**Where a record is.** Under `HMAC(site's secret, ID)`, so that a list of
records gives no IDs.

**What encrypts it.** A key derived from the ID and the site's secret. The site
opens the Cato's message, and encrypts it again with this key before it is stored.
MyCato is given names and which settings differ, never a pairing's keys.

**Finding.** For each account, the site keeps a small note of each record it is noted in,
encrypted with a key derived from the site's secret alone, under a name that gives neither.
The names are read from the backups themselves, and searched in the page
([decision 114](decisions/0114-finding-a-cato-needs-only-a-sign-in.md)).

| Who gets | Can they read a backup? |
| --- | --- |
| a device ID | no |
| a copy of the site's storage | no |
| MyCato's page, or a helper's | settings and TV buttons, not pairing keys |
| the sign-in of someone who can find the Cato | its names and dates, and they can put it on a Cato they have |
| the storage and the site's secrets | yes |

The last line is AULI, as the site's operator. MyCato gives its staff no way to
find or read a backup, but decisions 6 and 7 are kept by the site's rules, not
by the encryption. Losing a site's secret loses
every backup on it, so a copy is kept offline, as for the
[signing key](../README.md#signing-key).

## Before and after a factory reset

A Cato that is passed on is reset first, and what came before is not its new
wearer's. The reset erases everything on the Cato, its files and TV buttons too
([decision 124](decisions/0124-a-factory-reset-erases-everything.md)). So
the Cato's secret is a new one after each factory reset. Its
backups, and the accounts that have had an admin connection, are kept under the
secret it had then.

- With an admin connection and no sign-in: the backups under the secret the
  Cato has now.
- Signed in: also those under any secret that account was connected during.
- Finding follows the same rule: a new owner does not find the old names.
- Restoring an older backup gives the Cato that backup's secret again.

Someone who never signed in therefore loses their own older backups by a
factory reset. MyCato says so when it offers backup, in the Archive tab while
nobody is signed in, and before a reset, and offers the sign-in in the last two.

Before a reset, MyCato asks what is to become of the online backups, and does that first
([decision 121](decisions/0121-a-factory-reset-asks-what-becomes-of-the-backups.md)):

- **Back it up now**, for someone signed in. The backup has to note their account, or MyCato
  asks again.
- **Leave them as they are.** It says who could restore them afterwards.
- **Delete them**, for a Cato that someone else will have.

With a backup that the one signed in can restore, MyCato resets with `factory_reset confirm wait`
(firmware 0.33.4): the Cato then answers no paired device until the restore, pairing is opened, or
15 minutes are over, so that none of them drops its pairing meanwhile
([decision 194](decisions/0194-a-reset-cato-waits-for-its-backup.md)).

If nobody was signed in when they were made, nobody could reach them after the reset, and they are
deleted with it. If what was chosen can't be done, MyCato asks again before it resets the Cato.

It also says to leave the Cato in its devices' Bluetooth settings if it will be restored, as a
device that has forgotten the Cato would not know the pairing that comes back. An account that
signs in is noted with the backups of each Cato that is connected and backed up,
without waiting for a change.

## Backing up

- One command (`backup`) reads everything at once, without choosing a paired device,
  which would disturb the pointer. It gives a mark made from all that is stored,
  so that asking whether anything is new costs one short command. Changed and
  changed back, the mark is the same, and nothing is saved for it.
- MyCato saves 30 s after the last change, if the mark is another. The last
  20 different backups are kept.
- The TV buttons have a mark of their own, their list's checksum, and a change of them alone is
  saved too. MyCato can read files only from the Cato shown. For another it sends the copy it has, if that is
  still what the Cato has. Otherwise the backup keeps the TV buttons of the one before it, and
  they follow when that Cato is shown.
- Not during an upgrade, a file transfer, a helper's control or a restore.
- Backup is off until it is turned on, for each Cato. The first time a Cato
  connects, MyCato offers it: what is kept, where and who can find it, with
  **Turn on** and **Not now**, equally easy to press. It is offered once; after
  that it is in the Archive tab.
- **Turn off** stops backups at once, and asks whether to delete those made.
- The choice is kept on the Cato, so it holds in every browser. A factory reset
  clears it: backup is off again, and is offered again.
- **Back up now** works with backup off too: it sends that one, and turns nothing
  on.
- With backup off, nothing is sent until a button is pressed, not even to see
  which backups there are: the message that proves the Cato is there also holds
  its settings. **Look for online backups** asks for them.

## Restoring

1. Choose a backup. MyCato lists what will change, and asks.
2. The Cato keeps a copy of itself as it is now, for **Undo**: on the Cato, as its
   backup may be off.
3. Firmware older than the backup's is upgraded first: settings are never read
   by older firmware ([decision 21](decisions/0021-no-downgrade-compatibility-until-2.md)).
4. The backup is sent to the Cato, encrypted for it alone, and checked whole
   ([decision 108](decisions/0108-a-restore-is-one-sealed-answer-applied-at-the-next-start.md)).
   Then it is kept in a file on the Cato. MyCato puts the TV buttons in place last,
   in one step, and puts back those that were there if the Cato refuses the rest. Those that were there stay on
   the Cato, for **Undo**.
5. The Cato restarts, and applies it before Bluetooth starts
   ([why](#pairings-can-be-restored)). What says
   that it is to be done goes last, so that if power is lost it is applied again from the start.
6. MyCato reconnects, reads everything again, and says what differs.

**Onto the same Cato**: an admin connection is enough, with no sign-in, for the
backups made since its last factory reset. Older ones need the sign-in.

**Onto a replacement** ([decision 110](decisions/0110-a-replacement-keeps-its-own-identity.md)):
the person signs in, and their account must have had an admin connection to the
original when a backup was made. The site seals the backup for the replacement, which
keeps its own ID, secret and online backups, and takes over the original's
settings, pairings and Bluetooth address. The original is marked as replaced: two
Catos with the same pairings would take connections from each other. If it
connects again, MyCato says so and offers to reset it to factory defaults, which
gives it a new address. Its paired devices must not forget the Cato then: they
belong to the replacement.

**If restored pairings do not work**, the device is told to connect in its Bluetooth settings: it may have stopped
trying ([what is built](#what-is-built)). If that fails, it is paired again. Its settings
wait on the Cato under its address, and apply when it is back.

### Pairings can be restored

Tried on 2026-12-26 on one Cato, with a MacBook and a TV: every stored setting was
copied to a file, the Cato was reset to factory defaults, and the file was
written back.

- **Written back before Bluetooth starts: five times out of five.** The Mac, the
  TV and MyCato reconnected with nothing done on them, 6 to 38 s after the last
  restart, and every setting was as before. Only the order of the devices in the
  list can change.
- **Written back with Bluetooth on, then restarted: once out of three.** Twice the
  Mac's key was gone afterwards, and the Mac was refused.

The reason is a race. Paired devices go on trying to connect to a Cato that was
reset. When one fails because its key is not in memory, the Bluetooth stack
deletes the stored key as well, even one just written: seen within 2 s. Hence
step 5.

In the trial, the restore left a mark and restarted; the next start wrote the
settings, removed the mark and restarted again, all before Bluetooth. The mark
goes last, so a loss of power repeats it; that was not tried.

Later the pairings of one Cato were restored on another, and worked
([what is built](#what-is-built)). Not tried: Windows, Android, iPhone or iPad.

## The Archive tab

One column, large buttons that do not move, everything reachable without typing.

- **This Cato**, when one is connected: **Back up now**, automatic backup on or off,
  its backups by date, each with **Restore** and **Delete**, and **Who can find it**, with a
  button to take each person off.
- **Find a Cato**, for someone signed in, with or without a Cato connected: the Catos that
  were backed up while they were signed in, the last backed up first. One box searches the
  Cato's name, the wearer's and the helper's as one types. A line gives the names, the last backup
  and the firmware, and says if that Cato is connected, was replaced, or was deleted. Never an ID,
  and none in an address, a file name, a log or a report.
- **One of those Catos**: its backups by date, each with **Restore** onto the Cato connected; who
  can find it; and **Delete its backups**.

The Cato proves more than a sign-in does, so it allows more
([decision 115](decisions/0115-without-the-cato-a-deletion-can-be-undone.md)):

| | With the Cato connected | With only a sign-in |
| --- | --- | --- |
| Delete its backups | at once, for good; automatic backup goes off | hidden at once, for everyone, and gone after 30 days; until then anyone who could find them, or who has the Cato, can bring them back; automatic backup stays as it is |
| Take someone off those who can find it | anyone | only oneself |

## Race conditions

| Race | Closed by |
| --- | --- |
| A device connects while its key is being restored, and the stack deletes the key | the backup is applied before Bluetooth starts |
| Two pages save one Cato | a conditional write: the older save is refused, and that page reads again |
| Settings change while being read | the Cato keeps its settings locked until all are read |
| A backup during a restore | none is taken until the restore is confirmed or given up |
| Power or connection lost in a restore | nothing is applied until all of it is there; then it is applied whole |
| Deleted while a page is saving | the save finds the record deleted, and is dropped |
| The tab moves to another Cato meanwhile | the proof names the Cato: it cannot be saved under another |
| A factory reset while a page is saving | the proof carries the Cato's secret: the save goes under the one it was read with |
| The Cato is reset before its backup is made, or another Cato is shown meanwhile | the question stays open until the backup is made, and the reset goes only to the Cato it was asked for |
| A backup is made by itself while they are deleted for a reset | one being made ends first; then automatic backup is turned off, and nothing else is done with that Cato's backups until the deletion is over, even if the question is cancelled |
| **Reset to factory defaults** is pressed while a backup is being made, or a button of the Archive tab is at work | the question waits until that has ended, and says so if it takes a moment |
| It is pressed several times before the question shows | it is asked once |
| The sign-in ends while the question before a reset is open | the site says whether the new backup notes the account; if not, MyCato asks again |
| The Cato disconnects, or another one is shown, before it is reset | MyCato says that it was not reset, and whether its backups are deleted |
| A proof used twice | the site's number is marked used, by a conditional write, before anything is done |
| The original is backed up, or its backups deleted, while one is put on another Cato | the mark that it was replaced is a conditional write, made before the backup is given out: a save keeps it, and after a deletion there is no backup to give |
| Someone else signs in while **Find a Cato** shows | the list is only shown to the account it was made for, and the site checks each request again |
| A save from before a deletion arrives after a newer one, or after a second deletion | the record keeps the time of the latest deletion, whatever is saved or deleted since |
| Deleted without the Cato while it is being saved | both are done, one on top of the other: the new backup stands beside the hidden ones |
| Someone is taken off, or the backups are deleted, while they restore, delete or bring back | the record says who may, and it is asked again in the same conditional write |
| Someone is taken off while a save notes them again | their note is made again if the record still names them |
| Brought back just as the 30 days end | one conditional write: all of them are back, or none |
| Two backups of a Cato at the same moment | each gets a date of its own: it is what tells one from another |
| Backups deleted from elsewhere, while MyCato takes the Cato for backed up | at each connection the site says whether the last backup is the Cato as it is; if not, MyCato makes one |
| Two commands to one Cato at once, one of them the backup's | MyCato sends a Cato one command at a time, and the next when it has answered |
| The TV buttons are changed while a backup is made | the backup has the list as it was read, whole, and the change sets off the next one |
| ...or were changed from elsewhere, while MyCato takes the Cato for backed up | their checksum is compared at each connection |
| ...or are changed while a backup is restored | a change made before goes to the Cato first, so that **Undo** brings it back; after that they can't be changed until the restore is over |
| The Cato refuses a restore, or does not restart, once its TV buttons are replaced | MyCato puts back those that were there |
| The connection is lost just then, and the restore is tried again | the Cato keeps the TV buttons from before the first try, and the second one does not replace them |
| Another Cato is shown while TV buttons are on their way | files go only to the Cato shown: the restore stops, with nothing changed |
| A backup is deleted while another with the same picture is saved | lists and pictures are in the Cato's record, and follow its backups in the same conditional write |

Left open:

- An original that is not connected cannot be told that it was replaced. Until it
  is, both Catos can answer the same devices.
- One backup put on two Catos at the same moment: both get it, without the warning.
- **Find a Cato** shows what the site said when it was opened. If something has changed since,
  what is pressed is refused, and the list is read again.
- If the connection is lost in the moment between the TV buttons being in place and the Cato accepting the
  settings, it has the backup's TV buttons and its own settings. MyCato says what still differs; restoring again
  completes it.
- What is due after 30 days is deleted when the site is next used, not on the day.
  Nobody can see it or bring it back in between.

## Risks

- **Privacy.** Names are kept beside a device that suggests a disability. Before
  anyone outside AULI uses it: consent, by turning it on knowing what is kept, a
  privacy notice, deletion that works, and advice on the rules that apply
  (health and disability data). The person who turns it on may be a helper: the
  offer says to ask the wearer first.
- **Never turned on.** A Cato whose backup was never turned on cannot be
  recovered. The Archive tab says so plainly for each such Cato.
- **A Cato that changes hands without a factory reset.** Its new owner has the
  previous wearer's settings and pairings on the Cato itself, and can restore the
  backups too. The guide says to reset a Cato before giving it away, and **Reset to factory
  defaults** offers to delete the online backups. A reset made without MyCato doesn't.
- **Made-up Catos.** A save needs no sign-in, so anyone can send backups of Catos
  that do not exist. They can take up space, not reach anyone's backups.
  Requests are limited ([decision 107](decisions/0107-one-encrypted-record-for-each-cato.md)): 100 a minute
  from one address, of at most 384 KB each since they can have TV buttons.
- **Pairing keys.** Whoever restores a pairing has a Cato that can type on that
  computer. This is why decision 6 matters.
- **Nobody left with access.** If a Cato is lost and nobody who had an admin
  connection to it can sign in, its backups cannot be recovered, by AULI
  either. The Archive tab says so while nobody, or only one person, can find the Cato, and
  suggests that a helper connects to it once while signed in.
- **Old accounts.** Someone who connected once, signed in, can find that Cato from then on, until they
  are taken off under **Who can find it**. That takes the Cato, or their own sign-in.
- **A browser left signed in.** Whoever uses it can find that person's Catos, and see the
  names in their backups. The guide says to sign out on a shared computer.

## What is built

- **The Cato** (`src/backup.c`): `backup`, `backup on`, `backup off`, and `backup seal`,
  which makes the message; the secret, made at the first start and after each
  factory reset. From firmware 0.33.1 the message comes whole over a busy link too
  ([decision 177](decisions/0177-a-long-reply-waits-for-the-link.md)). Firmware 0.26.0: `backup put` and `backup restore`, which take a
  backup and put it back, and `backup undo`.
- **The site** (`POST /api/archive`, `netlify/lib/archive.mjs`): `number` gives a
  number out. `save`, `list`, `delete` (one), `erase` (all), `compare` and `restore`
  each use one up, with the Cato's message. Signed in, all but `save` cover the
  backups from before a factory reset too, if the account is noted in them.
  `keep` takes back the mark that a Cato was replaced, `remove` takes someone off those who can
  find it, and `back` and `drop` bring back, or delete for good, what was deleted without the Cato.
  With a sign-in and no Cato: `find` lists the Catos the account is noted for, `hide` deletes one's
  backups for 30 days, `back` brings them back, and `leave` takes the account itself off. With one
  of those Catos, `compare` and `restore` are for a replacement.
  Each Cato's backups are one encrypted record
  ([decision 107](decisions/0107-one-encrypted-record-for-each-cato.md)), which has each list of TV buttons
  and each picture once ([decision 123](decisions/0123-tv-buttons-go-beside-the-backup.md)). It needs
  the site's key, `ARCHIVE_KEY`; without it, it says that online backup is not set up.
  `GET /api/report-config` tells MyCato whether there is one (`archive`).
- **MyCato** (`web/archive.js`), where the site has its key: the offer, **Turn on**, **Not
  now**; buttons for backing up now, automatic backup on or off, deleting all, and undoing
  the last restore; the Cato's backups, one a line, each with **Restore**
  and **Delete**; and who can find it. **Find a Cato** (`web/archivefind.js`) is for the others,
  with or without a Cato connected. A Cato that is turned on is
  looked at 5 s after it connects, 30 s after a change and every 10 minutes, the
  Catos behind the one shown included. Not over a helper session: a helper's page
  cannot make the message.
  **Reset to factory defaults** asks what is to become of the backups
  ([before and after a factory reset](#before-and-after-a-factory-reset)). The TV buttons are read from the Cato,
  and put back on it, by `web/tvstore.js`.

Tried on a Cato: a message of 751 bytes, made in 0.2 s, opened by the site's code
with every setting in it. The secret stayed the same over a restart. That a factory
reset makes a new one has not been tried yet.

MyCato and the site were tried together with a stand-in for the Cato, and the site
on preview with made-up Catos: of 20 saves, four at a time at the same moment, all
were kept; a number sent twice or three times at once worked once; a save begun
before a deletion was refused. (Netlify's local storage server cannot show this:
it does not keep two writes at the same moment apart.) With a real
Cato and the tab: **Turn on** made the first backup, and a change, then changing it
back, were each backed up by themselves about 35 s later.

Restoring was tried on the same Cato over USB, with the site's code on the
computer beside it. Two settings changed and restored, undone, and restored
again: each time every setting was exactly as it should be, the Cato was back in
about 5 s, and the Mac and MyCato reconnected by themselves. Refused, with nothing
changed: a backup with one bit changed, cut short, for another Cato, from newer
firmware, with nothing in it, with a setting it must not hold, used twice, or
overtaken by another message.

Then from MyCato, on preview, by its user: the Cato was reset to factory
defaults, and a backup from before that was restored with **Restore**. The
settings were those of that backup, the Cato had its earlier secret again, and the Mac
and the TV both connected, with no pairing refused. As it should, the Admin
Link had a new address and only the MyCato key made after the reset.

All of this was then done on a second Cato, over USB with the preview site and from
MyCato, with the same results. It also refused the first Cato's own backup. Its
only pairing was one that the Mac no longer had, so that trial says nothing about
pairings in use.

Then the second Cato replaced the first, by their user, from MyCato on preview. The
first was switched off, and its last backup put on the second with **Restore another
Cato's backup**:

- The second had every setting of the first, and the Mac and the TV were both
  connected to it within a minute of its restart, with no pairing refused. The TV obeyed a
  button pressed for it.
- It kept its own Admin Link address, MyCato key and online backups.
- Undone, it was exactly as before. The first, switched on again, had the Mac and the
  TV back, and after **Keep using this one** it was no longer marked as replaced.

The main site, cng.auli.tech, has kept backups since 26 December 2026
([decision 112](decisions/0112-online-backup-is-on-for-the-main-site.md)). With its
own key, and the second Cato over USB: a backup was made, compared with nothing
different, put back with every setting exact, and deleted. It refused a message made
for preview, and the backups on preview stayed as they were.

Finding a Cato, taking people off, and deleting without the Cato were tried with
stand-ins for the Catos and the sign-ins, not yet with real ones. The site's code was
also run with 2 to 6 requests at the same moment, 31,000 times, every step of them in a random
order. That found three races that the tests had missed, all closed: a late save that
brought back what was deleted, after a newer save or a second deletion; and an account that
was noted again just as it was taken off, and could no longer find the Cato.

Backing up, restoring and undoing the TV buttons was tried with a stand-in for the Cato that keeps files as
`src/files.c` does, and the site's own code: on the same Cato, on a replacement, after a factory reset, and with the
connection lost, the Cato refusing, no room on it, and another Cato shown, at each step.

On 27 December 2026 a third Cato was reset with firmware 0.27.1, which erases everything but the firmware
([decision 124](decisions/0124-a-factory-reset-erases-everything.md)), and restored over USB with the site's code on
the computer beside it. Without the sign-in it found nothing, as it should. With it, all 20 settings were as before to
the byte, pairings included. The choice to keep backups had to be made again.

- The TV connected again by itself.
- **The Mac did not.** It tried 3 s after the reset, was turned away as its pairing was gone, and stopped trying
  ("removed pairing info, stop always connect" in its log). After a restore it has to be told to connect, in its
  Bluetooth settings. In the trials before this one the Mac came back by itself; why is not known.

So MyCato says what to do when a restore brings pairings back, and the guide does too.

Not tried yet: whether the Mac then connects; the TV buttons in a backup of a real Cato; resetting an original that was replaced; an original and its
replacement both on; power lost in a restore; Windows, Android, an iPhone or an iPad.

## Order of work

Each step is released, and tried on a real Cato, before the next.

1. **Try restoring pairings** on one Cato, with a Mac and a TV: a test build, not
   released. Done: [it works](#pairings-can-be-restored), so all of the pairing
   work goes ahead.
2. **Back up**: the command, the proof, the secret made at each factory reset,
   the site's storage, the offer, **Turn on** and **Turn off**, deletion.
3. **The tab**: find, view, delete, and who can find it. Done.
4. **Restore** to the same Cato; then to a replacement. Done, on two Catos.
5. The offer to delete at a factory reset. Done.
6. **TV buttons**: done ([decision 122](decisions/0122-tv-buttons-are-kept-on-the-cato.md)). Then other **files**.
