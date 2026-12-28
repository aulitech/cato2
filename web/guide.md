<!-- MyCato's user guide: plain English, an overview and a section for each
     tab. The app shows it from the menu (User guide), and the Help tab gives
     it to Claude, which checks a new report against it. Each "##" heading
     is a section the app can link to: keep the headings short and unique.
     Keep it true to the app (web/) and the README. -->

# MyCato user guide

## Overview

MyCato is the app for your Cato. It runs in your web browser and talks to the Cato directly, over Bluetooth; a USB cable is for installing firmware. With it you can name the Cato, choose what it does for each computer, phone or TV it is paired with, change how it moves the mouse pointer, click and drag without a mouse button, choose what tapping it does, record from its microphone, keep files on it, use it as a TV remote, and install new firmware (the Cato's own software).

You need **Chrome or Edge** on a computer or an Android phone or tablet. Safari, Firefox and iPhones and iPads cannot use Bluetooth from a web page, so MyCato does not work in them.

MyCato can be installed like an app: use the install button in the browser's address bar, or **Add to Home screen** on Android. Once installed, it opens in its own window and also works without the internet (but not the parts that need it: the firmware list, sending reports, online backup).

**What is where on the page:**

- **The Catos' tabs.** At the side of the page (along the top on a narrow screen), a tab for each Cato MyCato knows: its name, its colours, and a small Bluetooth mark, blue when connected, pulsing amber while connecting, grey when not. Press a tab to show that Cato; MyCato stays connected to the others. Press a Cato's Bluetooth mark to disconnect or forget it, or, when grey, to connect or forget it. **+** (Add a Cato), under the tabs, adds another. While MyCato knows no Cato, a welcome message shows instead of all the tabs and **+**: it says how to connect one, and has an **Add a Cato** button of its own. When MyCato starts, it reconnects by itself to the Catos it knows. See Connecting.
- **The top row.** The **console** button (a small screen with a `>` in it) shows or hides the Cato's command line. The **orientation** button (a cube, there while a Cato is connected) shows the Cato turning in 3D. The battery gauge shows how full the Cato's battery is. The **sleep** button (a moon, the first in the row, there while a Cato is connected) snoozes the Cato or powers it down: see Battery, orientation and sleep. The menu button (three lines, at the end) opens **Settings**, this **User guide**, **About** and **Privacy**. Rest the pointer on a button to see what it does.
- **The page's tabs.** Each tab looks after one part of the Cato shown. One shows at a time: press a tab's name to show it. You can drag a tab sideways to change the order. General is always the first tab. When MyCato connects to a different Cato from last time, it shows the first tab. If the tabs do not all fit, the row scrolls sideways.
- **The console.** A drawer showing the Cato's command line. Everything the tabs do is sent to the Cato as a command, and you can see each one there. On a narrow screen it stays hidden while MyCato knows no Cato.

While no Cato is connected, most tabs are hidden. General (for Upgrade), Archive (to find a Cato's online backups) and Help still work, and so does Roles when Developer mode is on. While the welcome message shows, open them from the menu (Upgrade has a button in the message). The technical tabs, IMU, HID, Files, Mic and Roles, show only with **Developer mode** on (under Settings).

**Longer explanations** are behind an **(i)** beside a tab's heading, a part's heading or a setting's name: press it to show the explanation in its place, and again to hide it. The (i) shows in colour while its explanation is open.

Every change you make on a tab goes to the Cato straight away and the Cato keeps it, also when it is restarted or upgraded, unless the tab says otherwise.

## Connecting

1. Make sure the Cato is switched on and charged. If you are not sure it is awake, press its white button once.
2. Press **+** (Add a Cato), under the Catos' tabs at the side of the page (beside them, at the top, on a narrow screen). If the welcome message is showing, its **Add a Cato** button does the same.
3. Pick the Cato from the browser's list, by its name (for example **Cato_F9A4**). The list shows only Catos MyCato can connect to. A Cato that had older firmware may still show with **CC** at the end of its name.
4. The first time with a Cato, MyCato sets up a key with it. On a new Cato, or one reset to factory defaults, the first browser is let in straight away. Any other browser asks you to enter the colours on the Cato's light. For each setup it picks 4 colours at random, not its usual blink pattern, and shows them brightly: each for a second, then 2 seconds dark, over and over. Press the same colours in the same order, then **Check**. If one is wrong, MyCato says so and you can try again; after three wrong tries in a row you have to wait a little before the next. Or shake the Cato instead: turn it quickly one way and back, twice, as if shaking your head; if you wear it, shake or nod your head. The light turns green and MyCato connects. This shows that whoever is setting up can see the Cato or has it with them. Press **Cancel** to stop; nothing is kept then, or if 3 minutes go by. The (i) beside the question says how to read the light, and how to shake the Cato.

When it is connected, its tab shows its name and a small blue Bluetooth mark. Press the mark to disconnect or forget the Cato: MyCato asks which.

**If a Cato does not connect,** MyCato says why, and what to do, right under the Catos' tabs and **+**, or in the welcome message, right under its **Add a Cato**, if you pressed that. If it says that the Cato **isn't answering**, the Cato is off, asleep or too far away, or it was reset:

1. Press its white button once, to wake it, and keep it close. MyCato goes on listening for it, and connects by itself.
2. If that doesn't help, press its tab again. The browser's list opens: choose the Cato there. It keeps its tab. If you close the list, MyCato goes on listening.

A Cato that was reset to factory defaults is found only the second way, because it has a new Bluetooth address. In the list it has its first name again, **Cato_** and 4 characters, unless an online backup was restored.

**How MyCato reaches the Cato.** By Bluetooth, through the Cato's Admin Link (firmware 0.7.3 or later): MyCato's own connection, to a second Bluetooth identity of the Cato's, which shows under the Cato's own name. Nothing pairs with it, so it works on Windows without restarting Chrome, and it takes none of the Cato's pairings or of the connections for your computers, phones and TV. Everything goes this way: upgrades, files, the console, the 3D orientation, the battery gauge, which side is up, and the microphone. Over USB, MyCato only installs firmware (Upgrade, on the General tab).

**A Cato that is not in the list** may have firmware from before the Control channel. MyCato cannot connect to it: upgrade it over USB (General tab, Upgrade, or **Upgrade an older Cato** in the welcome message), then press **+** (Add a Cato).

**One MyCato at a time.** Only one MyCato can be connected to a Cato: the one on your computer, say, or the one on your phone. If another one has the Cato when you connect here, there are two cases:

- **This browser has been set up with the Cato before.** MyCato asks whether to take over. If you press **Take over**, the other one is disconnected and told who took over, and does not take the Cato back by itself.
- **This browser is new to the Cato.** Then it can't take over. MyCato says **First, disconnect** the Cato, and from where. On the other computer or phone, press the Bluetooth mark on the Cato's tab, then **Disconnect**, or close MyCato. MyCato here goes on by itself as soon as the Cato is free, with the colours to enter. Leave its message open meanwhile, for up to 10 minutes; **Cancel** gives up.

**MyCato open twice.** If MyCato is open in more than one tab or window of the same browser, the middle of the top bar says **MyCato is open twice: close one**. Two copies share the browser's one Bluetooth connection to each Cato and can stop each other connecting to it. Close all but one. If a Cato still won't connect, quit the browser completely and open MyCato again.

If the connection drops (the Cato restarted, went to sleep or went out of range), MyCato connects again by itself as soon as the Cato is back. While it is trying, its tab's Bluetooth mark pulses amber, and the middle of the top bar says **Reconnecting…** (or, if it has to wait before trying again, counts down: **Reconnecting in 2s**). Press the mark to stop trying, at once. Press another Cato's tab to show that Cato instead, at once. If another MyCato has the Cato meanwhile, MyCato says which one under the tabs, and tries again once a minute; to have it here straight away, press its tab. If the Cato stays away, press its tab too: MyCato then says what to do.

**Chrome is stuck and can't reach a Cato.** Chrome on a Mac has a fault: if a Cato's link drops in the first second or two of a connection, Chrome may not reach that Cato again until Chrome is quit. MyCato avoids what it can of this, and when it happens the middle of the top bar says so, with the Cato's name. Quit Chrome from its menu (**Chrome**, then **Quit Google Chrome**), open it again, and open MyCato: closing the tab or reloading the page is not enough. The Cato itself is fine, and keeps its settings and pairings.

**After you reload the page, or close the browser and open it again,** press the Cato's tab, then choose the Cato in the list that opens. Most browsers, on computers and on Android, let a page have a Cato again only that way. You don't enter the colours again: MyCato recognises the Cato. Where the browser lets it, and in the app for iPhone and iPad, MyCato connects to the Cato it used last by itself, if it is nearby. After you disconnect, it waits until you press the Cato's tab.

**Several Catos.** The Catos MyCato knows show as tabs down the side of the page (along the top on a narrow screen), each with its name, the colours on its light (each a bar, like the light itself), and a small Bluetooth mark: blue when it is connected, pulsing amber while MyCato is connecting to it, grey when it is not. Press **+** (Add a Cato) to connect another from the browser's list. MyCato stays connected to every Cato it knows and can reach, so pressing a Cato's tab shows it in every tab of MyCato at once; the others stay connected behind it, and MyCato reconnects them by itself when they come back: it listens for all the Catos that are away at once, and connects to each as soon as it hears it, usually within a few seconds. It connects to one Cato at a time, so that connections made together don't slow each other down. Press a Cato's Bluetooth mark to disconnect or forget that Cato, shown or not: MyCato asks which. While MyCato is connecting to it, pressing the mark stops at once, without asking. **Disconnect** lets go of it: it stays grey, and is not connected again by itself until you press its tab. A grey mark asks whether to connect the Cato, as its tab does, or to forget it. While MyCato is connected to a Cato, MyCato elsewhere (on your phone, say) must take it over to use it. You can't change Cato during an upgrade or a helper session. **Forget** (or, with Developer mode on, **Forget this Cato** in Settings, for the Cato shown) asks again, then throws away MyCato's key for the Cato and takes it off the list. If the Cato is connected, its key for this browser goes too; one connected behind is shown for a moment while that is done. After you reload the page, most browsers need each Cato's tab pressed once, and the Cato chosen in the list, to connect it again.

**If the Cato is not in the list, or the key cannot be set up:**

- Press the Cato's white button once, to wake it.
- Check that Bluetooth is on, on the computer or phone MyCato runs on. If the list stays empty, turn Bluetooth off and on again.
- On Android, allow Chrome to look for Bluetooth devices: in Android's Settings, open **Apps**, **Chrome**, **Permissions**, and allow **Nearby devices**. On Android 11 and older, allow **Location** instead, and turn Location on.
- On a Mac, allow it in System Settings, **Privacy & Security**, **Bluetooth**.
- If it is still not there, its firmware may be older than the Control channel: upgrade it over USB (General tab, Upgrade).
- Firmware before 0.8.1 could have pairing switched off, and then refuses new browsers: upgrade it over USB (General tab, Upgrade).
- The Cato keeps keys for up to eight browsers. Once all eight are used, setting up another removes the key used least recently; MyCato tells you before it happens. You can also remove one yourself on the Connections tab.
- After **Reset to factory defaults**, the Cato has forgotten every device and every browser. Press **+** (Add a Cato), choose the Cato again from the list, and set up a new key. If its tab is still there, because it was reset over USB or on another computer, press that tab instead, and again once MyCato says that the Cato isn't answering. Computers and phones that use it as a mouse must forget it in their Bluetooth settings and pair again. If you are going to restore an online backup, don't forget the Cato on them: see Archive tab.

## Battery, orientation and sleep

**Battery.** The gauge in the top row shows how full the Cato's battery is. While the Cato is charging over USB, a lightning bolt shows in the gauge (firmware 0.16.4 or later), and the level reads higher than it really is, until you unplug it. Press the gauge to see a chart of the battery level over time, up to 30 days, and to save it as a spreadsheet file (CSV). MyCato keeps a reading each time the level changes by 1%, or charging starts or stops, for every Cato it is connected to, not only the one shown. The shaded parts of the chart are when the Cato was charging; the line breaks where MyCato was closed or the Cato was not connected.

**Orientation.** Press the **orientation** button (the cube) in the top row to see the Cato turning in 3D, live, in a see-through panel over the page. Drag the panel by its heading to move it, and by its corner to change its size. The panel also says which way up the Cato is. It is where you tell the Cato where your screen is, for the pointer: see the Pointer tab.

**Sleep.** Rest the pointer on the **sleep** button (the moon) in the top row, or press it, to choose how the Cato rests:

- **Snooze**: the Cato stays on and connected, but moves no pointer and sends nothing to your devices until you move it a little: turn your head, and it carries on. While it snoozes, the moon is lit, the Cato's light is dimmed to a tenth, and **Wake** in its place carries on at once. The **Wake effort** slider under Snooze sets how much you have to move: to the left, a small, slow turn wakes it; to the right, only a quick one does. MyCato remembers it, and moving it while the Cato snoozes takes effect at once.
- **Nap**: the Cato powers down and disconnects until it is carried a few steps (the motion chip's significant motion), or its reset button is pressed. Moving your head alone won't wake it.
- **Sleep**: the Cato powers down as far as it can and disconnects. Only its reset button wakes it. This uses the least power.

Nap and Sleep ask first. A Cato that wakes from either starts up again, as after a restart. The sleep button shows to roles that can change the General tab.

**Button 1.** Button 1 is normally the blue button, subject to customization: a Cato set up differently may use another button. Press it twice quickly to put the Cato to sleep. Its light blinks magenta for 6 seconds first: press the button once during that time to stay awake. Press the button again to wake the Cato.

## Calibrate

Setting up a Cato for the person who wears it, in four short steps, about 3 minutes in all. Press **Calibrate**, at the top of the Pointer tab: it opens in a large window of its own over MyCato. The wearer's name can be entered first, at the top of the General tab, or left blank (Calibrate says when it is, with a button to go there). Close it with the × or Esc at any time: a check under way stops, and what is done is kept.

It guides you one screen at a time. It starts with **Begin**; a bar at the top shows the four steps and which one you are on. Each step says in a sentence or two what will happen, with one big button to do it. When a step is done it says so, and **Next** takes you on; **Back** goes to the step before. If something goes wrong, the step says what, and its button says **Try again**. What is done, and the names, are kept on the Cato, so any computer that connects to it shows them, and Calibrate opens where you left off. At the end, **All done** has **Close**, to go back to the Pointer tab and turn the pointer on there, and **Start again**.

1. **Turn off the pointer.** Press **Turn off the pointer**. For every paired device, the pointer is switched off and the Cato stops sending mouse, keyboard and other input, all but its orientation, so nothing moves, types or clicks while it is put on. Switch the pointer on again afterwards on the Pointer tab.
2. **Put the Cato on.** Put it on wherever it is comfortable, the same way each time, firmly enough that it cannot slip. Sit as you will use it, facing the screen, and press **Start**. A green circle shows near the middle of MyCato's window, with what to do beside it: look at the circle and keep still; shake your head a little, then nod a little, a few times, staying near the circle; look back at the circle and keep still. The movements are small, and the circle is well away from the screen's edges, so a head mouse does not open the Dock or a hot corner. If the Cato's tilt changed, it may have moved: fasten it more firmly and check again.
3. **Find the screen.** Wearing the Cato, press **Start**. Two green circles show, one under the other, near the middle of MyCato's window: look at the upper one and keep still, then look down at the lower one and hold there. MyCato works out which side of the Cato faces the screen, and sets it for every paired device: the pointer and the gestures go by it. The Orientation panel (the cube in the top row) shows it. If it says the movement was too small, or more of a turn to the side, try again looking straight down at the lower circle. Keep MyCato's window large, so that the circles are well apart.
4. **Set the pointer.** Sets the pointer for how you move, for every paired device: speed across and up and down, acceleration, dead zone, smoothing, floor and ceiling. Wearing the Cato, press **Start**. Eight green circles light in turn, near the middle of the window: far apart, closer and close across, then down and up. Look at each as it lights, at your usual pace, and keep still on it until the next lights; the dimmed circle shows where the next one is. It takes about a minute. Meanwhile the Cato records how your head turns. MyCato then tries the settings on those very turns, as the Cato's pointer would move, and keeps those that would have brought the pointer onto each circle most closely, smoothly and without lag: a dead zone just above the small movements you make while keeping still, so the pointer stays put; smoothing as much as your movements need and no more; speed and acceleration so that near and far circles are both reached; a floor only if it clearly helps; and a ceiling a good way above your quickest move, so a sudden jerk cannot throw the pointer. MyCato says the settings it chose, and how close the pointer would have landed, with the settings before for comparison. If your moves differed a lot from one another, it suggests doing the step again. Switch the pointer on, and fine-tune it, on the Pointer tab. The circles are on the screen of the computer MyCato runs on: for a device with a different screen, fine-tune it on the Pointer tab, or do this step again from that computer.

Steps 2 to 4 run in full screen, and each says so, in a **Heads up** box, before you press **Start**. When one is done it stays, in full screen, with **Next** to go on to the next; after step 4, **Finish** goes back to Calibrate's window. If a step goes wrong or you press **Stop**, it stays, so you can try again. **Leave full screen**, under the step, or **Esc** goes back to Calibrate's window at any time. A step your helper starts runs in full screen only if you are in it already, and on an iPhone the steps run in the window as it is. The pointer can stay off during steps 2 to 4, and the computer need not be connected to the Cato as a mouse. Calibrate needs Cato firmware 0.27.2 or later: with an older one, the first step says so and leaves the pointer on. Upgrade the Cato on the General tab, then calibrate.

While a check runs, a large countdown, beside the circle and under what to do, says how many seconds are left: of keeping still on a circle (3 seconds; small movements and a slow sway are fine, but a turn of more than about 5° starts it again from 3), of shaking and nodding, or of holding your look down. While MyCato waits for you to move, it says instead how long until it gives up (a minute). **Stop** ends a check part way. The top of the window says whether the Cato is moving or keeping still. Calibrate goes with the Pointer tab: a role that can change the Pointer tab can calibrate.

## General tab

The basics of the Cato.

- **Your name** and **Helping you**, at the top: the name of the person who wears the Cato, and of the person helping, if anyone (up to 40 characters each). Either can be blank. They are kept on the Cato, and a helper session shows them.
- **Cato's name.** The name the Cato shows to computers, phones and TVs (up to 26 letters, digits, spaces and punctuation; accents are dropped). Left blank, the Cato takes its first name again: **Cato_** and 4 letters or digits of its own. When you change it, MyCato asks first: the Cato then disconnects from your devices and MyCato for about 10 seconds, so the pointer stops, and they reconnect by themselves: that is how they learn the new name.

Each name is saved when you leave its field (press another field, elsewhere on the page, or Enter). As in every text field, spaces before and after and characters that can't be seen are taken out; so are quotes, backslashes and extra spaces, and the field shows the name as saved. Once you change a name, a round arrow shows beside its field: it puts back the name it had when you opened the General tab, and saves that.

- **Blink pattern** is the 1 to 6 colours the Cato's light shows, one after the other (a new Cato, or one reset to factory defaults, starts with 4 chosen at random). They show in the Cato's name box, right after the name. Press the colour buttons to add one (red, green, blue, yellow, cyan, magenta or white), and the delete button, right of white, to take the last one away. Each press is saved at once, and the Cato's light shows it. With all its colours deleted, the Cato keeps the last one until you add another. The same colour twice in a row shows as two blinks. The **(i)** beside the colour buttons shows what the light means (see The light, below).
- **Restart** restarts the Cato. Nothing is lost.
- **Upgrade** opens the firmware upgrade in a window of its own (see Upgrade, below). The button is dim when the Cato has the latest firmware (it still opens, to choose another version). A dot on it, and on the General tab, means an upgrade is on offer.
- **Reset to factory defaults** erases everything on the Cato but its firmware: its name, its paired devices, its TV buttons, the files you put on it and everything else you set. It gets a new blink pattern of 4 colours chosen at random: they show beside its name in MyCato once it connects. Afterwards, every computer and phone that was paired with it must forget it and pair again, unless you restore an online backup. Where online backup is offered, MyCato asks first what to do with the Cato's online backups: make one now, leave them, or delete them (see Archive tab).
- **Crash log** (with Developer mode on, under Settings): why the Cato last restarted by itself, after a crash or because it stopped responding. It keeps only the latest one, and is read again each time the tab shows. With firmware 0.24.1 or later it says when, if MyCato has connected to the Cato since it was last switched on or restarted: that is when MyCato tells it the time. **Clear** empties it. The Cato always restarts by itself after a crash. While you are signed in (Settings › Account), MyCato files each crash as a GitHub issue by itself, or adds it to the issue for the same crash, and says which under the log. The issue holds only the log, without when it happened, and the firmware and MyCato versions: nothing about you or your Cato. Each crash is filed once.

## The light

The Cato's coloured light (LED) blinks its colours, the blink pattern you choose on the General tab, at half brightness (a quarter while a device is connected), while the Cato can be found by computers, phones and TVs (while it is advertising): each colour for a second, then 2 seconds dark, over and over. MyCato shows the same colours beside the Cato's name at the top, so you can tell which Cato is which. For 2 minutes after the Cato starts, after MyCato connects or disconnects, and after any device disconnects, it blinks twice as fast: MyCato finds the Cato quickest then, and quicker still in the first 30 seconds. Pressing the Cato's button while MyCato is not connected to it starts those 30 seconds again, so MyCato connects within a second or two. When it cannot (four devices are connected, the most it takes), the light blinks blue four times, a little brighter each time, then rests, over and over.

**What the light means**, behind the (i) beside **Blink pattern** on the General tab, shows each way the light blinks, as it blinks, with what it means. At times the light shows something else instead of your pattern, at full brightness:

- **4 colours, brightly, a second each**: a browser is setting up its key with the Cato, and the Cato is waiting for those colours to be entered or for a shake (see Connecting). They are chosen at random for each setup, not your pattern. It turns **green** once either has happened.
- **Fast red**: an upgrade is being sent to the Cato over Bluetooth.
- **Pulsing yellow**: the Cato is installing new firmware, after it restarts at the end of an upgrade. This takes about 40 seconds; the Cato is not on Bluetooth meanwhile. A Cato shows this once it has had one upgrade over USB with firmware 0.9.6 or later.
- **Blue, white and cyan, changing**: a file is being sent to or from the Cato (Files tab, or a change of the TV tab's app buttons).
- **Magenta, blinking**: the Cato goes to sleep in 6 seconds (Button 1 pressed twice); press Button 1 once to keep it awake.

While a computer, phone or TV is connected, all of this is dimmer, at a quarter of full brightness at most; while the Cato snoozes, much dimmer, at a tenth at most. Only the 4 colours of a setup, and the green after them, are always at full brightness, so that you can read them (firmware 0.26.1 or later).

The light is dark while the Cato sleeps: press Button 1 to wake it.

## Upgrade

Installs new firmware on the Cato. On the General tab, press **Upgrade** to open it, in a window of its own over the rest of MyCato, named for the Cato; it also opens by itself when an upgrade starts, or when MyCato finds a Cato plugged in over USB. Close it with **Close**, the × or Escape. While an upgrade runs it stays open, and the rest of MyCato can't be used, so that nothing interrupts it. It works with no Cato connected too. It says whether your Cato is up to date. A Cato with firmware newer than the latest release (a preview build) is told so, and nothing is offered to it until you choose a build. It installs the latest firmware, or the build you chose with **Select different version**. Settings and paired devices are kept.

**Upgrade over Bluetooth** shows while a connected Cato can take the new firmware this way. Press it and wait: it takes one to two minutes, and the Cato restarts by itself, and MyCato reconnects to it. If the new firmware does not start properly, the Cato goes back to the old one. With Developer mode on, the log below also shows how the transfer went: the frames and request sizes, the speed, and how long the Cato took to come back. A report from the Help tab always includes them.

**All connected Catos** shows in the Upgrade window while MyCato is connected to two Catos or more. It installs what Upgrade installs: the latest firmware, or the build you chose with **Select different version**, also an older one or another build. It lists each connected Cato: the version it would move to, or why it is left as it is (up to date, already running the chosen build, a different build, or one that needs an upgrade over USB). Press **Upgrade all N Catos** and MyCato sends the firmware to one Cato after another, the one shown first: the computer has one radio, so sending to several at the same time is no faster and loses links. Each Cato restarts and installs it while the next one receives it, so several take far less time than one after another by hand. Each restarts by itself, and MyCato reconnects to it. If a Cato's link drops while it receives, MyCato waits for it to come back and goes on from where it got to, once. Each Cato's line says how it went: a Cato that fails, or is out of reach, does not stop the others, and the line says what to do. The log below the buttons says how each went, and how far a failed one got; a report from the Help tab includes it. Keep them near this computer. A Cato that is back from its restart is connected to again once the upload under way has ended. Meanwhile you can't change Cato, and the other upgrade buttons wait. **Upgrade over Bluetooth**, above, still upgrades only the Cato shown.

**Catos plugged in by USB.** In All connected Catos, a Cato plugged into a computer is upgraded over USB, while the others receive theirs over Bluetooth; the list says which way each one goes. Leave it plugged in: it restarts as a drive, MyCato writes the firmware onto it, and it comes back by itself. The first time, the browser may need you to press **Choose the drive** on its line, and pick **AULI-UPDAT** or **XIAO-SENSE**. A Cato that is connected to a device, as your pointer perhaps, goes over Bluetooth until this browser knows its drive, as you could not press that button without it: to let the browser know, use **Upgrade over USB** for it once. A Cato on a charger goes over Bluetooth. MyCato can't tell which computer a Cato is plugged into: if it is not this one, turn off **Use USB for Catos that are plugged in** first. If a Cato is left in update mode, press its white button once.

**Upgrade over USB** is for a Cato that cannot take the Bluetooth upgrade, or that MyCato cannot connect to (firmware from before the Control channel, or the first Cato firmware). It is also needed once when firmware changes how the Cato's memory is laid out, as 0.16.8 does: MyCato then offers only this. Settings and paired devices are kept, but files kept on the Cato are erased by the move to 0.16.8, so download any you want first.

**With the Cato connected**, MyCato does it all: press **Upgrade over USB**, and plug the Cato into this computer with a USB cable that carries data if MyCato asks. MyCato puts the Cato into update mode itself and installs the firmware as soon as its drive appears. The first time on a computer, press **Choose the drive** when the drive named **AULI-UPDAT** appears, pick it, and allow access; after that MyCato finds it by itself. Then the Cato restarts with the new firmware, and MyCato reconnects to it.

**With no Cato connected:**

1. Press **Upgrade over USB**.
2. Plug the Cato into this computer with a USB cable that carries data, and double-tap its white button (two quick presses). This puts it in update mode, and a drive named **AULI-UPDAT** or **XIAO-SENSE** appears.
3. Press **Choose the drive**, pick that drive, and allow access if the browser asks. MyCato installs the firmware, and the Cato restarts by itself. The next time, MyCato finds the drive by itself as soon as it appears.

MyCato writes only to a drive named **AULI-UPDAT** or **XIAO-SENSE**. If you pick **AULI_CATO**, that is the everyday drive of a Cato with the first Cato firmware: it is plugged in but not in update mode, and MyCato reminds you to double-tap. Any other drive is not the Cato's. If no drive appears, try another cable; if the browser will not let you choose it, your computer may block USB drives: ask your IT department. A Cato with the first Cato firmware starts afresh after this upgrade: forget it in your computer's Bluetooth settings and pair again.

**Select different version**, beside the line naming the latest firmware, lists the latest version, and the latest preview build when **Show preview builds** is ticked. **Previous releases**, below them, opens every earlier version, newest first:

- Each version has its **release notes**. Press the arrows on the notes to read them larger.
- Each version comes in a few **builds**: **Standard** has everything, **Remote** leaves out the microphone, and **Core** leaves out the microphone and the TV remote. The build on your Cato is marked **On the Cato**.
- **Choose** makes a build the one the Upgrade buttons install, also an older version. The list then folds away, and the line above it says what you chose. **Use the latest instead** goes back to the newest standard firmware.
- **Show preview builds** also lists work in progress, for testing, in the Standard build only. Preview builds may have problems.

Older versions that are no longer kept are listed, but cannot be chosen.

With Developer mode on, **Revert to the legacy firmware over USB**, at the end of the **Select different version** list, puts a Cato back to the legacy firmware, erasing its settings, paired devices and files.

## IMU tab

Shows with **Developer mode** on (under Settings). The IMU is the Cato's motion sensor: an accelerometer (it feels movement and which way is down) and a gyroscope (it feels turning). This tab shows the live readings and how the sensor is set up.

- **Accel** and **Gyro** show the readings as they change, and **Temp** the sensor's temperature. **Up** says which side of the Cato points up.
- **Pause** stops the live readings. While they run, typing in the console is switched off; Pause gives it back.
- **Rate**, **Range** and **Mode** are the sensor's settings. You can see them always, but changing them needs **Developer mode** (under Settings). **Save** keeps your changes when the Cato restarts; **Reset** goes back to the standard settings.
- **Registers** (Developer mode) reads and writes the sensor chip directly. Only for people who know the chip.

## Connections tab

The computers, phones and TVs paired with the Cato. It remembers up to five.

- Each device has a number and a name. Type in the name box to give a device a name you will recognise (up to 14 characters). A device connected now, as a rule the one you are using, is marked with a small laptop icon (point at it: **Connected**), here and in every list of devices, and a TV is marked **TV**.
- **Remove** makes the Cato forget a device; **Remove all** forgets them all. A removed device must also forget the Cato in its own Bluetooth settings before it can pair again.
- New devices may always pair with the Cato, as long as a place is free.

Up to four devices can be connected at the same time, and MyCato beside them.

**Broken links** shows only when there is a problem: a computer or phone that still has a pairing with the Cato, though the Cato no longer has it (after a reset to factory defaults, or after removing it here). Such a device keeps trying to connect and failing, which slows the Cato down, upgrades above all. Each is listed by its name, with how often and how recently it tried. The name is the one it had on this tab, or the one the device gave, when its link last worked: the Cato remembers the last 16 devices, until it is reset to factory defaults. After a reset, a device may show without a name, and so may a phone at any time. On each one, open its Bluetooth settings, forget (remove) the Cato, then pair it again if you want it. A device drops off the list by itself once it has not tried for 10 minutes, or as soon as it pairs properly again. **Clear the list** empties it straight away; a device that keeps trying comes back. The Cato starts the list afresh when it restarts.

**MyCato**, underneath, lists the browsers that reach the Cato through its Admin Link, each with a key of its own; the one you are using is marked **this browser**. **Remove** makes the Cato forget a browser's key: that browser sets up a new one, by entering the Cato's colours or shaking it, the next time it connects. If no browser is left, the next one to connect is let in straight away. The Cato keeps up to eight: with all eight used, the one used least recently is marked, and it is the one replaced when another browser is set up.

## HID tab

Shows with **Developer mode** on (under Settings). HID is how the Cato acts as a mouse, a keyboard and more for a computer, phone or TV. Each paired device has its own settings, so one computer can use the Cato as a mouse while another only gets its motion.

- **Settings for** chooses which paired device you are setting up.
- **Reports the Cato sends**: tick what the Cato is to that device: **Mouse**, **Keyboard**, **Accelerometer**, **Gyroscope**, **Orientation** (motion data for apps that use it), **Consumer control** (media keys such as volume and play), and **Game controller** (firmware 0.20.2 or later; the same as **Enable game controller** on the Game controller tab). Everything is off until you tick it.
- **Mouse**: **Move**, **Left click**, **Right click**, **Scroll up** and **Scroll down** send those to the chosen device, to try it out.
- **Key**: type a key (such as `a`, `enter` or `ctrl+c`) and press **Tap** to press it on the chosen device.
- **Text**: type some text and press **Type** to have the Cato type it. It assumes a US keyboard layout on the device.
- **Sensor report rate**: how many times a second the motion reports are sent.

The device chosen may be the one you are using, so clicks and keys may land on this very page.

## Pointer tab

With the pointer enabled, turning the Cato moves the mouse pointer, like a presentation remote. This tab needs Cato firmware 0.27.2 or later: with an older one it says so, and you can upgrade the Cato on the General tab (Upgrade).

- **Calibrate**, at the top: sets the Cato up for the person who wears it, step by step, and sets the pointer for how they move. See Calibrate.
- **Device**: the paired device the settings and buttons are for; each has its own. It is the same choice as **Settings for** on the HID tab: changing one changes the other.
- **Sync**: choose another device to keep its pointer settings and this one's the same: speed, acceleration, dead zone, directions and where the screen is, but not whether the pointer is enabled. Choosing it copies its settings here; from then on, a change on either device changes both, and on any other device synced with them. While synced, a warning under Sync names the devices a change here also changes. Choose **None** to stop syncing this device. The buttons and modifier keys are not synced, and Guard, Idle and Focus are the same for every device.

**How the pointer and its buttons work**, at the top of the tab, explains it all. Select it to close or open it; MyCato remembers which. When the window is wide enough, the buttons sit to the right of the settings.

- **Enable pointer** / **Disable pointer**, under Device and Sync, turns it on and off; its light is lit while it is on. Enabling it also switches on the Mouse report (HID tab), which carries its movement. It turns that device's game controller off, if it was on (Game controller tab): a device has one or the other. Ticking **Mouse** on the HID tab does not enable the pointer, and unticking it disables the pointer.

- **Speed X** and **Y**: how far the pointer moves for each degree you turn the Cato, sideways (X) and up and down (Y).
- **Acceleration**: with it, slow turns move the pointer a little, for precise work, and fast turns move it a lot, to cross the screen. The number is the turning speed at which the pointer moves at the set speed. 0 turns acceleration off.
- **Dead zone**: turns slower than this are ignored, so a small tremor or shake does not move the pointer. Raise it if the pointer drifts or jitters. It goes in tenths of a degree per second, such as 1.5; 2 is the usual. Below 1, the sensor's own drift can move the pointer while you keep still, and the tab warns you.
- **Smoothing**, 0 to 10: smooths out small jerks and tremor, most in slow, careful turns; fast turns still follow closely. Higher is smoother but the pointer lags a little more behind your head. 5 is the usual; 0 turns it off.
- **Floor** and **Ceiling**, in counts a second: once you turn faster than the dead zone, the pointer moves at least as fast as the floor, so slow turns are not too slow; and never faster than the ceiling, however fast you turn. 0 means none. The floor stays below the ceiling.
- **Directions**: **Automatic, from gravity** works however the Cato is held or worn, as long as it knows where your screen is. Show it in the **Orientation** panel: a screen is drawn beside the Cato, and pressing the dot on another side moves it there. **Fixed gyroscope axes** lets you choose by hand which turn moves the pointer which way.

If the pointer creeps by itself, let the Cato rest still for a second or two: it then corrects itself.

**Joystick.** **Moves by** chooses how your head moves the pointer:

- **Turning**, the usual: the pointer moves as fast as you turn your head, and stops when you stop. The settings above are for this.
- **Joystick**: tilt your head away from where it rests and the pointer keeps moving that way, faster the further you tilt; bring your head back to stop it. It suits someone who finds it easier to hold a tilt than to turn smoothly. Its own settings show instead of Turning's:
  - **Dead zone**, in degrees: tilting less than this moves nothing (5 is the usual). While your head rests inside it, the joystick slowly takes where your head is as the middle, so it does not drift. The Game controller tab's stick has the same dead zone.
  - **Speed**: how fast the pointer moves for each degree you tilt past the dead zone.
  - **Acceleration**, in degrees: with it, a small tilt moves the pointer slowly, for precision, and a big one fast; the speed applies at this tilt past the dead zone. 0 turns it off.
  - **Center**: takes where your head is now as the middle. It does this by itself when the joystick starts and when the Cato wakes from Snooze. A tap or gesture can do it too: choose **Center joystick** on the Tapper or Gestures tab.

  Floor, Ceiling and Directions apply to both. Up and down and sideways go by the same directions as turning.


**Buttons.** Beside or below the settings is a mouse with a button for each mouse action. Each button's icon is a small mouse with the button it uses filled in (left, right, or the wheel in the middle) and a mark for the action: one dot a click, two dots a double-click, an arrow down a hold, arrows up and down the wheel. Point at one to see its name. The left and right buttons are named **primary** and **secondary**, by **Hand**: set it as your computer has it. Right-handed, the primary button is the left one; left-handed, it is the right one. They act for the device chosen under **Device**, but not straight away, so that you can point at what you want first:

1. To hold modifier keys through the action, for example Shift for a Shift-click, first press their keycaps above the mouse (Control, Shift, Alt or Option, and the Windows key or Command). Each keycap's left half is the left-hand key and its right half the right-hand one: point at a half to see which. The half you choose lights up; press it again to turn it off. It stays lit while the action waits (you can still change it then), and turns off when the action is done. A locked button holds them each time, until you unlock it.
2. Press a button. It lights up, and the text under the mouse says what to do.
3. Within the **Guard** time, move the pointer to where the action should happen.
4. Keep still. Once the pointer has been still for the **Idle** time, the action happens there, with the modifier keys held down from just before it until it is done, and then let go.

**Hold** then keeps the button down while you move (a drag) and lets go once you keep still for a second. **Wheel** scrolls as you move up and down, and stops once you keep still for a second. To cancel, press the lit button again before the guard time is over; press another to change your mind. After that the buttons ignore clicks until the action is done, since its own click may land on them.

- **Guard** and **Idle**, on one row with **Focus**, are in milliseconds, up to 9999 (Idle up to 5000). **Hand** and **Dwell** are on the row below. Point at each to see what it does.
- **Focus**: for acting in another window. When ticked there is no guard time: after you press a button, it waits for the pointer to leave the MyCato window, then for the pointer to keep still for the Idle time. The Cato then clicks the primary button once where the pointer stopped, to bring that window forward, and does the action 0.7 seconds later.
- **Dwell**: when ticked, resting the pointer on any control of the Pointer tab for the Idle time works it, so you need not click. Buttons and keycaps are pressed (they fill up as you rest on them), tick boxes ticked, number boxes take your typing, and lists open as a menu: rest on one of its items to choose it. A control worked this way is not worked again until the pointer leaves it, and only moving the pointer onto a control starts a dwell. This is kept for this browser.
- **Locking a button**: choose a mouse button near its bottom edge (the bottom fifth) to lock it. It stays lit in a paler green. Its action then happens once the pointer leaves the MyCato window and rests, and again each time the pointer moves and rests outside the window, so you can click, double-click or drag again and again. When the pointer comes back into MyCato, the next one is called off until it leaves again. Press any mouse button to unlock it.
- Keeping still means the Cato keeps still. With the pointer enabled, that is the pointer not moving. With it disabled, it is the Cato not turning, so the buttons also work with another pointer, such as a head mouse, while you wear the Cato.
- Guard, Idle and Focus can be set whether the pointer is enabled or not.

The buttons act for the device chosen under **Device** at the top of the Pointer tab. Tapper is different: taps act for every connected device that has **Taps act for this device** ticked, each with its own actions.

## Tapper tab

Tap the Cato one to four times to make it click, press a key or control media, for each paired device as you choose.

- While a device's game controller is on, its taps press game controller buttons instead (Game controller tab, **Buttons**), and what you choose here waits until its pointer is on.
- **Longest wait between taps**: how long the Cato waits for another tap before it counts them, in milliseconds (100 to 1500). Shorter is quicker to act; longer is easier to tap.
- **How hard a tap must be**: 1 is the lightest touch, 31 the hardest knock.
- Each paired device has its own settings. Tick **Taps act for this device**, then for **1 tap**, **2 taps**, **3 taps** and **4 taps** choose:
  - **Left button** or **Right button**: **Click**, **Double-click**, or **Hold until still**, which holds the button down while you move the pointer with the Cato (to drag), and lets go once the pointer has been still for a second.
  - **Middle button**: **Click**, **Double-click**, or **Wheel until still**: moving the Cato up and down scrolls, until it has been still for a second.
  - **Keys**: select the box, then press the keys together, as you would to use them, for example Control, Shift and T: they show as keycaps. Up to six keys and any modifiers, left and right ones told apart. Some combinations the computer keeps for itself (such as Command-Tab) cannot be taken this way.
  - **Media control**: play/pause, volume, next track and more.
  - **Sleep**: the Cato goes to sleep a second later, **Until moved** or **Until the reset button**.
  - **Game controller button**: from Cato firmware 0.21.1 this choice is gone: the game controller's buttons are set on the Game controller tab, under **Buttons**. An action set to it before still shows.
  - **Center joystick**: the joystick takes where your head is now as the middle (see the Pointer tab's Joystick). Cato firmware 0.20.2 or later.
- While this tab shows, the Cato listens for taps, and the heading shows the last ones: how many, and the direction of each, such as **−Z** (a knock on the top) or **+X**. Use it to find a tap that counts reliably.

The Cato listens for taps only while a device with Taps on is connected, or while this tab shows: listening runs its motion sensor faster, which uses a little more battery.

## Gestures tab

Try the gestures the Cato can recognise, to find out which work well for you, and choose what they do. While this tab shows, the Cato looks for them; when it sees one, that gesture's box lights up for a moment, with how many times it has been seen and the details of the last one. **Seen**, under the boxes, opens the list of what was seen, newest first. **Clear** starts the counts and the list afresh; **Defaults** puts every gesture's Tune settings back. Hover over a box to see how to make its gesture.

- **Detected by the motion chip**: **Double tap** (two quick taps), **Free fall** (dropped a short way: onto something soft), **Tilt** (leaned about 35° and kept there), **Significant motion** (picked up and carried) and **Steps** (counted while you walk).
- **From the Cato's movement**, made for wearing it on your head: **Nod** (down and up), **Shake** (side to side, past the middle), **Head tilt** (ear towards a shoulder and back), **Flick** (a quick turn and straight back: up, down, left or right), **Look and hold** (a turn, then stay still), **Double nod**, **Double flick**, **Circle** (draw one with your nose, either way round), and **Roll and hold** (ear towards a shoulder, staying there a second or more).
- Up and down, left and right, go by the pointer's forward direction: set it in the Orientation panel first.
- Pointing somewhere and stopping is the same movement as **Look and hold**, so that one also shows when you just point.

**Tune…**, in each gesture's box, opens a large window with that gesture's settings, to make it easier or harder to set off. While it is open it says how many times the gesture has been seen and what the last one was, so you can try it as you go; **Done** (or Escape, or a click outside it) closes it. If a gesture is missed, make it easier (a lower speed, angle or size); if it shows when you did not mean it, make it harder. Each change is saved on the Cato and works at once.

- Nod, shake, flick, look and hold, double nod and double flick share **Turn speed to count** (a higher speed ignores more of your pointing), **Smallest turn**, and, all but look and hold, **Pause that ends it** (turns closer together than this make one gesture). Each box says which others a value also changes. Flicks have **Flick speed**, look and hold **Hold still for**, and circle **Circle speed**.
- Head tilt and roll and hold share **Tilt angle** and **Roll and hold after** (a tilt kept longer is roll and hold).
- Double tap has **Second tap within** (how hard a tap must be is on the Tapper tab); free fall has **Free fall below** and **Free fall for**. Tilt, significant motion and steps are set by the chip.
- **Defaults**, at the top of the tab, puts every value back.

**Does…**, in each gesture's box, chooses what that gesture does. For each paired device there is a switch, just left of its name, that turns this gesture on or off for that device, and an action for the gesture, or one for each way where it has a direction: up, down, left and right for flicks, double flicks and look and hold; left and right for head tilt and roll and hold; clockwise and anticlockwise for circles. The actions are the Tapper tab's: a button's click, double-click or hold, the wheel, keys, a media control, or sleep. A gesture does its action on every connected device it is set for, at once. A box says what its gesture does, once it does something. Each gesture has its own switch: turning one off leaves the others working, and keeps what you chose for when you turn it back on.

- A gesture does nothing while a hold or the wheel is under way, so moving your head to drag or scroll does not set off another.
- Pointing can look like a gesture, look and hold above all, and quick pointing like a flick. Choose gestures you would not make while pointing, or make them harder to set off with **Tune…**.
- Roll and hold acts as soon as it begins, not again when you straighten up.
- The actions are those of the Tapper tab, **Center joystick** among them.
- While a device's game controller is on, its gestures press game controller buttons instead (Game controller tab, **Buttons**), and the actions here wait until its pointer is on.
- With the pointer on **Joystick**, a tilt you hold moves the pointer, and a nod or head tilt may move it a little before it is seen: choose gestures well away from the tilts you use.
- Steps act on every step.

Watching runs the motion sensor faster, which uses a little more battery. It stops when you leave the tab. So does having a head gesture set for a connected device, all the time it is connected, as the pointer does. This tab shows with Full access.

## Game controller tab

Makes the Cato also a game controller, for games and apps that take one (Cato firmware 0.27.2 or later). Each paired device has its own setting.

- **The picture** of a controller, drawn like the TV tab's remote, shows what the Cato sends, live: the left stick moves as you tilt your head, and a button sinks and turns blue while a tap or gesture presses it. Buttons carry the numbers the Tapper and Gestures tabs use. Under it, MyCato says whether a device is listening, and gives the stick and the buttons down in words. The right stick doesn't move: the Cato has one stick.
- **Device**: the paired device it is for; the same choice as on the Pointer tab.
- **Enable game controller** / **Disable game controller**: turns it on and off for that device; its light is lit while it is on. Tilting your head moves its stick: the further you tilt from where your head rests, the further the stick goes.
- For each device, either the pointer or the game controller is on, not both: enabling the game controller turns that device's pointer off, and **Enable pointer** on the Pointer tab turns its game controller off. MyCato says so when it happens.
- **Dead zone**, in degrees: tilting less than this leaves the stick in the middle. While your head rests inside it, the middle slowly follows your head, so the stick does not drift. It is the same setting as the Pointer tab's joystick dead zone.
- **Full stick at**: how far past the dead zone you tilt for the stick to reach its edge.
- **Center**: takes where your head is now as the middle. It does this by itself when the game controller starts and when the Cato wakes from Snooze. A tap or gesture can do it too: choose **Center joystick** on the Tapper or Gestures tab.
- **Buttons**: what presses each of its 16 buttons, for the device chosen above. Choose a tap (1 to 4 taps) or a gesture, or **Nothing**, for each. Click a button in the picture to find its row; hovering over a button in the picture says what presses it. While the device's game controller is on, its taps and gestures press these buttons instead of doing what the Tapper and Gestures tabs set, which come back when its pointer is on. Each tap or gesture presses one button: giving it to another button takes it from the first, and MyCato says so.
  - The standard buttons: 1 to 4 taps press buttons 1 to 4 (the face buttons: bottom, right, left, top); head tilt left and right press the bumpers (5, 6); roll and hold left and right press the triggers (7, 8); shake presses Back (9); double nod presses Start (10); double flicks up, down, left and right work the pad (13 to 16). Nothing presses the sticks (11, 12) at first.
  - **Standard buttons** puts them back.

A computer, phone or tablet that paired with the Cato before firmware 0.20.2 may only show the game controller after you forget the Cato there and pair it again. The Game controller tab is in the Standard role.

## Files tab

Shows with **Developer mode** on (under Settings). The Cato has about 1.1 MB of storage of its own for files. This tab shows the files on it, read again each time the tab shows.

- **Send a file…** copies a file from your computer to the Cato.
- **Download** saves a file to your computer, and **Delete** removes it from the Cato.

File names on the Cato can use only letters, numbers, dots, dashes and underscores, up to 40 characters. Anything else in a name becomes an underscore.

A file is checked when it arrives, and only then put in place, so a transfer that is cut short never spoils the file that was there. Only one transfer runs at a time: if another device is sending a file, the Cato says it is busy. Wait and try again.

## Archive tab

Keeps an online backup of the Cato shown, so that its set-up is not lost if the Cato is reset, lost or broken. It also finds the backups of a Cato you don't have. The tab shows only where MyCato's site offers this. The Cato needs firmware 0.25.1 or later, and 0.26.0 or later to restore a backup.

**Nothing is sent until you choose.** The first time, a dot shows on the tab, and the tab asks: **Turn on** or **Not now**. The Cato keeps your choice until it is reset to factory defaults. If you are setting up the Cato for someone else, ask them first.

A backup holds all the Cato's settings, the names on the General tab, its paired devices with their pairings, and the TV tab's brand and app buttons. It does not hold the files you put on the Cato, or the browsers set up with MyCato. Once backup is on, MyCato makes one by itself about half a minute after you change something, while the Cato is connected. The last 20 different ones are kept.

The buttons at the top:

- **Back up now** (a cloud) makes a backup at once. It works with automatic backup off too, and then sends only that one.
- **Automatic backup** (a power sign) turns it on or off. Turning it off, MyCato asks whether to keep or delete the backups already made.
- **Delete all online backups** (a bin with lines). They cannot be brought back. The Cato keeps its settings.
- **Undo the last restore** (a curved arrow), there after a restore.

Below them is the list, one line for each backup: its date, the Cato's name, the wearer's name, how many settings it holds, and the firmware. If backup is off, press **Look for online backups** to see them.

**To restore a backup**, press the clock at the start of its line. MyCato says what will change, and asks. Keep this Cato shown until it restarts, a few seconds later. Its devices then disconnect for up to a minute. After a factory reset, a Mac may not connect again by itself: press **Connect** beside the Cato in the Mac's Bluetooth settings. If that fails, forget the Cato there and pair it again. Backups made with MyCato 0.35.1 or earlier have no TV buttons: restoring one leaves those as they are. The bin at the end of a line deletes that backup.

**Before a factory reset, sign in** (Settings › Account). After the reset, only someone who was signed in when a backup was made can restore it. **Reset to factory defaults** (General tab) asks what to do with the online backups, and does that before the reset:

- **Back it up now**, to restore the Cato afterwards. Leave the Cato in the Bluetooth settings of its computers, phones and TVs: their pairings come back with the backup. After the reset, add the Cato again (see Connecting), press **Look for online backups**, and restore. The files you put on the Cato are not in a backup: download those you want to keep first, on the Files tab.
- **Leave them as they are.** MyCato says whether you could restore them afterwards.
- **Delete them**, if someone else will have the Cato. Nobody can bring them back.

If nobody was signed in when the backups were made, nobody could restore them after the reset, so MyCato deletes them with it.

**Before you give a Cato to someone else,** reset it to factory defaults and choose **Delete them**. Otherwise they have your settings and pairings, and can restore the Cato's backups. The reset also erases your TV buttons, the files you put on the Cato and the names of the devices it was paired with; firmware 0.27.0 and earlier leaves those, so upgrade the Cato first. Then remove (forget) the Cato in the Bluetooth settings of your computers, phones and TVs.

**Who can find it**, under the list, names the people who were signed in when this Cato was backed up. Even without the Cato, they can see its backups, put them on another Cato, and delete them. To take someone off, press the button at the end of their line. A backup made while they are signed in and connected to this Cato adds them again. If only you are listed, have a helper sign in to MyCato on their own computer or phone and connect to the Cato once: they can then restore it too, if you can't.

**To find a Cato without having it**, sign in and press **Find a Cato**. This works with no Cato connected. It lists the Catos that were backed up while you were signed in, the last backed up first: the Cato's name, the wearer, the helper, the last backup and the firmware. To shorten the list, type part of any of the names. The arrow at the end of a line opens that Cato: all its backups, and who can find it.

**For a lost or broken Cato**, restore its backup onto another one. Connect the other Cato, sign in, and press **Find a Cato**. Press the clock at the start of the old Cato's line for its last backup, or the arrow at the end for an older one. The other Cato takes the old one's place, with its name, settings and paired devices. If you still have the old one, switch it off first, and reset it to factory defaults before it is used again: with both on, they take connections from each other. If the old one connects to MyCato again, its Archive tab says that it was replaced, and offers the reset.

**To delete the backups of a Cato you don't have**, press **Find a Cato**, open it with the arrow, and press **Delete its backups**. For 30 days, you or anyone else who could find them can press **Bring back** in the list. After that they are gone for good. If the Cato is still in use with automatic backup on, it is backed up again when it next connects to MyCato: to stop that, connect it and turn automatic backup off. Its Archive tab says who deleted the backups, and can bring them back too, or delete them for good at once.

Anyone with the Cato connected to their own MyCato can restore and delete its backups. On a computer that others use too, sign out when you are done (Settings › Account): until then, they can find your Catos, and see the names in their backups. The privacy page (menu › **Privacy**) says more about what is kept, and where.

## Mic tab

Shows with **Developer mode** on (under Settings). The Cato has a microphone. This tab records from it.

- **Record** starts a recording and **Stop** ends it. Tick **Listen while recording** to hear it as it comes.
- **Gain** is how sensitive the microphone is. Raise it if recordings are too quiet. The Cato keeps it.
- **Play** plays the recording from where the line is on the waveform. Press the waveform to move the line.
- **Save…** saves the recording to your computer as a WAV sound file, and **Load…** opens one (or any sound file the browser can play). Playing, saving and loading work with no Cato connected.

The microphone is on only while this tab records. If the tab says the Cato has no microphone, its firmware was built without one: install the **Standard** build with **Select different version** in Upgrade, on the General tab.

## TV tab

The Cato can be your TV's remote control. It pairs with the TV as a Bluetooth keyboard and remote, on a connection of its own, and presses on the TV whatever you press on this tab.

**To pair a TV:**

1. Choose your TV's **Brand**. The tab then says where to find the TV's Bluetooth menu.
2. Press **Pair a TV…**.
3. Within two minutes, open the TV's Bluetooth menu and choose the Cato. The first device that pairs becomes the TV.

Or, if the TV is already paired, choose it under **TV**.

**Using it.** The remote on this tab is drawn like a real one, and its buttons work like your TV remote's: power, Input, Settings, Back, Home, Menu, the arrows and OK, volume, mute, channels, and play, pause and the rest. A button is held down on the TV for as long as you hold it, so volume and scrolling repeat. Below the remote, **Consumer control** sends any media key by name or number, and **Key** sends any keyboard key, for anything the buttons miss.

**Apps**, at the foot of the remote under its other buttons, open an app with one press: YouTube, Netflix, Disney+, HBO Max, Hulu, Prime Video, Apple TV, Peacock and Paramount+ to begin with, each shown by its logo (or its name in its colours). No Bluetooth code opens an app on every TV. YouTube, Netflix and Disney+ send the codes of the app buttons on Google TV remotes (0x077, 0x078 and 0x079). The others search for the app: Home, Search, its name, Enter, then OK. Not every TV acts on these; if one doesn't work on yours, change its steps (below). While an app's steps run, its button says **Stop**.

**They are kept on the Cato.** Every computer and phone you use with the Cato shows the same app buttons and brand, and so does a helper's page. The first time, a browser takes a few seconds to read them. A change goes to the Cato about a second after you make it, and its light changes colours for a moment. If the Cato disconnects before that, the change goes to it when it is back, unless the buttons were changed on another computer or phone meanwhile: then those count, and the tab says so. An online backup has them too (see Archive tab), so they go with your set-up to another Cato.

Before MyCato 0.35.2, each browser kept app buttons of its own. If the Cato has none yet, this browser's go to it by themselves when you open this tab. If it already has others, from another computer or phone, the tab asks which to keep: **Use this browser's** or **Keep the Cato's**. The others are deleted.

**Changing them.** Press the pencil under the apps. A panel opens under it with **Add an app…** and **Default apps**, which puts the default app buttons back as they came (apps you added stay, after them). Press an app to choose it: it gets an outline, with arrows on each side to move it left or right, a pencil above to change it, a copy icon beside that to duplicate it (the copy goes just after it), and a bin below to delete it (MyCato asks first). Moves are kept as you make them. Press anywhere else, or the pencil again, to finish.

**An app's editor.** Give it a name and its steps, in order. Each step is a **Remote button**, **Type text** (typed one key at a time), a **Key**, a **Media key** (any consumer control, by name or number, such as 0x078), or a **Wait** of some seconds, so the TV can keep up. Steps can open a show as well as an app: Home, Search, the show's name, Enter, then OK presses to open it and play it. On TVs without a Search button, use arrow presses from Home. **Logo** suggests logos from the name as you type it, and picks the best match until you choose one yourself; **None** shows the name as text. MyCato's own logos come first; under them, **Find on the web** finds 5 pictures for the name, in a group of their own: icons of the App Store's media apps (TV, film, video, music, sport and news, in your browser's country), pictures of TV shows from [TVmaze](https://www.tvmaze.com), and films' posters from Apple's store, so a button that opens a show or film can show it. The name itself comes first: the app, the show (with its network and year, as several share a name) or the film (with its director and year). Apple's store lacks some films, such as Toy Story. **Find 5 more** finds the next 5, until there are no more. None is shown twice. MyCato's server does the search, so neither Apple nor TVmaze sees you, and the picture you choose is kept with the button, on the Cato. **Try it** runs the steps without saving.

TVs differ in which keys they act on, which is why the brand matters. Samsung, Sony, TCL, Hisense and LG TVs with Bluetooth are supported; TCL and Hisense TVs running Roku cannot take Bluetooth remotes. Some TVs hide their on-screen keyboard while a keyboard is paired.

If the tab says the Cato has no TV remote, its firmware was built without one: install the **Standard** or **Remote** build with **Select different version** in Upgrade, on the General tab.

## Cato settings tab

Everything the Cato shown keeps, in one place, as it says now: its name and firmware, who it is for, its light, the devices paired with it, each device's pointer and reports, the mouse buttons, taps, gestures, the motion sensor, the microphone, the TV with its brand and app buttons, and the browsers set up with MyCato. Each part has a box of its own; where a part is kept for each paired device, the device's name heads its own list.

Nothing can be changed here: change a setting on its own tab, and this tab shows the change about a second later.

- **Copy** (two sheets, at the top right) puts the same, as plain text, on the clipboard, to paste into an email or a message.
- **Save** (an arrow into a tray) writes it to a text file named for the Cato and the day.

Both say at the top which Cato and when, and which MyCato read it.

## Help tab

Something not working, or an idea or a question? Tell the team here, in your own words. Claude, an AI assistant, helps turn it into a clear report, and you check everything before it is sent.

Looking for how to do something? At the top, **Open the user guide** opens this guide. It works without signing in, and with a role that makes the Help tab read only.

To send a report you need to be signed in: under **Settings**, in **Account**, sign in with GitHub or Google.

1. **Describe it.** Press **Record** and say what happened; your words are written into the box as you speak. Or type in the box. Or both: speech goes in where the cursor is. While recording, the box does not take typing. **Delete recording** throws the recording away.
2. **Review with Claude.** Claude reads what you said, checks it against this user guide and against reports already sent, and writes a draft: a title, a summary, the steps, what you expected and what happened. If the guide already answers your question, or someone has already reported the same thing, Claude says so, with a link. Claude may ask a few questions: answer them and press **Update with my answers**. Change anything you like in the draft; Claude keeps your changes.
3. **What to send.** Choose what goes with the report: the recording, the configuration of MyCato and the Cato, the console log (with the upgrade log, and how long each of the last connections to a Cato took, step by step), screenshots (**Take a screenshot**, **Add an image…**, or paste one), and your email address so the team can write back. **View** shows exactly what a file holds.
4. **Send report.** If Claude found a report about the same thing, you can add yours to it instead of starting a new one. You get a link to the report.

The report itself is public on GitHub, so leave out what you would rather not share. The files you send with it and your email address are kept for the team only, and your email address never shows in the report. The tab says where reports go. More in the privacy page, linked at the bottom of the tab.

## Roles tab

A role decides how much of MyCato a person gets: which tabs they see, whether each tab can be changed or only looked at, which tabs work with no Cato connected, and whether the console is there. This is useful when setting up a Cato for someone else.

The Roles tab shows with **Developer mode** on (under Settings). Press **Add role**, give it a name, and choose for each tab: **Hidden**, **Read only** or **Read and write**, and whether it is **Active only when connected**. Choose the role in use under **Settings**. Three roles are always there and can't be changed: **Full access**, everything; **Standard**, every tab but IMU, HID, Mic and Roles, and no console; and **Limited**, only the General, Pointer, TV and Help tabs (all of them usable, and Help also with no Cato connected) and no console.

Roles are kept in this browser and only shape the page. They do not lock the Cato, and anyone can choose another role in Settings.

## Console

The console is the Cato's command line. Everything the tabs do shows here as a command, and you can type commands yourself: type `help` for the list.

The buttons in the console's heading put it on the left, at the bottom or on the right, open it in a window of its own, or hide it. The **console** button in the top row (a small screen with a `>` in it) brings it back. Drag the bar between the console and the tabs to change its size.

The small pie in the heading, next to **Clear**, shows how much of the Cato's memory is free (the command `free`, firmware 0.27.1 or later). It gives a line for each kind, with the share that is free first: `ram`, what the firmware works with; `files`, the storage for files and TV buttons; `settings`, everything you set and the pairings; and `flash`, the room for the firmware itself.

## Helper sessions

A helper somewhere else, a family member, carer or therapist, can see your Cato's settings in their own MyCato, and change them when you let them. Your Cato stays connected to your computer the whole time.

**Inviting a helper.**

1. Connect your Cato.
2. Open the menu (the button at the end of the top row) and choose **Helper**.
3. Press **Invite a helper**, then **Copy link**, and send the link to your helper by message or email. It works once, for 10 minutes.
4. Your helper opens the link and signs in with Google or GitHub. MyCato then shows you their name and email address. Choose **Their role**, which decides what they can change (Standard to begin with), then press **Let them in**, or **Decline**. If you are in another window, the page's title says someone is waiting.

**Who has control.** One of you has control at a time, and you start with it. A bar under the top row says who has it, with the buttons for changing that:

- Your helper presses **Ask for control**. You press **Give control** or **Keep control**. You can also give control without being asked.
- Whoever has control can press **Give control** (or **Give control back**) to hand it over.
- You can press **Take control back** at any time. If your helper is in the middle of a change, it finishes first, which takes a few seconds at most.

Whoever does not have control sees the tabs read-only. Your helper can always read your Cato's settings, its battery and orientation, and its console, but can change settings only while they have control, and only on the tabs their role lets them change. You can change their role on the Helper page (menu › **Helper**) at any time.

**Asking you first.** Some things happen only once you allow each one: restarting the Cato, switching it off or putting it to nap, forgetting paired devices or MyCato keys, resetting it to its factory settings, and a few technical ones. The bar says what your helper wants to do: press **Allow** or **Refuse**. If you do neither for a minute, it is refused. Files and the Cato's microphone stay yours alone.

**Firmware.** Your helper can ask you to install the latest firmware. The bar asks you, with **Install** and **Not now**. Your MyCato does the installing, and your helper sees how far it has got.

**Calibrate steps 2 to 4.** These measure how you turn your head towards your own screen, so they run on your screen even when your helper starts them. While your helper has control, they can start one, and see its countdown and instructions as you do. You follow the circles on your screen.

**Talking and seeing each other.** Press **Microphone** or **Camera** in the bar to turn yours on, and again to turn it off. Your helper's camera shows in a small window in the corner of the page, with your own below it; **Bigger** makes it larger. **Share screen** lets your helper see your screen, to see the Calibrate circles say; your browser asks which screen or window. Nothing is recorded.

**What your helper did.** The Helper page's **Activity** list, also opened from the bar, shows each change your helper made, what you allowed or refused, and who had control when. It stays there after the session ends, until you invite someone else.

**Ending.** You press **End session**, or your helper presses **Leave**. Closing either page ends it too. Your helper never gets your browser's key for the Cato, so once the session ends they cannot reach it.

**If it does not connect.** The two browsers connect directly where they can. Where a network blocks that (some workplace and school networks do), the session goes through MyCato's relay instead, if you are both signed in (Settings › Account). If it still does not connect, the Helper page says which ways were tried: try another network, a phone's hotspot say.

**For the helper.** Open the link you were sent, in Chrome or Edge, and sign in. If your own Cato is connected to MyCato, it is disconnected while you help, and you connect it again afterwards by pressing its tab.

**MyCato's diagnostics.** With Developer mode on, Settings has **Allow remote diagnostics**. While it is ticked and your Cato is connected, AULI's diagnostics can join your MyCato by themselves, without a link and without asking you, to find out what is wrong. They join as a helper who only reads: your Cato's settings and console, and what a problem report holds (MyCato's log and settings). You keep control, and they change nothing unless you give it to them. The bar shows while they are in, with **End session**, and the Activity list says what they read. Untick it, or turn Developer mode off, and they leave at once and can no longer join.

## Settings and About

The menu button at the end of the top row opens:

- **Helper**: invite someone elsewhere to help with your Cato (see Helper sessions).
- **Settings**, in this order: your **Account** (sign in with GitHub or Google, for reports, helper sessions and online backups; MyCato reads only your name and verified email addresses, and keeps you signed in on this browser until you sign out; sign out and in again to bring in a changed name or email address; **Sign out** forgets it); the role in use; light or dark appearance; the console's text size; putting the tabs and console back where they started; with Developer mode on, forgetting the USB drives chosen for upgrades, and **Forget this Cato** (throws away this browser's key for the Cato, and the Cato's key for this browser if it is connected; connecting again sets up a new one); **Developer mode** (more advanced controls on the IMU and Connections tabs and in Upgrade, the upgrade's transfer details, the crash log, those two settings, the Link buffers panel, and the IMU, HID, Files, Mic and Roles tabs); and, with Developer mode on, **Allow remote diagnostics** (see Helper sessions).
- **User guide**: this guide. On a computer its sections are listed on the left: type in the search box to list only the sections with those words (they are marked in the text), and press a section's name to go to it. The button beside the title hides or shows the list, and you can drag the list's edge to make it wider. On a phone, press a section's name to open it, and again to close it.
- **About**: MyCato's version, your Cato's firmware version, and the latest firmware published.
- **Privacy**: what MyCato collects, where it goes and who can see it.

## Common questions

**The pointer does not move when I turn the Cato.** On the Pointer tab, choose your computer under **Device** and press **Enable pointer**; its light comes on. Then check the Pointer tab's settings, and in the Orientation panel that the screen is on the side you face.

**The pointer drifts or jitters.** Let the Cato rest still for a second so it can correct itself. If it still drifts, raise the **Dead zone** on the Pointer tab, to 2 °/s or more. If it is jumpy while you move, raise **Smoothing** on the Pointer tab, a step or two at a time. A dead zone below 1 °/s with a **Floor** above 0 can push the pointer into a corner and keep it there.

**The pointer moves the wrong way.** Use **Automatic, from gravity** on the Pointer tab, and show where your screen is in the Orientation panel.

**My computer does not see the Cato as a mouse or keyboard.** The Cato sends nothing until it is switched on for that computer: **Enable pointer** on the Pointer tab for the mouse, or, with Developer mode on, the HID tab for the rest.

**My Cato is lost, broken or was reset.** If it was backed up online, restore the backup, onto the same Cato or another one: see Archive tab.

**The battery reads full while charging.** It reads high while on USB. Unplug it for a true reading.

**A tab says the Cato has no microphone (or no TV remote).** Its firmware is a build without that part. Install the Standard build with **Select different version** in Upgrade, on the General tab.

**An upgrade or revert says a file could not be downloaded.** MyCato tries twice, the second time straight to the server. If both fail, it got no answer at all: check the internet connection, and anything that blocks downloads, such as an ad blocker, a VPN or a firewall. The log under the Upgrade buttons says what happened at each try; a report from the Help tab includes it.

**The Upgrade over USB button does not show.** Use Chrome or Edge on a computer: other browsers cannot write to drives.

**My Cato won't connect over Bluetooth.** Look right under the Catos' tabs, or under **Add a Cato** in the welcome message: MyCato says there why, and what to do. If MyCato is open on another computer or phone and connected to the Cato, disconnect it there first (see Connecting). If the Cato is not in the browser's list, wake it with its white button, and check that Bluetooth is on and that the browser is allowed to use it. If it is still not there, its firmware is older than the Control channel: upgrade it over USB (General tab, Upgrade).

**It connects on my computer, but not on my phone.** Your computer's MyCato probably has the Cato, and only one can. On the computer, press the Bluetooth mark on the Cato's tab, then **Disconnect**. On the phone, press **+**, choose the Cato, and enter the colours its light shows. After that first time, either of them can take the Cato over from the other: press its tab there, then **Take over**.

**There are two tabs for the same Cato.** It was reset, and then added with **+**. Press the tab that stays grey, and press it again once MyCato says that the Cato isn't answering. Then choose the Cato in the list: the two tabs become one. Or press the grey Bluetooth mark, then **Forget**.

**I renamed the Cato but my computer shows the old name.** A computer reads the name some seconds after the Cato reconnects, which it does by itself after a rename: wait half a minute, then close the Bluetooth settings and open them again. With firmware older than 0.24.0, press **Restart** on the General tab first. You don't need to pair again. Under **Nearby Devices**, a Mac shows a Cato it is not paired with by the name it had when the two were last connected: it learns the new one once you press **Connect** there.

**Most tabs are missing.** They need a connected Cato: press its tab, or **+** (Add a Cato).
