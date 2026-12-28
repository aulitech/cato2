// SPDX-License-Identifier: MIT
//
// The invitation that a Cato's user sends to a helper (helper.js): a message
// with the link in it. It says everything that someone needs who has never
// heard of a Cato or of MyCato: what it is about, what to do, what each of the
// two sees of the other, how long it works, and what to do if it doesn't. A
// bare link that asks for a sign-in and ends in ten minutes says none of that,
// and looks like a trick.
//
// It speaks as the user ("my Cato"), who sends it, from their own email or
// messages. It is plain text, as those take, with the link on a line of its
// own, so that they make it one to press.

const WORKS_MIN = 10; // as long as the site keeps one (netlify/lib/helper.mjs, INVITE_TTL_MS)

/** When it ends, as a time of day with its time zone: the helper may be in another. */
export function untilText(expires) {
	return new Date(expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

/**
 * The invitation: { subject, text }.
 *
 * @param link  the invitation's own
 * @param user  the user's name (General tab), or ""
 * @param expires  when it ends, in ms
 * @param signIns  the names of the accounts one can sign in with
 */
export function writeInvitation({ link, user = "", expires, signIns = ["Google", "GitHub"] }) {
	const accounts = signIns.join(" or ") || "Google or GitHub";
	const text = `Can you help me with my Cato?

A Cato is a small motion sensor that I use in place of a mouse, a keyboard or a remote control. With the link below you can see how mine is set up, from wherever you are, and change it when I let you.

1. Open this link in Chrome, Edge or Safari, on a computer, tablet or phone:
${link}

2. Tick the box about your data, if you are asked, and sign in with ${accounts}. I see your name and email address, so I know it is you.

3. Press Join, and wait a moment while I let you in.

There is nothing to install, and you don't need a Cato. You see my Cato only, not the rest of my computer, unless I share my screen. Either of us can end it at any time.

The link works once, for ${WORKS_MIN} minutes: until ${untilText(expires)}. If it has ended, ask me for a new one. And if you are not sure that this is from me, ask me before you open it.${user ? `\n\n${user}` : ""}
`;

	return { subject: "Can you help me with my Cato?", text };
}

/** A link that opens a new email with it, the address left to fill in. */
export function emailLink({ subject, text }) {
	return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text.replace(/\n/g, "\r\n"))}`;
}
