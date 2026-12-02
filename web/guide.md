<!-- MyCato's user guide: plain English, an overview and a section for each
     tab. The app shows it from the menu (User guide), and the Help tab gives
     it to Claude, which checks a new report against it. Each "##" heading
     is a section the app can link to: keep the headings short and unique.
     Keep it true to the app (web/) and the README. -->

# MyCato user guide

## Overview

MyCato is the app for your Cato. It runs in your web browser and talks to the Cato directly, over Bluetooth or a USB cable. With it you can name the Cato, choose what it does for each computer, phone or TV it is paired with, change how it moves the mouse pointer, record from its microphone, keep files on it, use it as a TV remote, and install new firmware (the Cato's own software).

You need **Chrome or Edge** on a computer or an Android phone or tablet. Safari, Firefox and iPhones and iPads cannot use Bluetooth from a web page, so MyCato does not work in them.

MyCato can be installed like an app: use the install button in the browser's address bar, or **Add to Home screen** on Android. Once installed, it opens in its own window and also works without the internet (but not the parts that need it: the firmware list, sending reports).

**What is where on the page:**

- **The top row.** **Connect** links MyCato to your Cato. The **console** button (a small screen with a `>` in it) shows or hides the Cato's command line. The **orientation** button (a cube, there while a Cato is connected) shows the Cato turning in 3D. The battery gauge shows how full the Cato's battery is. The menu button (three lines, at the end) opens **Settings**, this **User guide**, **About** and **Privacy**. Rest the pointer on a button to see what it does.
- **The tabs.** Each tab looks after one part of the Cato. One shows at a time: press a tab's name to show it. You can drag a tab sideways to change the order. If the tabs do not all fit, the row scrolls sideways.
- **The console.** A drawer showing the Cato's command line. Everything the tabs do is sent to the Cato as a command, and you can see each one there.

While no Cato is connected, most tabs are dimmed and cannot be opened. Mic, History and Help still work, and so does Roles when Developer mode is on.

Every change you make on a tab goes to the Cato straight away and the Cato keeps it, also when it is restarted or upgraded, unless the tab says otherwise.

## Connecting

1. Make sure the Cato is switched on and charged. If you are not sure it is awake, press its reset button once.
2. Press **Connect** at the top of the page.
3. MyCato asks how the Cato is connected: press **USB cable** if it is plugged into this computer, or **Bluetooth** if it is not.
4. Pick the Cato from the browser's list. Its name starts with **Cato_** until you give it another one.
5. Over Bluetooth, the first time, your computer asks to pair with the Cato. Say yes.

When it is connected, the Cato's name shows at the top, with how it is connected beside it (**USB**, **HID** or **Bluetooth**), and **Connect** turns into **Disconnect**.

**How MyCato reaches the Cato.** MyCato uses the best way there is, and switches by itself as the Cato is plugged in, unplugged, switched off or on:

- **USB**: the Cato plugged into this computer. MyCato runs the console and every tab's settings over the cable. Once you have chosen the Cato by USB, pressing **Connect** with it plugged in asks **Reconnect** (that Cato) or **Choose another**.
- **Control** (firmware 0.7.3 or later): MyCato's own Bluetooth connection, to the Cato's second identity, listed as **Cato_xxxx CC** (a computer that saw an earlier test may show **Cato_xxxx Control**). Nothing pairs with it, so it works on Windows without restarting Chrome, and uses none of the five pairings. The first time with a Cato, MyCato sets up a key with it: the Cato's light blinks four colours, each for a second, then pauses, and MyCato shows the same colours. If they match, press **Yes, they match**. New devices must be allowed to pair for this (Connections tab). After that, MyCato reconnects by itself.
- **HID**: the connection this computer already has to the Cato as its mouse (firmware 0.7.1 or later). Upgrades, files and the 3D orientation go this way, and MyCato needs none of the Cato's Bluetooth connections of its own, so it works when they are all in use, and on Windows without restarting Chrome. After you first connect over Bluetooth, MyCato offers this once: press **Choose the Cato** and pick it from the list.
- **Bluetooth**: MyCato's own connection, for whatever the others cannot carry. It is the only way that brings the battery gauge, the 6D position and the microphone, and the only way on Android.

**On Windows**, choose the Cato ending in **CC** in the list: that is the Control identity, which Windows never pairs, so Chrome can always reach it. Pair the Cato as a mouse in Windows' Bluetooth settings as usual.

If the connection drops (the Cato restarted, went to sleep or went out of range), MyCato connects again by itself as soon as the Cato is back. While it is trying, an amber dot shows beside the Cato's name. Press **Disconnect** to stop it trying.

After you reload the page, MyCato connects to the Cato it used last by itself, if it is plugged in or reachable through this computer; otherwise press **Connect** again. Some browsers also let MyCato find it over Bluetooth by itself.

**If the Cato is not in the list, or will not pair:**

- Press the Cato's reset button once, to wake it.
- The Cato accepts new computers and phones only while pairing is allowed. On a device already paired with it, open the **Connections** tab and tick **Allow new devices to pair**.
- The Cato remembers up to five devices. If all five places are used, remove one on the Connections tab first.
- If pairing keeps failing, remove ("forget") the Cato in your computer's Bluetooth settings, then press **Connect** and pair again.
- **On Windows**, if the Cato was paired in Windows' Bluetooth settings while Chrome was open, Chrome may not be able to reach it until it is restarted: Chrome keeps an old record of the Cato from before it was paired. MyCato notices this. It first asks Chrome to forget that record and offers **Choose again**; if that does not help, it says to restart Chrome and offers to copy `chrome://restart` for the address bar. Both offer **Open Bluetooth settings**, to remove the Cato there and pair it from MyCato instead, which keeps it from happening again.
- After **Reset to factory defaults**, the Cato has forgotten every device. Forget the Cato in your computer's Bluetooth settings too, then connect and pair again.

## Battery and orientation

**Battery.** The gauge in the top row shows how full the Cato's battery is. While the Cato is charging over USB, it reads higher than it really is, until you unplug it. Press the gauge to see a chart of the battery level over time (up to 30 days, while this browser was connected), and to save it as a spreadsheet file (CSV).

**Orientation.** Press the **orientation** button (the cube) in the top row to see the Cato turning in 3D, live, in a see-through panel over the page. Drag the panel by its heading to move it, and by its corner to change its size. The panel also says which way up the Cato is. It is where you tell the Cato where your screen is, for the pointer: see the Pointer tab.

## General tab

The basics of the Cato.

- **Name.** The name the Cato shows to computers, phones and TVs. Type a new one (up to 26 characters) and press **Rename**. Computers remember names, so yours may show the old name for a while.
- **Restart** restarts the Cato. Nothing is lost.
- **Restart into USB bootloader** puts the Cato into USB mode, for installing firmware with a USB cable (see the Upgrade tab).
- **Reset to factory defaults** erases every setting on the Cato: its name, its paired devices and everything else you set. Files and the firmware stay. Afterwards, every computer and phone that was paired with it must forget it and pair again.
- **Refresh** reads everything again from the Cato.

## Blink tab

The Cato's coloured light (LED) blinks in a pattern you choose.

- **Pattern** is a row of colours, shown one after the other. Press the colour buttons to add a step (red, green, blue, yellow, cyan, magenta, white, or off), and **Delete last** to take one away. Up to 32 steps.
- **Step time** is how long each step lasts, in milliseconds (1000 ms is one second), from 20 to 60000.
- Press **Apply** to send it to the Cato.

While a file is being sent to or from the Cato, the light shows that instead, and goes back to your pattern afterwards.

## IMU tab

The IMU is the Cato's motion sensor: an accelerometer (it feels movement and which way is down) and a gyroscope (it feels turning). This tab shows the live readings and how the sensor is set up.

- **Accel** and **Gyro** show the readings as they change, and **Temp** the sensor's temperature. **Up** says which side of the Cato points up.
- **Pause** stops the live readings. While they run, typing in the console is switched off; Pause gives it back.
- **Rate**, **Range** and **Mode** are the sensor's settings. You can see them always, but changing them needs **Developer mode** (under Settings). **Save** keeps your changes when the Cato restarts; **Reset** goes back to the standard settings.
- **Registers** (Developer mode) reads and writes the sensor chip directly. Only for people who know the chip.

## Connections tab

The computers, phones and TVs paired with the Cato. It remembers up to five.

- Each device has a number and a name. Type in the name box to give a device a name you will recognise (up to 14 characters). The device you are using now is marked **this device**, and a TV is marked **TV**.
- **Remove** makes the Cato forget a device; **Remove all** forgets them all. A removed device must also forget the Cato in its own Bluetooth settings before it can pair again.
- **Allow new devices to pair**: while this is ticked, any device nearby can pair with the Cato, as long as a place is free. Untick it once your own devices are paired, so nobody else can.

Up to three devices can be connected at the same time.

## Sleep tab

Sleep saves the battery. Sleeping disconnects the Cato, and it starts up again when it wakes.

- **Sleep until moved**: the Cato wakes when it is moved. **Threshold** is how hard a movement wakes it, in mg (thousandths of the pull of gravity): smaller numbers wake it more easily. The usual is 125.
- **Sleep until reset button**: the Cato sleeps until you press its reset button. This uses the least power.

## HID tab

HID is how the Cato acts as a mouse, a keyboard and more for a computer, phone or TV. Each paired device has its own settings, so one computer can use the Cato as a mouse while another only gets its motion.

- **Settings for** chooses which paired device you are setting up.
- **Reports the board sends**: tick what the Cato is to that device: **Mouse**, **Keyboard**, **Accelerometer**, **Gyroscope**, **Orientation** (motion data for apps that use it), and **Consumer control** (media keys such as volume and play). Everything is off until you tick it.
- **Mouse**: **Move**, **Left click**, **Right click**, **Scroll up** and **Scroll down** send those to the chosen device, to try it out.
- **Key**: type a key (such as `a`, `enter` or `ctrl+c`) and press **Tap** to press it on the chosen device.
- **Text**: type some text and press **Type** to have the Cato type it. It assumes a US keyboard layout on the device.
- **Sensor report rate**: how many times a second the motion reports are sent.

The device chosen may be the one you are using, so clicks and keys may land on this very page.

## Pointer tab

With the Mouse report on (on the HID tab), turning the Cato moves the mouse pointer, like a presentation remote or an air mouse. These settings are for the device chosen on the HID tab.

- **Speed X** and **Y**: how far the pointer moves for each degree you turn the Cato, sideways (X) and up and down (Y).
- **Acceleration**: with it, slow turns move the pointer a little, for precise work, and fast turns move it a lot, to cross the screen. The number is the turning speed at which the pointer moves at the set speed. 0 turns acceleration off.
- **Dead zone**: turns slower than this are ignored, so a small tremor or shake does not move the pointer. Raise it if the pointer drifts or jitters.
- **Directions**: **Automatic, from gravity** works however the Cato is held or worn, as long as it knows where your screen is. Show it in the **Orientation** panel: a screen is drawn beside the Cato, and pressing the dot on another side moves it there. **Fixed gyroscope axes** lets you choose by hand which turn moves the pointer which way.

If the pointer creeps by itself, let the Cato rest still for a second or two: it then corrects itself.

## Files tab

The Cato has 2 MB of storage of its own. This tab shows the files on it.

- **Send a file…** copies a file from your computer to the Cato.
- **Download** saves a file to your computer, and **Delete** removes it from the Cato.
- **Refresh** reads the list again.

File names on the Cato can use only letters, numbers, dots, dashes and underscores, up to 40 characters. Anything else in a name becomes an underscore.

A file is checked when it arrives, and only then put in place, so a transfer that is cut short never spoils the file that was there. Only one transfer runs at a time: if another device is sending a file, the Cato says it is busy. Wait and try again.

## Mic tab

The Cato has a microphone. This tab records from it.

- **Record** starts a recording and **Stop** ends it. Tick **Listen while recording** to hear it as it comes.
- **Gain** is how sensitive the microphone is. Raise it if recordings are too quiet. The Cato keeps it.
- **Play** plays the recording from where the line is on the waveform. Press the waveform to move the line.
- **Save…** saves the recording to your computer as a WAV sound file, and **Load…** opens one (or any sound file the browser can play). Playing, saving and loading work with no Cato connected.

The microphone is on only while this tab records. If the tab says the Cato has no microphone, its firmware was built without one: install the **Standard** build from the History tab.

## TV tab

The Cato can be your TV's remote control. It pairs with the TV as a Bluetooth keyboard and remote, on a connection of its own, and presses on the TV whatever you press on this tab.

**To pair a TV:**

1. Choose your TV's **Brand**. The tab then says where to find the TV's Bluetooth menu.
2. Press **Pair a TV…**.
3. Within two minutes, open the TV's Bluetooth menu and choose the Cato. The first device that pairs becomes the TV.

Or, if the TV is already paired, choose it under **TV**.

**Using it.** The buttons work like your TV remote's: power, Input, Settings, Back, Home, Menu, the arrows and OK, volume, mute, channels, and play, pause and the rest. A button is held down on the TV for as long as you hold it, so volume and scrolling repeat. Below the remote, **Consumer control** sends any media key by name or number, and **Key** sends any keyboard key, for anything the buttons miss.

TVs differ in which keys they act on, which is why the brand matters. Samsung, Sony, TCL, Hisense and LG TVs with Bluetooth are supported; TCL and Hisense TVs running Roku cannot take Bluetooth remotes. Some TVs hide their on-screen keyboard while a keyboard is paired.

If the tab says the Cato has no TV remote, its firmware was built without one: install the **Standard** or **Remote** build from the History tab.

## History tab

Every version of the Cato's firmware that has been published, newest first.

- Each version has its **release notes**: what it is and what changed. Press the arrows on the notes to read them larger.
- Each version comes in a few **builds**: **Standard** has everything, **Remote** leaves out the microphone, and **Core** leaves out the microphone and the TV remote. The build on your Cato is marked **On the board**.
- **Choose** makes a build the one the Upgrade tab installs, also an older version. **Install on the Upgrade tab** takes you there. **Use the latest instead** goes back to the newest standard firmware.
- **Show preview builds** also lists work in progress, for testing. Preview builds may have problems.
- **Refresh** reads the list again.

Settings and paired devices are kept when you change builds, also going back to an earlier version. Older versions that are no longer kept here have **Download for USB**, to install by hand (see the Upgrade tab).

## Help tab

Something not working, or an idea or a question? Tell the team here, in your own words. Claude, an AI assistant, helps turn it into a clear report, and you check everything before it is sent.

You need to be signed in: under **Settings**, in **Account**, sign in with GitHub or Google.

1. **Describe it.** Press **Record** and say what happened; your words are written into the box as you speak. Or type in the box. Or both: speech goes in where the cursor is. While recording, the box does not take typing. **Delete recording** throws the recording away.
2. **Review with Claude.** Claude reads what you said, checks it against this user guide and against reports already sent, and writes a draft: a title, a summary, the steps, what you expected and what happened. If the guide already answers your question, or someone has already reported the same thing, Claude says so, with a link. Claude may ask a few questions: answer them and press **Update with my answers**. Change anything you like in the draft; Claude keeps your changes.
3. **What to send.** Choose what goes with the report: the recording, the configuration of MyCato and the Cato, the console log, screenshots (**Take a screenshot**, **Add an image…**, or paste one), and your email address so the team can write back. **View** shows exactly what a file holds.
4. **Send report.** If Claude found a report about the same thing, you can add yours to it instead of starting a new one. You get a link to the report.

The report itself is public on GitHub, so leave out what you would rather not share. The files you send with it and your email address are kept for the team only, and your email address never shows in the report. The tab says where reports go. More in the privacy page, linked at the bottom of the tab.

## Upgrade tab

Installs new firmware on the Cato. The tab says whether your Cato is up to date. It installs the latest firmware, or the build you chose on the History tab. Settings and paired devices are kept.

**Upgrade over Bluetooth** shows while a connected Cato can take the new firmware this way, over MyCato's own Bluetooth connection or the computer's (HID). Press it and wait: over MyCato's own connection it takes under a minute, through the computer's a few minutes, and the Cato restarts by itself. If the new firmware does not start properly, the Cato goes back to the old one.

**Upgrade over USB** is for a new Cato, or one that cannot take the Bluetooth upgrade. It shows when a Cato connected by USB, or in USB mode, is plugged into this computer; a Cato connected by USB is put in USB mode by itself. To put a Cato in USB mode, double-tap its reset button (or use **Restart into USB bootloader** on the General tab). It then shows as a drive named **XIAO-SENSE** or **AULI-UPDAT**. The first time, the browser asks you to choose the Cato and its drive, and to allow MyCato to use them.

**An older Cato** (a "legacy Cato", with the first Cato firmware) can only be upgraded over USB. The tab shows three steps: do them in that order. First double-click the Cato's reset button, then plug it in with a USB cable that carries data, then press **Find the Cato's drive**, choose **AULI-UPDAT** and allow access. If no drive appears, or the browser will not allow it, your computer may block USB drives: ask your IT department. After this upgrade the Cato starts afresh: forget it in your computer's Bluetooth settings and pair again.

**Do it by hand** explains how to install the firmware without MyCato's help, by copying a file onto the Cato's drive.

With Developer mode on, **Advanced** installs your own firmware file and shows the firmware images on the Cato, and **Revert over USB** puts a Cato back to the legacy firmware, erasing its settings, paired devices and files.

## Roles tab

A role decides how much of MyCato a person gets: which tabs they see, whether each tab can be changed or only looked at, which tabs work with no Cato connected, and whether the console is there. This is useful when setting up a Cato for someone else.

The Roles tab shows with **Developer mode** on (under Settings). Press **Add role**, give it a name, and choose for each tab: **Hidden**, **Read only** or **Read and write**, and whether it is **Active only when connected**. Choose the role in use under **Settings**. **Full access** is always there.

Roles are kept in this browser and only shape the page. They do not lock the Cato, and anyone can choose another role in Settings.

## Console

The console is the Cato's command line. Everything the tabs do shows here as a command, and you can type commands yourself: type `help` for the list.

The buttons in the console's heading put it on the left, at the bottom or on the right, open it in a window of its own, or hide it. The **console** button in the top row (a small screen with a `>` in it) brings it back. Drag the bar between the console and the tabs to change its size.

## Settings and About

The menu button at the end of the top row opens:

- **Settings**: light or dark appearance, the console's text size, **Developer mode** (more advanced controls on the IMU, Connections and Upgrade tabs, and the Roles tab), the role in use, putting the tabs and console back where they started, forgetting the USB drives chosen for upgrades, and your **Account** (sign in with GitHub or Google, for reports; MyCato reads only your name and verified email addresses, and keeps you signed in on this browser until you sign out; sign out and in again to bring in a changed name or email address; **Sign out** forgets it).
- **User guide**: this guide.
- **About**: MyCato's version, your Cato's firmware version, and the latest firmware published.
- **Privacy**: what MyCato collects, where it goes and who can see it.

## Common questions

**The pointer does not move when I turn the Cato.** On the HID tab, choose your computer under **Settings for** and tick **Mouse**. Then check the Pointer tab's settings, and in the Orientation panel that the screen is on the side you face.

**The pointer drifts or jitters.** Let the Cato rest still for a second so it can correct itself. If it still drifts, raise the **Dead zone** on the Pointer tab.

**The pointer moves the wrong way.** Use **Automatic, from gravity** on the Pointer tab, and show where your screen is in the Orientation panel.

**My computer does not see the Cato as a mouse or keyboard.** The Cato sends nothing until you tick it on the HID tab, for that computer.

**The battery reads full while charging.** It reads high while on USB. Unplug it for a true reading.

**A tab says the Cato has no microphone (or no TV remote).** Its firmware is a build without that part. Install the Standard build from the History tab.

**The Upgrade over USB button does not show.** Double-tap the Cato's reset button so it shows as a drive, and use Chrome or Edge on a computer. The first time, press **Upgrade over USB…** to give the browser the drive.

**I renamed the Cato but my computer shows the old name.** Computers remember names for a while. Forget the Cato in Bluetooth settings and pair again to see the new name at once.

**Everything is dimmed.** Most tabs need a connected Cato: press **Connect**.
