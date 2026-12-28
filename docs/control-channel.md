# The Control channel: MyCato's own way to the Cato

Design note, December 2026. The choices left open in the first draft are
settled at the end ("Decided").

## In short

MyCato stops pairing with the Cato. Instead the Cato has a second Bluetooth
identity, used only by MyCato, that no computer or phone ever pairs. The
prototype (firmware 0.7.2, `web/bletest.html`) showed that this avoids the
Windows problem: Chrome reached it every time, including after Windows paired
the Cato afresh, which is the case that needs a Chrome restart today.

Because that identity is never paired, Bluetooth does not encrypt it. The
channel therefore does its own security. It sets up a key once, gated exactly
as pairing is today. After that, every frame is encrypted and checked.

Everything MyCato does goes over this one channel when the Cato isn't on USB:
the console, upgrades, files, orientation, battery, which side is up, and the
microphone. USB stays first. The HID control channel, the Windows workarounds
and MyCato's pairing go.

## What the prototype proved

| | Result on Windows (Chrome 158) |
|---|---|
| First connection | 1.4 to 4.5 s |
| Reconnecting | 1 to 1.4 s, 3 of 3 |
| After Windows paired the Cato afresh | 3 of 3, then 1 of 1 more, no Chrome restart |
| Echo speed, waiting for each reply | 7.6 to 14.1 kB/s both ways together |
| Pairing prompts from Windows | none |

One Windows behaviour to design for: after a page lets go of a connection,
Windows keeps the link itself up for 3 to 7 seconds. A connection made in that
window rides on the old link and drops with it. The answer is to retry a
connection that drops at once, as the test page does.

## The design

### 1. The identity

