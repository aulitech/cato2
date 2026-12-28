# 138. A helper's invitation explains itself

- **Status:** Accepted; adds to [28](0028-helper-sessions.md)
- **Date:** 2026-12-28
- **Part:** MyCato
- **Source:** web app 0.36.8: web/invitation.js, web/helper.js, web/firstscreen.js, web/index.html (the Helper page)

## Context

MyCato gave the user a link for their helper, and nothing else. A helper may never have heard of a Cato, or of MyCato. The
user had to explain what to do, and with a head mouse every word costs effort. The user asked for an invitation that is
fully self-explanatory.

## Decision

- **MyCato writes the whole invitation:** what a Cato is, the three things to do, which browsers will do, that there is
  nothing to install, what the helper sees, and until when the link works, with the time zone. It ends with the user's
  name, if the Cato has it. The user reads it as it will be sent, then copies it, opens it in their email program, or
  shares it where the browser can.
- **The page that the link opens says the same again,** and marks the step to do now. It says why a helper can't get in:
  the link has ended or was used, the sign-in was blocked, or there is no connection.
- **Nothing on that page is about a Cato of one's own.** There is no word on Bluetooth, as a helper needs none. So Safari
  will do, which MyCato otherwise can't use.
- **It warns once on each side:** the helper is told to ask first if they are not sure who sent it, and the user to let in
  only someone they sent it to.
- **What a messenger shows under the link** also says what a Cato is.

## Alternatives considered

- **MyCato sends the email.** The site would need the helper's address, and a mail service. The user's own email program
  or messenger is where the helper's address already is, and a message from there is one the helper trusts.
- **A link that works for longer.** The user would no longer be there to let the helper in. The invitation says until when
  it works, and to ask for a new one.

## Consequences

- The text goes out in English only, as MyCato is.
- What the invitation says has to stay true to the page it opens: the texts are in web/invitation.js and web/index.html.
- Tried with a helper in Chrome and in Safari's engine, on a computer's screen and a phone's, not on an iPhone itself.
