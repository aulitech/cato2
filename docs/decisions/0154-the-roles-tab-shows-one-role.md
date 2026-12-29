# 154. The Roles tab shows one role, and changes it at once

- **Status:** Accepted
- **Date:** 2026-12-29
- **Part:** MyCato
- **Source:** web app 0.38.2: web/roles.js (`fillPicker()`, `fillForm()`, `change()`), web/index.html (`#role-form`), web/infotips.js

## Context

The Roles tab had a table of all roles, with what each can use in words, Edit and Delete buttons, and below it a form that
served to add a role and to edit one, with Save and Cancel. The same settings were there twice, once in words and once as
fields, and the form was below the table. The user asked for it simpler: no summary, a selector and an add button.

## Decision

- **A selector chooses the role shown;** its settings are below. It starts with the one in use, which is marked. Choosing a role
  here only shows it: the one in use is still chosen under Settings.
- **The roles that are always there show too,** and can't be changed. A line says so.
- **+ makes a role that starts like the one shown,** with a name ready to be typed over. That replaces a separate "Copy from".
- **A change counts at once.** There is no Save or Cancel. A name that is empty or taken is refused, with a message below it.
- **A bin beside the name deletes a role,** after a question.
- **An (i) opens right below its heading,** on every tab, wherever its text is written. A whole tab's still opens at its top.

## Alternatives considered

- **The selector sets the role in use:** choosing Limited would hide the Roles tab under the pointer.
- **Keeping Save and Cancel:** two more presses for each change, and changes lost by choosing another role before saving.
- **+ makes an empty role:** 15 tabs to set, where most roles are close to one there is.

## Consequences

- Roles can no longer be compared in one list.
- Changing the role in use shows its effect at once. One that hides the Roles tab is undone by choosing another in Settings.
