<!-- MyCato's user guide, in plain English. The app shows it from the menu
     (User guide) and from Help, which gives it to Claude to check a new
     report against it. Keep it true to the app (web/) and the README.

     "##" begins a section and "###" a part of one, and the app can link to
     each: keep the headings short, and every one different. Comments with
     one word, or a word and a colon, add what the app shows and Markdown
     can't: groups of sections, parts that fold, pictures, icons and lights.
     (An icon or a light is written at the end of its line, and shows at the
     start.) web/guide.js and web/guidepics.js say which there are, and
     CONTRIBUTING.md how to write the guide. A picture is hidden from screen
     readers and from Claude, so whatever it says must be in the text as
     well. -->

# MyCato user guide

<!-- group: Start here -->

## Overview

MyCato is the app for your Cato. With it you set the Cato up, choose what it does, and install new firmware, the Cato's own software. It talks to the Cato directly, over Bluetooth.

MyCato runs in a web browser, on a computer or on an Android phone or tablet. For iPhone and iPad there is a mobile app.

### What do you want to do?

| You want to… | Go to |
|---|---|
| Connect a Cato, or find out why it doesn't connect | [Connecting](#connecting) |
| Use MyCato, or the Cato, with a phone or tablet | [On a phone or tablet](#on-a-phone-or-tablet) |
| Move the mouse pointer with your head | [Tune](#tune), then the [Pointer tab](#pointer-tab) |
| Click and drag without a mouse button | [Mouse buttons](#mouse-buttons) |
| Tap the Cato to click, press a key or control media | [Tapper tab](#tapper-tab) |
| Nod, shake or tilt your head to do something | [Gestures tab](#gestures-tab) |
| Have something done when the Cato is carried, leaned or dropped | [Movement tab](#movement-tab) |
| Use the Cato as a TV remote | [TV tab](#tv-tab) |
| Play games with it | [Game controller tab](#game-controller-tab) |
| Name the Cato, or change its colours | [General tab](#general-tab) |
| Pair it with a computer, phone or TV | [Your devices](#your-devices) |
| Remove a paired device | [Profiles tab](#remove-a-device-from-the-cato) |
| Install new firmware | [Upgrade](#upgrade) |
| Choose which devices the Cato works with, such as at work or at home | [Profiles tab](#profiles-tab) |
| Keep a backup, in case the Cato is lost or reset | [Archive tab](#archive-tab) |
| Have someone help you from somewhere else | [Helper sessions](#helper-sessions) |
| Record from its microphone | [Mic tab](#mic-tab) |
| Keep files on it | [Files tab](#files-tab) |
| Put right something that isn't working | [Common questions](#common-questions), then [Help](#help) |

### What you need

| To use MyCato on | You need |
|---|---|
| A computer | **Chrome or Edge** |
| An Android phone or tablet | **Chrome or Edge** |
| An iPhone or iPad | **The mobile app**, described below |

MyCato does not work in Safari or Firefox: they cannot use Bluetooth from a web page. A USB cable is only for installing firmware, from a computer.

### Phones and tablets

A phone or tablet can do two things with a Cato: one of them, or both.

<!-- picture: mobile | The two ways to use a phone or tablet. -->

1. **Run MyCato,** to set the Cato up. It has the same tabs and settings as on a computer, one under another.
2. **Be used with the Cato,** as with a mouse: the Cato moves its pointer, clicks, types, and controls what it plays. This needs no app, only Bluetooth.

So you can set the Cato up on a computer, and then use it with your tablet. The Cato keeps its settings, and MyCato need not be open.

### The mobile app

**For iPhone and iPad,** MyCato is an app of its own, as no browser there can use Bluetooth from a web page. It has the same tabs and settings as MyCato in a browser. It is not in the App Store yet.

**On Android** there is no app to get: MyCato runs in Chrome or Edge, and you can give it an icon on the home screen.

How to use each, and what is different there, is under [On a phone or tablet](#on-a-phone-or-tablet).

### What is where on the page

<!-- picture: page | MyCato's page, with a number for each part. -->

1. **The Cato shown.** Press it to choose another, or to add one.
2. **The profile in use.** It is there once you have made one.
3. **The rest of the top row.** Buttons for sleep, the 3D view, the battery, the console, Help and the menu.
4. **The page's tabs.** Each looks after one part of the Cato shown, such as its pointer.
5. **The tab you chose,** with its settings.
6. **The console.** A drawer showing the Cato's command line. Everything the tabs do is sent to the Cato as a command, and you can see each one there. On a narrow screen it stays hidden while MyCato knows no Cato.

### Good to know

- **The first time, there is a box to tick.** MyCato starts once you agree to its use of your data: see [The box to tick first](#the-box-to-tick-first).
- **Your changes are kept.** Every change you make on a tab goes to the Cato straight away. The Cato keeps it, also when it is restarted or upgraded, unless the tab says otherwise.
- **On a wide screen,** a tab shows its parts beside each other, in two or three columns. On a narrow one they are one below the other, in the same order. It changes by itself with the window's size.
- **Longer explanations** are behind an **(i)**: the one for a whole tab is in the tab's top right corner, and others are beside a part's heading or a setting's name. Press it to show the explanation right below, and again to hide it. MyCato remembers which you left open. To begin with, those of the Pointer, Tapper, Gestures and Movement tabs are. The (i) shows in colour while its explanation is open. <!-- icon: info -->
- **Your browser's Back button** goes back to what you saw before: another tab, another Cato, or another section of this guide. It closes a page such as Settings, and answers a question with **Cancel**. **Forward** goes on again. Back on the first thing you saw leaves MyCato. On an Android phone, the back gesture does the same.

### How to use this guide
<!-- fold -->

- **On a computer,** the sections are listed on the left, and one shows at a time. Press a name to go there. **Back** and **Next**, under each section, go to the one before and the one after.
- **On a phone,** in a narrow window, or in the Help panel, press a section's name to open it, and again to close it.
- **A row with an arrow** opens when you press it, and folds when you press it again. If what it opens does not fit, the row moves to the top. **Open all**, at the top, opens every row at once: those of the section on a computer, and the whole guide on a phone. The Help panel does not have it.
- **It opens where you left it.** For 24 hours after you last read it, the guide comes back to the same place. After that, it starts at this Overview again. Opened from [Help](#help), it shows the section about the tab you have open.
- **To search,** on a computer, type in the box above the list. It then lists only the sections and parts with those words, and marks the words in the text.
- The button beside the title hides or shows the list. You can drag the list's edge to make it wider. <!-- icon: guide-list -->

### Choose a Cato
<!-- fold -->

The top row shows the Cato you are setting up: its name, its colours, and a small Bluetooth mark. On a narrow screen it is on a line of its own.

Press the name to open the list of all your Catos. Press one in it to show that Cato, or to connect it. MyCato stays connected to the others. **Add a Cato**, the last line of the list, connects another.

The Bluetooth mark is:

- **Blue**: connected. <!-- icon: connected -->
- **Amber, pulsing**: MyCato is connecting to it. <!-- icon: connecting -->
- **Grey**: not connected. <!-- icon: away -->

Press a Cato's Bluetooth mark, in the top row or in the list, to disconnect or forget it, or, when the mark is grey, to connect or forget it.

When MyCato starts, it reconnects by itself to the Catos it knows. See [Connecting](#connecting).

While MyCato knows no Cato, a welcome message shows instead of the list and all the tabs. It says how to connect one, and has an **Add a Cato** button of its own.

### The top row
<!-- fold -->

After the logo come [your Cato](#choose-a-cato) and, once the Cato has one, the [profile](#profiles-tab) in use. Then, at the right:

- **Sleep** (a moon, the first in the row) snoozes the Cato or powers it down. See [Sleep](#sleep). It is there while a Cato is connected. <!-- icon: sleep -->
- **Orientation** (a cube) shows the Cato turning in 3D. It is there while a Cato is connected. <!-- icon: orientation -->
- **The battery gauge** shows how full the Cato's battery is.
- **Console** (a small screen with a `>` in it) shows or hides the Cato's command line. It is there with **Developer mode** on (under [Settings](#settings-and-about)), or while the command line shows. <!-- icon: console -->
- **Help** (a question mark) opens a panel with this user guide, and with a way to tell the team about a problem or an idea. Press it again to close the panel. See [Help](#help). <!-- icon: help -->
- **Menu** (three lines, at the end) opens **Settings**, **Helper**, this **User guide**, **About** and **Privacy**. <!-- icon: menu -->

Rest the pointer on a button to see what it does.

### The page's tabs
<!-- fold -->

One tab shows at a time: press a tab's name to show it. If the tabs do not all fit, the row scrolls sideways.

You can drag a tab sideways to change the order, or [use the handles on the Roles tab](#put-the-tabs-in-order), which need no dragging. General is always the first tab. When MyCato connects to a different Cato from last time, it shows the first tab.

**While no Cato is connected,** most tabs are hidden. General (for Upgrade) and Archive (to find a Cato's online backups) still work, and so does Roles when Developer mode is on. While the welcome message shows, open them from the menu; your browser's **Back** button brings the message back. Upgrade has a button in it. Help, in the top row, is always there.

**The technical tabs,** Connections, IMU, HID, Files, Mic and Roles, show only with **Developer mode** on (under [Settings](#settings-and-about)).

### Install MyCato like an app
<!-- fold -->

- **On a computer,** press the install button in the browser's address bar.
- **On Android,** open the browser's menu (three dots), choose **Add to Home screen**, then **Install**.

Once installed, MyCato opens in its own window. It also works without the internet, but not the parts that need it: the firmware list, sending reports and online backup.

## Your Cato

The Cato is small and round, with one flat end.

<!-- picture: cato | The front of the Cato, with its flat USB end down. -->

1. **The light.** It blinks the Cato's own colours, and shows what the Cato is doing. See [The light](#the-light).
2. **The white button** (the reset button). Press it once to wake the Cato. Press it twice, quickly, to put the Cato into update mode, for an [upgrade over USB](#upgrade-over-usb).
3. **The blue button** (Button 1). Press it twice, quickly, to put the Cato to sleep, and once to wake it. See [Sleep with Button 1](#sleep-with-button-1).
4. **The USB socket,** at the flat end. It charges the battery, and installs firmware over USB.

### See it from every side

<!-- picture: model | A 3D model of the Cato. Drag it to turn it, or press a side. -->

The front has the raised name **Cato**, the light and the two buttons. The back has AULI's mark. The USB socket is at the flat end.

### What X, Y and Z are
<!-- fold -->

In some places MyCato names a side of the Cato by a letter and a sign: which side is up, in the Orientation panel and on the IMU tab, and which way a tap came, on the Tapper tab.

<!-- picture: axes | The Cato's own directions, seen from its front. -->

- **X** goes from the USB end (−X) to the far end (+X).
- **Y** goes across, from the side with the two buttons (−Y) to the side with the light (+Y).
- **Z** goes through the Cato, from the back (−Z) to the front (+Z).

So **+X up** means that the Cato stands on its USB end, and **+Z up** that it lies on its back.

## Connecting

You choose the Cato once, in a list the browser shows. From then on MyCato knows it, and gives it a tab.

### The box to tick first

The first time you open MyCato in a browser, a panel slides up from the bottom of the window. It asks you to agree to MyCato's use of your data. MyCato has to read how your Cato moves, and that can say something about your health.

1. **Read the few lines** above the box: what MyCato uses, why, where it stays and who else gets it. **Privacy policy** opens all the details, and **User guide** opens this guide.
2. **Tick the box.** You can press anywhere in its frame. MyCato starts, the panel slides shut, and you can connect a Cato.

Until you tick it, MyCato is off: it looks for no Cato, sends nothing and keeps nothing.

MyCato asks once in each browser, and again only if its privacy policy changes in a way that matters. You can [take it back](#take-back-your-agreement) at any time.

### Connect a Cato

<!-- picture: connect | The first time with a Cato. -->

1. **Wake the Cato.** Make sure it is switched on and charged. If you are not sure it is awake, press its white button once.
2. **Press Add a Cato** in the welcome message. If MyCato knows a Cato already, press that one's name at the top of the page: **Add a Cato** is the last line of its list.
3. **Choose the Cato** in the browser's list, by its name (for example **Cato_F9A4**), and press the browser's **Pair** button. The list shows only Catos MyCato can connect to.
4. **Enter its colours,** if MyCato asks for them: see the next part.

When the Cato is connected, the top row shows its name and a small blue Bluetooth mark.

### Enter the colours

The first time with a Cato, MyCato sets up a key with it. On a new Cato, or one reset to factory defaults, the first browser is let in straight away. Any other browser asks you to enter the colours on the Cato's light:

1. **Watch the light.** It shows 4 colours brightly, each for a second, then 2 seconds dark, over and over. They are picked at random for each setup: they are not its usual blink pattern.
2. **Press the same colours,** in the same order.
3. **Press Check.** The light turns green and MyCato connects.

If one is wrong, MyCato says so and you can try again. After three wrong tries in a row you have to wait a little before the next.

**Or shake the Cato instead.** Turn it quickly one way and back, twice, as if shaking your head. If you wear it, shake or nod your head.

This shows that whoever is setting up can see the Cato or has it with them. The **(i)** beside the question says how to read the light, and how to shake the Cato. Press **Cancel** to stop. Nothing is kept then, or if 3 minutes go by.

### If the Cato does not connect

MyCato says why, and what to do, right under the top row, or in the welcome message, right under its **Add a Cato**, if you pressed that.

If it says that the Cato **isn't answering**, the Cato is off, asleep or too far away, or it was reset:

1. **Press its white button once,** to wake it, and keep it close. MyCato goes on listening for it, and connects by itself.
2. **If that doesn't help, choose it at the top again.** The browser's list opens: choose the Cato there too. If you close the list, MyCato goes on listening.

A Cato that was reset to factory defaults is found only the second way, because it has a new Bluetooth address. In the list it has its first name again, **Cato_** and 4 characters, unless an online backup was restored.

### If the Cato is not in the list, or the key cannot be set up
<!-- fold -->

- **Wake it:** press the Cato's white button once.
- **Check Bluetooth:** it must be on, on the computer or phone MyCato runs on. If the list stays empty, turn Bluetooth off and on again.
- **On Android,** allow Chrome to look for Bluetooth devices: in Android's Settings, open **Apps**, **Chrome**, **Permissions**, and allow **Nearby devices**. On Android 11 and older, allow **Location** instead, and turn Location on.
- **On a Mac,** allow it in System Settings, **Privacy & Security**, **Bluetooth**.
- **In the app for iPhone and iPad,** allow it in the iPhone's or iPad's Settings, under **MyCato**.
- **It may have another name:** a Cato that had older firmware may still show with **CC** at the end of its name.

**If it is still not there,** its firmware may be older than the Control channel, which MyCato needs. Upgrade it over USB: press **Upgrade** on the General tab, or **Upgrade an older Cato** in the welcome message. Then press **Add a Cato**. Firmware before 0.8.1 could also have pairing switched off, and then refuses new browsers: upgrade it over USB too.

**If all its keys are used:** the Cato keeps keys for up to eight browsers. Once all eight are used, setting up another removes the key used least recently; MyCato tells you before it happens. With Developer mode on, you can also remove one yourself on the [Connections tab](#connections-tab).

### After Reset to factory defaults
<!-- fold -->

The Cato has forgotten every device and every browser. Press **Add a Cato**, choose the Cato again from the browser's list, and set up a new key.

If MyCato still lists it, because it was reset over USB or on another computer, choose it at the top instead, and again once MyCato says that the Cato isn't answering.

Computers and phones that use it as a mouse must forget it in their Bluetooth settings and pair again. If you are going to restore an online backup, don't forget the Cato on them: see [Before a factory reset](#before-a-factory-reset).

### After you reload the page, or open the browser again
<!-- fold -->

Choose the Cato at the top, then in the browser's list, which opens. Most browsers, on computers and on Android, let a page have a Cato again only that way: once for each Cato. You don't enter the colours again: MyCato recognises the Cato.

Where the browser lets it, and in the app for iPhone and iPad, MyCato connects to the Cato it used last by itself, if it is nearby. After you disconnect, it waits until you choose the Cato again.

### If the connection drops
<!-- fold -->

When the Cato restarted, went to sleep or went out of range, MyCato connects again by itself as soon as the Cato is back.

While it is trying, the Bluetooth mark beside its name pulses amber, and the top row says **Reconnecting…**. If it has to wait before trying again, it counts down: **Reconnecting in 2s**.

- To stop trying, press the mark. It stops at once.
- To show another Cato instead, choose it in the list. It shows at once.
- If another MyCato has the Cato meanwhile, MyCato says which one under the top row, and tries again once a minute. To have it here straight away, choose the Cato at the top.
- If the Cato stays away, choose it at the top too: MyCato then says what to do.

### Several Catos
<!-- fold -->

Press the Cato's name at the top to see all the Catos MyCato knows, each with its name, the colours on its light (each a bar, like the light itself), its Bluetooth mark, and whether it is connected. Press **Add a Cato** below them to connect another from the browser's list.

MyCato stays connected to every Cato it knows and can reach. Choosing a Cato shows it in every tab at once, and the others stay connected behind it.

When a Cato comes back, MyCato reconnects it by itself. It listens for all the Catos that are away at once, and connects to each as soon as it hears it, usually within a few seconds. It connects to one Cato at a time, so that connections made together don't slow each other down.

While MyCato is connected to a Cato, MyCato elsewhere (on your phone, say) must take it over to use it. You can't change Cato during an upgrade or a helper session.

### Disconnect or forget a Cato
<!-- fold -->

Press the Bluetooth mark beside the Cato's name, at the top or in the list. MyCato asks which:

- **Disconnect** lets go of it. Its mark stays grey, and it is not connected again by itself until you choose it.
- **Forget** asks again, then throws away MyCato's key for the Cato and takes it off the list. If the Cato is connected, its key for this browser goes too; one connected behind is shown for a moment while that is done. With Developer mode on, **Forget this Cato** in Settings does the same, for the Cato shown.

A grey mark asks whether to connect the Cato or to forget it. While MyCato is connecting to a Cato, pressing its mark stops at once, without asking.

### One MyCato at a time
<!-- fold -->

Only one MyCato can be connected to a Cato: the one on your computer, say, or the one on your phone. If another one has the Cato when you connect here, there are two cases:

- **This browser has been set up with the Cato before.** MyCato asks whether to take over. If you press **Take over**, the other one is disconnected and told who took over, and does not take the Cato back by itself.
- **This browser is new to the Cato.** Then it can't take over. MyCato says **First, disconnect** the Cato, and from where. On the other computer or phone, press the Bluetooth mark beside the Cato's name, then **Disconnect**, or close MyCato. MyCato here goes on by itself as soon as the Cato is free, with the colours to enter. Leave its message open meanwhile, for up to 10 minutes; **Cancel** gives up.

### MyCato is open twice
<!-- fold -->

If MyCato is open in more than one tab or window of the same browser, the middle of the top bar says **MyCato is open twice: close one**. Two copies share the browser's one Bluetooth connection to each Cato and can stop each other connecting to it.

Close all but one. If a Cato still won't connect, quit the browser completely and open MyCato again.

### Chrome is stuck and can't reach a Cato
<!-- fold -->

Chrome on a Mac has a fault: if a Cato's link drops in the first second or two of a connection, Chrome may not reach that Cato again until Chrome is quit. MyCato avoids what it can of this. When it happens, the middle of the top bar says so, with the Cato's name.

1. Quit Chrome from its menu (**Chrome**, then **Quit Google Chrome**). Closing the tab or reloading the page is not enough.
2. Open Chrome again, and open MyCato.

The Cato itself is fine, and keeps its settings and pairings.

### How MyCato reaches the Cato
<!-- fold -->

By Bluetooth, through the Cato's Admin Link (firmware 0.7.3 or later). It is MyCato's own connection, to a second Bluetooth identity of the Cato's, which shows under the Cato's own name.

Nothing pairs with it, so it works on Windows without restarting Chrome, and it takes none of the Cato's pairings or of the connections for your computers, phones and TV.

Everything goes this way: upgrades, files, the console, the 3D orientation, the battery gauge, which side is up, and the microphone. Over USB, MyCato only installs firmware (see [Upgrade](#upgrade)).

### While MyCato waits for the Cato

After you press or change something, that tab or window takes nothing more until your Cato has answered. That is usually quicker than you notice.

If it takes longer than half a second, a message shows right below what you pressed: **Waiting for the Cato to answer…** Press **Cancel** to stop waiting. What was not sent yet is not sent. Your Cato may have done the rest already, so the tab is read again and shows what the Cato really has.

You can open other tabs meanwhile. The remote's buttons and the mouse buttons on the **Pointer** tab don't wait.

What takes longer has a **Cancel** too: an upgrade, a file, an online backup, a report and a search for logos. When it is too late to stop safely, **Cancel** turns grey or goes away.

## On a phone or tablet

MyCato runs on phones and tablets, and the Cato can be used with them. The two are separate: see [Phones and tablets](#phones-and-tablets).

### MyCato on Android

1. Open **cng.auli.tech** in **Chrome** or **Edge** on the phone or tablet.
2. Press **Add a Cato**, and choose the Cato in the list. The first time, allow the browser to look for nearby devices, if Android asks. See [Connecting](#connecting).
3. If you like, give MyCato an icon on the home screen: see [Install MyCato like an app](#install-mycato-like-an-app).

### MyCato on iPhone and iPad

There, MyCato is a mobile app of its own. It is not in the App Store yet. It has the same tabs and settings as in a browser, with these differences:

- **The first time,** the iPhone or iPad asks whether MyCato may use Bluetooth: allow it. You can also allow it later, in the iPhone's or iPad's Settings, under **MyCato**.
- **Add a Cato** opens a list of MyCato's own, with the Catos nearby.
- **To sign in,** a page opens over the app. Press **Back to MyCato** at the end.

### What needs a computer

- **An upgrade over USB.** On a phone or tablet, upgrade over Bluetooth.
- **Share screen,** in a helper session.
- **Take a screenshot,** under Help. On a phone or tablet, close the Help panel, take one with the device itself, and add it with **Add an image…** What you wrote in the panel is kept.
- **The console** in a window of its own.

### Use the Cato with a phone or tablet

1. In the phone's or tablet's own Bluetooth settings, choose the Cato.
2. In MyCato, on the [Pointer tab](#pointer-tab), choose the phone or tablet under **Device**, and press **Enable pointer**.

Android phones and tablets, and iPads, show a pointer by themselves. **An iPhone** shows one only with **AssistiveTouch** on: in the iPhone's Settings, open **Accessibility**, **Touch**, **AssistiveTouch**.

Taps, gestures, movements and the game controller are set for each device too, on their own tabs.

### Your phone and your computer take turns

Only one MyCato can be connected to a Cato, the one on your phone or the one on your computer. To go from one to the other, choose the Cato at the top in the one you want to use, then **Take over**. The first time, disconnect the other one instead: see [One MyCato at a time](#one-mycato-at-a-time).

This is only about MyCato. The Cato can be used with several phones, tablets and computers at once: see [Connections tab](#connections-tab).

## The light

The coloured light (LED) on the Cato's front tells your Catos apart, and shows what the Cato is doing.

### The Cato's own colours

The light blinks the **blink pattern** you choose on the [General tab](#general-tab): each colour for a second, then 2 seconds dark, over and over. It does so while computers, phones and TVs can find the Cato (while it is advertising).

<!-- picture: blink | A blink pattern of three colours, over and over. -->

MyCato shows the same colours beside the Cato's name at the top, so you can tell which Cato is which.

### What else it shows

At times the light shows something else instead of your pattern:

- **4 colours, brightly, a second each**: a browser is setting up its key with the Cato, and the Cato is waiting for those colours to be entered or for a shake. They are chosen at random for each setup, not your pattern. See [Enter the colours](#enter-the-colours). <!-- light: setup -->
- **Green**: the setup has worked, by the colours or a shake. <!-- light: green -->
- **Blue four times, a little brighter each time, then a rest**: nothing new can find the Cato, as four devices are connected, the most it takes. <!-- light: full -->
- **Magenta, blinking**: the Cato goes to sleep in 6 seconds (Button 1 pressed twice). Press Button 1 once to keep it awake. <!-- light: sleep -->
- **Fast red**: an upgrade is being sent to the Cato over Bluetooth. <!-- light: upgrade -->
- **Pulsing yellow**: the Cato is installing new firmware, after it restarts at the end of an upgrade. This takes about 40 seconds; the Cato is not on Bluetooth meanwhile. A Cato shows this once it has had one upgrade over USB with firmware 0.9.6 or later. <!-- light: install -->
- **Blue, white and cyan, changing**: a file is being sent to or from the Cato (Files tab, or a change of the TV tab's app buttons). <!-- light: transfer -->
- **Any of these, very dim**: the Cato is snoozing. Move your head, and it carries on. <!-- light: snooze -->

The light is **dark** while the Cato sleeps. Press Button 1 to wake it.

**What the light means**, behind the (i) beside **Blink pattern** on the General tab, shows each of these ways too, as it blinks.

### How bright it is
<!-- fold -->

| When | The light |
|---|---|
| Its own colours, with no device connected | Half brightness |
| Anything else it shows, with no device connected | Full brightness |
| A computer, phone or TV is connected | A quarter at most |
| The Cato snoozes | A tenth at most |
| The 4 colours of a setup, and the green after them | Always full brightness, so that you can read them (firmware 0.26.1 or later) |

### When it blinks faster
<!-- fold -->

For 2 minutes after the Cato starts, after MyCato connects or disconnects, and after any device disconnects, the light blinks twice as fast. MyCato finds the Cato quickest then, and quicker still in the first 30 seconds.

Pressing the Cato's button while MyCato is not connected to it starts those 30 seconds again, so MyCato connects within a second or two.

## Battery, orientation and sleep

### Battery

The gauge in the top row shows how full the Cato's battery is. While the Cato is charging over USB, a lightning bolt shows in the gauge (firmware 0.16.4 or later), and the level reads higher than it really is, until you unplug it.

When the battery is empty, the Cato switches itself off, as draining it further would harm the battery (firmware 0.33.5 or later). Plug it into USB, and it starts again by itself.

Press the gauge to see a chart of the battery level over time, up to 30 days, and to save it as a spreadsheet file (CSV).

<!-- picture: battery | The chart: shaded while the Cato was charging, broken while it was not connected. -->

The shaded parts of the chart are when the Cato was charging. The line breaks where MyCato was closed or the Cato was not connected.

MyCato keeps a reading each time the level changes by 1%, or charging starts or stops, for every Cato it is connected to, not only the one shown.

### Orientation

Press the **orientation** button (the cube) in the top row to see the Cato turning in 3D, live, in a see-through panel over the page. The panel also says which way up the Cato is. <!-- icon: orientation -->

- To move the panel, drag it by its heading. To change its size, drag its corner.
- **Your screen** is drawn beside the Cato. Press the dot on another side to move it there: that tells the Cato where your screen is, for the pointer. See [Directions](#directions).

### Sleep

Rest the pointer on the **sleep** button (the moon) in the top row, or press it, to choose how the Cato rests: <!-- icon: sleep -->

| | What the Cato does | What wakes it |
|---|---|---|
| **Snooze** | Stays on and connected, but moves no pointer and sends nothing to your devices | Moving it a little: turn your head, and it carries on |
| **Nap** | Powers down and disconnects | Being carried 6 steps, or as many as you set, or its reset button |
| **Sleep** | Powers down as far as it can and disconnects: this uses the least power | Only its reset button |

Nap and Sleep ask first. A Cato that wakes from either starts up again, as after a restart.

### More about Snooze and Nap
<!-- fold -->

**While the Cato snoozes,** the moon is lit, and the Cato's light is dimmed to a tenth. **Wake**, in Snooze's place, carries on at once.

**Wake effort,** the slider under Snooze, sets how much you have to move. To the left, a small, slow turn wakes it; to the right, only a quick one does. MyCato remembers it, and moving it while the Cato snoozes takes effect at once.

**Steps to wake,** the slider under Nap, sets how far the Cato must be carried to wake from a nap: from 1 step to 9, and 6 to begin with. MyCato remembers it.

The Cato counts whatever feels like a step. With 6 or more, moving your head should not wake it. With 1 or 2, a nod or a bump may be enough. For a Cato that travels in a bag, use **Sleep** instead: a few steps end any nap.

The sleep button shows to [roles](#roles-tab) that can change the General tab.

### Sleep with Button 1

Button 1 is normally the blue button, subject to customization: a Cato set up differently may use another button.

1. **Press it twice, quickly,** to put the Cato to sleep. Its light blinks magenta for 6 seconds first.
2. **To stay awake after all,** press the button once during that time.
3. **To wake the Cato,** press the button again.

## Tune

Sets up a Cato for the person who wears it, in four short steps, about 3 minutes in all.

### Before you start

1. If you like, enter the wearer's name first, at the top of the [General tab](#general-tab). It can be left blank: Tune says when it is, with a button to go there.
2. Press **Tune** on the [Pointer tab](#pointer-tab). Before the pointer's first use it is a large button, near the top; after that, a small one at the end of the tab. It opens in a large window of its own over MyCato.
3. Press **Begin**. It guides you one screen at a time.

### The four steps

<!-- picture: tune | What you look at on the screen, in steps 2 to 4. -->

1. **Turn off the pointer.** Press **Start**, so that nothing moves, types or clicks while the Cato is put on.
2. **Put the Cato on.** Put it on wherever it is comfortable, the same way each time, firmly enough that it cannot slip. Sit as you will use it, facing the screen, and press **Start**. Look at the green circle and keep still; shake your head a little, then nod a little; look back at the circle and keep still.
3. **Find the screen.** Wearing the Cato, press **Start**. Look at the upper circle and keep still, then look down at the lower one and hold there.
4. **Set the pointer.** Wearing the Cato, press **Start**. Eight green circles light in turn. Look at each as it lights, at your usual pace, and keep still on it until the next lights. It takes about a minute.

Afterwards, switch the pointer on, and adjust it, on the Pointer tab.

### Going from step to step
<!-- fold -->

A bar at the top shows the four steps: green for those done, and the one you are on. Each step says in a sentence or two what will happen. Under it are always the same three buttons: **Back**, **Start** and **Skip**.

- When a step is done it says so, and **Skip** becomes **Next**. **Back** goes to the step before.
- **Skip** goes on without doing the step. It stays not done, and the last screen says which steps you skipped, with a button to go to the first of them. Before its first use, the pointer needs step 4, or step 3 for Joystick.
- While a check runs, **Stop** is in the place of **Skip**.
- If something goes wrong, the step says what, and its button says **Try again**.
- At the end, **All done** has **Close**, to go back to the Pointer tab and turn the pointer on there, and **Start again**.
- Close Tune with the × or Esc at any time. A check under way stops, and what is done is kept.

What is done, and the names, are kept on the Cato, so any computer that connects to it shows them, and Tune opens where you left off.

### Step 1 in detail: the pointer off
<!-- fold -->

For every paired device, the pointer is switched off and the Cato stops sending mouse, keyboard and other input, its motion included. Switch the pointer on again afterwards on the Pointer tab, and anything else on the HID tab.

### Step 2 in detail: how the Cato sits
<!-- fold -->

The green circle shows near the middle of MyCato's window, with what to do beside it. Shake and nod a few times, staying near the circle.

The movements are small, and the circle is well away from the screen's edges, so a head mouse does not open the Dock or a hot corner.

If the Cato's tilt changed, it may have moved: fasten it more firmly and check again.

### Step 3 in detail: where the screen is
<!-- fold -->

The two green circles show one under the other, near the middle of MyCato's window. From your look down, MyCato works out which side of the Cato faces the screen, and sets it for every paired device: the pointer and the gestures go by it. The [Orientation panel](#orientation) (the cube in the top row) shows it.

If it says the movement was too small, or more of a turn to the side, try again looking straight down at the lower circle. Keep MyCato's window large, so that the circles are well apart.

### Step 4 in detail: how the settings are chosen
<!-- fold -->

This step sets the pointer for how you move, for every paired device: speed across and up and down, acceleration, dead zone, smoothing, floor and ceiling.

**What you see.** The circles light near the middle of the window: far apart, closer and close across, then down and up. The dimmed circle shows where the next one is.

**What MyCato does.** Meanwhile the Cato records how your head turns. MyCato then tries the settings on those very turns, as the Cato's pointer would move, and keeps those that would have brought the pointer onto each circle most closely, smoothly and without lag:

- **Dead zone:** just above the small movements you make while keeping still, so the pointer stays put.
- **Smoothing:** as much as your movements need and no more.
- **Speed and acceleration:** so that near and far circles are both reached.
- **Floor:** only if it clearly helps.
- **Ceiling:** a good way above your quickest move, so a sudden jerk cannot throw the pointer.

**What it tells you.** MyCato says the settings it chose, and how close the pointer would have landed, with the settings before for comparison. If your moves differed a lot from one another, it suggests doing the step again.

**For another screen.** The circles are on the screen of the computer MyCato runs on. For a device with a different screen, adjust it on the Pointer tab, or do this step again from that computer.

### Full screen
<!-- fold -->

Steps 2 to 4 run in full screen, and each says so, in a **Heads up** box, before you press **Start**.

- When one is done it stays, in full screen, with **Next** to go on to the next. After step 4, **Finish** goes back to Tune's window.
- If a step goes wrong or you press **Stop**, it stays, so you can try again.
- **Leave full screen**, under the step, or **Esc** goes back to Tune's window at any time.
- A step your helper starts runs in full screen only if you are in it already. On an iPhone the steps run in the window as it is.

### The countdown
<!-- fold -->

While a check runs, a large countdown, beside the circle and under what to do, says how many seconds are left: of keeping still on a circle, of shaking and nodding, or of holding your look down.

Keeping still takes 3 seconds. Small movements and a slow sway are fine, but a turn of more than about 5° starts it again from 3.

While MyCato waits for you to move, it says instead how long until it gives up (a minute). **Stop** ends a check part way. The top of the window says whether the Cato is moving or keeping still.

### What Tune needs
<!-- fold -->

- **Cato firmware 0.27.2 or later.** With an older one, the first step says so and leaves the pointer on. Upgrade the Cato on the General tab, then tune it.
- **No pointer:** it can stay off during steps 2 to 4, and the computer need not be connected to the Cato as a mouse.
- **A role that can change the Pointer tab:** Tune goes with it.

<!-- group: The tabs -->

## General tab

The basics of the Cato: names, colours, upgrades, restart and reset.

### Names

- **Your name** and **Helping you**, at the top: the name of the person who wears the Cato, and of the person helping, if anyone. Up to 40 characters each; either can be blank. They are kept on the Cato, and a helper session shows them.
- **Cato's name:** the name the Cato shows to computers, phones and TVs. Up to 26 letters, digits, spaces and punctuation; accents are dropped. Left blank, the Cato takes its first name again: **Cato_** and 4 letters or digits of its own.

**When you change the Cato's name,** MyCato asks first. The Cato then disconnects from your devices and MyCato for about 10 seconds, so the pointer stops, and they reconnect by themselves. That is how they learn the new name.

### How names are saved
<!-- fold -->

Each name is saved when you leave its field: press another field, elsewhere on the page, or Enter.

As in every text field, spaces before and after and characters that can't be seen are taken out. So are quotes, backslashes and extra spaces. The field shows the name as saved.

Once you change a name, a round arrow shows beside its field. It puts back the name it had when you opened the General tab, and saves that.

### Blink pattern

The 1 to 6 colours the Cato's light shows, one after the other. They show in the Cato's name box, right after the name. A new Cato, or one reset to factory defaults, starts with 4 chosen at random.

<!-- picture: colours | The Cato's name with its blink pattern, and the buttons under it. -->

- **To add a colour,** press its button: red, green, blue, yellow, cyan, magenta or white. The same colour twice in a row shows as two blinks.
- **To take the last one away,** press the delete button, right of white. With all its colours deleted, the Cato keeps the last one until you add another.

Each press is saved at once, and the Cato's light shows it. The **(i)** beside the colour buttons shows what the light means (see [The light](#the-light)).

### Restart, Upgrade and Reset

- **Restart** restarts the Cato. Nothing is lost.
- **Upgrade** opens the firmware upgrade in a window of its own: see [Upgrade](#upgrade). The button is dim when the Cato has the latest firmware (it still opens, to choose another version). A dot on it, and on the General tab, means an upgrade is on offer.
- **Reset to factory defaults** erases everything on the Cato but its firmware: its name, its paired devices, its TV buttons, the files you put on it and everything else you set.

### What a factory reset changes
<!-- fold -->

The Cato gets a new blink pattern of 4 colours chosen at random. They show beside its name in MyCato once it connects.

Afterwards, every computer and phone that was paired with it must forget it and pair again, unless you restore an online backup.

Where online backup is offered, MyCato asks first what to do with the Cato's online backups: make one now, leave them, or delete them. See [Before a factory reset](#before-a-factory-reset).

### Crash log
<!-- fold -->

Shows with **Developer mode** on (under Settings): why the Cato last restarted by itself, after a crash or because it stopped responding. The Cato always restarts by itself after a crash.

**Last start,** above the log, says when and why the Cato last started, crash or not: its reset button, waking from sleep, an upgrade, or power. It needs firmware 0.28.1.

- The log keeps only the latest crash, and is read again each time the tab shows. **Clear** empties it.
- With firmware 0.24.1 or later it says when, if MyCato has connected to the Cato since it was last switched on or restarted: that is when MyCato tells it the time.
- While you are signed in (Settings › Account), MyCato files each crash as a GitHub issue by itself, or adds it to the issue for the same crash, and says which under the log. Each crash is filed once.
- The issue holds only the log, without when it happened, and the firmware and MyCato versions: nothing about you or your Cato.

## Upgrade

Installs new firmware on the Cato. Your settings and paired devices are kept.

### Open it

On the General tab, press **Upgrade**. It opens in a window of its own, named for the Cato, and works with no Cato connected too. It also opens by itself when an upgrade starts, or when MyCato finds a Cato plugged in over USB. Close it with **Close**, the × or Escape.

It says whether your Cato is up to date. It installs the latest firmware, or the build you chose with **Select different version**. A Cato with firmware newer than the latest release (a preview build) is told so, and nothing is offered to it until you choose a build.

While an upgrade runs, the window stays open, and the rest of MyCato can't be used, so that nothing interrupts it.

### Upgrade over Bluetooth

This shows while a connected Cato can take the new firmware this way. **Press it and wait:** it takes one to two minutes. The Cato restarts by itself, and MyCato reconnects to it.

If the new firmware does not start properly, the Cato goes back to the old one.

**To stop,** press **Cancel**, at the left end of the window's bottom row. The Cato keeps the firmware it has. Once all of it has arrived and the Cato is about to install it, it can no longer be stopped.

With Developer mode on, the log below also shows how the transfer went: the frames and request sizes, the speed, and how long the Cato took to come back. A report from Help always includes them.

### Upgrade over USB

It is for a Cato that cannot take the Bluetooth upgrade, or that MyCato cannot connect to (firmware from before the Control channel, or the first Cato firmware).

<!-- picture: usb | An upgrade over USB, with no Cato connected. -->

**With no Cato connected:**

1. Press **Upgrade over USB**.
2. Plug the Cato into this computer with a USB cable that carries data, and press its white button twice, quickly. This puts it in update mode, and a drive named **AULI-UPDAT** or **XIAO-SENSE** appears.
3. Press **Choose the drive**, pick that drive, and allow access if the browser asks. MyCato installs the firmware, and the Cato restarts by itself. The next time, MyCato finds the drive by itself as soon as it appears.

**With the Cato connected,** MyCato does it all:

1. Press **Upgrade over USB**, and plug the Cato into this computer with a USB cable that carries data if MyCato asks. MyCato puts the Cato into update mode itself, and installs the firmware as soon as its drive appears.
2. The first time on a computer, press **Choose the drive** when the drive named **AULI-UPDAT** appears, pick it, and allow access. After that MyCato finds it by itself.
3. The Cato restarts with the new firmware, and MyCato reconnects to it.

**To stop,** press **Cancel** before MyCato begins to write the firmware. If the Cato is in update mode by then, it has no Bluetooth: press its white button once to leave it. MyCato says so.

### When only USB will do
<!-- fold -->

An upgrade over USB is also needed once when firmware changes how the Cato's memory is laid out, as 0.16.8 does. MyCato then offers only this.

Settings and paired devices are kept, but files kept on the Cato are erased by the move to 0.16.8, so download any you want first.

A Cato with the first Cato firmware starts afresh after this upgrade: forget it in your computer's Bluetooth settings and pair again.

### If the drive does not appear, or is not the right one
<!-- fold -->

- **No drive appears:** try another cable.
- **The browser will not let you choose it:** your computer may block USB drives. Ask your IT department.
- **You picked AULI_CATO:** that is the everyday drive of a Cato with the first Cato firmware. It is plugged in but not in update mode, and MyCato reminds you to press the white button twice.
- **Any other drive** is not the Cato's. MyCato writes only to a drive named **AULI-UPDAT** or **XIAO-SENSE**.
- **The Cato is left in update mode:** press its white button once.

### All connected Catos
<!-- fold -->

This shows in the Upgrade window while MyCato is connected to two Catos or more. It installs what Upgrade installs: the latest firmware, or the build you chose with **Select different version**, also an older one or another build.

**The list** has each connected Cato, and the version it would move to, or why it is left as it is: up to date, already running the chosen build, a different build, or one that needs an upgrade over USB.

**To start,** press **Upgrade all N Catos**, and keep them near this computer. MyCato sends the firmware to one Cato after another, the one shown first: the computer has one radio, so sending to several at the same time is no faster and loses links. Each Cato restarts and installs it while the next one receives it, so several take far less time than one after another by hand. MyCato reconnects to each: a Cato that is back from its restart is connected to again once the upload under way has ended.

**If something goes wrong:** when a Cato's link drops while it receives, MyCato waits for it to come back and goes on from where it got to, once. A Cato that fails, or is out of reach, does not stop the others. Each Cato's line says how it went, and what to do. The log below the buttons says how each went, and how far a failed one got; a report from Help includes it.

**To stop,** press **Cancel**. The Catos that have not got all of the new firmware keep the one they have. Those already restarting go on to their end.

**Meanwhile** you can't change Cato, and the other upgrade buttons wait. **Upgrade over Bluetooth**, above, still upgrades only the Cato shown.

### Several Catos, some plugged in by USB
<!-- fold -->

In All connected Catos, a Cato plugged into a computer is upgraded over USB, while the others receive theirs over Bluetooth. The list says which way each one goes. Leave it plugged in: it restarts as a drive, MyCato writes the firmware onto it, and it comes back by itself.

- **The first time,** the browser may need you to press **Choose the drive** on its line, and pick **AULI-UPDAT** or **XIAO-SENSE**.
- **A Cato that is connected to a device,** as your pointer perhaps, goes over Bluetooth until this browser knows its drive, as you could not press that button without it. To let the browser know, use **Upgrade over USB** for it once.
- **A Cato on a charger** goes over Bluetooth.
- **MyCato can't tell which computer a Cato is plugged into.** If it is not this one, turn off **Use USB for Catos that are plugged in** first.

### Select different version
<!-- fold -->

It is beside the line naming the latest firmware. It lists the two newest versions, and the latest preview build when **Show preview builds** is ticked.

- **Release notes:** each version has its own. Press the arrows on the notes to read them larger.
- **Choose** makes a build the one the Upgrade buttons install, also the older of the two. The list then folds away, and the line above it says what you chose. **Use the latest instead** goes back to the newest standard firmware.
- **Show preview builds** also lists work in progress, for testing, in the Standard build only. Preview builds may have problems.
- **Every version older than those two is obsolete,** and is not offered. A Cato that still runs one works as before, and can be upgraded.
- With Developer mode on, **Revert to the legacy firmware over USB**, at the end of the list, puts a Cato back to the legacy firmware, erasing its settings, paired devices and files.

Each version comes in a few **builds**. The one on your Cato is marked **On the Cato**.

| Build | Microphone | TV remote |
|---|---|---|
| **Standard** | Yes | Yes |
| **Remote** | No | Yes |
| **Core** | No | No |

## Connections tab

The computers, phones and TVs paired with the Cato. The tab shows with **Developer mode** on (under [Settings](#settings-and-about)). Pairing a device does not need it.

<!-- picture: links | The Cato remembers ten devices, and is connected to up to four at once. MyCato has a link of its own. -->

The Cato remembers up to ten devices (five before firmware 0.29.1). Up to four of them can be connected at the same time, and MyCato beside them. If four are connected, another one has to wait: see [Connect a fifth device](#connect-a-fifth-device).

### Your devices

- **To pair a new one,** choose the Cato in that device's own Bluetooth settings. New devices may always pair with the Cato, as long as a place is free. If the device can't find the Cato while a [profile](#profiles-tab) is in use, the last place is being kept for that profile's devices: choose **All devices** at the top of the page first. Or press **Pair a new device** on this tab, below the list. You then have two minutes, and other devices may be disconnected meanwhile to make room. For a phone or tablet, see [Use the Cato with a phone or tablet](#use-the-cato-with-a-phone-or-tablet).
- **To name one,** type in its name box, up to 14 characters, a name you will recognise. Each device has a number and a name.
- **The one connected now,** as a rule the one you are using, is marked with a small laptop icon (point at it: **Connected**), here and in every list of devices. A TV is marked **TV**.
- **Remove** makes the Cato forget a device; **Remove all** forgets them all. A removed device must also forget the Cato in its own Bluetooth settings before it can pair again. One device can also be removed on the [Profiles tab](#remove-a-device-from-the-cato), without Developer mode.

### Connect a fifth device
<!-- fold -->

When four devices are connected, choose the one you want in any list of devices: on the **Pointer**, **Tapper**, **Game controller**, **TV** or **HID** tab, or for a gesture or movement.

1. MyCato asks which of the four is to make room. The one your Cato used least recently is at the top, and already chosen. Below each name is how long it has not been used. To let another one go, press it.
2. Press **Disconnect**: the button names the device. Your Cato lets go of that one, and calls the device you chose. For half a minute no other device can take the place.
3. If the device does not come, MyCato says so, and your Cato calls the other one back. See that the device is on and near, or connect to the Cato in its Bluetooth settings.

**Cancel** leaves the connections as they are. You can still change the settings of the device you chose.

This is with **All devices** in use, and needs firmware 0.30.4. With another [profile](#profiles-tab) in use, your Cato makes room for its devices by itself.

### Broken links
<!-- fold -->

This shows only when there is a problem: a computer or phone that still has a pairing with the Cato, though the Cato no longer has it (after a reset to factory defaults, or after removing it here). Such a device keeps trying to connect and failing, which slows the Cato down, upgrades above all.

**To put it right,** open the Bluetooth settings on each one, forget (remove) the Cato, then pair it again if you want it.

- **The list:** each is listed by its name, with how often and how recently it tried. The name is the one it had on this tab, or the one the device gave, when its link last worked: the Cato remembers the last 16 devices, until it is reset to factory defaults. After a reset, a device may show without a name, and so may a phone at any time.
- **When one goes:** a device drops off the list by itself once it has not tried for 10 minutes, or as soon as it pairs properly again. The Cato starts the list afresh when it restarts.
- **Clear the list** empties it straight away; a device that keeps trying comes back.

### Browsers with MyCato
<!-- fold -->

**MyCato**, underneath, lists the browsers that reach the Cato through its Admin Link, each with a key of its own. The one you are using is marked **this browser**.

- **Remove** makes the Cato forget a browser's key. That browser sets up a new one, by entering the Cato's colours or shaking it, the next time it connects. If no browser is left, the next one to connect is let in straight away.
- The Cato keeps up to eight. With all eight used, the one used least recently is marked, and it is the one replaced when another browser is set up.

## Pointer tab

With the pointer enabled, turning the Cato moves the mouse pointer, like a presentation remote.

### Switch the pointer on

1. Under **Device**, choose the paired computer, phone or tablet.
2. **The first time,** press **Tune** and follow its steps, about 3 minutes in all. It sets the pointer for how you move. Until it is done, **Enable pointer** and most of the settings do not show. See [Tune](#tune).
3. Press **Enable pointer**. Its light is lit while it is on.
4. Turn your head. If the pointer does not suit you, tune it again: **Tune** is now a small button at the end of the tab.

**Disable pointer**, the same button, turns it off.

This tab needs Cato firmware 0.27.2 or later. With an older one it says so, and you can upgrade the Cato on the General tab (Upgrade).

### When Tune comes first
<!-- fold -->

MyCato asks you to tune the Cato once, before the pointer is first used with a device.

- **A device you pair later** does not need it. When you enable its pointer, MyCato gives it the settings of a device you already tuned, and says which. Tune again if its screen is very different.
- **For Joystick,** the first 3 of the 4 steps are enough. Press the gear, choose it under **Moves by** first, then close Tune after step 3.
- **You are not asked** if the pointer is on, if it was on before in this browser, or if its settings were already changed or synced with another device's.

### The settings

Press the gear beside **Enable pointer**, or beside the large **Tune**. <!-- icon: pointer-settings -->

They open right below it, in two sections. Press the gear again to close them. MyCato remembers, in this browser, whether they were open.

- **Pointer**: how your head moves the pointer, for the device chosen under **Device**. The next sections explain each setting.
- **On-screen controls**: how the mouse on the tab works. See [Mouse buttons](#mouse-buttons).

### Turning, or a joystick

**Moves by**, under the gear, chooses how your head moves the pointer:

<!-- picture: moves | The two ways to move the pointer. -->

- **Turning**, the usual: the pointer moves as fast as you turn your head, and stops when you stop.
- **Joystick**: tilt your head away from where it rests and the pointer keeps moving that way, faster the further you tilt. Bring your head back to stop it. It suits someone who finds it easier to hold a tilt than to turn smoothly.

Each has its own settings. Floor, Ceiling and Directions apply to both, and up and down and sideways go by the same directions.

### Settings for Turning

<!-- picture: speed | How the settings shape the pointer's speed. -->

- **Speed X** and **Y**: how far the pointer moves for each degree you turn the Cato, sideways (X) and up and down (Y).
- **Acceleration**: with it, slow turns move the pointer a little, for precise work, and fast turns move it a lot, to cross the screen. The number is the turning speed at which the pointer moves at the set speed. 0 turns acceleration off.
- **Dead zone**: turns slower than this are ignored, so a small tremor or shake does not move the pointer. Raise it if the pointer drifts or jitters. It goes in tenths of a degree per second, such as 1.5; 2 is the usual. Below 1, the sensor's own drift can move the pointer while you keep still, and the tab warns you.
- **Smoothing**, 0 to 10: smooths out small jerks and tremor, most in slow, careful turns; fast turns still follow closely. Higher is smoother but the pointer lags a little more behind your head. 5 is the usual; 0 turns it off.
- **Floor** and **Ceiling**, in counts a second: once you turn faster than the dead zone, the pointer moves at least as fast as the floor, so slow turns are not too slow; and never faster than the ceiling, however fast you turn. 0 means none. The floor stays below the ceiling.

If the pointer creeps by itself, let the Cato rest still for a second or two: it then corrects itself.

### Settings for the joystick
<!-- fold -->

- **Dead zone**, in degrees: tilting less than this moves nothing (5 is the usual). While your head rests inside it, the joystick slowly takes where your head is as the middle, so it does not drift. The Game controller tab's stick has the same dead zone.
- **Speed**: how fast the pointer moves for each degree you tilt past the dead zone.
- **Acceleration**, in degrees: with it, a small tilt moves the pointer slowly, for precision, and a big one fast; the speed applies at this tilt past the dead zone. 0 turns it off.
- **Center**, a button under **Enable pointer**: takes where your head is now as the middle. It does this by itself when the joystick starts and when the Cato wakes from Snooze. A tap or gesture can do it too: choose **Center joystick** on the Tapper, Gestures or Movement tab.

### Directions
<!-- fold -->

- **Automatic, from gravity** works however the Cato is held or worn, as long as it knows where your screen is. Show it in the [Orientation panel](#orientation): a screen is drawn beside the Cato, and pressing the dot on another side moves it there.
- **Fixed gyroscope axes** lets you choose by hand which turn moves the pointer which way.

### Each device has its own settings
<!-- fold -->

- **Device** is the paired device the settings and buttons are for; each has its own.
- **Every list of devices starts on the one you used last,** if it is in the [profile](#profiles-tab) in use. So a device you choose here is chosen on the Tapper, Game controller and HID tabs too, and for gestures and movements. If it is not in the profile, the lists start on the one you used before it. The TV tab keeps to its own TVs.
- **Sync**, under the gear, keeps this device's pointer settings and another's the same: speed, acceleration, dead zone, directions and where the screen is, but not whether the pointer is enabled. Choosing a device copies its settings here. From then on, a change on either device changes both, and any other device synced with them. While synced, a warning under Sync names the devices a change here also changes. Choose **None** to stop syncing this device.
- The buttons and modifier keys are not synced. Guard, Idle and Focus are the same for every device.

### What Enable pointer changes elsewhere
<!-- fold -->

- It also switches on the **Mouse** report (HID tab), which carries the pointer's movement. Ticking **Mouse** on the HID tab does not enable the pointer, and unticking it disables the pointer.
- It turns that device's game controller off, if it was on (Game controller tab): a device has one or the other.

## Mouse buttons

On the Pointer tab, to the right of **Enable pointer** or below it, is a mouse with a button for each mouse action. With it you can click, double-click, drag and scroll without a mouse button.

<!-- picture: mouse | The Pointer tab's mouse. -->

### What each button does

Each button's icon is a small mouse. The part filled in is the button it uses: left, right, or the wheel in the middle. The mark is the action:

- **One dot**: a click.
- **Two dots**: a double-click.
- **An arrow down**: a hold, to drag.
- **Arrows up and down**: the wheel, to scroll.

Point at a button to see its name. The left and right buttons are named **primary** and **secondary**, by **Hand** (press the gear): set it as your computer has it. Right-handed, the primary button is the left one; left-handed, it is the right one.

### Click, drag or scroll

The buttons act for the device chosen under **Device**, but not straight away, so that you can point at what you want first:

<!-- picture: guard | From your press to the click. -->

1. **Press a button.** It lights up, and the text under the mouse says what to do.
2. **Move the pointer** to where the action should happen, within the **Guard** time.
3. **Keep still.** Once the pointer has been still for the **Idle** time, the action happens there.

**Hold** then keeps the button down while you move (a drag) and lets go once you keep still for a second. **Wheel** scrolls as you move up and down, and stops once you keep still for a second.

**To cancel,** press the lit button again before the guard time is over. Press another to change your mind. After that the buttons ignore clicks until the action is done, since its own click may land on them.

### Hold Shift, Control or another key as you click
<!-- fold -->

Before you press the mouse button, press the keycaps above the mouse: Control, Shift, Alt or Option, and the Windows key or Command. For example, Shift for a Shift-click.

- Each keycap's left half is the left-hand key and its right half the right-hand one: point at a half to see which.
- The half you choose lights up. Press it again to turn it off.
- It stays lit while the action waits (you can still change it then), and turns off when the action is done. A locked button holds them each time, until you unlock it.
- The keys are held down from just before the action until it is done, and then let go.

### Guard, Idle and Focus
<!-- fold -->

Press the gear beside **Enable pointer**: they are under **On-screen controls**, with **Hand** and **Dwell**. Point at each to see what it does. They can be set whether the pointer is enabled or not.

- **Guard** and **Idle** are in milliseconds, up to 9999 (Idle up to 5000).
- **Focus** is for acting in another window. When ticked there is no guard time: after you press a button, it waits for the pointer to leave the MyCato window, then for the pointer to keep still for the Idle time. The Cato then clicks the primary button once where the pointer stopped, to bring that window forward, and does the action 0.7 seconds later.

Keeping still means the Cato keeps still. With the pointer enabled, that is the pointer not moving. With it disabled, it is the Cato not turning, so the buttons also work with another pointer, such as a head mouse, while you wear the Cato.

### Dwell: work the tab without clicking
<!-- fold -->

**Dwell** is under the gear, in **On-screen controls**. When it is ticked, resting the pointer on any control of the Pointer tab for the Idle time works it, so you need not click.

- Buttons and keycaps are pressed (they fill up as you rest on them), tick boxes ticked, and number boxes take your typing. Lists open as a menu: rest on one of its items to choose it.
- A control worked this way is not worked again until the pointer leaves it, and only moving the pointer onto a control starts a dwell.
- This is kept for this browser.

### Lock a button, to click again and again
<!-- fold -->

Choose a mouse button near its bottom edge (the bottom fifth) to lock it. It stays lit in a paler green.

Its action then happens once the pointer leaves the MyCato window and rests, and again each time the pointer moves and rests outside the window, so you can click, double-click or drag again and again. When the pointer comes back into MyCato, the next one is called off until it leaves again.

Press any mouse button to unlock it.

### The buttons, or taps
<!-- fold -->

The buttons act for one device. Taps are different: they act for every connected device that has them enabled, each with its own actions. See the [Tapper tab](#tapper-tab).

## Tapper tab

Tap the Cato one to four times to make it click, press a key or control media, for each paired device as you choose.

### Choose what taps do

1. Choose the paired device under **Device**. Each has its own actions. The list starts on the device you used last, on any tab.
2. Press **Enable taps**, so its light is on. Press it again, as **Disable taps**, to turn them off for that device.
3. For **1 tap**, **2 taps**, **3 taps** and **4 taps**, choose what each does.

- **Left button** or **Right button**: **Click**, **Double-click**, or **Hold until still**, which holds the button down while you move the pointer with the Cato (to drag), and lets go once the pointer has been still for a second.
- **Middle button**: **Click**, **Double-click**, or **Wheel until still**: moving the Cato up and down scrolls, until it has been still for a second.
- **Keys**: select the box, then press the keys together, as you would to use them, for example Control, Shift and T: they show as keycaps. Up to six keys and any modifiers, left and right ones told apart. Some combinations the computer keeps for itself (such as Command-Tab) cannot be taken this way.
- **Media control**: play/pause, volume, next track and more.
- **Sleep**: the Cato goes to sleep a second later, **Until moved** or **Until the reset button**.
- **Center joystick**: the joystick takes where your head is now as the middle (see [Turning, or a joystick](#turning-or-a-joystick)). Cato firmware 0.20.2 or later.

### Make taps count reliably

<!-- picture: taps | The Cato waits for another tap before it counts them. -->

Press the gear beside **Enable taps** for the two settings. They are the same for every device. MyCato remembers, in this browser, whether they were open. <!-- icon: pointer-settings -->

- **Longest wait**: how long the Cato waits for another tap before it counts them, in milliseconds (100 to 1500). Shorter is quicker to act; longer is easier to tap.
- **Hardness**: how hard a tap must be. 1 is the lightest touch, 31 the hardest knock.

**To try it,** tap the Cato while this tab shows. The line below the two settings shows the last taps: how many, and the direction of each, such as **−Z** (a knock on the front) or **+X** (see [What X, Y and Z are](#what-x-y-and-z-are)). Use it to find a tap that counts reliably.

### When the Cato listens for taps
<!-- fold -->

Only while a device with taps enabled is connected, or while this tab shows. Listening runs its motion sensor faster, which uses a little more battery.

### Taps and the game controller
<!-- fold -->

While a device's game controller is on, its taps press game controller buttons instead ([Game controller tab](#game-controller-tab), **Buttons**), and what you choose here waits until its pointer is on.

From Cato firmware 0.21.1 the choice **Game controller button** is gone from this tab: the game controller's buttons are set on the Game controller tab. An action set to it before still shows.

## Gestures tab

Try the gestures of your head that the Cato can recognise, to find out which work well for you, and choose what they do.

Taps are on the [Tapper tab](#tapper-tab). Walking, and carrying, leaning or dropping the Cato, are on the [Movement tab](#movement-tab).

### Try them

While this tab shows, the Cato looks for gestures. When it sees one, that gesture's box lights up for a moment, with how many times it has been seen and the details of the last one. Hover over a box to see how to make its gesture.

Two icons come right after the name in each box:

- **What it does**: gives the gesture an action. <!-- icon: gesture-does -->
- **How easily**: makes it easier or harder to set off, the same for every device. <!-- icon: gesture-tune -->

At the top of the tab:

- **Pause**: stops looking for gestures. Nothing is counted or listed until you press it again. <!-- icon: gesture-pause -->
- **Start**: the same button while it is paused. It goes on from the counts you had. <!-- icon: gesture-start -->
- **Reset the counts**: empties this tab's counts and its **Seen** list. <!-- icon: gesture-reset -->
- **Defaults**: puts the settings of every gesture on this tab back.

**Seen**, under the boxes, opens the list of what was seen, newest first.

Pausing changes only this tab. A gesture you gave an action goes on doing it.

### Gestures of your head

Made for wearing the Cato on your head:

- **Nod**: down and up. <!-- thumb: nod -->
- **Shake**: side to side, past the middle. <!-- thumb: shake -->
- **Head tilt**: ear towards a shoulder and back. <!-- thumb: head-tilt -->
- **Roll and hold**: ear towards a shoulder, staying there a second or more. <!-- thumb: roll-hold -->
- **Flick**: a quick turn and straight back: up, down, left or right. <!-- thumb: flick -->
- **Look and hold**: a turn, then stay still. <!-- thumb: look-hold -->
- **Double nod**: nod twice. <!-- thumb: double-nod -->
- **Double flick**: two flicks the same way, close together. <!-- thumb: double-flick -->
- **Circle**: draw one with your nose, either way round. <!-- thumb: circle -->

Up and down, left and right, go by the pointer's forward direction: set it in the [Orientation panel](#orientation) first.

Pointing somewhere and stopping is the same movement as **Look and hold**, so that one also shows when you just point.

### Choose what a gesture does

Press the first icon after the gesture's name. <!-- icon: gesture-does -->

A window opens, laid out as the Pointer tab:

1. Choose the paired device under **Device**. The list starts on the device you used last, on any tab.
2. Press the large button, such as **Enable Nod**. Every gesture starts off, for every device. The button's light is on while the gesture is on, and pressing it again turns the gesture off. That leaves the other devices as they are, and keeps what you chose for when you turn it back on.
3. Choose an action for the gesture, or one for each way where it has a direction: up, down, left and right for flicks, double flicks and look and hold; left and right for head tilt and roll and hold; clockwise and anticlockwise for circles.
4. Press **Done**. Nothing changes on your Cato until you do. You can choose for several devices first. **Cancel**, or Escape, leaves everything as it was.

The actions are those of the [Tapper tab](#tapper-tab): a button's click, double-click or hold, the wheel, keys, a media control, sleep, or **Center joystick**.

A gesture does its action on every connected device it is set for, at once. Each box lists the actions its gesture does, one per line, with the device's name if you have paired several.

### Choose gestures you don't make by accident
<!-- fold -->

- Pointing can look like a gesture, look and hold above all, and quick pointing like a flick. Choose gestures you would not make while pointing, or make them harder to set off with their gear.
- A gesture does nothing while a hold or the wheel is under way, so moving your head to drag or scroll does not set off another.
- With the pointer on **Joystick**, a tilt you hold moves the pointer, and a nod or head tilt may move it a little before it is seen: choose gestures well away from the tilts you use.
- Roll and hold acts as soon as it begins, not again when you straighten up.

### Make a gesture easier or harder
<!-- fold -->

Press the gear after the gesture's name. <!-- icon: gesture-tune -->

A window opens with that gesture's settings. They are the same for every device. While it is open it says how many times the gesture has been seen and what the last one was, so you can try it as you go. **Done** keeps your changes. **Cancel**, or Escape, puts the values back as they were when the window opened.

- **If a gesture is missed,** make it easier: a lower speed, angle or size.
- **If it shows when you did not mean it,** make it harder.

Each change is saved on the Cato and works at once. **Defaults**, at the top of the tab, puts every value on this tab back.

### What each gesture's settings are
<!-- fold -->

| Gesture | Settings |
|---|---|
| Nod, shake, flick, look and hold, double nod, double flick | **Turn speed to count** (a higher speed ignores more of your pointing) and **Smallest turn** |
| The same, but not look and hold | **Pause that ends it** (turns closer together than this make one gesture) |
| Flicks | **Flick speed** |
| Look and hold | **Hold still for** |
| Circle | **Circle speed** |
| Head tilt, roll and hold | **Tilt angle** and **Roll and hold after** (a tilt kept longer is roll and hold) |

Where gestures share a value, its name tells you which others it also changes, when you point at it.

### Gestures and the game controller
<!-- fold -->

While a device's game controller is on, its gestures press game controller buttons instead ([Game controller tab](#game-controller-tab), **Buttons**), and the actions here wait until its pointer is on.

### Battery, and who sees this tab
<!-- fold -->

Watching for gestures runs the motion sensor faster, which uses a little more battery. It stops when you leave the tab, or press **Pause**. Having a head gesture set for a connected device does the same, all the time it is connected, as the pointer does.

This tab shows with [Full access](#roles-tab).

## Movement tab

Try movements of the Cato itself, worn or in the hand, and choose what they do.

The tab works as the [Gestures tab](#gestures-tab) does. While it shows, the Cato looks for movements. When it sees one, that movement's box lights up for a moment, with how many times it has been seen. **Pause**, **Reset the counts**, **Defaults** and **Seen** are this tab's own: they leave the Gestures tab as it is.

### What counts as a movement

- **Free fall**: dropped a short way, onto something soft. <!-- thumb: free-fall -->
- **Tilt**: leaned about 35° and kept there. <!-- thumb: tilt -->
- **Significant motion**: picked up and carried. <!-- thumb: significant-motion -->
- **Steps**: seen as you walk. <!-- thumb: step -->

### Choose what a movement does

Press the first icon after its name. <!-- icon: gesture-does -->

A window opens. Choose the device, turn the movement on for it, and choose an action, as [for a gesture](#choose-what-a-gesture-does). Every movement starts off. A movement, too, does nothing while a hold or the wheel is under way. Steps act on every step.

### Make a movement easier or harder

**For Free fall,** press the gear after its name. <!-- icon: gesture-tune -->

**For Significant motion and Steps,** move the slider in the box, **Steps in a row**: how many steps it takes, from 1 to 9, and 6 to begin with. At 1 or 2, a nod or a bump may be enough. It is one number for both, so the two sliders move together. It needs firmware 0.28.1.

| Movement | Settings |
|---|---|
| Free fall | **Free fall below** (lower needs a cleaner drop) and **Free fall for** (longer needs a longer drop) |
| Tilt | None: the motion chip sets it |
| Significant motion, steps | **Steps in a row** |

**Steps to wake**, in the Sleep menu, is a number of its own: it is only for [a nap](#battery-orientation-and-sleep).

### Movements and the game controller, battery, and who sees this tab
<!-- fold -->

While a device's game controller is on, its movements press game controller buttons instead, as gestures do. Watching for movements uses as much battery as watching for gestures, and stops when you leave the tab. The tab shows with [Full access](#roles-tab).

## Game controller tab

Makes the Cato also a game controller, for games and apps that take one. It needs Cato firmware 0.27.2 or later.

### Switch it on

1. Under **Device**, choose the paired device it is for. Each has its own setting. The list starts on the device you used last, on any tab.
2. Press **Enable game controller**. Its light is lit while it is on. **Disable game controller**, the same button, turns it off.
3. Tilt your head to move its stick: the further you tilt from where your head rests, the further the stick goes.

**The device may disconnect for a moment** and come back when you switch its game controller on or off, to learn what the Cato is now. This is from Cato firmware 0.31.2.

**An iPad does not take the Cato's game controller.** Leave it off there: while it is on, the iPad takes no pointer or keys from the Cato either.

**Either the pointer or the game controller:** for each device, one of them is on, not both. Enabling the game controller turns that device's pointer off, and **Enable pointer** on the Pointer tab turns its game controller off. MyCato says so when it happens.

### The picture of the controller

<!-- picture: controller | The controller, with the number of each button. -->

On the tab, the picture shows what the Cato sends, live: the left stick moves as you tilt your head, and a button sinks and turns blue while a tap or gesture presses it. Under it, MyCato says whether a device is listening, and gives the stick and the buttons down in words. The right stick doesn't move: the Cato has one stick.

### What presses each button

These are the standard buttons:

| Button | Number | Pressed by |
|---|---|---|
| The face buttons: bottom, right, left, top | 1 to 4 | 1 to 4 taps |
| The bumpers | 5, 6 | Head tilt left and right |
| The triggers | 7, 8 | Roll and hold left and right |
| Back | 9 | Shake |
| Start | 10 | Double nod |
| The sticks, pressed in | 11, 12 | Nothing at first |
| The pad: up, down, left, right | 13 to 16 | Double flick up, down, left and right |

**To change them,** press the gear beside **Enable game controller**: the list opens right below it. MyCato remembers, in this browser, whether the list was open. <!-- icon: pointer-settings -->

Under **Buttons**, choose a tap (1 to 4 taps), a gesture or a movement, or **Nothing**, for each. They are kept for the device chosen under **Device**. Click a button in the picture to find its row, also while the list is shut; hovering over a button in the picture says what presses it.

Each tap or gesture presses one button: giving it to another button takes it from the first, and MyCato says so. **Standard buttons** puts them all back.

While the device's game controller is on, its taps and gestures press these buttons instead of doing what the Tapper, Gestures and Movement tabs set, which come back when its pointer is on.

### Set the stick
<!-- fold -->

- **Dead zone**, in degrees: tilting less than this leaves the stick in the middle. While your head rests inside it, the middle slowly follows your head, so the stick does not drift. It is the same setting as the Pointer tab's joystick dead zone.
- **Full stick at**: how far past the dead zone you tilt for the stick to reach its edge.
- **Center**: takes where your head is now as the middle. It does this by itself when the game controller starts and when the Cato wakes from Snooze. A tap or gesture can do it too: choose **Center joystick** on the Tapper, Gestures or Movement tab.

### If the device shows no game controller
<!-- fold -->

Some devices, Android ones above all, may remember what the Cato was when they were paired. Switch the game controller on in MyCato first. Then forget the Cato in that device's Bluetooth settings, and pair it again.

The Game controller tab is in the Standard [role](#roles-tab).

## TV tab

The Cato can be your TV's remote control. It pairs with the TV as a Bluetooth keyboard and remote, on a connection of its own, and presses on the TV whatever you press on this tab.

### Pair a TV

<!-- picture: tv | Pairing a TV. -->

1. Press **Pair a TV…**
2. Choose the TV's **Brand**. The tab then says, right below, where to find the TV's Bluetooth menu.
3. Within two minutes, open that menu on the TV and choose the Cato. The remote is for this TV now.

The **(i)** before the button says where that menu is, too, for the brand that is chosen.

If the TV is already paired, choose it from **Use a paired device…** instead.

### More than one TV

Press **Pair another TV…** and follow the same steps. The tab lists your TVs, each with its brand and whether it is connected.

- **To use another TV,** press its line. The remote is for one TV at a time.
- **Each TV keeps its own brand.** The **Brand** below the list is that of the TV you chose. This needs firmware 0.28.1.
- **Each TV has its own app buttons.** Those under the remote are for the TV you chose. A new TV starts with the buttons your Cato already has. After that, a change is for the chosen TV only. This needs MyCato 0.39.5.
- **If a device in the list is not a TV,** press the bin beside it, then **Take it off**. It stays paired. <!-- icon: delete -->

Your Cato can be paired with ten devices in all, computers, phones and TVs together, and four can be connected at the same time: see [Connections tab](#connections-tab).

### Use the remote

<!-- picture: remote | The remote on the TV tab. -->

1. **Power, Input and Settings.**
2. **Back, Home and Menu.**
3. **Search, Voice, Info and Guide.**
4. **The arrows and OK.**
5. **Volume, mute and channels.**
6. **The playing keys:** previous, rewind, play or pause, fast forward, next and stop.
7. **Apps:** each opens an app with one press.
8. **The pencil:** to change the apps.

**On a wide, low screen the remote lies on its side,** so that more of it fits: on most computers, and on a tablet or phone held sideways. It has the same buttons, with the arrows in the middle. It turns by itself when the window's size changes.

**Power asks first.** Once the TV is off, you can't turn it back on from here: you need its own remote, or the button on the TV. Press **Turn off** to go on, or **Cancel**.

The other buttons work like your TV remote's. What holding one down does depends on the button:

- **The arrows, volume and channel** repeat, after a second and a half, until you let go.
- **The rest** stay down on the TV for as long as you hold them.

**With a mouse or a Cato's pointer you need not hold anything down:**

- **Left and Right need no click.** Rest the pointer on one for a second and it is pressed once. Stay, and after another second and a half it repeats until you move away. It stops by itself after 300 presses, which is about half a minute.
- **OK needs no click.** Rest the pointer on it for a second: OK goes down on the TV, and comes up when you move the pointer away. Move away at once for a plain OK, or stay for a long press, which opens more choices on many TVs.
- **Up, Down, volume and channel need one click.** Leave the pointer there, and after a second and a half it repeats. Move away to stop. It stops by itself after 20 presses; click again for more.

Clicking Left, Right or OK with a mouse does nothing more.

**If a key acts too soon or too late,** press the gear beside the TV's brand. Under **Waits** are three times, in seconds, from 0.2 to 5: <!-- icon: gesture-tune -->

- **Rest on OK to press it:** how long the pointer rests on OK before it goes down.
- **Rest on Left or Right to press it:** the same for these two.
- **Then, before any key repeats:** how long after the first press the arrows, volume and channel start to repeat.

They come as 1, 1 and 1.5. They are kept in this browser, as they depend on the pointer you use with it.

**To change how fast keys repeat,** look under **Repeat speed**, in the same place. The arrows, volume and channel each have three numbers:

- **Start:** presses a second at first.
- **Full speed:** presses a second at the end. It can be lower than the start.
- **After:** how many seconds it takes to get from one to the other.

The arrows come with 3, 10 and 5; volume and channel with 2.5, 5 and 3. Your Cato keeps them, and they are the same for every TV. This needs firmware 0.33.3: with an older one, the tab asks you to upgrade instead, and keys repeat five times a second.

**Defaults** puts both the waits and the speeds back.

On a phone or tablet, touch the buttons, and hold your finger on one to hold it. From a keyboard, hold Enter or the space bar.

A second press on the same button by mistake, right after the first, does nothing. To press it twice on purpose, wait a moment: a quarter of a second, or just over half a second for mute, play/pause and the app buttons.

**For anything the buttons miss,** turn on **Developer mode** (under [Settings](#settings-and-about)). Two boxes then show beside the remote, or below it on a narrow screen: **Consumer control** sends any media key by name or number, and **Key** sends any keyboard key.

### Which TVs it works with
<!-- fold -->

Samsung, Sony, TCL, Hisense and LG TVs with Bluetooth are supported. TCL and Hisense TVs running Roku cannot take Bluetooth remotes.

TVs differ in which keys they act on, which is why the brand matters. Some TVs hide their on-screen keyboard while a keyboard is paired.

If the tab says the Cato has no TV remote, its firmware was built without one: install the **Standard** or **Remote** build with [Select different version](#select-different-version) in Upgrade, on the General tab.

### Apps
<!-- fold -->

To begin with there are YouTube, Netflix, Disney+, HBO Max, Hulu, Prime Video, Apple TV, Peacock and Paramount+, each shown by its logo (or its name in its colours). While an app's steps run, its button says **Stop**.

No Bluetooth code opens an app on every TV:

- YouTube, Netflix and Disney+ send the codes of the app buttons on Google TV remotes (0x077, 0x078 and 0x079).
- The others search for the app: Home, Search, its name, Enter, then OK.

Not every TV acts on these. If one doesn't work on yours, change its steps: see [Steps and logo of an app](#steps-and-logo-of-an-app).

### Add, move or delete apps
<!-- fold -->

Press the pencil under the apps, or at their right. A panel opens under the apps with **Add an app…** and **Default apps**, which puts the default app buttons back as they came (apps you added stay, after them). <!-- icon: apps-edit -->

Press an app to choose it. It gets an outline, with:

- **arrows on each side** to move it left or right. Moves are kept as you make them;
- **a pencil above** to change it;
- **a copy icon beside that** to duplicate it. The copy goes just after it;
- **a bin below** to delete it. MyCato asks first.

Press anywhere else, or the pencil again, to finish.

### Steps and logo of an app
<!-- fold -->

An app's editor has its name, its steps and its logo. **Try it** runs the steps without saving.

**Steps** run in order. Each is one of:

- **Remote button**
- **Type text**, typed one key at a time
- **Key**
- **Media key**: any consumer control, by name or number, such as 0x078
- **Wait**: some seconds, so the TV can keep up

Steps can open a show as well as an app: Home, Search, the show's name, Enter, then OK presses to open it and play it. On TVs without a Search button, use arrow presses from Home.

**Logo** suggests logos from the name as you type it, and picks the best match until you choose one yourself. **None** shows the name as text. MyCato's own logos come first.

**Your logos** are the pictures already on your app buttons, on any of your TVs. Press one to use it again. A picture goes away when no button has it any more.

**Find on the web**, under the logos, finds 5 pictures for the name, in a group of their own, and **Find 5 more** the next 5, until there are no more. None is shown twice. They are:

- icons of the App Store's media apps (TV, film, video, music, sport and news, in your browser's country);
- pictures of TV shows from [TVmaze](https://www.tvmaze.com);
- films' posters from Apple's store, so a button that opens a show or film can show it.

The name itself comes first: the app, the show (with its network and year, as several share a name) or the film (with its director and year). Apple's store lacks some films, such as Toy Story.

A search can take some seconds: **Cancel** ends it.

MyCato's server does the search, so neither Apple nor TVmaze sees you, and the picture you choose is kept with the button, on the Cato.

### Where the app buttons are kept
<!-- fold -->

On the Cato. Every computer and phone you use with it shows the same app buttons, and so does a helper's page. The first time, a browser takes a few seconds to read them. An online backup has them too (see [Archive tab](#archive-tab)), so they go with your set-up to another Cato.

A change goes to the Cato about a second after you make it, and its light changes colours for a moment. If the Cato disconnects before that, the change goes to it when it is back, unless the buttons were changed on another computer or phone meanwhile: then those count, and the tab says so.

**MyCato from before 0.39.5** shows only the buttons your TVs have in common, once a TV has its own, and can't change them. Reload the page to update it.

**Before MyCato 0.35.2,** each browser kept app buttons of its own. If the Cato has none yet, this browser's go to it by themselves when you open this tab. If it already has others, from another computer or phone, the tab asks which to keep: **Use this browser's** or **Keep the Cato's**. The others are deleted.

## Profiles tab

A profile is a set of your paired devices, such as the computer and tablet at work. While a profile is in use, only its devices get anything from your Cato: the pointer, taps, gestures, game controller, sensors and TV buttons. The others get nothing, and are disconnected if their places are needed.

### Choose a profile

Choose it under **Profile** at the top of the page, beside the Cato, on any tab. The list is there once you have made a profile. One is in use at a time; on the Profiles tab, its name is coloured and marked **(active)**. **All devices** is always in the list: with it, every paired device gets what you set up for it.

If a profile leaves out a computer whose pointer your Cato moves, MyCato asks first. The pointer there stops at once, so to change it back you need another mouse, or MyCato on another device.

The lists of devices on the **Pointer**, **Tapper**, **Gestures**, **Movement**, **Game controller**, **TV** and **HID** tabs have only the devices of the profile in use. To set up another device, choose a profile with it, or **All devices**.

If the TV your remote is for is not in the profile, the **TV** tab changes to the profile's TV when you open it: the one you used last, or the only one. If it can't tell which, it says so, and its buttons do nothing until you choose a TV.

### Places for its devices

Your Cato is connected to at most four devices at once. While a device of the profile in use is missing, one of the four places is kept free for it. Only the profile's devices can connect to that place.

If all four places are taken, your Cato disconnects one device that is not in the profile: the one it has used least recently. When the place is filled and another of the profile's devices is still missing, it disconnects one more. MyCato itself always stays connected.

For example, you have four devices connected and choose a profile with two others. The device used least recently is disconnected, and the profile's first can connect. Then the same happens for its second.

When you choose **All devices**, or a profile with the disconnected device in it, your Cato calls that device back. If it does not come, connect to the Cato from its Bluetooth settings.

If more than eight devices are paired, your Cato cannot keep the place for the profile's devices alone. Others may take it, and are disconnected again after some seconds.

This needs firmware 0.30.3.

### Make or change a profile

1. Press **+** below the list, and type a name.
2. Tick the devices that belong to it, up to four: as many as can be connected at once.

To change a profile later, press it: its name and devices show below it, or beside the list on a wide screen. The one you pressed has the outline. When you open the tab, that is the one in use. To delete a profile, press it, then the bin beside its name. If it was in use, **All devices** takes its place.

A device can be in more than one profile. There is room for 8 profiles.

### Remove a device from the Cato

1. Press **All devices**, the first in the list. It has every device paired with your Cato, and can't be changed or deleted itself.
2. Press the bin beside the device. MyCato asks first. <!-- icon: delete -->
3. Forget the Cato in that device's own Bluetooth settings too. Until then it can't pair again.

The device leaves every profile. If MyCato is open on it, MyCato is disconnected.

### New devices

A device you pair while a profile is in use joins that profile, if it has fewer than four devices. If it is full, the new device gets nothing until you make room for it or choose another profile. A device you forget leaves every profile.

While the last place is kept for the profile's devices, a new device cannot find your Cato. Choose **All devices** at the top of the page first. To have it join the profile instead, turn on Developer mode and press **Pair a new device** on the **Connections** tab: see [Your devices](#your-devices).

Profiles are kept on the Cato, so they are the same from every browser. They need firmware 0.29.1 or later.

## Archive tab

Keeps an online backup of the Cato shown, so that its set-up is not lost if the Cato is reset, lost or broken. It also finds the backups of a Cato you don't have.

<!-- picture: archive | What online backups are for. -->

The tab shows only where MyCato's site offers this. The Cato needs firmware 0.25.1 or later, and 0.26.0 or later to restore a backup.

### Turn it on

**Nothing is sent until you choose.** The first time, a dot shows on the tab, and the tab asks: **Turn on** or **Not now**. The Cato keeps your choice until it is reset to factory defaults. If you are setting up the Cato for someone else, ask them first.

Once backup is on, MyCato makes one by itself about half a minute after you change something, while the Cato is connected. The last 20 different ones are kept.

### The buttons at the top

- **Back up now** (a cloud) makes a backup at once. It works with automatic backup off too, and then sends only that one. <!-- icon: backup -->
- **Automatic backup** (a power sign) turns it on or off. Turning it off, MyCato asks whether to keep or delete the backups already made. <!-- icon: backup-auto -->
- **Delete all online backups** (a bin with lines). They cannot be brought back. The Cato keeps its settings. <!-- icon: backup-erase -->
- **Undo the last restore** (a curved arrow), there after a restore. <!-- icon: backup-undo -->

While MyCato waits for the online backups, a message shows with **Cancel**. What was sent before you press it may have been done, so the list is read again.

Below them is the list, one line for each backup: its date, the Cato's name, the wearer's name, how many settings it holds, and the firmware. If backup is off, press **Look for online backups** to see them.

### Restore a backup

1. Press the clock at the start of its line. MyCato says what will change, and asks. <!-- icon: restore -->
2. Keep this Cato shown until it restarts, a few seconds later. Its devices then disconnect for up to a minute. You can **Cancel** until the Cato puts the backup in place.
3. After a factory reset, a Mac may not connect again by itself: press **Connect** beside the Cato in the Mac's Bluetooth settings. If that fails, forget the Cato there and pair it again.

The bin at the end of a line deletes that backup. <!-- icon: delete -->

### Before a factory reset

**Sign in first** (Settings › Account). After the reset, only someone who was signed in when a backup was made can restore it.

**Reset to factory defaults** (General tab) asks what to do with the online backups, and does that before the reset:

- **Back it up now**, to restore the Cato afterwards. Leave the Cato in the Bluetooth settings of its computers, phones and TVs: their pairings come back with the backup. After the reset, add the Cato again (see [Connecting](#connecting)), press **Look for online backups**, and restore. Until then it answers none of them (see [below](#until-the-backup-is-restored)). The files you put on the Cato are not in a backup: download those you want to keep first, on the Files tab.
- **Leave them as they are.** MyCato says whether you could restore them afterwards.
- **Delete them**, if someone else will have the Cato. Nobody can bring them back.

If nobody was signed in when the backups were made, nobody could restore them after the reset, so MyCato deletes them with it.

### Until the backup is restored

A Cato that was just reset doesn't know your computers, phones and TVs. Some of them drop their pairing when they notice, and then have to be paired again. So after a reset with a backup you can restore, the Cato answers none of them until you restore it. MyCato still connects.

The General and Archive tabs say so, and for how long: 15 minutes at most, counted again from each restart. If you don't want to restore after all, press **Let them connect now**.

This needs firmware 0.33.4 or later.

### Before you give a Cato to someone else
<!-- fold -->

1. **Upgrade the Cato** if its firmware is 0.27.0 or earlier. A reset then also erases your TV buttons, the files you put on the Cato and the names of the devices it was paired with; earlier firmware leaves those.
2. **Reset it to factory defaults,** and choose **Delete them**. Otherwise they have your settings and pairings, and can restore the Cato's backups.
3. **Remove (forget) the Cato** in the Bluetooth settings of your computers, phones and TVs.

### For a lost or broken Cato
<!-- fold -->

Restore its backup onto another one, which takes the old one's place, with its name, settings and paired devices:

1. If you still have the old one, switch it off first, and reset it to factory defaults before it is used again. With both on, they take connections from each other.
2. Connect the other Cato, sign in, and press **Find a Cato**.
3. Press the clock at the start of the old Cato's line for its last backup, or the arrow at the end for an older one.

If the old one connects to MyCato again, its Archive tab says that it was replaced, and offers the reset.

### Find a Cato without having it
<!-- fold -->

Sign in and press **Find a Cato**. This works with no Cato connected.

It lists the Catos that were backed up while you were signed in, the last backed up first: the Cato's name, the wearer, the helper, the last backup and the firmware. To shorten the list, type part of any of the names.

The arrow at the end of a line opens that Cato: all its backups, and who can find it. <!-- icon: open -->

### Who can find it
<!-- fold -->

**Who can find it**, under the list or beside it, names the people who were signed in when this Cato was backed up. Even without the Cato, they can see its backups, put them on another Cato, and delete them.

- **To take someone off,** press the button at the end of their line. A backup made while they are signed in and connected to this Cato adds them again. <!-- icon: take-off -->
- **If only you are listed,** have a helper sign in to MyCato on their own computer or phone and connect to the Cato once: they can then restore it too, if you can't.

### Delete the backups of a Cato you don't have
<!-- fold -->

Press **Find a Cato**, open it with the arrow, and press **Delete its backups**.

For 30 days, you or anyone else who could find them can press **Bring back** in the list. After that they are gone for good.

If the Cato is still in use with automatic backup on, it is backed up again when it next connects to MyCato: to stop that, connect it and turn automatic backup off. Its Archive tab says who deleted the backups, and can bring them back too, or delete them for good at once.

### What a backup holds, and who can use it
<!-- fold -->

**It holds** all the Cato's settings, the names on the General tab, its paired devices with their pairings, and the TV tab's app buttons.

**It does not hold** the files you put on the Cato, or the browsers set up with MyCato. Backups made with MyCato 0.35.1 or earlier have no TV buttons: restoring one leaves those as they are.

**Anyone with the Cato** connected to their own MyCato can restore and delete its backups.

**On a computer that others use too,** sign out when you are done (Settings › Account): until then, they can find your Catos, and see the names in their backups. The privacy page (menu › **Privacy**) says more about what is kept, and where.

## Cato settings tab

Everything the Cato shown keeps, in one place, as it says now. Nothing can be changed here: change a setting on its own tab, and this tab shows the change about a second later.

### What it shows
<!-- fold -->

Its name and firmware, who it is for, its light, the devices paired with it, each device's pointer and reports, the mouse buttons, taps, gestures, movement, the motion sensor, the microphone, the TV, each TV's brand, the app buttons, and the browsers set up with MyCato.

Each part has a box of its own. Where a part is kept for each paired device, the device's name heads its own list.

### Copy or save them

- **Copy** (two sheets, at the top right) puts the same, as plain text, on the clipboard, to paste into an email or a message. <!-- icon: settings-copy -->
- **Save** (an arrow into a tray) writes it to a text file named for the Cato and the day. <!-- icon: settings-save -->

Both say at the top which Cato and when, and which MyCato read it.

## Help

Something not working, or an idea or a question? Tell the team here, in your own words. Claude, an AI assistant, helps turn it into a clear report, and you check everything before it is sent.

Press the question mark in the top row, beside the menu. <!-- icon: help -->

Help is there for everyone, whatever the [role](#roles-tab) in use, and also with no Cato connected.

It opens in a panel that floats over the page. The tab you want to tell us about stays in view behind it, and you can go on using it.

### Read this guide in the Help panel

At the top, **Open the user guide** opens this guide inside the Help panel, so that you can follow its steps on the page beside it. It opens at the section about the tab you have open, or, if you were reading in that section before, where you left it. Press a section's name to open it, and again to fold it.

- **‹ Help,** at the top, takes you back to Help, with all you wrote still there.
- **The two arrows** open the guide in a large window, which has a search. On a phone, the menu's **User guide** does that.

It works without signing in.

### Move or close the Help panel

- **To move it,** press one of the two buttons at its top: one puts it at the left of the window, the other at the right. Or drag it by its heading. On a phone it is as wide as the screen, and has no such buttons.
- **To make it larger or smaller,** drag its bottom right corner.
- **To open it in a window of its own,** on a computer, press the button beside **✕**. You can put that window beside MyCato or on another screen, and go on where you were. The same button there puts Help back in MyCato, and **✕** closes it. The window opens as large as it was the last time, and the first time as large as the panel. The question mark in MyCato's top row brings it to the front. If nothing opens, allow pop-ups for MyCato in your browser. <!-- icon: help-window -->
- **To close it,** press **✕**, or the question mark again. What you wrote is kept until you close or reload the page. If you were recording, the recording stops, and is kept too.

MyCato remembers where you put the panel, and its size.

### Send a report

First, sign in with GitHub or Google: under **Settings**, in **Account**.

<!-- picture: report | A report, from your words to the team. -->

1. **Describe it.** Press **Record** and say what happened; your words are written into the box as you speak. Or type in the box. Or both.
2. **Review with Claude.** Claude reads what you said, checks it against this user guide and against reports already sent, and writes a draft. Change anything you like in it.
3. **What to send.** Choose what goes with the report. **View** shows exactly what a file holds.
4. **Send report.** You get a link to the report. **Cancel**, beside it, stops while the files are being sent: no report is made. AULI keeps the files that had already arrived, and MyCato names them.

### What others can see

**The report itself is public** on GitHub, so leave out what you would rather not share. The files you send with it and your email address are kept for the team only, and your email address never shows in the report.

The tab says where reports go. The privacy page, linked at the bottom of the tab, says more.

### Speaking your report
<!-- fold -->

Speech goes in where the cursor is. While recording, the box does not take typing. **Delete recording** throws the recording away.

### What Claude does
<!-- fold -->

The draft has a title, a summary, the steps, what you expected and what happened.

- If the guide already answers your question, or someone has already reported the same thing, Claude says so, with a link. You can then add yours to that report instead of starting a new one.
- Claude may ask a few questions: answer them and press **Update with my answers**.
- Claude keeps the changes you make in the draft.

### What you can send with it
<!-- fold -->

- the recording;
- the configuration of MyCato and the Cato;
- the console log, with the upgrade log, and how long each of the last connections to a Cato took, step by step;
- screenshots: **Take a screenshot** (on a computer), **Add an image…**, or paste one. The Help panel hides itself while a screenshot is taken, so that the page behind it can be seen, and then comes back. With Help in a window of its own, choose MyCato's tab in the browser's list;
- your email address, so the team can write back.

<!-- group: Helper and settings -->

## Helper sessions

A helper somewhere else, a family member, carer or therapist, can see your Cato's settings in their own browser, and change them when you let them. Your Cato stays connected to your computer the whole time.

<!-- picture: helper | Two people, each with their own MyCato, and one Cato. -->

One of you has control at a time, and you start with it. You can always take it back.

### Invite a helper

1. Connect your Cato.
2. Open the menu (the button at the end of the top row) and choose **Helper**.
3. Press **Invite a helper**. MyCato writes an invitation that tells your helper what to do.
4. Send it: press **Copy invitation** and paste it into a message, or press **Email it**. On some phones and computers there is **Share…** too.
5. Stay on the page. Your helper opens the link and signs in with Google or GitHub. MyCato then shows you their name and email address.
6. Choose **Their role**, which decides what they can change (Standard to begin with), then press **Let them in**, or **Decline**.

The invitation works once, for 10 minutes, so first make sure that your helper has the time. If you are in another window, the page's title says someone is waiting.

Let someone in only if you sent them the invitation.

### Who has control

A bar under the top row says who has it, with the buttons for changing that:

- **Your helper** presses **Ask for control**. You press **Give control** or **Keep control**. You can also give control without being asked.
- **Whoever has control** can press **Give control** (or **Give control back**) to hand it over.
- **You** can press **Take control back** at any time. If your helper is in the middle of a change, it finishes first, which takes a few seconds at most.

Whoever does not have control sees the tabs read-only. Your helper can always read your Cato's settings, its battery and orientation, and its console, but can change settings only while they have control, and only on the tabs their role lets them change. You can change their role on the Helper page (menu › **Helper**) at any time.

### What needs your yes each time

Some things happen only once you allow each one: restarting the Cato, switching it off or putting it to nap, forgetting paired devices or MyCato keys, resetting it to its factory settings, and a few technical ones.

The bar says what your helper wants to do: press **Allow** or **Refuse**. If you do neither for a minute, it is refused. Files and the Cato's microphone stay yours alone.

**New firmware:** your helper can ask you to install the latest. The bar asks you, with **Install** and **Not now**. Your MyCato does the installing, and your helper sees how far it has got.

### End the session

You press **End session**, or your helper presses **Leave**. Closing either page ends it too. Your helper never gets your browser's key for the Cato, so once the session ends they cannot reach it.

### Talk and see each other
<!-- fold -->

- Press **Microphone** or **Camera** in the bar to turn yours on, and again to turn it off.
- Your helper's camera shows in a small window in the corner of the page, with your own below it; **Bigger** makes it larger.
- **Share screen**, on a computer, lets your helper see your screen, for example the circles of Tune. Your browser asks which screen or window.

Nothing is recorded.

### What your helper did
<!-- fold -->

The Helper page's **Activity** list, also opened from the bar, shows each change your helper made, what you allowed or refused, and who had control when. It stays there after the session ends, until you invite someone else.

### Tune with a helper
<!-- fold -->

Steps 2 to 4 measure how you turn your head towards your own screen, so they run on your screen even when your helper starts them. While your helper has control, they can start one, and see its countdown and instructions as you do. You follow the circles on your screen.

### For the helper
<!-- fold -->

There is nothing to install, and you don't need a Cato. A computer, tablet or phone will do, with Chrome, Edge or Safari.

1. Open the link in the invitation. If MyCato asks about your data, tick the box.
2. Sign in with Google or GitHub. The person you help sees your name and email address.
3. Press **Join**, and wait until they let you in.
4. Look at the tabs: they show how the Cato is set up. To change something, press **Ask for control**.
5. When you are done, press **Leave**.

If your own Cato is connected to MyCato, it is disconnected while you help. You connect it again afterwards by choosing it at the top.

### If the session does not connect
<!-- fold -->

The two browsers connect directly where they can. Where a network blocks that (some workplace and school networks do), the session goes through MyCato's relay instead, if you are both signed in (Settings › Account).

If it still does not connect, the Helper page says which ways were tried. Try another network, such as a phone's hotspot.

### Remote diagnostics by AULI
<!-- fold -->

With Developer mode on, Settings has **Allow remote diagnostics**. While it is ticked and your Cato is connected, AULI's diagnostics can join your MyCato by themselves, without a link and without asking you, to find out what is wrong.

- They join as a helper who only reads: your Cato's settings and console, and what a problem report holds (MyCato's log and settings). You keep control, and they change nothing unless you give it to them.
- The bar shows while they are in, with **End session**, and the Activity list says what they read.
- Untick it, or turn Developer mode off, and they leave at once and can no longer join.

## Settings and About

The menu button (three lines) at the end of the top row opens: <!-- icon: menu -->

- **Settings**: your account, how MyCato looks, and Developer mode. See below.
- **Helper**: invite someone elsewhere to help with your Cato. See [Helper sessions](#helper-sessions).
- **User guide**: this guide. See [How to use this guide](#how-to-use-this-guide).
- **About**: MyCato's version, your Cato's firmware version, and the latest firmware published.
- **Privacy**: what MyCato collects, where it goes and who can see it.

### What is in Settings

In this order:

1. **Account**: sign in with GitHub or Google, for reports, helper sessions and online backups.
2. **The role in use**: how much of MyCato shows. See [Roles tab](#roles-tab).
3. **Appearance**: light or dark.
4. **The console's text size.**
5. **Putting the tabs and console back** where they started.
6. **Forgetting the USB drives** chosen for upgrades, and **Forget this Cato**, both with Developer mode on.
7. **Developer mode**: more advanced controls.
8. **Allow remote diagnostics**, with Developer mode on. See [Remote diagnostics by AULI](#remote-diagnostics-by-auli).
9. **Privacy**: your agreement to MyCato's use of your data, and the privacy policy. See the next part.

### Take back your agreement
<!-- fold -->

Untick **I agree to MyCato's use of my data**, the last setting. MyCato lets go of your Catos, and the panel with the box slides up again. MyCato stays off until you tick it. If MyCato is open in other windows of the same browser, they stop too.

- **Nothing you set up is deleted.** Your Cato goes on working with your devices, and your Catos are back once you agree again.
- **During an upgrade or a file transfer** MyCato asks you to wait until it is done.
- **To delete your online backups as well,** do that first, on the [Archive tab](#archive-tab).
- **To remove what MyCato keeps in this browser,** clear the site's data in the browser's own settings. That includes the keys for your Catos, so you may have to enter their colours again.

The box covers only what MyCato can't work without. Signing in, helper sessions, reports, online backup and remote diagnostics ask for themselves, when you use them.

### Your account
<!-- fold -->

MyCato reads only your name and verified email addresses, and keeps you signed in on this browser until you sign out. Sign out and in again to bring in a changed name or email address. **Sign out** forgets it.

### Forget this Cato
<!-- fold -->

It throws away this browser's key for the Cato, and the Cato's key for this browser if it is connected. Connecting again sets up a new one.

### What Developer mode adds
<!-- fold -->

- the technical tabs: Connections, IMU, HID, Files, Mic and Roles;
- more advanced controls in Upgrade;
- the upgrade's transfer details, and the crash log. While you are signed in, MyCato also puts crash logs on GitHub by itself, where anyone can read them. They don't name you or your Cato;
- in Settings, forgetting the USB drives and **Forget this Cato**;
- the Link buffers panel, and the **Console** button also while the console is hidden, both in the top row;
- on the TV tab, **Consumer control** and **Key**, for keys the remote lacks;
- the IMU, HID, Files, Mic and Roles tabs.

<!-- group: Developer mode -->

## IMU tab

The IMU is the Cato's motion sensor: an accelerometer (it feels movement and which way is down) and a gyroscope (it feels turning). This tab shows the live readings and how the sensor is set up. It shows with **Developer mode** on (under Settings).

### The live readings

- **Accel** and **Gyro** show the readings as they change, and **Temp** the sensor's temperature. **Up** says which side of the Cato points up: see [What X, Y and Z are](#what-x-y-and-z-are).
- **Pause** stops the live readings. While they run, typing in the console is switched off; Pause gives it back.

### The sensor's settings
<!-- fold -->

- **Rate**, **Range** and **Mode** are the sensor's settings. **Save** keeps your changes when the Cato restarts; **Reset** goes back to the standard settings.
- **Registers** reads and writes the sensor chip directly. Only for people who know the chip.

## HID tab

HID is how the Cato acts as a mouse, a keyboard and more for a computer, phone or TV. Each paired device has its own settings, so one computer can use the Cato as a mouse while another only gets its motion. The tab shows with **Developer mode** on (under Settings).

### What the Cato is to a device

**Settings for** chooses which paired device you are setting up. It starts on the device you used last, on any tab. Under **Reports the Cato sends**, tick what the Cato is to that device. Everything is off until you tick it.

- **Mouse**
- **Keyboard**
- **Accelerometer**, **Gyroscope** and **Orientation**: motion data for apps that use it.
- **Consumer control**: media keys such as volume and play.
- **Game controller** (firmware 0.20.2 or later): the same as **Enable game controller** on the Game controller tab.

**Sensor report rate** is how many times a second the motion reports are sent.

### Try it out
<!-- fold -->

- **Mouse**: **Move**, **Left click**, **Right click**, **Scroll up** and **Scroll down** send those to the chosen device.
- **Key**: type a key (such as `a`, `enter` or `ctrl+c`) and press **Tap** to press it on the chosen device.
- **Text**: type some text and press **Type** to have the Cato type it. It assumes a US keyboard layout on the device.

The device chosen may be the one you are using, so clicks and keys may land on this very page.

## Files tab

The Cato has about 1.1 MB of storage of its own for files. This tab shows the files on it, read again each time the tab shows. It shows with **Developer mode** on (under Settings).

- **Send a file…** copies a file from your computer to the Cato.
- **Download** saves a file to your computer, and **Delete** removes it from the Cato.

### Names and transfers
<!-- fold -->

File names on the Cato can use only letters, numbers, dots, dashes and underscores, up to 40 characters. Anything else in a name becomes an underscore.

A file is checked when it arrives, and only then put in place, so a transfer that is cut short never spoils the file that was there. **Cancel**, below the progress, stops one.

Only one transfer runs at a time: if another device is sending a file, the Cato says it is busy. Wait and try again.

## Mic tab

The Cato has a microphone. This tab records from it. It shows with **Developer mode** on (under Settings).

- **Record** starts a recording and **Stop** ends it. Tick **Listen while recording** to hear it as it comes.
- **Gain** is how sensitive the microphone is. Raise it if recordings are too quiet. The Cato keeps it.
- **Play** plays the recording from where the line is on the waveform. Press the waveform to move the line.
- **Save…** saves the recording to your computer as a WAV sound file, and **Load…** opens one (or any sound file the browser can play). Playing, saving and loading work with no Cato connected.

The microphone is on only while this tab records.

If the tab says the Cato has no microphone, its firmware was built without one: install the **Standard** build with [Select different version](#select-different-version) in Upgrade, on the General tab.

## Roles tab

A role decides how much of MyCato a person gets: which tabs they see, whether each tab can be changed or only looked at, which tabs work with no Cato connected, and whether the console is there. This is useful when setting up a Cato for someone else.

Choose the role in use under **Settings**. Roles are kept in this browser and only shape the page. They do not lock the Cato, and anyone can choose another role in Settings.

### The roles that are always there

| Role | Tabs | Console |
|---|---|---|
| **Full access** | All of them | Yes |
| **Standard** | All but Gestures, Movement, IMU, HID, Mic and Roles | No |
| **Limited** | Only General, Pointer and TV, all of them usable | No |

These three can't be changed. [Help](#help) is always there, whatever the role.

### Make a role of your own

The Roles tab shows with **Developer mode** on (under Settings).

1. In **Role**, choose the role that comes closest to what you want.
2. Press **+**. The new role starts like that one, which stays as it is.
3. Type a name for it.
4. Choose for each tab: **Hidden**, **Read only** or **Read and write**, and whether it is **Active only when connected**.
5. Tick **Console** if the role should have it.

Each change counts at once: there is nothing to save. To put the role in use, choose it under **Settings**.

### Change or delete a role

Choose it in **Role**, and change what you like. To delete it, press the bin beside its name.

### Put the tabs in order

On the Roles tab, each tab's name has a handle before it, with six dots. Use it in one of three ways:

- **Press it, then press the row where the tab goes.** The tab takes that place. To leave it where it is, press its handle again.
- **Drag it** up or down.
- **With the keyboard,** go to the handle and press the up or down arrow.

The order changes at once, for every role, in this browser. General is always first.

To put the tabs back in the order they came in, press the round arrow above the handles. It shows only when the order is another.

## Console

The console is the Cato's command line. Everything the tabs do shows here as a command, and you can type commands yourself: type `help` for the list.

### Move or hide it

The buttons in the console's heading put it:

- on the left, <!-- icon: dock-left -->
- at the bottom, <!-- icon: dock-bottom -->
- on the right, <!-- icon: dock-right -->
- in a window of its own, <!-- icon: dock-window -->
- or hide it. <!-- icon: console-hide -->

Drag the bar between the console and the tabs to change its size.

MyCato remembers where the console is and its size, and the same for its own window.

### Bring the console back
<!-- fold -->

With **Developer mode** on (under Settings), the **Console** button (a small screen with a `>` in it) is always in the top row: press it. <!-- icon: console -->

Without Developer mode, that button is there only while the console shows. When you hide the console with it, it stays until you move the pointer away: press it again if you did not mean to. After that, there are two ways:

- Turn on **Developer mode** in Settings.
- Press **Reset** in Settings, beside **Tab and console arrangement**. That also puts the tabs back where they started.

The roles Standard and Limited have no console. See [Roles tab](#roles-tab).

### How much memory is free
<!-- fold -->

The small pie in the heading, next to **Clear**, shows how much of the Cato's memory is free (the command `free`, firmware 0.27.1 or later). It gives a line for each kind, with the share that is free first: <!-- icon: memory -->

| Line | What it is |
|---|---|
| `ram` | what the firmware works with |
| `files` | the storage for files and TV buttons |
| `settings` | everything you set and the pairings |
| `flash` | the room for the firmware itself |

<!-- group: When something is wrong -->

## Common questions

Press a question to see its answer. If yours is not here, ask under [Help](#help).

### My Cato won't connect over Bluetooth
<!-- fold -->

Look right under the top row, or under **Add a Cato** in the welcome message: MyCato says there why, and what to do.

- **If MyCato is open on another computer or phone** and connected to the Cato, disconnect it there first. See [One MyCato at a time](#one-mycato-at-a-time).
- **If the Cato is not in the browser's list,** wake it with its white button, and check that Bluetooth is on and that the browser is allowed to use it. If it is still not there, its firmware is older than the Control channel: upgrade it over USB (General tab, Upgrade).

See [Connecting](#connecting) for more.

### It connects on my computer, but not on my phone
<!-- fold -->

Your computer's MyCato probably has the Cato, and only one can.

1. On the computer, press the Bluetooth mark beside the Cato's name, then **Disconnect**.
2. On the phone, press **Add a Cato**, choose the Cato, and enter the colours its light shows.

After that first time, either of them can take the Cato over from the other: choose it at the top there, then **Take over**.

### Most tabs are missing
<!-- fold -->

They need a connected Cato: choose one at the top, or **Add a Cato**.

### My Catos are gone, and MyCato asks me to tick a box
<!-- fold -->

They are not gone. MyCato is off until you agree to its use of your data, and everything you set up is kept. Tick the box, and they are back.

It asks everyone once, also those who used MyCato before it had the box. If it asks each time you open it, the browser is not keeping the answer: a private window does that, and so does a setting that clears a site's data when the browser closes.

### The same Cato is in the list twice
<!-- fold -->

It was reset, and then added with **Add a Cato**. Choose the one that stays grey, and choose it again once MyCato says that the Cato isn't answering. Then choose the Cato in the browser's list: the two become one.

Or press the grey Bluetooth mark, then **Forget**.

### The pointer does not move when I turn the Cato
<!-- fold -->

1. On the Pointer tab, choose your computer under **Device** and press **Enable pointer**; its light comes on.
2. Press the gear beside it, and check the settings.
3. In the [Orientation panel](#orientation), check that the screen is on the side you face.
4. On an iPhone, turn on **AssistiveTouch**: see [Use the Cato with a phone or tablet](#use-the-cato-with-a-phone-or-tablet).
5. On an iPad, upgrade the Cato: firmware 0.20.2 to 0.31.1 moves no pointer there. If it still does not move, forget the Cato in the iPad's Bluetooth settings, and pair it again.

### The pointer drifts or jitters
<!-- fold -->

- **First,** let the Cato rest still for a second so it can correct itself.
- **If it still drifts,** press the gear on the Pointer tab and raise the **Dead zone**, to 2 °/s or more.
- **If it is jumpy while you move,** raise **Smoothing**, under the same gear, a step or two at a time.
- **If it goes into a corner and stays there:** a dead zone below 1 °/s with a **Floor** above 0 can push it there.

### The pointer moves the wrong way
<!-- fold -->

On the Pointer tab, press the gear and set **Directions** to **Automatic, from gravity**. Then show where your screen is in the [Orientation panel](#orientation).

### My computer does not see the Cato as a mouse or keyboard
<!-- fold -->

The Cato sends nothing until it is switched on for that computer: **Enable pointer** on the Pointer tab for the mouse, or, with Developer mode on, the HID tab for the rest.

### I renamed the Cato but my computer shows the old name
<!-- fold -->

A computer reads the name some seconds after the Cato reconnects, which it does by itself after a rename. Wait half a minute, then close the Bluetooth settings and open them again. You don't need to pair again.

With firmware older than 0.24.0, press **Restart** on the General tab first.

Under **Nearby Devices**, a Mac shows a Cato it is not paired with by the name it had when the two were last connected: it learns the new one once you press **Connect** there.

### My Cato is lost, broken or was reset
<!-- fold -->

If it was backed up online, restore the backup, onto the same Cato or another one: see [Archive tab](#archive-tab).

### The battery reads full while charging
<!-- fold -->

It reads high while on USB. Unplug it for a true reading.

### A tab says the Cato has no microphone, or no TV remote
<!-- fold -->

Its firmware is a build without that part. Install the Standard build with [Select different version](#select-different-version) in Upgrade, on the General tab.

### An upgrade says a file could not be downloaded
<!-- fold -->

A revert to another version can say so too. MyCato tries twice, the second time straight to the server. If both fail, it got no answer at all: check the internet connection, and anything that blocks downloads, such as an ad blocker, a VPN or a firewall.

The log under the Upgrade buttons says what happened at each try; a report from Help includes it.

### The Upgrade over USB button does not show
<!-- fold -->

Use Chrome or Edge on a computer: other browsers cannot write to drives.
