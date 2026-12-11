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

// Task 614 — Settings › Escalation "Send to: only these addresses" (escalation_settings.email_recipients = 'only', email_only_to).
export const MAX_ONLY_TO = 5;
export type EmailRecipients = "normal" | "only";

/** The typed list (a comma / semicolon / newline separated string, or an array): trimmed, blanks dropped, duplicates (any case) dropped.
 *  Refused when an entry isn't an address or there are more than MAX_ONLY_TO. An empty list is ok here (the caller decides). */
export function parseAddressList(input: unknown): { ok: true; list: string[] } | { ok: false; error: string } {
  const parts = typeof input === "string" ? input.split(/[,;\n]/) : Array.isArray(input) && input.every((x) => typeof x === "string") ? (input as string[]) : null;
  if (!parts) return { ok: false, error: "email_only_to must be a list of email addresses" };
  const seen = new Set<string>();
  const list: string[] = [];
  for (const raw of parts) {
    const v = raw.trim();
    if (!v) continue;
    if (!EMAIL_RE.test(v)) return { ok: false, error: `"${v.slice(0, 80)}" is not an email address` };
    if (seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    list.push(v);
  }
  if (list.length > MAX_ONLY_TO) return { ok: false, error: `Up to ${MAX_ONLY_TO} addresses` };
  return { ok: true, list };
}

export type Redirect = { to: string[]; source: "env" | "settings" } | null;

/**
 * Task 614 — where escalation emails go. 1. ESCALATION_EMAIL_TEST_TO, when valid: it wins (an emergency override). 2. Settings "only these
 * addresses". 3. null = the normal recipients. A stored list is re-checked (invalid entries dropped). Task 615: "only" with no valid address
 * left (a partial PATCH can store an empty list, 614 follow-up 1) fails closed: { to: [] }, so every send throws (emailAddressee) instead
 * of reaching the real recipients.
 */
export function resolveRedirect(env: TestTo, settings: { email_recipients?: EmailRecipients | null; email_only_to?: readonly string[] | null }): Redirect {
  if (env.to) return { to: [env.to], source: "env" };
  if (settings.email_recipients === "only") {
    const list = (Array.isArray(settings.email_only_to) ? settings.email_only_to : []).map((x) => x.trim()).filter((x) => EMAIL_RE.test(x)).slice(0, MAX_ONLY_TO);
    return { to: list, source: "settings" };
  }
  return null;
}

/** The address(es) one email goes to: the redirect list in test mode, else the recipient's own. Task 615 (614 follow-up 2): a redirect that
 *  resolved to no address throws (the send fails and is logged) rather than reaching the real recipient. */
export function emailAddressee(realEmail: string, redirect: string | readonly string[] | null): string[] {
  if (redirect === null) return [realEmail];
  const list = (typeof redirect === "string" ? [redirect] : [...redirect]).filter((a) => a.trim());
  if (!list.length) throw new Error("test mode is on but the redirect list is empty: email not sent");
  return list;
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

/** Test mode for one send: the redirect list and the real recipient's name (for "[TEST for <name>]"). */
export type TestSend = { to: readonly string[]; fullName: string | null };

/** Task 615 — one built email, addressed: the recipient's own address, or (test mode) the redirect list with the test marks. Used by the
 *  escalation, AI triage digest and mood alert senders. Throws when test mode has no address (see emailAddressee). */
export function addressEmail(built: EmailBody, realEmail: string, test?: TestSend | null): EmailBody & { to: string[] } {
  if (!test) return { ...built, to: [realEmail] };
  const to = emailAddressee(realEmail, test.to);
  return { ...markTestEmail(built, testName(test.fullName, realEmail), realEmail), to };
}

export type EmailMode = "off" | "dry_run" | "live";
export type EmailDelivery = { mode: EmailMode; redirect: Redirect; envInvalid: boolean };

/**
 * Task 615 — the email rule shared by every sender that follows escalation_settings (the AI triage digest and mood alerts; the escalation run
 * applies the same resolveRedirect itself): the mode, then where emails go (ESCALATION_EMAIL_TEST_TO wins, then Settings "only these
 * addresses", else null = the real recipients). row = the escalation_settings row read with or without migration 240's columns (missing
 * columns = normal recipients), or null when it couldn't be read (= off).
 */
export function emailDelivery(envRaw: string | undefined | null, row: { email_mode?: unknown; email_recipients?: unknown; email_only_to?: unknown } | null): EmailDelivery {
  const env = parseTestTo(envRaw);
  const mode: EmailMode = row?.email_mode === "live" || row?.email_mode === "dry_run" ? row.email_mode : "off";
  const settings = {
    email_recipients: row?.email_recipients === "only" ? ("only" as const) : ("normal" as const),
    email_only_to: Array.isArray(row?.email_only_to) ? (row.email_only_to as unknown[]).filter((x): x is string => typeof x === "string") : [],
  };
  return { mode, redirect: resolveRedirect(env, settings), envInvalid: env.invalid };
}

const asList = (to: string | readonly string[] | null | undefined): string[] => (to == null ? [] : typeof to === "string" ? [to] : [...to]);
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A send error as logged or stored: every redirect address (SMTP errors often quote the recipient) is replaced, any case. Never stored. */
export function scrubTestTo(message: string, to: string | readonly string[] | null): string {
  return asList(to).reduce((m, a) => (a ? m.replace(new RegExp(reEsc(a), "gi"), "[test address]") : m), message);
}

/** Task 613 QA fix — the console line for a failed send. In test mode only a scrubbed message, never the error object (nodemailer's
 *  .rejected / .response carry the redirect addresses); otherwise the error as before. */
export function sendErrorForConsole(reason: unknown, to: string | readonly string[] | null): unknown {
  if (!asList(to).length) return reason;
  const msg = reason instanceof Error ? reason.message : typeof reason === "object" && reason && "message" in reason ? String((reason as { message: unknown }).message) : String(reason);
  return scrubTestTo(msg, to);
}

/** detail of one email log row: item count, test_to, and a scrubbed error. Never the redirect addresses. */
export function emailLogDetail(items: number, to: string | readonly string[] | null, error?: string): Record<string, unknown> {
  return { items, test_to: asList(to).length > 0, ...(error !== undefined ? { error: scrubTestTo(error, to) } : {}) };
}

/** Settings › Escalation notice for the env override; null when it is off. */
export function testModeNotice(testTo: string | null): string | null {
  return testTo ? `Test mode: all escalation emails go to ${testTo} instead of the real recipients.` : null;
}
