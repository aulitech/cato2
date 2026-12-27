# 109. The question before a factory reset covers the online backups

- **Status:** Accepted (changed by [111](0111-the-archive-tab-shows-where-the-site-keeps-backups.md): asked wherever the site keeps backups; and by [121](0121-a-factory-reset-asks-what-becomes-of-the-backups.md): they can be deleted too)
- **Date:** 2026-12-26
- **Part:** MyCato
- **Source:** web/archive.js (`confirmReset()`), web/controls.js, [docs/archive.md](../archive.md#before-and-after-a-factory-reset)

## Context

A factory reset gives a Cato a new secret. Its older online backups are then
given only to someone signed in with an account noted in them. Someone who never
signed in loses them, and would find out only afterwards.

## Decision

- Before a reset, MyCato says what becomes of the online backups. It says so only
  where online backup is on, or in Developer mode.
- Someone not signed in is offered the sign-in, in the question itself. They can
  still reset without it.
- Someone signed in is offered **Back up and reset**. The Cato is reset only once
  the backup is made. If it can't be made, MyCato asks again.
- The advice to forget the Cato on its devices is only for a Cato that won't be
  restored: a restore brings its pairings back.
- An account that signs in is noted at once with the backups of each connected
  Cato that is backed up, without waiting for a change.

## Alternatives considered

- **Only a warning.** It would say what is lost without a way to keep it.
- **Requiring a sign-in or a backup.** A reset must stay possible without an
  account or the internet.
- **Backing up by itself before every reset.** Online backup is the user's choice.

## Consequences

- A reset can take one more step.
- A reset made without MyCato gives no warning.
- Deleting the online backups is not offered in the question yet.
