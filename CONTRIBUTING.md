# Contributing to cato2

How to work on cato2: branches and pull requests on GitHub, versions,
building the firmware and the web app, the Netlify sites, the secrets, and
releasing. The [README](README.md) explains in depth how the firmware and
MyCato work. This guide is about how to change them.

Keep this file up to date. A change to how any of this works updates
CONTRIBUTING.md in the same pull request.

- [Repository map](#repository-map)
- [GitHub workflow](#github-workflow)
- [Versions](#versions)
- [Firmware: building and flashing](#firmware-building-and-flashing)
- [Web app: running and changing it](#web-app-running-and-changing-it)
- [Netlify](#netlify)
- [Secrets](#secrets)
- [Continuous integration and the firmware catalog](#continuous-integration-and-the-firmware-catalog)
- [Releasing to main](#releasing-to-main)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)

## Repository map

| Path | What | Versioned by |
| --- | --- | --- |
| `src/`, `dts/`, `sysbuild/`, `prj.conf`, `Kconfig*`, `app.overlay`, `CMakeLists.txt`, `sysbuild.*`, `variants/` | the firmware (Zephyr, nRF Connect SDK) | `VERSION` |
| `mcuboot_hooks/` | code added to MCUboot's build only (by `sysbuild.cmake`): the LED while it swaps images. Reaches a Cato only through a USB upgrade | `VERSION` |
| `dts/mcuboot_partitions.dtsi`, `sysbuild/mcuboot.conf` | the flash layout and MCUboot. A change to the layout reaches a Cato only through a USB upgrade, and needs three things with it: the settings carried over in `src/storage_layout.c` (and the oldest version it accepts over Bluetooth), the new slot address in MyCato's `LAYOUT_SLOTS` (`web/app.js`), and a row in the README's [earlier layouts](README.md#catos-with-earlier-layouts) table | `VERSION` |
| `web/` | MyCato, the web app, served as is (no build step) | `web/version.js` |
| `netlify/functions/`, `netlify/lib/` | MyCato's server functions (sign-in, Help's reports, crash issues, the TV tab's logo search), at `/api/*` | `web/version.js` |
| `netlify.toml` | Netlify: publish folder, functions, redirects, headers | `web/version.js` |
| `mobile/` | MyCato as an iOS app (Capacitor): `web/` plus native Bluetooth and sign-in. See [`mobile/README.md`](mobile/README.md) | `web/version.js` (the app's version is MyCato's) |
| `.github/workflows/` | CI: `firmware.yml` (build and release), `catalog.yml` (mirror releases onto the `firmware` branch) | not versioned |
| `tools/` | the catalog scripts, the icon maker (`tools/icons`), the legacy-firmware recovery image (`tools/recovery`), MyCato's diagnostics (`tools/diagnose`) | not versioned |
| `brand/` | logos for use outside the site (made by `tools/icons`) | not versioned |
| `docs/` | design notes (`docs/control-channel.md`), [design decisions](docs/decisions/README.md), one file each, and the parts' [reference documents](docs/reference/README.md): only those that may be republished, links for the rest | not versioned |

## GitHub workflow

Repository: <https://github.com/aulitech/cato2> (public).

| Branch | Role |
| --- | --- |
| `preview` | **the default branch**. Everything is merged here first. It builds the preview firmware and deploys <https://preview.cng.auli.tech>. |
| `main` | releases only, by pull request from `preview`. It builds the stable firmware and deploys <https://cng.auli.tech>. |
| `firmware` | written by CI only: the mirror of the firmware catalog. Never commit to it. |
| topic branches | one per piece of work, off `preview` |

### Doing a piece of work

1. Start from an up-to-date `preview` and branch off it:
   ```sh
   git switch preview && git pull
   git switch -c <short-topic>
   ```
2. Make the change, and in each commit raise the patch number of whichever
   part it changes (see [Versions](#versions)).
3. Push the branch and open a pull request **into `preview`**:
   ```sh
   git push -u origin <short-topic>
   gh pr create --base preview
   ```
4. Netlify adds a deploy preview link to the pull request (see
   [Netlify](#netlify)). The firmware is not built until the branch is
   merged into `preview`. Build it locally to check it (see
   [Firmware](#firmware-building-and-flashing)).
5. Merge with a merge commit (`gh pr merge --merge`), then delete the topic
   branch. Never commit to `preview` or `main` directly.

If two branches both raised the same version, the one merged second takes the
next number: merge `preview` into it, set the version one higher, and commit.

### Commit messages

The subject names the versions the commit sets, then what changed:

```
Firmware 0.9.1, web app 0.12.1: <what changed, briefly>
Web app 0.12.2: <what changed>
Icons tool: sharp 0.35.5, svgo 3.3.5            (neither version changes)
```

The body says why. Commits written with Claude Code end with its
`Co-Authored-By:` line.

### Dependabot

GitHub's security updates open pull requests against the default branch,
`preview`. Check that they don't change what is built (for the icon tool, run
`npm run make` and compare the images), then merge them like any other
change. Open alerts: <https://github.com/aulitech/cato2/security/dependabot>.

## Versions

The firmware and MyCato have separate versions. Each changes only when its
own files change.

| Part | Version in | Changes with |
| --- | --- | --- |
| Firmware | `VERSION` (`VERSION_MINOR`, `PATCHLEVEL`) | anything that goes into the firmware build (see the [map](#repository-map)) |
| MyCato | `web/version.js` (`self.MYCATO_VERSION`) | anything under `web/`, `netlify/` or `mobile/`, and `netlify.toml`: they are deployed together, so a report's MyCato version also names the server code that handled it |
| iOS app | `MARKETING_VERSION` in `mobile/ios/App/App.xcodeproj` | set to MyCato's version when the app is built for release; the build number (`CURRENT_PROJECT_VERSION`) goes up with each upload to Apple |

- **Patch**: up by one in every commit that changes that part, in the same
  commit.
- **Minor**: up by one, with the patch back to 0, in every release to `main`,
  for each part that changed since the last release.
- **Major**: only when a release calls for it.
- Changes only to documents, `tools/`, `brand/` or the workflows change
  neither version.
- **Settings formats:** until firmware 2.0.0, the firmware's stored settings
  need not stay readable by older firmware (after a downgrade from Select
  different version). Settings saved by released versions must still carry
  over when a Cato is upgraded: convert them as they are read. A tool's output that lands in `web/` (icons,
  `recovery.uf2`) does change MyCato's.

MyCato's version also names the installed app's cache (`web/sw.js`). Without
a bump, browsers that installed the app keep the old files.

## Firmware: building and flashing

### Toolchain

- **nRF Connect SDK v3.4.2** and its toolchain. Install both with
  [nRF Connect for VS Code](https://www.nordicsemi.com/Products/Development-tools/nRF-Connect-for-VS-Code)
  (Manage toolchains, then Manage SDKs) or with Nordic's `nrfutil`.
- On macOS they go under `/opt/nordic/ncs/`. To build from a plain
  terminal, set up the environment by hand. `<id>` is the toolchain's folder
  name. There may be more than one: v3.4.2 needs the one with Python 3.12
  (`ls -d /opt/nordic/ncs/toolchains/*/opt/python@3.12`); an older one fails
  to configure with "Could NOT find Python3":
  ```sh
  T=/opt/nordic/ncs/toolchains/<id>
  export PATH=$T/bin:$T/opt/zephyr-sdk/arm-zephyr-eabi/bin:$PATH
  export ZEPHYR_BASE=/opt/nordic/ncs/v3.4.2/zephyr
  export ZEPHYR_TOOLCHAIN_VARIANT=zephyr ZEPHYR_SDK_INSTALL_DIR=$T/opt/zephyr-sdk
  ```
- The same build as CI, with Docker and no install:
  ```sh
  mkdir -p ../ncs && docker run --rm -v "$PWD/..:/work" -w /work/ncs \
    ghcr.io/nrfconnect/sdk-nrf-toolchain:v3.4.2 '
      west init -m https://github.com/nrfconnect/sdk-nrf --mr v3.4.2 . 2>/dev/null || true
      west update --narrow -o=--depth=1
      west build -p -b xiao_ble/nrf52840/sense --sysbuild -d /work/cato2/build /work/cato2'
  ```
  This assumes the repository is in a folder named `cato2`.

### Build

```sh
west build -p -b xiao_ble/nrf52840/sense --sysbuild -- -DEXTRA_CONF_FILE=$PWD/variants/standard.conf
```

- `-p` starts afresh. Use it when switching variant or signing key. Later
  builds of the same configuration can be `west build -d build`.
- Variants: `standard`, `remote` and `core`, each a `variants/<id>.conf`
  listed in `variants/variants.json`. Only `standard` is built, here and by CI,
  unless another is asked for. `variants/battery-test.conf` is for
  [battery tests](README.md#battery-tests), by hand only. See the README's
  [Builds](README.md#builds-variants) to add one.
- Outputs: `build/usb-upgrade.uf2` (MCUboot and the signed firmware, for USB)
  and `build/cato.zip` (the Bluetooth upgrade package).
- Build folders (`build*/`) are ignored by git.

### Signing

MCUboot only starts and accepts firmware signed with the key it was built
with.

- With the project key at `~/.mcuboot/cato2.pem`, every local build is signed
  with it, and Catos take local and published builds alike.
- Without it, the build uses MCUboot's public development key. A Cato
  flashed with that build's `usb-upgrade.uf2` then refuses published builds
  over Bluetooth until it is flashed over USB with a published `.uf2` again.
- See [Secrets](#secrets) for where the key is kept.

### Flash a Cato

1. Put the Cato in update mode. Double-tap its reset button, or run
   `bootloader` on its console while it is plugged into USB.
2. A drive named `AULI-UPDAT` (a Cato) or `XIAO-SENSE` (a bare XIAO) appears.
3. Copy `build/usb-upgrade.uf2` onto it. The Cato installs it and restarts.

Or install it from MyCato, over Bluetooth or USB (web app 0.19.1):

1. Once, in the repository: `ln -s ../build web/local-build`. Git ignores
   the link. With Live Server, also keep `local-build/**` in
   `liveServer.settings.ignoreFiles` (`.vscode/settings.json`), or every
   build reloads MyCato and drops the connection.
2. Serve MyCato from this computer: Live Server ("Go Live", at
   <http://127.0.0.1:5500>), or `python3 -m http.server 8137 -d web`.
3. Turn on Developer mode (Settings).
4. On the General tab, press **Upgrade**, then **Select different version**. The **Local build**
   line shows the version and time of the last build. Press **Choose**.
5. Press **Upgrade over Bluetooth** or **Upgrade over USB**.

The line appears only on `localhost` or `127.0.0.1`, and is read afresh each
time, so it is always the newest build. Elsewhere MyCato installs only
published builds. The README's [First flash](README.md#first-flash-usb) and
[Flash layout](README.md#flash-layout) sections say more.

### Console

- **Over USB:** a serial terminal on the Cato's USB port (for example
  `screen /dev/cu.usbmodem* 115200`).
- **Over Bluetooth:** MyCato's console drawer, over the Control channel. If it
  is hidden, the **Console** button in the top row brings it back, with
  Developer mode on (Settings).
- `tools/console.py` works only with firmware before the Control channel.

## Web app: running and changing it

MyCato is plain HTML, CSS and JavaScript modules in `web/`, with no build
step, no bundler and no npm packages. Netlify publishes the folder as it is.
The server functions have one dependency, `@netlify/blobs`, in the
repository's `package.json`; Netlify installs it before bundling them.

- **Run it locally:**
  ```sh
  python3 -m http.server 8137 -d web
  ```
  Then open <http://localhost:8137>. Bluetooth and USB drive access need Chrome
  or Edge. `localhost` counts as a secure origin, so both work.
- **Service worker:** `web/sw.js` caches the app under its version. While
  developing, tick DevTools › Application › Service workers › *Update on
  reload*, or you will see old files.
- **The privacy box:** a browser that has not agreed to MyCato's use of its
  user's data shows only the first screen, under a sheet with a box to tick, and
  `web/app.js` does not run (`web/firstscreen.js`,
  [decision 131](docs/decisions/0131-mycato-is-off-until-its-privacy-box-is-ticked.md)).
  An automated browser with a new profile meets it too: have it press `#agree`.
  When you change what MyCato reads, keeps or sends, update `web/privacy.html`
  in the same pull request. If people must agree to it anew (other data, another
  use of it, someone else who gets it or is responsible for it), raise `POLICY` in `web/firstscreen.js`, and
  everyone is asked again. What MyCato can do without is never added to the box:
  it asks for itself, where it is used.
- **A tab's layout** goes by the width of the tabs' container, not of the
  window: `@container tab (max-width: …)` in `web/index.html`, not `@media`
  ([decision 133](docs/decisions/0133-a-tabs-content-is-a-centered-block.md)).
  Look at a changed tab with the window 1000 pixels wide and the console at its
  side, which leaves the tab 278, as well as in a wide window.
- **The browser's Back** closes a `<dialog>` of `web/index.html` as Escape does,
  without anything being done for it: a new one needs only an `id`. One that must
  not close yet cancels its `cancel` event. If a tab shows something further in,
  as Archive does with one Cato's backups, have it say so with `nowAt()`, and
  give `backTo()` the way to show it again (`web/back.js`,
  [decision 134](docs/decisions/0134-the-browsers-back-goes-through-what-was-shown.md)).
  Try a change with the browser's own button: pressed once, it must show what was
  there before.
- **Server functions** (sign-in, Claude, sending reports, helper
  invitations) need the site's secrets and OAuth callbacks registered for the
  site's own host, so they don't run locally. Test them on the preview site once merged. Without them,
  Help says what's missing and the rest of MyCato works.
- **Third-party code:** `web/vendor/` (xterm.js, with its licence; and
  `capacitor.js`, MIT, from `mobile/node_modules/@capacitor/core/dist/`, loaded only
  in the iOS app). Update it by replacing the files.
- **Files made by tools:** `web/icons/` and `web/favicon.ico` come from
  `tools/icons` (`npm install && npm run make` there; see the README's
  [Logo and icons](README.md#logo-and-icons)). `web/recovery.uf2` comes from
  `tools/recovery` (see its README).
- **The iOS app:** `web/native.js` stands in for Web Bluetooth there, and does
  nothing in a browser. A change to how MyCato uses Bluetooth (a new GATT
  call in `web/links.js`, say) needs the same in `native.js` and
  `mobile/ios/App/App/CatoBle.swift`. To try the app, see
  [`mobile/README.md`](mobile/README.md) (`npx cap sync ios` copies `web/`
  in).
- **MyCato's diagnostics:** `tools/diagnose` (`npm install` there) joins a
  Cato user's MyCato that has Developer mode on and *Allow remote
  diagnostics* ticked, reads, and leaves. `node diagnose.mjs login` once, signing in
  with an account named in `HELPER_DIAGNOSTICS_ACCOUNTS`; then `list`,
  `collect [cato]` (a JSON file in `~/.mycato/diagnostics`, holding a user's
  settings and logs: keep it private) and `run <cato> <command>...`. Add
  `--preview` for the preview site. See the README's
  [Helper sessions](README.md#helper-sessions).
- **User guide:** `web/guide.md` is the user guide. MyCato shows it, GitHub
  shows it, and Help's Claude reads all of it from the site, so change
  it in the same pull request as what it describes.
  - `##` begins a section and `###` a part of one. The app links to both, so
    every heading is different from the others. Keep them short. A link to one
    is `[Connecting](#connecting)`: don't link to a heading with an
    apostrophe, whose link is not the same in MyCato and on GitHub.
  - One idea to a paragraph, steps as a numbered list, and the app's own words
    in **bold**. What most people need comes first. A part that only some need
    folds: `<!-- fold -->` on the line under its heading.
  - `<!-- group: The tabs -->` puts the sections after it under that name in
    the list of sections.
  - `<!-- picture: cato | What it shows. -->`, on a line of its own, shows a
    picture with a caption. `<!-- icon: menu -->` shows one of the app's own
    buttons, `<!-- light: setup -->` the Cato's light, blinking as it does, and
    `<!-- thumb: nod -->` a small picture: write these at the end of a line, and
    they show at its start. (GitHub takes a line that begins with a comment for
    HTML, and shows its `**` and links as they are.) `web/guidepics.js` has them
    all.
  - Say in the text whatever a picture shows: a screen reader, GitHub and
    Claude don't see it. Draw pictures in the page's own colours, or take them
    from the app, rather than adding screenshots
    ([why](docs/decisions/0130-the-user-guide-a-section-at-a-time.md)).

## Netlify

One Netlify site serves MyCato: **auli-ng**, team **AuliTech**
(<https://app.netlify.com/projects/auli-ng>). It is linked to
`aulitech/cato2` on GitHub and builds on every push. `netlify.toml` sets
everything: publish `web/`, functions in `netlify/functions`, `/api/*`
redirected to them, and headers. There is no build command.

Helper sessions (`/api/helper`) keep their invitations in **Netlify Blobs**,
store `helper-sessions`, for 10 minutes at most (30 for MyCato's diagnostics). Blobs needs no setup and no
secret of its own; the function only needs `SESSION_SECRET`, to check the
helper's sign-in. Deploy previews have no secrets, so helper sessions, like
sign-in, work only on the preview branch deploy and in production.

| Deploy context | From | Address | Server functions |
| --- | --- | --- | --- |
| Production | `main` | <https://cng.auli.tech> | yes |
| Branch deploy | `preview` | <https://preview.cng.auli.tech> | yes, with their own sign-in apps |
| Deploy preview | each pull request | `https://deploy-preview-<n>--auli-ng.netlify.app` | **no**: no secrets are set for this context, so sign-in and reports are off |

### The Netlify CLI

It's optional, but it lets you check deploys from a terminal.

```sh
npm install --prefix ~/.local/netlify-cli netlify-cli
alias netlify=~/.local/netlify-cli/node_modules/.bin/netlify
netlify login     # once, in the browser
netlify link      # once, in the repository: choose auli-ng
netlify status
```

Useful commands (site ID `1937c317-5fac-4d04-999a-4db79f2449b0`):

```sh
# The latest deploys and their state
netlify api listSiteDeploys --data '{"site_id":"1937c317-5fac-4d04-999a-4db79f2449b0","per_page":5}'
# A failed deploy's build log
netlify logs --deploy-id <deploy id>
# Build the production branch (main) again
netlify api createSiteBuild --data '{"site_id":"1937c317-5fac-4d04-999a-4db79f2449b0"}'
```

The CLI keeps its login token in
`~/Library/Preferences/netlify/config.json` (macOS), in plain text. Never
copy it into the repository.

## Secrets

**No secret ever goes into the repository.** That covers keys, tokens,
client secrets, `.env` files and the Netlify CLI's config. The repository
is public.

### Where each one lives

| Secret | Kept in | Used by |
| --- | --- | --- |
| MCUboot signing key (ECDSA P-256 PEM) | the maintainer's `~/.mcuboot/cato2.pem`, with a backup off the computer; the GitHub Actions secret `MCUBOOT_SIGNING_KEY` (the PEM text) | local builds; `firmware.yml` |
| The archive's private keys (P-256 PEM), one for each site | the maintainer's `~/.mycato/archive-main.pem` and `archive-preview.pem`; the same as `ARCHIVE_KEY` on Netlify, production's from the first and `branch:preview`'s from the second. Backed up as below. Their public halves are in `src/backup.c` | opening Catos' backups ([docs/archive.md](docs/archive.md)) |
| `SESSION_SECRET` | Netlify environment variables, one value per context (Production, `branch:preview`) | signs sign-ins and account tokens |
| `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | Netlify, per context; each from its own GitHub OAuth App (one for each host) | Sign in with GitHub |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | Netlify, per context; one Google OAuth client with both redirect URIs | Sign in with Google |
| `GITHUB_REPORT_TOKEN` | Netlify, per context; a fine-grained token on `aulitech/cato2-reports` (Contents: read and write) | report files and `contact.json` |
| `GITHUB_ISSUES_TOKEN` | Netlify, per context; a fine-grained token on `aulitech/cato2` (Issues: read and write only) | report issues, and crash issues (`/api/crash-report`, label `crash`) |
| `ANTHROPIC_API_KEY` | Netlify, per context | Help's Claude |
| `CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_KEY_API_TOKEN` | Netlify, all contexts; a TURN key from Cloudflare's dashboard › Realtime › TURN Server (its `uid` and `secret`, shown once) | the relay for helper sessions (`/api/helper`); free for the first 1,000 GB a month, then $0.05 per GB |
| `HELPER_DIAGNOSTICS_ACCOUNTS` | Netlify, production and `branch:preview`, functions; verified email addresses, separated by commas | the accounts MyCato's diagnostics (`tools/diagnose`) sign in with: only they list and answer diagnostics invitations, and are let in without asking. Unset: no diagnostics |
| `REPORT_REPO`, `REPORT_FILES_REPO` | Netlify, all contexts (not secret: `aulitech/cato2`, `aulitech/cato2-reports`) | where reports go |

The README's [Setting it up](README.md#setting-it-up) has every server
variable, including the optional `CLAUDE_MODEL` and `ACCOUNT_NOT_BEFORE`, and
how to register the OAuth apps. Their callback URLs are
`https://<host>/api/auth-callback` (GitHub) and
`https://<host>/api/auth-google-callback` (Google).

`aulitech/cato2-reports` must stay **private**. It holds reporters' voices,
device details and email addresses.

**Backup.** The keys that cannot be replaced, the signing key and the archive's,
are also kept off the maintainer's computer in one encrypted zip (AES-256), in
a private repository. Its passphrase is kept apart from it, never in a
repository. When one of these keys changes, make the zip again. Everything on
Netlify now can be made anew instead ([Rotating](#rotating)). Never put a key
anywhere on GitHub unencrypted, private repositories included: git keeps it
after it is deleted. To make the zip, in a folder with copies of the keys
(delete them afterwards); it asks for the passphrase once, so open it once to check:

```sh
tar --format zip --options zip:encryption=aes256 -cf cato-keys.zip *.pem
tar -tvf cato-keys.zip && mkdir check && tar -xf cato-keys.zip -C check
```

### Setting or changing one

- **Netlify:** use the site's Site configuration › Environment variables,
  choose the variable, then give a value for each context (Production, and
  Branch deploys › `preview`). Tick "Contains secret values" and choose
  the Functions scope. Changes take effect at the next deploy, so start one
  (Deploys › Trigger deploy) for each branch. From a terminal, without
  showing the value (copy it to the clipboard first):
  ```sh
  netlify env:set GITHUB_REPORT_TOKEN "$(pbpaste)" --context production --secret --force > /dev/null
  pbcopy < /dev/null   # clear the clipboard
  ```
  This gives a variable that exists its value for one context, and leaves its
  other values and its scope alone. Without `--force`, Netlify's tool asks first,
  and the question goes to `/dev/null` unseen. For a variable that does not exist
  yet, write `--scope functions` in place of `--force`: with one that does, the
  tool refuses a scope and a context together.

  The archive's keys go in as DER in base64, without the clipboard:
  ```sh
  netlify env:set ARCHIVE_KEY "$(openssl pkey -in ~/.mycato/archive-preview.pem -outform DER | base64)" --context branch:preview --secret --force > /dev/null
  netlify env:set ARCHIVE_KEY "$(openssl pkey -in ~/.mycato/archive-main.pem -outform DER | base64)" --context production --secret --force > /dev/null
  ```
  MyCato shows the Archive tab on a site once its key is set and the site has been
  deployed again.
- **GitHub Actions:** to set the signing key,
  ```sh
  gh secret set MCUBOOT_SIGNING_KEY < ~/.mcuboot/cato2.pem
  ```
  `gh secret list` shows names, never values.

### Rotating

- **Fine-grained GitHub tokens expire.** When reports stop sending, check the
  token's expiry first. Make a new token with the same repository and
  permissions, set it in both contexts, and redeploy both sites.
- **`SESSION_SECRET`:** changing it signs everyone out of that site.
  `ACCOUNT_NOT_BEFORE` does the same without changing the secret.
- **OAuth client secrets and `ANTHROPIC_API_KEY`:** make the new one, set it,
  redeploy, then revoke the old one.
- **The signing key:** changing it changes MCUboot. Every Cato must then be
  flashed once over USB with a new `usb-upgrade.uf2` before it takes
  Bluetooth upgrades again. If the key is lost, Catos can only be upgraded
  over USB. So keep it backed up, and don't rotate it without a reason (see
  the README's [Signing key](README.md#signing-key)).
- **The archive's keys:** don't, without a reason. A new one needs new firmware on
  every Cato, and losing one loses that site's backups.
- **If a secret leaks:** revoke it at its source at once (GitHub, Google,
  Anthropic, Netlify), then set the new one. Removing it from git history is
  not enough.

## Continuous integration and the firmware catalog

| Workflow | Runs on | Does |
| --- | --- | --- |
| `firmware.yml` | a push to `preview` or `main` that changes firmware files (pushes that change only `web/`, `netlify/`, `mobile/`, `tools/`, `brand/`, Markdown or `LICENSE` skip it, so a web-only release, which also raises the iOS app's version, builds nothing); or by hand | builds `standard` in the SDK's Docker image (`-f variants=all` when run by hand: `remote` and `core` too), signs it with `MCUBOOT_SIGNING_KEY`, publishes a release, then runs the catalog workflow |
| `catalog.yml` | after each firmware build; when a release is published, edited or deleted; or by hand | copies the releases' files onto the `firmware` branch, where MyCato reads them |

| From | Release | Builds |
| --- | --- | --- |
| `main` | `firmware-v<version>`, marked Latest | `standard`; the others on request |
| `preview` | `firmware-preview`, a prerelease replaced on every push | `standard` only |

- Watch a run with `gh run list --workflow firmware.yml` and
  `gh run watch <id>`.
- MyCato offers the two newest stable releases. A new one makes the third
  obsolete by itself: its files leave the `firmware` branch, and it stays on
  GitHub (`--keep` in `catalog.yml`, `KEPT` in `web/history.js`).
- The releases are the catalog. Deleting a release removes it from MyCato,
  and editing its notes changes what MyCato shows. Keep the
  `<!-- cato-catalog … -->` comment in the notes.
- See the README's
  [Published builds](README.md#published-builds-the-catalog) for the files
  and the `firmware` branch layout.

## Releasing to main

1. On a branch off `preview`, raise the **minor** version (patch to 0) of each
   part that changed since the last release (compare with
   `git diff --stat origin/main origin/preview`). Merge it into `preview` as
   usual. This also builds a preview firmware with the new version.
2. Open the release pull request from `preview` into `main`. Its description
   becomes the summary of the stable firmware release, so write it for users:
   ```sh
   gh pr create --base main --head preview --title "Firmware 0.10.0, web app 0.13.0: <summary>"
   ```
3. Wait for its checks, then merge with a merge commit.
4. Check the release went out:
   - `gh run list --branch main --workflow firmware.yml`: the build passed,
     if the firmware changed;
   - `gh release list`: `Firmware <version>` is marked Latest;
   - <https://cng.auli.tech/version.js> serves the new web app version. If
     the production deploy failed, see [Troubleshooting](#troubleshooting).

## Testing

There is no automated test suite in the repository.

- **Firmware:** build `standard` (another variant only if asked to), flash a Cato, and exercise
  the change on its console. Also check the change from MyCato on the
  preview site.
- **MyCato:** test against a Cato in Chrome or Edge, locally or on the
  deploy preview. Test sign-in and reports on the preview site.
- What has and hasn't been tried on hardware is listed at the top of the
  README. Update that list when you test something new.
- Update the documents a change affects in the same pull request: the
  README, `web/guide.md`, `docs/control-channel.md` and this file.
- **Design decisions:** a change that picks one design over reasonable
  others, sets a rule others must follow, or reverses an earlier decision
  adds a record to [`docs/decisions/`](docs/decisions/README.md) in the same
  pull request. A decision that changes gets a new record; the old one is
  marked superseded, not rewritten.
- **Words:** call the device **the Cato** (or its name, `Cato_1A2B`), never
  "the board", in the documents, MyCato's text and the firmware's messages.
  What turning the Cato moves is **the pointer**, there and in the commands and
  the code ([decision 127](docs/decisions/0127-the-pointer-has-one-name.md)).

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The production site didn't update after a merge to `main` | Check the deploy state with `netlify api listSiteDeploys` (above) or on the dashboard. A deploy that failed with "Timeout" and no log is Netlify's own; build again with `netlify api createSiteBuild` or the dashboard's Trigger deploy. |
| A firmware build failed | Open it with `gh run view <id> --log-failed`. If the cause was transient, re-run it with `gh run rerun <id>`. `MCUBOOT_SIGNING_KEY secret is not set` means the Actions secret is missing. |
| A Cato refuses a Bluetooth upgrade | Its MCUboot has a different key: flash a published `usb-upgrade.uf2` over USB once. |
| The Cato's drive refuses a `.uf2` | The UF2 bootloader takes nothing more until it is reset: press reset once and copy the file again. |
| MyCato shows old files | The service worker cache: was `web/version.js` raised? In development, use *Update on reload*. |
| Sign-in or reports say they're not set up | On a deploy preview that's expected. On the real sites, a Netlify variable is missing or has expired for that context. |
