# MyCato for iPhone and iPad

The web app in `web/`, packaged as an iOS app with [Capacitor](https://capacitorjs.com).
Web pages on iOS have no Web Bluetooth, so the app brings its own.

**Status:** it runs on an iPad with a Cato: it connects over Bluetooth and
the Link buffers panel reads. In the iOS Simulator it runs but finds no Catos
(the Simulator has no Bluetooth). It isn't in the App Store.

## How it fits together

| Part | What it does |
| --- | --- |
| `capacitor.config.json` | the app's id (`tech.auli.mycato`) and name; `webDir` is `../web`, copied into the app as it is |
| `ios/App/App/CatoBle.swift` | Bluetooth (CoreBluetooth): looks for Catos, connects, finds the Control channel, takes its notifications, writes without a reply. Writes are **paced**: each waits until iOS has room for it (`canSendWriteWithoutResponse`), because iOS silently drops a write that comes too soon, and one lost frame ends the Control channel's session |
| `ios/App/App/CatoAuth.swift` | Sign in with GitHub or Google in Apple's sign-in sheet (`ASWebAuthenticationSession`) |
| `ios/App/App/MyCatoViewController.swift` | registers the two plugins |
| `../web/native.js` | in the app only: gives the page `navigator.bluetooth` on top of `CatoBle` (the part of Web Bluetooth MyCato uses), the list of Catos in MyCato's own dialog, and the server at `https://cng.auli.tech`. In a browser it does nothing |
| `../web/vendor/capacitor.js` | Capacitor's own script, loaded only in the app |

All of MyCato's Bluetooth traffic goes through one characteristic, the Control
channel: the console, upgrades, files, battery, orientation and microphone are
carried inside it (`web/links.js`). So the native side is small.

The page runs at `capacitor://localhost`. Its server calls go to
`https://cng.auli.tech/api/*`, which lets that origin in (CORS, in
`netlify/lib/common.mjs`). For a preview of the server, a developer can set
`localStorage["cato-app-site"]` to `https://preview.cng.auli.tech` in the
Web Inspector.

**Sign-in.** The app opens `/api/auth-start?app=1` (or the Google one) in the
sign-in sheet. The signed state remembers `app`, and the callback ends on a
page with **Back to MyCato**, a `mycato://signin#account=…` link that the sheet
hands back to this app. The tap is there on purpose. A web page could start a
sign-in itself, outside the app, and GitHub skips its consent page for an app
already allowed, so the user must see who is signed in and choose to go on.
Once there's an Apple Developer team, a Universal Link (an `https` return
address only this app can claim) can replace `mycato:` and the tap.

**Not in the app:**
- upgrading over USB (iOS apps can't write to the Cato's drive);
- the console in a window of its own;
- **Share screen** in a helper session, and **Take a screenshot** on the Help
  tab: iOS gives a web view no `getDisplayMedia()`.

The [user guide](../web/guide.md) says the same to users, and that the app
isn't in the App Store yet: once it is, change that under **The mobile app** and
**MyCato on iPhone and iPad**.

**Not tried yet:** saving the battery log or a microphone recording, and
speech-to-text on the Help tab. These may need native help.

## Building

Needs a Mac with Xcode and Node.js. CocoaPods isn't needed: Capacitor's
packages come through Swift Package Manager.

```sh
cd mobile
npm ci              # Capacitor, at the exact versions in package.json
npx cap sync ios    # copies ../web into the app; run after every web/ change
npx cap open ios    # opens the project in Xcode
```

In Xcode:

1. Choose the **App** target, then **Signing & Capabilities**, and pick your team.
2. Plug in an iPhone and choose it at the top.
3. Press **Run**.

The app starts with the privacy box, as in a browser: nothing runs until it is
ticked ([decision 131](../docs/decisions/0131-mycato-is-off-until-its-privacy-box-is-ticked.md)).
The first time it looks for a Cato after that, iOS asks to allow Bluetooth.

For the Simulator, choose an iPhone instead. The app runs there, but it finds
no Catos.

The app's icon comes from `tools/icons` (`npm run make` there). The splash is
a plain background.

## Versions

The app's version (`MARKETING_VERSION` in the Xcode project) is MyCato's
version (`web/version.js`) for the web files it was built with. Raise the
build number (`CURRENT_PROJECT_VERSION`) for each upload to TestFlight or the
App Store.

## Capacitor's versions

Pinned exactly in `package.json`, each at least two weeks old when chosen. To
update one, change its version there, then run `npm install` and
`npx cap sync ios`, and commit `package-lock.json` and the Xcode project's
`Package.resolved`.
