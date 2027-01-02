# 121. A factory reset asks what is to become of the online backups

- **Status:** Accepted; changes [109](0109-a-factory-reset-is-asked-with-its-backups.md); the Cato's files go too since [124](0124-a-factory-reset-erases-everything.md); devices wait for the restore since [194](0194-a-reset-cato-waits-for-its-backup.md)
- **Date:** 2026-12-27
- **Part:** MyCato
- **Source:** web/archive.js (`confirmReset()`, `resetChoices()`), web/dialog.js (`choices`), web/controls.js, [docs/archive.md](../archive.md#before-and-after-a-factory-reset)

## Context

People reset a Cato to start afresh, or because someone else will have it. The question before a
reset ([109](0109-a-factory-reset-is-asked-with-its-backups.md)) served only the first: it offered to
back up. The backups of a Cato that was passed on stayed on the site, with the names and pairings of its last
wearer.

If nobody was signed in when they were made, nobody can reach them after the reset, not even to
delete them: only the Cato's old secret gives access, and the reset replaces it.

## Decision

- The question lists what can become of the online backups, to choose one from: **Back it up now**
  (for someone signed in, and chosen at first), **Leave them as they are**, and **Delete them**. Each says in a
  sentence what it means after the reset. The button names what it does: **Back up and reset**,
  **Reset**, **Delete them and reset**.
- What is chosen is done first, and the Cato is reset only once it is done. If it can't be done, MyCato says
  why, and asks again. If the Cato is no longer there by then, MyCato says that it was not reset.
- MyCato asks once it knows what the site keeps, and once anything it is doing with the backups has ended. If
  that takes a moment, it says so, and that nothing is reset before the question.
- If nobody could reach them after the reset, as they are in nobody's account, there is no choice: the
  question says so, and they are deleted with it. Signing in first keeps them.
- Deleting turns automatic backup off first, so that nothing is saved again before the reset.
- If automatic backup was turned off and the backups were not looked up, MyCato doesn't know
  whether there are any. It then offers to delete them **if there are any**: asking the site would send
  it the settings of a Cato whose backup is off.
- If no choice was ever made for the Cato, and none are known of, deleting is not offered.

## Alternatives considered

- **A third button** beside **Back up and reset** and **Reset only**. Three buttons leave no room for what each
  means, and the one that destroys would be next to the others.
- **A tick box, "Also delete its online backups".** It could be ticked together with backing up.
- **Deleting them at every reset.** Most resets are to start afresh, and the backup is what helps then.
- **Leaving those that nobody can reach, and clearing them out on the site.** The site can't tell a Cato that
  was reset from one that is not used.

## Consequences

- A reset made without MyCato, or without the internet, still leaves the backups. Someone signed in with
  an account noted in them can delete them under **Find a Cato**. Otherwise nobody can.
- The Cato's files stay at a factory reset, as before. The guide says to delete them before passing it on.
- Deleted here, they can't be brought back, unlike those deleted without the Cato
  ([115](0115-without-the-cato-a-deletion-can-be-undone.md)): whoever resets the Cato has it with them.
- The app's own question box can now offer several answers of which one is chosen.
