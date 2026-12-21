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

/**
 * Task 652 — masks every address-like text (a***@domain: first letter and the domain stay, so the log still says which domain failed).
 * Plain, <angle>, "quoted" local parts and any case. SMTP and API errors often echo the recipient.
 * The lookbehind keeps the scan linear: a match can only start at the beginning of a run of local-part characters (without it, 100 KB of "a" took seconds).
 */
const LOCAL = "A-Za-z0-9._%+'!#$&*/=?^`{|}~-";
const ADDRESS_RE = new RegExp(
  `(?:"[^"\\r\\n]{1,64}"|(?<![${LOCAL}])[${LOCAL}]+)@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+`,
  "g",
);
/** Each scanned or returned piece of an error: scanned up to SCAN_MAX; a longer one is returned cut at PART_MAX (masked first, then cut) plus "…". */
const SCAN_MAX = 65_536;
const PART_MAX = 4_096;
// Named maskEmailAddresses on purpose: src/lib/desk/triage.ts has a different maskAddresses (…@domain, for AI prompts).
export function maskEmailAddresses(text: string): string {
  return text.slice(0, SCAN_MAX).replace(ADDRESS_RE, (m) => {
    const at = m.lastIndexOf("@");
    const local = m.slice(0, at).replace(/^"/, "");
    return `${local.charAt(0)}***${m.slice(at)}`;
  });
}
const cap = (t: string) => (t.length > PART_MAX ? `${t.slice(0, PART_MAX)}…` : t);

const MAX_DEPTH = 4;
const MAX_ITEMS = 10;
type Bag = Record<string, unknown>;
const isBag = (x: unknown): x is Bag => typeof x === "object" && x !== null;

const MAX_KEYS = 30;
/** True when any string reachable from the error (own enumerable props, message, cause, AggregateError.errors, arrays; depth <= 4, <= 10 items, <= 30 keys)
 *  holds an address, is too long to scan, or lies beyond a limit (fail closed: past a cap an address may be there, so the scrubbed string is printed). */
function hasAddress(x: unknown, depth = 0, seen = new Set<unknown>()): boolean {
  if (typeof x === "string") return x.length > SCAN_MAX || new RegExp(ADDRESS_RE.source).test(x);
  if (!isBag(x)) return false;
  if (depth > MAX_DEPTH) return true;
  if (seen.has(x)) return false;
  seen.add(x);
  const own = Object.keys(x);
  if (own.length > MAX_KEYS) return true;
  for (const k of new Set([...own, "message", "cause", "errors"])) {
    const v = x[k];
    if (Array.isArray(v)) {
      if (v.length > MAX_ITEMS || v.some((e) => hasAddress(e, depth + 1, seen))) return true;
    } else if (hasAddress(v, depth + 1, seen)) return true;
  }
  return false;
}

/** The short reason of an error and its causes: provider code, message, SMTP response, then "← cause" and AggregateError members. Unmasked: callers mask it. */
function describe(x: unknown, depth = 0): string {
  if (typeof x === "string") return x;
  if (!isBag(x)) return String(x);
  const msg = typeof x.message === "string" ? x.message : isBag(x.error) || typeof x.error === "string" ? describe(x.error, depth + 1) : "";
  const code = typeof x.code === "string" ? x.code : null;
  const response = typeof x.response === "string" && !msg.includes(x.response) ? x.response : null;
  let out = [msg, response].filter(Boolean).join(" | ");
  if (code && !out.includes(code)) out = out ? `${code}: ${out}` : code;
  if (depth < MAX_DEPTH) {
    if (x.cause != null) out += ` ← ${describe(x.cause, depth + 1)}`;
    if (Array.isArray(x.errors) && x.errors.length) out += ` [${x.errors.slice(0, MAX_ITEMS).map((e) => describe(e, depth + 1)).join("; ")}]`;
  }
  return out || (depth === 0 ? Object.prototype.toString.call(x) : "");
}

/** The error as a scrubbed one-line string: the test-redirect addresses first ("[test address]"), then every other address masked, each part capped. */
export function sendErrorText(reason: unknown, to: string | readonly string[] | null): string {
  try {
    return cap(maskEmailAddresses(scrubTestTo(describe(reason).slice(0, SCAN_MAX), to)));
  } catch {
    return UNREADABLE; // these run inside the callers' catch blocks: a throw here would end their send loops
  }
}
/** Fixed text when an error cannot be read (a throwing getter or Proxy): never throws, never an address. */
const UNREADABLE = "[send error could not be read]";

/** Task 653 — the one way every failed-send log prints an error when there is no test-mode redirect: any address in it (message, SMTP response,
 *  rejected list, envelope, nested cause) is masked; an error with no address is returned as it was. */
export const emailErrorForLog = (reason: unknown): unknown => sendErrorForConsole(reason, null);

/** Task 613 QA fix + task 652 — the console line for a failed send. Never prints an email address (not from the message, the SMTP .response, .rejected,
 *  .envelope, nor a nested .cause / AggregateError member). Test mode: always the scrubbed string, never the error object. Normal mode: the error as before
 *  when no address is anywhere in it; otherwise the scrubbed string (provider code, short reason, causes). */
export function sendErrorForConsole(reason: unknown, to: string | readonly string[] | null): unknown {
  try {
    if (!asList(to).length && !hasAddress(reason)) return reason;
    return sendErrorText(reason, to);
  } catch {
    return UNREADABLE;
  }
}

function safeLogError(error: string, to: string | readonly string[] | null): string {
  try {
    return cap(maskEmailAddresses(scrubTestTo(String(error), to)));
  } catch {
    return UNREADABLE;
  }
}

/** detail of one email log row: item count, test_to, and a scrubbed error. Never the redirect addresses. */
export function emailLogDetail(items: number, to: string | readonly string[] | null, error?: string): Record<string, unknown> {
  return { items, test_to: asList(to).length > 0, ...(error !== undefined ? { error: safeLogError(error, to) } : {}) };
}

/** Settings › Escalation notice for the env override; null when it is off. */
export function testModeNotice(testTo: string | null): string | null {
  return testTo ? `Test mode: all escalation emails go to ${testTo} instead of the real recipients.` : null;
}
