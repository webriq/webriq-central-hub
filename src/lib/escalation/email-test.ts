// Task 613 — escalation emails in TEST MODE: with the server-only env var ESCALATION_EMAIL_TEST_TO set to a valid address, every escalation
// email goes to that one address instead of the recipient's own. Still one email per original recipient (so the tester sees exactly what each
// person would get), with "[TEST for <name>]" in the subject and a first line naming who it was for. The 30-email cap still counts the
// original recipients, and escalation_log keeps the real recipient_ids with detail.test_to: true; the test address is never stored.
// Pure (no server imports): run by email-test.check.ts. In-app notifications are not affected.

export const TEST_TO_ENV = "ESCALATION_EMAIL_TEST_TO";

// A plain address check (one @, no spaces, a dot in the domain): enough to catch a typo or a pasted name. Not RFC 5322.
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export type TestTo = { to: string | null; invalid: boolean };

/** The env value: unset or blank = off; a valid address = on; anything else = off, flagged invalid (the run warns once). */
export function parseTestTo(raw: string | undefined | null): TestTo {
  const v = (raw ?? "").trim();
  if (!v) return { to: null, invalid: false };
  return EMAIL_RE.test(v) ? { to: v, invalid: false } : { to: null, invalid: true };
}

/** The address one escalation email goes to: the test address in test mode, else the recipient's own. */
export function emailAddressee(realEmail: string, testTo: string | null): string {
  return testTo ?? realEmail;
}

export type EmailBody = { subject: string; text: string; html: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The recipient's name for the test marks; their email when the profile has no name. */
export const testName = (fullName: string | null | undefined, realEmail: string) => (fullName ?? "").trim() || realEmail;

export function testNotice(name: string, realEmail: string): string {
  return `Test mode: this email would have gone to ${name} (${realEmail}).`;
}

/** The test marks on a built email: subject prefix, and the notice as the first line of the text and the HTML. */
export function markTestEmail(email: EmailBody, name: string, realEmail: string): EmailBody {
  const notice = testNotice(name, realEmail);
  return {
    subject: `[TEST for ${name}] ${email.subject}`,
    text: `${notice}\n\n${email.text}`,
    html: `<p style="margin:0 0 12px;padding:10px 14px;background:#FFF3D6;border:1px solid #F0D896;border-radius:8px;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#8A5A00;">${esc(notice)}</p>${email.html}`,
  };
}

/** A send error as stored in escalation_log: the test address (SMTP errors often quote the recipient) is replaced, never stored. */
export function scrubTestTo(message: string, testTo: string | null): string {
  if (!testTo) return message;
  return message.replace(new RegExp(testTo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[test address]");
}

/** detail of one email log row: item count, test_to, and a scrubbed error. Never the test address. */
export function emailLogDetail(items: number, testTo: string | null, error?: string): Record<string, unknown> {
  return { items, test_to: !!testTo, ...(error !== undefined ? { error: scrubTestTo(error, testTo) } : {}) };
}

/** Settings › Escalation notice; null when test mode is off. */
export function testModeNotice(testTo: string | null): string | null {
  return testTo ? `Test mode: all escalation emails go to ${testTo} instead of the real recipients.` : null;
}