- **One-time setup:** the Cato makes a second identity once (`bt_id_create`) and keeps it with its Bluetooth settings. A factory reset makes a new one.
- **Advertising:** the identity advertises in an advertising set of its own, with the Control service in its scan response. MyCato's chooser filters on that service, so it lists only these identities.
- **Its name:** it advertises the Cato's own name, for example **Cato_F9A4**. It follows the Cato's name when that changes, cut to fit the advertising packet. (Up to firmware 0.9.0 the name ended in " CC", to tell it apart in the systems' pairing lists; since it is not discoverable it is not shown there.)
- **Its own connection:** there are five connections in all: four for computers, phones and TVs (one more than now), one kept for MyCato. The usual identity stops advertising once four devices are connected. One MyCato at a time; a second one is refused with a "busy" notice.
- **Never paired:** pairing on it is refused (as the prototype already does), and its connections are never asked to encrypt.
- **Power:** fast advertising (100 to 150 ms) for 2 minutes after start-up and after each disconnect, then every 211.25 ms, one of the intervals Apple recommends for being found quickly (firmware 0.16.3; until then 30 s, then 0.5 s, which a Mac found slowly). The prototype advertises fast all the time.

### 2. Security

Today, MyCato's access rests on Bluetooth pairing with no PIN ("Just Works"),
allowed only while **Allow new devices to pair** is on, for at most five
devices. The Control channel keeps exactly that level, and adds nothing weaker.

**Setting up a key (once per browser, per Cato)**

1. MyCato connects and sends `hello` with no key. The Cato answers that it doesn't know this browser.
2. If **Allow new devices to pair** is on and there is room, the two exchange fresh elliptic-curve public keys (ECDH, P-256). If pairing is off, the Cato refuses with a notice that MyCato turns into "On a device already paired, open the Connections tab and tick Allow new devices to pair".
3. Both work out the same 32-byte long-term key from the shared secret (HKDF-SHA-256). The Cato also gives the key a random 16-byte id, which it sends to MyCato.
4. The Cato keeps up to 8 such keys, each with the browser's label (for example "MyCato on Windows, Chrome"), in its settings. These are separate from the five Bluetooth bonds. A phone that only runs MyCato no longer uses one of those.
5. MyCato keeps the key in the browser (IndexedDB) as a key the page can use but can never read out (a non-extractable WebCrypto key), under the browser's id for the Cato.

The Cato keeps the key only once the colours it shows for the setup are
entered or it has been shaken, whichever comes first (the shake from firmware 0.12.2, the colours
from 0.16.5; up to 0.12.1 the user compared four colours blinked by the LED
with four shown in MyCato, which proved little, as a Yes was always the
answer, where now MyCato does not know the colours and the user must read
them off the Cato):

6. The `enrolled` notice ends with a flags byte; bit 0 says the Cato waits to
   be shaken, bit 1 (firmware 0.16.5) that the colours it shows may be
   entered instead; a byte after it says how many there are (4). Both are clear for the first browser, on a Cato with no MyCato
   key (new, or reset to factory defaults): that key needs neither, and is
   kept with MyCato's first sealed frame. Otherwise, the Cato waits. It
   picks 4 colours at random for this setup alone (of red, green, blue,
   yellow, cyan, magenta and white, each as likely: 2,401 possibilities),
   not its blink pattern, and its light shows them at full brightness, each
   800 ms of a 1000 ms step and 2 s dark after the last (up to 0.16.4 it
   flashed white). From firmware 0.26.1 they stay that bright while a device
   is connected or the Cato snoozes, and a device connecting meanwhile no
   longer starts them over
   ([decision 119](decisions/0119-setup-colours-always-bright.md)). A setup
   on a new connection gets new colours; wrong answers in one setup are
   checked against the same ones. MyCato asks the user to choose the same
   colours in order, with **Check**, or to shake it; and **Cancel**.
   **Check** sends `colours` (op 9): HKDF-SHA-256 with the colours' letters
   (as `blink pattern` takes them: `r` `g` `b` `y` `c` `m` `w`) as salt, the new long-term key as input
   and `cato cc colours v1` as info, 16 bytes. The colours never travel,
   and only the browser that set up this key can prove them. Right, and the
   Cato goes on as for a shake (8 below). Wrong, and it answers with a
   `colours` notice (9): [1] 0, [2..3] the seconds until it checks another
   answer (LE). The first 3 wrong answers in a row need no wait; then each
   makes the next wait 30 s, twice as long each time, up to an hour, so
   that the colours cannot be guessed one after another. An answer sent sooner is not checked: [1] 1, and
   the seconds left. Right colours, or a shake, start the count again; a
   shake is never made to wait, and the count is kept until the Cato
   restarts.
7. A shake is four swings, each turning faster than 45 deg/s and at least
   15 degrees in all, each the opposite way to the last and within 1.5 s of
   it (hid.c, from the gyroscope, about any axis): a head shake or a nod when
   the Cato is worn. Pointing turns slowly and mostly one way at a time.
8. Once the colours are entered or it is shaken, the Cato sends a `shaken` notice (8) and turns green.
   MyCato then keeps the key and opens a session with it; the Cato keeps it
   with MyCato's first sealed frame. A `hello` with the new key before the
   shake is refused (`refused`, reason 6), and the key goes if the
   connection does. MyCato gives up after 3 minutes (one minute up to
   0.16.4), or on **Cancel**, and disconnects.

What the colours and the shake protect, and what they cannot: whoever sets
up a key has to see the Cato's light or have the Cato with them, not merely
be in Bluetooth range, so a stranger
nearby cannot let themselves in, once the Cato has its first key. Until
then (new, reset, or every key removed) the first browser to connect is
let in. The colours are new for each setup and show only while it waits,
so nobody can learn them beforehand, and a guess is right once in 2,401
times, with the waits after the third wrong one. It does not check that MyCato is talking to
the real Cato: someone actively attacking at that exact moment could still
sit in between, as with Just Works pairing.

**Each connection**

1. MyCato sends the key's id and a fresh random number (`hello`). The Cato answers with its own fresh random number, or that it doesn't know that key. It can be asked again on the same connection: Chrome gives a Cato a new id each time it starts, and MyCato then asks about the other keys it has, one after another (web app 0.34.2, [decision 116](decisions/0116-a-cato-is-recognised-by-its-key.md)).
2. Both derive two session keys from the long-term key and both numbers (HKDF), one for each direction.
3. From then on, every frame is encrypted and checked with AES-128-GCM, with a 16-byte tag. Its nonce is a counter that only ever goes up, kept on both sides and never sent. Bluetooth delivers frames in order, so both sides always know the next one.
4. Any frame that fails its check, or comes out of order, ends the connection. That covers someone reading the traffic, changing it, replaying it, or taking over the connection, which on an unencrypted Bluetooth link is otherwise possible after a one-off password check.
5. A connection that opens no session within 20 seconds is let go (firmware 0.13.2): 195 seconds while a new key waits for the colours or a shake (75 up to firmware 0.16.4), and 20 again once either has happened. Otherwise a page that went away mid-handshake, or a link left over from an upgrade's restart, would hold the Admin Link from every other MyCato until the Cato restarted. MyCato connects again by itself.

**Forgetting**

- The Connections tab lists MyCato keys beside the paired devices, with **Remove**.
- A factory reset clears them, and MyCato then sets up a new key.
- **Disconnect** in MyCato keeps the key. MyCato's Settings gains **Forget this Cato**.

**Crypto in the firmware:** ECDH P-256, SHA-256 and AES are already there (Bluetooth pairing uses them). AES-GCM and HKDF are added through PSA (`PSA_WANT_ALG_GCM`, `PSA_WANT_ALG_HKDF`, `PSA_WANT_ALG_HMAC`), a few kB. **In the browser:** WebCrypto has ECDH P-256, HKDF and AES-GCM built in. It has no AES-CCM, which is why GCM is used.

### 3. The channel

One characteristic in the Control service:
- MyCato writes to it without waiting for a reply (write without response).
- The Cato sends with notifications.

Each frame is one write or notification: up to the link's ATT MTU minus 3, at most 495 bytes on the 498-byte MTU the Cato asks for (firmware 0.9.5; 244 before). A Mac hands over about one write per connection event, so the larger the frame, the faster a transfer. `link info` shows each link's MTU and radio packet sizes, and `link stats` where the last transfer's time went on the Cato. It is laid out as:

```
0       channel; bit 7 set when the sender has more of the same message
1...    payload, encrypted
last 16 GCM tag
```

before the session starts, only `hello` and the key setup travel, unencrypted.

| Channel | Carries | Direction |
|---|---|---|
| 1 shell | console text, a shell session of its own as the HID one is | both |
| 2 SMP | MCUmgr packets in pieces: upgrades, files, image list | both |
| 3 orientation | quaternion + 6D, then the game controller (7 bytes, firmware 0.20.4), while MyCato asks for it | Cato → MyCato |
| 4 status | battery %, 6D position (2 bytes), flags (bit 0: charging, firmware 0.16.4); when the session opens and on change | Cato → MyCato |
| 5 audio | the mic's ADPCM frames, while MyCato asks for them | Cato → MyCato |
| 6 changed | which topics changed, a 32-bit mask; firmware 0.9.4 (below) | Cato → MyCato |
| 0x7E notice | opened, busy, refused, pairing off, and so on | Cato → MyCato |
| 0x7F control | orientation on/off, audio on/off, close | MyCato → Cato |

It is the HID channel's protocol with the polling gone: the Cato sends when it
has something.

**Sending order (Cato to MyCato).** One thread (`control_thread()`, priority 8)
sends every frame, one at a time, sealing each just before it goes. Each time
it takes the first of these that has something (`next_locked()`):

1. a notice (the handshake, busy, shaken; also, in the clear, to a second MyCato)
2. the status (battery, 6D position, charging)
3. audio, which must keep pace; its queue holds 6 frames, and a frame finding it full is dropped where it is made
4. MCUmgr (upgrades, files)
5. the shell
6. the orientation, the newest only: a newer one replaces one still waiting
7. what changed

A long message (an MCUmgr packet, an audio frame) goes a frame at a time, and
each frame is chosen afresh, so a notice or the status can go between two
pieces of an upgrade.

At most 4 frames are in flight (`tx_credits`, given back as each is sent), so
the Admin Link holds at most half of the Cato's 8 shared send buffers, and
reports to computers always find one free (see the README's [Bluetooth: what
goes out first](../README.md#bluetooth-what-goes-out-first)). A frame is never
dropped, since both sides count frames for the nonces: with no buffer free it
is tried again every 5 ms, for as long as it takes (with a warning in the log
after 2 s). A frame waiting for one of the 4 slots waits too, for as long as
the link is up, with a warning in the log after 2 s (firmware 0.16.1; until
then it was given up on after 2 s, which ended the session, as the frames
after it could not be read, so a weak signal lost the Admin Link). Only the
link dropping ends it. `link buffers` counts all of it. A weak link is also
sent to at full power, and every link is asked for a 6 s supervision timeout
(the README's Weak links).

**What changed (channel 6, firmware 0.9.4).** When something MyCato shows
changes on the Cato, from wherever (the USB console, another MyCato, a device
pairing or connecting, a broken link appearing), the module calls
`control_changed()` with its topic: paired devices, devices connected, broken
links, MyCato keys, the name, Blink, IMU, HID and pointer, TV, Mic, and
(firmware 0.10.1) Tapper, which also covers taps and the Pointer tab's mouse
buttons (`tap panel`, firmware 0.11.1) as they wait and act, and (firmware
0.12.2, bit 11) a gesture seen while the Gestures or Movement tab watches. The
frame says only which topics changed, never what to: four bytes, one radio packet.
Changes within 250 ms go as one frame, frames at most one a second, and none
while an upgrade or file transfer runs (`link_transfer_active()`), so it never
competes with them; it is also the last thing the sender sends. A device
counts as connected once its link is encrypted, so a device with a stale
pairing, failing twice a second, changes nothing but the broken links, once.

MyCato reads again only what is in view, with the command the tab already
uses (`bonds`, `bonds broken`, `blink`…): at once if its tab shows (the name
wherever the tab is, as it shows at the top too), else when the tab is next
shown or the window comes back. One read at a time each, and one more if the
Cato says so again meanwhile. On 0.9.4 the TV tab stops asking every four
seconds for the TV coming and going, and asks only while pairing is open.
Nothing is numbered: frames on a session arrive in order, and a new session
reads everything anyway. MCUmgr flow control is as it is over Bluetooth now. MyCato keeps
at most "buffers minus one" requests in flight. The mic needs about 8 kB/s
(16 kHz, 4:1 ADPCM). Notifications alone carry several times that, but it must
be measured alongside orientation.

### 4. MyCato

- **The order of ways:** **USB**, then **Control**, then (only for firmware without the Control service) the old paired Bluetooth way. `linksChanged()` keeps choosing as now. HID goes from the list.
- **Code:** a `ControlLink` in `links.js`, modelled on `HidControl`. The orientation, battery, 6D and mic tabs get small adapters, like the existing `OrientationSource`, so they don't need to change.
- **Connect:** "USB cable" or "Bluetooth" stays. "Bluetooth" opens the chooser filtered on the Control service (plus the old filters during the migration). The first time with a Cato, the key setup runs. If pairing is off, MyCato says how to turn it on.
- **Reconnecting:** by itself, through `getDevices()`, without asking. Where the browser has no `getDevices()` (Chrome on any system without the flag), through the Catos the page connected to, until it is reloaded. After that, pressing a Cato's tab opens the browser's list. So does the tab of a Cato that did not answer, pressed again: after a factory reset it has another address ([decision 128](decisions/0128-a-cato-that-does-not-answer.md)). A connection that drops at once is tried again after a few seconds, for Windows' lingering link.

## What gets removed

### With the first Control release (nothing to migrate: none of it ever shipped to main)

| Removed | Where |
|---|---|
| The HID control channel: `src/hid_control.c`, its shell, report 8, the attribute-count increase, the MCUmgr header path, `link_keep_awake()` | firmware |
| The HID link, the one-time HID offer, waiting for HID, the HID branch after an upgrade, dropping Bluetooth when HID comes | `web/links.js`, `web/app.js` |
| `web/hidtest.html` | web |
| Windows workarounds: pair-here advice, forget + **Choose again**, **Restart Chrome**, the reconnect hint, **Through Windows** | `web/app.js`, guide, README |
| The prototype: echo service, `web/bletest.html` (`src/control_test.c` becomes the real thing) | both |
| MyCato's services on the usual identity: the console (`ble_shell.c`, Nordic UART Service), MCUmgr over Bluetooth (upgrades, files), orientation, audio and 6D. A Cato with Control firmware is reached only through Control, so these serve nothing MyCato needs. Other apps lose them: nRF Connect Device Manager and Bluetooth terminal apps no longer reach the Cato. | firmware |

### Later, once Catos have moved on

When the oldest firmware MyCato still connects to has the Control service (a decision, see below):

| Removed | Where |
|---|---|
| MyCato's paired Bluetooth way: `openServices()` and its console, upgrade, orientation, 6D, battery and mic hooks | `web/app.js` and the tabs |
| "Say yes to pairing" and the pairing advice | guide |

### What stays

- **USB:** first whenever the Cato is plugged in. It is also how a Cato on old firmware gets onto new firmware without the paired way, and, with MCUmgr over Bluetooth gone from the usual identity, the way back for a Cato whose Control channel fails: its UF2 bootloader needs no working firmware.
- **The usual identity:** the mouse, keyboard, battery level and device information for computers, phones and TVs, and its five bonds.
- **MyCato's Web Bluetooth code:** its reconnecting and choosers, pointed at the Admin Link.

## The migration

- **Firmware 0.7.0** (on main now) has no Control service. MyCato keeps the paired way for it, without the Windows workarounds. On Windows, if that way fails, MyCato suggests **Upgrade over USB**.
- **Firmware with Control:** MyCato uses Control. The first time, it sets up a key, with pairing allowed; most Catos have it on, as MyCato's own pairing needed it.
- **The usual identity:** a Cato upgraded over the paired way keeps that bond, which is harmless. The Connections tab can remove it.

## Costs and risks

| | |
|---|---|
| Flash | 399 KB of 463 KB used in the prototype. Removing the HID channel frees some; GCM and HKDF add a few kB. |
| RAM | 152 KB of 256 KB with four connections (prototype). A fifth adds a few kB; removing the usual identity's console and MCUmgr services gives some back. To be measured. |
| Power | One more advertising set; slower after 2 minutes (211.25 ms), about 35 µA more than 0.5 s, estimated. To be measured. |
| Platforms | Windows tested. To test: Mac, Android, ChromeOS. Linux needs Chrome's experimental Web Bluetooth flag, as today. |
| One MyCato at a time | A second gets "busy". Same as the HID channel. |
| Security | At setup, the Cato's colours must be entered or the Cato shaken, so only someone who can see it, or has it in hand (or on their head), can set up a key. Every frame is checked afterwards. |
| Other apps | nRF Connect Device Manager and Bluetooth terminal apps no longer reach a Cato with Control firmware. USB remains for terminals. |
| Mic over the channel | About 8 kB/s needed; to be measured with orientation running. |

## Testing

1. **Key setup:** works with pairing on; is refused with pairing off. With 8 keys kept, a new one (once confirmed) takes the place of the one used least recently (firmware 0.16.6; before, it was refused). A key from another Cato is refused. The first key is kept at once; any other only once the colours it shows for the setup are entered or the Cato is shaken; **Cancel**, or 3 minutes without either, keeps none. Wrong colours say so; a third in a row makes the next wait 30 s.
2. **Tampering:** a page that alters one byte, replays a frame or skips a counter is disconnected. The Cato logs why.
3. **Windows:** the bletest scenario (re-pairing the usual identity while MyCato is open), and reconnecting after sleep, restart and out of range.
4. **Mac and Android:** the same.
5. **Everything over the channel:** console, all tabs, an upgrade, a file upload and download, orientation, battery, 6D, a mic recording with no gaps.
6. **USB first:** plugging in moves the console to USB; unplugging moves it back.
7. **Old firmware (0.7.0):** still connects over the paired way, and can be upgraded.
8. **Five connections:** four devices at once (three computers and a TV, say) with MyCato connected as well; a fifth device is not accepted.

## Order of work

1. **Firmware:** the identity (the Admin Link), five connections, advertising and session security, the shell and SMP channels, key setup confirmed by a shake, key storage, `control keys` in the shell.
2. **MyCato:** `ControlLink`, key storage and setup confirmed by a shake, wired into `linksChanged()` in place of HID. Then remove HID, the Windows workarounds, and the usual identity's console and MCUmgr services (firmware and web).
3. Orientation, status and audio over the channel, with adapters for the tabs.
4. The Connections tab's MyCato keys, and **Forget this Cato** in Settings.
5. Guide, README, tests on Windows, Mac and Android.
6. Later: the "once Catos have moved on" removals.

Steps 1 to 3 are released together: once the usual identity's services go
(step 2), orientation, 6D and the mic have no other way than Control, and the
battery shows only through it.

## Built (firmware 0.7.3 to 0.8.2, web app 0.10.10 to 0.11.2)

What the first releases settled, beyond the design above:

- **Six connections, not five.** Four devices, the MyCato connected, and a
  second MyCato taking over from it. The Admin Link keeps advertising
  while one MyCato is connected, so that another can reach it. A second
  connection is told "busy", with the first one's name (from its key's
  label); only if its user agrees does it send "take over" with a key the
  Cato knows. The first is then sent a sealed "taken", with the second's
  name, and disconnected; the second is told "ready" and opens its session.
  A MyCato taken over does not reconnect by itself; one reconnecting by itself
  never takes over, and after "busy" leaves the Cato alone for a minute. A
  second connection that does not take over within a minute is let go.
  A browser with no key the Cato knows can't take over. It stays connected as
  the second one, and is told "ready" when the first lets go; let go after its
  minute, it connects again (web app 0.34.2,
  [decision 117](decisions/0117-a-new-browser-waits-and-is-told-why.md)).
- **The removals of "Later, once Catos have moved on" that concern the
  Cato were done at once** (0.7.7): its console (Nordic UART Service), MCUmgr
  over Bluetooth, and the orientation, 6D and audio services are gone from the
  usual identity, as is the HID control channel.
- **MyCato's paired way, and its USB console, went too** (web app 0.11.1),
  sooner than first decided. MyCato now reaches a Cato one way, Control:
  Connect's chooser is filtered to the Control service, and nothing else is
  ever connected to. Over USB it only writes firmware onto the update drive
  (`AULI-UPDAT` or `XIAO-SENSE`), the user double-tapping the white button
  for update mode; `AULI_CATO` or any other drive gets a reminder to
  double-tap. A Cato on older firmware is upgraded that way. One reason: a
  USB console opened beside the Control link could read the Cato's name
  wrongly (another program on the same port took part of it), and the Control
  link was then let go as another Cato's.
- **No pairing switch** (firmware 0.8.1, web app 0.11.2). "Allow new devices
  to pair" is gone: new devices may always pair while a bond is free, four
  at most connected at once, and a new browser may always set up a key (up
  to 8, confirmed by shaking the Cato since 0.12.2). The Cato ignores the old `app/pairing` setting, and
  still says "pairing on" in `bonds` for older MyCatos.
- **MyCato puts the Cato into update mode itself** (firmware 0.8.1, web app
  0.11.2). Upgrade or Revert over USB, with the Cato connected, sends
  `bootloader` over Control and installs on the drive when it appears. The
  Cato refuses `bootloader` without USB power (`bootloader force` overrides),
  since in update mode with no drive it would sit without Bluetooth until its
  button is pressed; MyCato then asks for the cable and tries again.
- **Operating systems try to pair with the Admin Link.** Windows and
  macOS ask to pair a few seconds after connecting, most likely because they
  see the mouse service there: the GATT database is one for both identities,
  and Zephyr checks an attribute's encryption before anything a program could
  use to hide it per connection. The pairing is refused, and since 0.7.6 the
  connection is kept, so it does no harm.
- **Not discoverable** (firmware 0.8.2). The Admin Link's advertising
  no longer carries the General discoverable flag, so the systems' own
  pairing lists, which look only for discoverable devices, should leave it
  out and show the usual identity alone; Chrome's chooser finds it by its
  service. To check on each system: the Cato listed once in the system's
  "add a Bluetooth device" list, and still in MyCato's chooser.
- **The name.** Since firmware 0.9.1 the Admin Link advertises the Cato's
  own name, as the usual identity does, without " CC": not being
  discoverable already keeps it out of the systems' pairing lists, and
  MyCato's chooser lists only Admin Links. Chrome keeps a device's name by
  its address, so a computer that saw "Cato_F9A4 CC" before may go on
  showing it. MyCato asks a chosen device for the Control service rather
  than going by its name.
- **The USB console's stalls** were the advertising restart loop of 0.7.3 and
  0.7.4 starving the system work queue, from which the USB console also sends;
  fixed in 0.7.5.

## Decided

1. **Name:** the Cato's own name, "Cato_xxxx" (firmware 0.9.1; "Cato_xxxx CC" before).
2. **Confirming a key setup:** by shaking the Cato (firmware 0.12.2). Up to 0.12.1: four colours blinked by the LED, compared by eye in MyCato.
3. **MyCato keys per Cato:** 8.
4. **When the paired way goes from MyCato:** at once (web app 0.11.1), with the USB console: Control is MyCato's only connection, USB only the update drive.
5. **The usual identity's console, MCUmgr, orientation, audio and 6D services:** dropped (firmware 0.7.7).
6. **Connections:** six: four devices, one MyCato, and a second taking over.
7. **A second MyCato:** takes over, by its user's say-so. Without a key the Cato knows, it waits for the first to let go.
