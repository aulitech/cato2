# Design decisions

Each file here records one decision: what we faced, what we chose, what it
costs, and what we turned down. Read them to learn why the Cato and MyCato
work the way they do before changing that.

Records 1 to 31 were written on 2026-12-11 from the commit history, the pull
requests and [the Control channel design note](../control-channel.md). Dates
are when each decision was first made.

| # | Decision | Date | Part | Status |
| --- | --- | --- | --- | --- |
| [1](0001-zephyr-and-mcuboot-behind-the-uf2-bootloader.md) | Zephyr, with MCUboot behind the UF2 bootloader | 2026-11-23 | firmware | Accepted |
| [2](0002-own-signing-key-kept-outside-the-repository.md) | Our own signing key, kept outside the repository | 2026-11-24 | firmware, CI | Accepted |
| [3](0003-who-may-pair.md) | Who may pair: encrypted links, a few bonds, no PIN | 2026-11-24 | firmware | Accepted (changed by firmware 0.8.1 and by [157](0157-ten-paired-devices-four-at-once.md)) |
| [4](0004-mycato-is-a-web-app.md) | MyCato is a web app | 2026-11-24 | MyCato | Accepted |
| [5](0005-two-versions-and-the-preview-branch.md) | Two version numbers, and work through the preview branch | 2026-11-25 | process | Accepted |
| [6](0006-hid-settings-per-paired-device.md) | Mouse and keyboard settings for each paired device | 2026-11-28 | firmware, MyCato | Accepted |
| [7](0007-guard-every-race.md) | Guard every race, and say which are left open | 2026-11-28 | firmware, MyCato | Accepted (standing rule) |
| [8](0008-flash-layout-2-no-softdevice.md) | Flash layout 2: no SoftDevice | 2026-11-28 | firmware | Superseded by [26](0026-flash-layout-3-upgrade-slot-on-qspi.md) |
| [9](0009-files-on-the-qspi-flash.md) | Files on the QSPI flash, stored only when checked | 2026-11-28 | firmware, MyCato | Accepted (area reduced by layout 3) |
| [10](0010-roles-shape-the-page.md) | Roles shape the page; they do not lock the Cato | 2026-11-29 | MyCato | Accepted (changed by [92](0092-blink-pattern-on-the-general-tab.md)) |
| [11](0011-build-variants-and-the-release-catalog.md) | Build variants, and a catalog of releases | 2026-12-01 | firmware, CI, MyCato | Accepted (changed by [106](0106-only-the-standard-build-by-itself.md) and [143](0143-only-the-two-newest-releases-are-offered.md)) |
| [12](0012-sign-in-with-site-signed-tokens.md) | Sign-in with GitHub or Google, and tokens the site signs | 2026-12-01 | MyCato, Netlify Functions | Accepted |
| [13](0013-problem-reports.md) | Problem reports: public issues, private files and email | 2026-12-01 | MyCato, Netlify Functions | Accepted |
| [14](0014-the-admin-link.md) | The Admin Link: MyCato's own unpaired way to the Cato | 2026-12-02 | firmware, MyCato | Accepted |
| [15](0015-confirming-a-new-browser.md) | Confirming a new browser: shake the Cato or enter its colours | 2026-12-02 | firmware, MyCato | Accepted |
| [16](0016-one-mycato-at-a-time.md) | One MyCato at a time; a second takes over only by consent | 2026-12-02 | firmware, MyCato | Accepted; changed by 117 |
| [17](0017-usb-is-only-the-update-drive.md) | USB is only for the update drive | 2026-12-03 | firmware, MyCato | Accepted |
| [18](0018-change-notices-say-what-changed-not-to-what.md) | Change notices say which topics changed, not the new values | 2026-12-05 | firmware, MyCato | Accepted |
| [19](0019-back-off-from-broken-links.md) | Back off from devices whose pairing is gone | 2026-12-05 | firmware, MyCato | Superseded by [39](0039-refuse-broken-links-without-pausing.md) |
| [20](0020-watchdog-and-crash-log.md) | A watchdog, and one crash log | 2026-12-06 | firmware | Accepted |
| [21](0021-no-downgrade-compatibility-until-2.md) | Stored settings: no downgrades until 2.0.0 | 2026-12-06 | firmware | Accepted |
| [22](0022-say-cato.md) | Call it "the Cato", never "the board" | 2026-12-06 | docs, MyCato, firmware messages | Accepted |
| [23](0023-mycato-on-ios-wraps-the-web-app.md) | MyCato on iOS wraps the web app | 2026-12-07 | MyCato (mobile/) | Accepted |
| [24](0024-what-bluetooth-may-drop.md) | What the Cato may drop when Bluetooth is busy | 2026-12-08 | firmware | Accepted |
| [25](0025-pointer-sync-both-ways.md) | Synced pointer settings change both ways | 2026-12-09 | firmware, MyCato | Accepted |
| [26](0026-flash-layout-3-upgrade-slot-on-qspi.md) | Flash layout 3: the upgrade slot on the QSPI flash | 2026-12-11 | firmware, MyCato | Accepted; supersedes [8](0008-flash-layout-2-no-softdevice.md) |
| [27](0027-the-start-tab.md) | The Start tab walks a new user through setup | 2026-12-11 | firmware, MyCato | Accepted (changed by [35](0035-upgrade-and-names-on-the-general-tab.md)) |
| [28](0028-helper-sessions.md) | Helper sessions: browser to browser, through the user's page | 2026-12-11 | MyCato, Netlify Functions | Accepted |
| [29](0029-cloudflare-turn-relay.md) | Cloudflare's TURN relay when browsers cannot connect directly | 2026-12-11 | MyCato, Netlify Functions | Accepted |
| [30](0030-helper-control-and-approvals.md) | Helper sessions: one side in control, checks on every command | 2026-12-11 | MyCato | Accepted |
| [31](0031-helper-audio-video-and-screen.md) | Helper sessions: audio, video and screen on the same connection | 2026-12-11 | MyCato | Accepted |
| [32](0032-mycato-diagnostics.md) | MyCato's diagnostics join by themselves, and only read | 2026-12-11 | MyCato, Netlify Functions, tools | Accepted |
| [33](0033-bluetooth-tx-notify-on-its-own-work-queue.md) | Bluetooth's sent-packet work on a work queue of its own | 2026-12-14 | Firmware | Superseded by [34](0034-hid-sends-through-one-gate.md) |
| [34](0034-hid-sends-through-one-gate.md) | HID reports go out through one gate the work queue waits for briefly | 2026-12-14 | Firmware | Accepted; extended by [44](0044-hid-joins-and-leaves-off-the-lock.md) |
| [35](0035-upgrade-and-names-on-the-general-tab.md) | Upgrade and the names on the General tab; Start becomes Calibrate, Blink becomes LED | 2026-12-15 | MyCato | Accepted (changed by [92](0092-blink-pattern-on-the-general-tab.md), [97](0097-put-back-arrow-only-when-changed.md)) |
| [36](0036-calibrate-checks-in-full-screen.md) | Calibrate's checks run in full screen | 2026-12-15 | MyCato | Accepted, changed by [64](0064-calibrate-as-a-guided-setup.md) |
| [37](0037-downloads-tried-twice-and-explained.md) | Downloads for upgrades are tried twice, and a failure is explained | 2026-12-17 | MyCato | Accepted |
| [38](0038-a-feature-is-missing-only-when-its-command-is.md) | A feature is missing only when the shell says its command is | 2026-12-20 | MyCato, firmware | Accepted |
| [39](0039-refuse-broken-links-without-pausing.md) | Refuse a broken link without pausing advertising | 2026-12-20 | firmware | Accepted |
| [40](0040-remember-device-names-for-broken-links.md) | Remember device names for broken links, across a factory reset | 2026-12-20 | firmware, MyCato | Accepted; changed by [124](0124-a-factory-reset-erases-everything.md) |
| [41](0041-a-dimmer-light-while-connected-or-snoozing.md) | A dimmer light while connected or snoozing | 2026-12-20 | firmware, MyCato | Accepted; changed by 119 |
| [42](0042-say-mouse-keyboard-only-for-tvs.md) | Say mouse; keyboard only while a TV pairs | 2026-12-20 | firmware | Accepted |
| [43](0043-gestures-act-like-taps.md) | Gestures carry out the same actions as taps | 2026-12-20 | firmware, MyCato | Accepted; changed by [140](0140-icons-follow-a-gestures-name.md), [141](0141-movements-have-a-tab-of-their-own.md), [142](0142-tapper-alone-counts-taps.md), [160](0160-every-gesture-starts-off.md) |
| [44](0044-hid-joins-and-leaves-off-the-lock.md) | HID joins and leaves wait their turn, not on the work queue | 2026-12-20 | Firmware | Accepted |
| [45](0045-crash-logs-filed-as-issues.md) | Crash logs are filed as GitHub issues by MyCato | 2026-12-20 | MyCato, site | Accepted |
| [46](0046-tv-app-buttons.md) | The TV tab's app buttons are editable shortcuts | 2026-12-20 | MyCato | Accepted; extended by 47, changed by 48, 52 and [122](0122-tv-buttons-are-kept-on-the-cato.md) |
| [47](0047-tv-app-logos.md) | App buttons show the service's logo | 2026-12-21 | MyCato | Accepted; changed by 50 |
| [48](0048-tv-edit-mode.md) | One Edit button per TV row, with a mode to choose, move and change | 2026-12-21 | MyCato | Accepted; changed by 49 and 52 |
| [49](0049-tv-edit-icons.md) | Icons around the chosen button; a press elsewhere finishes | 2026-12-21 | MyCato | Accepted; extended by 50, changed by 52 |
| [50](0050-tv-logo-choice-and-duplicate.md) | App logos are chosen in the editor, suggested from the name; buttons can be duplicated | 2026-12-21 | MyCato | Accepted; extended by 51 |
| [51](0051-tv-logos-from-the-app-store.md) | Find on the web: app icons from the App Store search, through MyCato's server | 2026-12-21 | MyCato, site | Accepted; changed by 53, 55 |
| [52](0052-tv-apps-grid-only.md) | The TV tab's apps in a plain grid, with an edit panel; no Shortcuts row | 2026-12-21 | MyCato | Accepted |
| [53](0053-tv-web-logos-five-at-a-time.md) | Logos found on the web in a group of their own, 5 at a time, none twice | 2026-12-21 | MyCato, site | Accepted; changed by [54](0054-tv-web-logos-media-only.md) |
| [54](0054-tv-web-logos-media-only.md) | Logos found on the web from media apps only | 2026-12-21 | MyCato, site | Accepted |
| [55](0055-tv-web-logos-tv-shows.md) | Find on the web finds TV shows' pictures too, from TVmaze | 2026-12-21 | MyCato, site | Accepted; changed by 56 |
| [56](0056-tv-web-logos-films.md) | Find on the web finds films' posters too, from Apple's store for now | 2026-12-21 | MyCato, site | Accepted |
| [57](0057-firmware-newer-than-release.md) | A Cato running firmware newer than the latest release is not offered the release | 2026-12-21 | MyCato | Accepted |
| [58](0058-several-catos.md) | Several Catos: all stay connected, chosen from vertical tabs | 2026-12-22 | MyCato | Accepted; changed by 79, 85, 116, 117, 128, 174 |
| [59](0059-upgrade-modal.md) | Upgrade in a modal dialog, not closed while an upgrade runs | 2026-12-22 | MyCato | Accepted |
| [60](0060-one-to-six-colours.md) | A blink pattern of 1 to 6 colours | 2026-12-22 | Firmware and MyCato | Accepted |
| [61](0061-cato-settings-tab.md) | A Cato settings tab: every setting, read only, to copy or save | 2026-12-22 | MyCato | Accepted |
| [62](0062-imu-fifo-and-smoothing.md) | Readings from the IMU's FIFO, and pointer smoothing | 2026-12-22 | Firmware and MyCato | Accepted |
| [63](0063-pointer-calibration-from-recorded-turns.md) | Pointer calibration from the Cato's recorded turns | 2026-12-22 | Firmware and MyCato | Accepted (changed by [127](0127-the-pointer-has-one-name.md)) |
| [64](0064-calibrate-as-a-guided-setup.md) | Calibrate as a guided setup, one screen at a time | 2026-12-22 | MyCato | Accepted, changed by [65](0065-calibrate-from-the-pointer-tab.md), [99](0099-names-can-be-blank.md), [150](0150-tune-has-back-start-and-skip.md) |
| [65](0065-calibrate-from-the-pointer-tab.md) | Calibrate opens from the Pointer tab, in a window of its own | 2026-12-22 | MyCato | Accepted, changed by [149](0149-tune-before-the-pointers-first-use.md) |
| [66](0066-readable-line-length.md) | Readable line length, and no sideways scrolling, at any width | 2026-12-22 | MyCato | Accepted; added to by 133 |
| [67](0067-technical-tabs-in-developer-mode.md) | The IMU, HID, Mic and Files tabs show only in Developer mode | 2026-12-22 | MyCato | Accepted; extended by [186](0186-the-connections-tab-is-for-developer-mode.md) |
| [68](0068-joystick-pointer.md) | A joystick pointer: tilt from rest sets the speed | 2026-12-22 | Firmware and MyCato | Accepted |
| [69](0069-game-controller.md) | The Cato is also a game controller | 2026-12-22 | Firmware and MyCato | Accepted, changed by [70](0070-game-controller-tab.md), [71](0071-pointer-or-game-controller.md), [73](0073-game-controller-button-layouts.md) and [170](0170-game-controller-only-where-it-is-on.md) |
| [70](0070-game-controller-tab.md) | The game controller has a tab of its own | 2026-12-22 | MyCato | Accepted |
| [71](0071-pointer-or-game-controller.md) | A device has the pointer or the game controller, not both | 2026-12-22 | Firmware and MyCato | Accepted |
| [72](0072-live-game-controller-picture.md) | A live picture of the game controller, from the orientation stream | 2026-12-22 | Firmware and MyCato | Accepted; look changed by 75 |
| [73](0073-game-controller-button-layouts.md) | Each device has its own game controller buttons | 2026-12-23 | Firmware and MyCato | Accepted |
| [74](0074-tv-remote-drawn-as-a-remote.md) | The TV tab's remote is drawn as a remote | 2026-12-23 | MyCato | Accepted, changed by [171](0171-the-tv-remote-on-its-side.md) and [173](0173-no-name-on-the-controllers.md) |
| [75](0075-game-controller-picture-in-remote-style.md) | The game controller's picture is drawn in the TV remote's style | 2026-12-23 | MyCato | Accepted, changed by [173](0173-no-name-on-the-controllers.md) |
| [76](0076-same-version-is-up-to-date.md) | A Cato running the latest version is up to date, whichever build of it | 2026-12-23 | MyCato | Accepted |
| [77](0077-long-explanations-behind-info.md) | Long explanations are behind an (i) | 2026-12-23 | MyCato | Accepted; extended by 120; added to by 133; changed by [145](0145-an-explanation-stays-as-it-was-left.md) |
| [78](0078-reconnect-countdown-in-top-bar.md) | A countdown in the top bar while MyCato reconnects | 2026-12-23 | MyCato | Accepted (changed by [88](0088-top-bar-messages-centred.md)) |
| [79](0079-stop-and-switch-at-once.md) | Stopping and switching Catos happen at once, and reconnecting listens all the time | 2026-12-23 | MyCato | Accepted; changed by 117, 128 |
| [80](0080-warn-when-mycato-is-open-twice.md) | The top bar says when MyCato is open twice in one browser | 2026-12-23 | MyCato | Accepted (changed by [88](0088-top-bar-messages-centred.md)) |
| [81](0081-ios-app-changes-skip-firmware-builds.md) | Changes to the iOS app don't build the firmware | 2026-12-23 | Build | Accepted |
| [82](0082-upgrade-all-connected-catos-at-once.md) | Upgrade all connected Catos at once, beside the current upgrade | 2026-12-23 | MyCato | Accepted (changed by [83](0083-upgrade-all-installs-the-chosen-build.md), [84](0084-upgrade-all-uploads-one-at-a-time.md), [101](0101-upgrade-all-over-usb.md)) |
| [83](0083-upgrade-all-installs-the-chosen-build.md) | Upgrade all installs the build chosen in Other versions | 2026-12-23 | MyCato | Accepted |
| [84](0084-upgrade-all-uploads-one-at-a-time.md) | Upgrade all uploads to one Cato at a time | 2026-12-23 | MyCato | Accepted (changed by [90](0090-links-not-let-go-mid-lookup.md), [101](0101-upgrade-all-over-usb.md)) |
| [85](0085-listen-for-all-catos-at-once.md) | Listen for all away Catos at once, and time each connection | 2026-12-23 | MyCato | Accepted |
| [86](0086-admin-link-advertises-every-20-ms-at-first.md) | The Admin Link advertises every 20 ms at first, and after a button press | 2026-12-23 | firmware | Accepted |
| [87](0087-one-connection-to-a-cato-at-a-time.md) | MyCato connects to one Cato at a time | 2026-12-23 | MyCato | Accepted (changed by [90](0090-links-not-let-go-mid-lookup.md)) |
| [88](0088-top-bar-messages-centred.md) | The top bar's messages are centred in it | 2026-12-24 | MyCato | Accepted (changed by [89](0089-message-row-only-when-crowded.md)) |
| [89](0089-message-row-only-when-crowded.md) | The top bar's messages get a row of their own only when it is crowded | 2026-12-24 | MyCato | Accepted; added to by [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md) |
| [90](0090-links-not-let-go-mid-lookup.md) | A link is never let go in the middle of Chrome's service lookup | 2026-12-23 | MyCato | Accepted |
| [91](0091-battery-reading-at-each-change.md) | A battery reading at each change, for every connected Cato | 2026-12-24 | MyCato | Accepted |
| [92](0092-blink-pattern-on-the-general-tab.md) | The blink pattern on the General tab, what the light means behind its (i) | 2026-12-24 | MyCato | Accepted |
| [93](0093-clearer-buttons-and-the-upgrade-button.md) | Clearer buttons; Upgrade shows whether there is one | 2026-12-24 | MyCato | Accepted |
| [94](0094-cancel-apart-in-dialogs.md) | Cancel stands apart in dialogs | 2026-12-24 | MyCato | Accepted |
| [95](0095-no-saved-messages.md) | Nothing is said when a change is saved | 2026-12-24 | MyCato | Accepted |
| [96](0096-text-fields-are-cleaned.md) | Every text field is trimmed and cleaned | 2026-12-24 | MyCato and its functions | Accepted |
| [97](0097-put-back-arrow-only-when-changed.md) | A name's put-back arrow shows only once the name is changed | 2026-12-24 | MyCato | Accepted |
| [98](0098-messages-under-their-field.md) | On General, a message shows just under what it is about | 2026-12-24 | MyCato | Accepted |
| [99](0099-names-can-be-blank.md) | The names on General can be blank | 2026-12-24 | MyCato and firmware | Accepted |
| [100](0100-reconnect-after-a-rename.md) | After a rename, the Cato's devices reconnect | 2026-12-25 | Firmware and MyCato | Accepted |
| [101](0101-upgrade-all-over-usb.md) | Upgrade all uses USB for the Catos plugged in | 2026-12-25 | MyCato | Accepted |
| [102](0102-the-cato-says-its-name.md) | A Cato's name is what the Cato says, not the browser | 2026-12-25 | MyCato | Accepted |
| [103](0103-mycato-sets-the-clock.md) | MyCato sets the Cato's clock | 2026-12-26 | Firmware and MyCato | Accepted |
| [104](0104-a-backup-is-one-message-for-the-site.md) | A Cato's backup is one message that only the site can read | 2026-12-26 | Firmware and the site | Accepted; extended by [123](0123-tv-buttons-go-beside-the-backup.md) |
| [105](0105-one-archive-secret-per-site.md) | One secret of its own for each site's archive | 2026-12-26 | The site and firmware | Accepted |
| [106](0106-only-the-standard-build-by-itself.md) | Only the Standard build by itself | 2026-12-26 | firmware, CI | Accepted |
| [107](0107-one-encrypted-record-for-each-cato.md) | One encrypted record for each Cato's backups | 2026-12-26 | The site | Accepted (changed by [115](0115-without-the-cato-a-deletion-can-be-undone.md), extended by [123](0123-tv-buttons-go-beside-the-backup.md)) |
| [108](0108-a-restore-is-one-sealed-answer-applied-at-the-next-start.md) | A restore is one sealed answer, applied at the Cato's next start | 2026-12-26 | The site, firmware and MyCato | Accepted; extended by [123](0123-tv-buttons-go-beside-the-backup.md) |
| [109](0109-a-factory-reset-is-asked-with-its-backups.md) | The question before a factory reset covers the online backups | 2026-12-26 | MyCato | Accepted (changed by [111](0111-the-archive-tab-shows-where-the-site-keeps-backups.md) and [121](0121-a-factory-reset-asks-what-becomes-of-the-backups.md)) |
| [110](0110-a-replacement-keeps-its-own-identity.md) | A replacement takes a backup and keeps its own identity | 2026-12-26 | The site and MyCato | Accepted |
| [111](0111-the-archive-tab-shows-where-the-site-keeps-backups.md) | The Archive tab shows wherever the site keeps backups | 2026-12-26 | MyCato and the site | Accepted |
| [112](0112-online-backup-is-on-for-the-main-site.md) | Online backup is on for the main site | 2026-12-26 | The site | Accepted |
| [113](0113-the-release-notes-go-by-the-workflows-list.md) | The release notes go by the workflow's list of what is not firmware | 2026-12-26 | CI | Accepted |
| [114](0114-finding-a-cato-needs-only-a-sign-in.md) | Finding a Cato needs only a sign-in, and shows only one's own | 2026-12-26 | The site and MyCato | Accepted |
| [115](0115-without-the-cato-a-deletion-can-be-undone.md) | Without the Cato, a deletion can be undone for 30 days | 2026-12-26 | The site and MyCato | Accepted; changes [107](0107-one-encrypted-record-for-each-cato.md) |
| [116](0116-a-cato-is-recognised-by-its-key.md) | A Cato is recognised by its key when the browser's id for it changes | 2026-12-26 | MyCato | Accepted; changed by 128 |
| [117](0117-a-new-browser-waits-and-is-told-why.md) | A new browser waits for the other MyCato, and what is said of connecting shows under the tabs | 2026-12-26 | MyCato | Accepted; changed by 128, 129 |
| [118](0118-a-stray-tap-ends-no-question-that-waits.md) | A stray tap ends no question that waits | 2026-12-26 | MyCato | Accepted |
| [119](0119-setup-colours-always-bright.md) | A key setup's colours are always at full brightness, and nothing starts them over | 2026-12-27 | firmware | Accepted; changes [41](0041-a-dimmer-light-while-connected-or-snoozing.md) |
| [120](0120-the-colour-question-in-a-line.md) | The question for a Cato's colours says what to do in a line, and the rest is behind an (i) | 2026-12-27 | MyCato | Accepted; extends [77](0077-long-explanations-behind-info.md) |
| [121](0121-a-factory-reset-asks-what-becomes-of-the-backups.md) | A factory reset asks what is to become of the online backups | 2026-12-27 | MyCato | Accepted; changes [109](0109-a-factory-reset-is-asked-with-its-backups.md), changed by [124](0124-a-factory-reset-erases-everything.md) and [194](0194-a-reset-cato-waits-for-its-backup.md) |
| [122](0122-tv-buttons-are-kept-on-the-cato.md) | The TV tab's app buttons and brand are kept on the Cato | 2026-12-27 | MyCato | Accepted; changes [46](0046-tv-app-buttons.md); the brand changed by [139](0139-each-tv-keeps-its-own-brand.md), the buttons by [162](0162-each-tv-has-its-own-app-buttons.md) |
| [123](0123-tv-buttons-go-beside-the-backup.md) | TV buttons go into an online backup beside the Cato's message | 2026-12-27 | The site and MyCato | Accepted; extends [104](0104-a-backup-is-one-message-for-the-site.md), [107](0107-one-encrypted-record-for-each-cato.md) and [108](0108-a-restore-is-one-sealed-answer-applied-at-the-next-start.md) |
| [124](0124-a-factory-reset-erases-everything.md) | A factory reset erases everything, first thing at the next start | 2026-12-27 | firmware, MyCato | Accepted; changes [40](0040-remember-device-names-for-broken-links.md) and [121](0121-a-factory-reset-asks-what-becomes-of-the-backups.md); changed by [194](0194-a-reset-cato-waits-for-its-backup.md) |
| [125](0125-the-console-shows-how-much-memory-is-free.md) | The console shows how much of each memory is free | 2026-12-27 | firmware, MyCato | Accepted |
| [126](0126-more-room-on-three-stacks.md) | More room on three stacks, and the crash record near the end of the RAM | 2026-12-27 | firmware | Accepted |
| [127](0127-the-pointer-has-one-name.md) | The pointer has one name, and no other is taken | 2026-12-27 | firmware, MyCato, docs | Accepted; changes [63](0063-pointer-calibration-from-recorded-turns.md) |
| [128](0128-a-cato-that-does-not-answer.md) | A Cato that does not answer is chosen again from its own tab, and a grey mark offers Forget | 2026-12-27 | MyCato | Accepted; changes [58](0058-several-catos.md), [79](0079-stop-and-switch-at-once.md), [116](0116-a-cato-is-recognised-by-its-key.md) and [117](0117-a-new-browser-waits-and-is-told-why.md) |
| [129](0129-a-welcome-message-with-no-cato-known.md) | With no Cato known, a welcome message says how to connect the first one | 2026-12-28 | MyCato | Accepted; changes [117](0117-a-new-browser-waits-and-is-told-why.md); added to by 131 and 134 |
| [130](0130-the-user-guide-a-section-at-a-time.md) | The user guide shows a section at a time, with drawn pictures, and stays one Markdown file | 2026-12-28 | MyCato, Netlify Functions | Accepted; added to by 147 |
| [131](0131-mycato-is-off-until-its-privacy-box-is-ticked.md) | MyCato is off until its privacy box is ticked | 2026-12-28 | MyCato | Accepted; adds to [129](0129-a-welcome-message-with-no-cato-known.md); added to by 146 |
| [132](0132-the-consoles-button-is-for-developers.md) | The console's button shows in Developer mode, or while the console does | 2026-12-28 | MyCato | Accepted |
| [133](0133-a-tabs-content-is-a-centered-block.md) | A tab's content is a centered block, laid out by its own width | 2026-12-28 | MyCato | Accepted; adds to [66](0066-readable-line-length.md) and [77](0077-long-explanations-behind-info.md), changed by [172](0172-a-wide-tab-in-columns.md) |
| [134](0134-the-browsers-back-goes-through-what-was-shown.md) | The browser's Back goes through what was shown | 2026-12-28 | MyCato | Accepted; adds to [129](0129-a-welcome-message-with-no-cato-known.md); added to by 146 |
| [135](0135-bluetooth-is-shut-down-before-the-cato-sleeps.md) | Bluetooth is shut down before the Cato sleeps | 2026-12-28 | Firmware | Accepted |
| [136](0136-the-cato-says-when-and-why-it-started.md) | The Cato says when and why it last started | 2026-12-28 | Firmware, MyCato | Accepted; adds to [20](0020-watchdog-and-crash-log.md) |
| [137](0137-how-many-steps-make-a-significant-motion-is-set-in-mycato.md) | How many steps make a significant motion is set in MyCato | 2026-12-28 | Firmware, MyCato | Accepted |
| [138](0138-a-helpers-invitation-explains-itself.md) | A helper's invitation explains itself | 2026-12-28 | MyCato | Accepted; adds to [28](0028-helper-sessions.md) |
| [139](0139-each-tv-keeps-its-own-brand.md) | Each TV keeps its own brand | 2026-12-28 | Firmware, MyCato | Accepted; changes [122](0122-tv-buttons-are-kept-on-the-cato.md); changed by [162](0162-each-tv-has-its-own-app-buttons.md) |
| [140](0140-icons-follow-a-gestures-name.md) | A gesture's action and settings open from icons after its name | 2026-12-28 | MyCato | Accepted; changes [43](0043-gestures-act-like-taps.md) |
| [141](0141-movements-have-a-tab-of-their-own.md) | Movements of the Cato have a tab of their own | 2026-12-28 | MyCato | Accepted; changes [43](0043-gestures-act-like-taps.md) |
| [142](0142-tapper-alone-counts-taps.md) | The double tap gesture is gone: Tapper alone counts taps | 2026-12-28 | Firmware, MyCato | Accepted; changes [43](0043-gestures-act-like-taps.md) |
| [143](0143-only-the-two-newest-releases-are-offered.md) | Only the two newest releases are offered | 2026-12-28 | MyCato, Tools | Accepted; changes [11](0011-build-variants-and-the-release-catalog.md) |
| [144](0144-looking-for-gestures-can-be-paused.md) | Looking for gestures can be paused, and its counts reset | 2026-12-28 | MyCato | Accepted |
| [145](0145-an-explanation-stays-as-it-was-left.md) | An explanation stays as it was left | 2026-12-28 | MyCato | Accepted; changes [77](0077-long-explanations-behind-info.md) |
| [146](0146-the-policy-names-who-is-responsible.md) | The privacy policy names who is responsible, and MyCato asks again | 2026-12-28 | MyCato | Accepted; adds to [131](0131-mycato-is-off-until-its-privacy-box-is-ticked.md) |
| [147](0147-the-user-guide-opens-where-it-was-left.md) | The user guide opens where it was left, for a day | 2026-12-29 | MyCato | Accepted; adds to [130](0130-the-user-guide-a-section-at-a-time.md) |
| [148](0148-help-floats-over-the-page.md) | Help floats over the page, and hides for a screenshot | 2026-12-29 | MyCato | Accepted |
| [149](0149-tune-before-the-pointers-first-use.md) | Tune comes before the pointer's first use | 2026-12-29 | MyCato | Accepted; changes [65](0065-calibrate-from-the-pointer-tab.md) |
| [150](0150-tune-has-back-start-and-skip.md) | Tune's steps have Back, Start and Skip | 2026-12-29 | MyCato | Accepted; changes [64](0064-calibrate-as-a-guided-setup.md) |
| [151](0151-calibrate-is-called-tune.md) | Calibrate is called Tune | 2026-12-29 | MyCato, docs | Accepted |
| [152](0152-the-pointers-settings-under-a-gear.md) | The pointer's settings fold away under a gear | 2026-12-29 | MyCato | Accepted; extended by [184](0184-the-game-controllers-buttons-under-a-gear.md); changed by [185](0185-settings-open-right-below-their-gear.md) |
| [153](0153-the-tabs-order-is-set-on-the-roles-tab.md) | The tabs' order is set on the Roles tab, one for every role | 2026-12-29 | MyCato | Accepted |
| [154](0154-the-roles-tab-shows-one-role.md) | The Roles tab shows one role, and changes it at once | 2026-12-29 | MyCato | Accepted |
| [155](0155-profiles-choose-who-gets-reports.md) | Profiles choose which devices get reports | 2026-12-29 | MyCato, firmware | Accepted; changed by [163](0163-only-the-profiles-devices-are-answered.md), [164](0164-the-profile-is-chosen-on-each-tab.md), [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md) |
| [156](0156-several-tvs-one-remote.md) | Several TVs, and one remote for the one chosen | 2026-12-29 | MyCato | Accepted; adds to 139; changed by [178](0178-the-tv-tab-shows-what-is-used-every-day.md) |
| [157](0157-ten-paired-devices-four-at-once.md) | Ten paired devices, four connected at once | 2026-12-29 | Firmware, site | Accepted; changes 3; changed by [161](0161-a-profile-makes-room-for-its-devices.md) |
| [158](0158-tapper-laid-out-as-pointer.md) | The Tapper tab is laid out as the Pointer tab | 2026-12-29 | MyCato | Accepted |
| [159](0159-a-gestures-window-laid-out-as-pointer.md) | What a gesture does is chosen as on the Pointer tab | 2026-12-29 | MyCato | Accepted |
| [160](0160-every-gesture-starts-off.md) | Every gesture and movement starts off | 2026-12-29 | Firmware, MyCato | Accepted; changes [43](0043-gestures-act-like-taps.md) |
| [161](0161-a-profile-makes-room-for-its-devices.md) | A profile makes room for its devices | 2026-12-29 | Firmware, MyCato | Replaced by [163](0163-only-the-profiles-devices-are-answered.md); changes [155](0155-profiles-choose-who-gets-reports.md), [157](0157-ten-paired-devices-four-at-once.md) |
| [162](0162-each-tv-has-its-own-app-buttons.md) | Each TV has its own app buttons, with common logos | 2026-12-29 | MyCato, site | Accepted; changes [122](0122-tv-buttons-are-kept-on-the-cato.md), [139](0139-each-tv-keeps-its-own-brand.md) |
| [163](0163-only-the-profiles-devices-are-answered.md) | Only the profile's devices are answered | 2026-12-29 | Firmware, MyCato | Accepted; replaces [161](0161-a-profile-makes-room-for-its-devices.md) |
| [164](0164-the-profile-is-chosen-on-each-tab.md) | The profile is chosen on each tab, and has four devices | 2026-12-30 | MyCato, firmware | Accepted; changes [155](0155-profiles-choose-who-gets-reports.md); changed by [168](0168-lists-start-on-the-device-used-last.md), [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md) |
| [165](0165-a-second-press-on-the-tv-remote-by-mistake-is-none.md) | A second press on the TV remote by mistake is none | 2026-12-30 | MyCato | Accepted (Power changed by [176](0176-power-on-the-tv-remote-asks-first.md), holding by [190](0190-tv-remote-repeats-and-ok-by-resting.md)) |
| [166](0166-no-input-while-the-cato-is-waited-for.md) | No input while the Cato is waited for, and Cancel | 2026-12-30 | MyCato | Accepted |
| [167](0167-cancel-for-what-takes-long.md) | Cancel for what takes long, until it would do harm | 2026-12-30 | MyCato | Accepted |
| [168](0168-lists-start-on-the-device-used-last.md) | Lists of devices start on the one used last | 2026-12-30 | MyCato | Accepted; changes [164](0164-the-profile-is-chosen-on-each-tab.md) |
| [169](0169-a-chosen-device-gets-the-place-of-another.md) | A chosen device gets the place of another, which the user picks | 2026-12-30 | Firmware, MyCato | Accepted |
| [170](0170-game-controller-only-where-it-is-on.md) | A device is told of the game controller only while it is on there | 2026-12-30 | Firmware, MyCato | Accepted |
| [171](0171-the-tv-remote-on-its-side.md) | The TV remote lies on its side where the upright one does not fit | 2026-12-31 | MyCato | Accepted (Power changed by [176](0176-power-on-the-tv-remote-asks-first.md), the order by [193](0193-search-to-guide-above-the-arrows.md)) |
| [172](0172-a-wide-tab-in-columns.md) | A wide tab shows its parts in columns | 2026-12-31 | MyCato | Accepted; changed by [185](0185-settings-open-right-below-their-gear.md) |
| [173](0173-no-name-on-the-controllers.md) | The remote and the game controller carry no name | 2026-12-31 | MyCato | Accepted |
| [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md) | The Cato and the profile are chosen in the top bar | 2026-12-31 | MyCato | Accepted; changes 58, 89, 155 and 164; changed by [180](0180-the-profile-in-use-is-selected-on-its-tab.md), [182](0182-all-devices-is-in-the-list-of-profiles.md) |
| [175](0175-every-report-starts-off.md) | Every HID report starts off | 2026-12-31 | Firmware, MyCato | Accepted |
| [176](0176-power-on-the-tv-remote-asks-first.md) | Power on the TV remote is in the corner, and asks first | 2026-12-31 | MyCato | Accepted; changes 165 and 171 |
| [177](0177-a-long-reply-waits-for-the-link.md) | A long reply waits for the link | 2026-12-31 | Firmware, MyCato | Accepted |
| [178](0178-the-tv-tab-shows-what-is-used-every-day.md) | The TV tab shows what is used every day | 2027-01-01 | MyCato | Accepted |
| [179](0179-what-removes-something-is-red.md) | A button that removes something is red | 2027-01-01 | MyCato | Accepted |
| [180](0180-the-profile-in-use-is-selected-on-its-tab.md) | The profile in use is selected on its tab | 2027-01-01 | MyCato | Accepted; changes [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md) |
| [181](0181-a-tabs-explanation-stands-in-its-centre.md) | A tab's explanation stands in its centre | 2027-01-01 | MyCato | Accepted |
| [182](0182-all-devices-is-in-the-list-of-profiles.md) | "All devices" is in the list of profiles | 2027-01-01 | MyCato | Accepted; changes [174](0174-the-cato-and-the-profile-are-chosen-in-the-top-bar.md) |
| [183](0183-an-explanation-has-a-thin-grey-frame.md) | An explanation has a thin grey frame | 2027-01-01 | MyCato | Accepted |
| [184](0184-the-game-controllers-buttons-under-a-gear.md) | The game controller's buttons fold away under a gear | 2027-01-01 | MyCato | Accepted; extends [152](0152-the-pointers-settings-under-a-gear.md) |
| [185](0185-settings-open-right-below-their-gear.md) | Settings open right below their gear | 2027-01-01 | MyCato | Accepted; changes [152](0152-the-pointers-settings-under-a-gear.md), [172](0172-a-wide-tab-in-columns.md) |
| [186](0186-the-connections-tab-is-for-developer-mode.md) | The Connections tab shows only in Developer mode | 2027-01-01 | MyCato | Accepted; extends [67](0067-technical-tabs-in-developer-mode.md) |
| [187](0187-what-a-paired-device-says-of-itself.md) | What a paired device says of itself is kept with its bond | 2027-01-01 | Firmware, site, MyCato | Accepted |
| [188](0188-typing-in-the-console-and-mycatos-questions-take-turns.md) | Typing in the console and MyCato's own questions take turns | 2027-01-01 | MyCato | Accepted |
| [189](0189-the-consoles-window-opens-where-it-was.md) | The console's own window opens where it was | 2027-01-01 | MyCato | Accepted |
| [190](0190-tv-remote-repeats-and-ok-by-resting.md) | The TV remote: arrows, volume and channel repeat, and Left, Right and OK need no click | 2027-01-01 | MyCato | Accepted; changes 165 |
| [191](0191-the-cato-repeats-keys-itself.md) | The Cato repeats keys itself, at speeds that can be set | 2027-01-01 | Firmware, MyCato | Accepted |
| [192](0192-restarting-the-cato-is-confirmed-in-red.md) | Restarting the Cato is confirmed in red | 2027-01-01 | MyCato | Accepted; adds to 179 |
| [193](0193-search-to-guide-above-the-arrows.md) | Search to Guide are above the arrows on the upright TV remote | 2027-01-01 | MyCato | Accepted; changes 171 |
| [194](0194-a-reset-cato-waits-for-its-backup.md) | After a reset, the Cato answers no device until its backup is restored | 2027-01-01 | firmware, MyCato | Accepted; changes 121 and 124 |
| [195](0195-an-empty-battery-puts-the-cato-to-sleep.md) | An empty battery puts the Cato to sleep | 2027-01-02 | firmware | Accepted |
| [196](0196-battery-tests-have-a-build-of-their-own.md) | Battery tests have a build of their own | 2027-01-02 | firmware | Accepted |

## Adding a record

Add one in the same pull request as the change, whenever a change:

- picks one design over others someone might reasonably have chosen;
- sets a rule others must follow (a format, a limit, a security check);
- reverses or replaces an earlier record.

Small fixes and features that follow an existing record need none.

1. Copy the template below into `NNNN-short-title.md`, numbered after the
   last record.
2. Add a row to the table above.
3. Never rewrite a record's decision afterwards. If it changes, write a new
   record and set the old one's status to "Superseded by [N](...)". Small
   amendments may be added to the record with their date.

```markdown
# N. Title, stated as the decision

- **Status:** Proposed | Accepted | Superseded by [N](NNNN-....md)
- **Date:** YYYY-MM-DD
- **Part:** firmware | MyCato | Netlify Functions | CI | process | docs
- **Source:** commit or pull request, design note

## Context

What made a decision necessary: the problem, the constraints.

## Decision

What we chose, concretely.

## Alternatives considered

What else was weighed, and why it lost. (Leave out if none.)

## Consequences

What follows, good and bad, and anything left open.
```
