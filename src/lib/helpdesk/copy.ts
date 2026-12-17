// Task 666 — client-facing WebriQ Helpdesk copy shared by Server Actions and pages. The Helpdesk never says "ticket"
// (U6; _docs/task/666-helpdesk.check.ts scans for it).

export const HELPDESK_STAFF_REFUSED = "This sign-in is for WebriQ clients. Team members, please use the Hub sign-in.";

/** Same wording whatever the reason (wrong password, unknown email, removed access), so it never reveals who is a client. */
export const HELPDESK_CANNOT_SIGN_IN = "We couldn't sign you in. Check your email and password, or ask your WebriQ contact for help.";

export const HELPDESK_FROM_HUB_NOTICE = "Please sign in to WebriQ Helpdesk here.";

export const HELPDESK_LINK_EXPIRED = "This link has expired or was already used. Ask your WebriQ contact to send a new invite.";
