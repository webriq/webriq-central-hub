// Task 596 — AI triage of incoming Desk email: the pure parts (no server imports), shared by the email poll, the ticket page and the check
// script. Three answers per new email thread (Allen's spec, 2026-12-09): ticket or not (with a reason), severity, client mood. Each is one fixed
// value plus a short quote from the email as evidence. Everything fails open: when in doubt the email is a normal ticket, exactly as before 596.
// Task 618 adds a fourth, display only: does the ticket need more information from the client before work can start (needs_info).
import { z } from "zod";
import type { TicketKind } from "./ticket-kind";

export const TRIAGE_MODES = ["off", "dry_run", "live"] as const;
export type TriageMode = (typeof TRIAGE_MODES)[number];

export const TRIAGE_REASONS = ["newsletter", "appreciation", "auto_reply", "notification", "spam", "misdirected"] as const;
export type TriageReason = (typeof TRIAGE_REASONS)[number];

export const SEVERITIES = ["CRITICAL", "HIGH", "NORMAL", "LOW"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const MOODS = ["SATISFIED", "NEUTRAL", "FRUSTRATED", "IRATE"] as const;
export type Mood = (typeof MOODS)[number];

/** The AI reason → 594's ticket type tag (`inbox.not_a_ticket_kind`). Complete by construction. */
export const REASON_TO_KIND = {
  newsletter: "marketing",
  appreciation: "appreciation",
  auto_reply: "automated",
  notification: "automated",
  spam: "spam",
  misdirected: "misdirected",
} as const satisfies Record<TriageReason, TicketKind>;

export const MOOD_LABEL: Record<Mood, string> = { SATISFIED: "Satisfied", NEUTRAL: "Neutral", FRUSTRATED: "Frustrated", IRATE: "Irate" };
export const REASON_LABEL: Record<TriageReason, string> = {
  newsletter: "Newsletter", appreciation: "Appreciation", auto_reply: "Auto-reply", notification: "Notification", spam: "Spam", misdirected: "Misdirected",
};

export const DEFAULT_THRESHOLD = 80;
export const EVIDENCE_MAX = 300;
export const BODY_MAX = 2000;
/** Task 618: at most this many "missing" items, each at most NEEDS_INFO_ITEM_MAX characters (parseTriage and toTriageView clamp). */
export const NEEDS_INFO_MAX_ITEMS = 5;
export const NEEDS_INFO_ITEM_MAX = 60;

// Loose on lengths on purpose: a long quote must not make the whole answer fail validation (that would fail open for no reason).
// parseTriage truncates the quotes instead.
export const TriageSchema = z.object({
  ticket: z.object({ value: z.enum(["TICKET", "NON_TICKET"]), reason: z.enum(TRIAGE_REASONS).nullable(), evidence: z.string() }),
  severity: z.object({ value: z.enum(SEVERITIES).nullable(), evidence: z.string() }),
  mood: z.object({ value: z.enum(MOODS), evidence: z.string() }),
  confidence: z.number().min(0).max(100),
  // Task 618: required but nullable, like severity. Both providers decode against this schema (Anthropic output_config json_schema, OpenRouter
  // strict json_schema), and strict mode wants every property listed as required, so the model always answers it (null for a NON_TICKET).
  // value is nullable too, so { value: null } never fails validation. No length limits: parseTriage clamps.
  needs_info: z.object({ value: z.boolean().nullable(), missing: z.array(z.string()), evidence: z.string() }).nullable(),
});
export type TriageRaw = z.infer<typeof TriageSchema>;

/**
 * Task 618 — what parseTriage accepts: TriageSchema with needs_info optional and loose all the way down, so an older answer (stored, eval set,
 * an older prompt) or a partial needs_info still parses, and never costs the ticket, severity and mood answers.
 */
export const TriageParseSchema = TriageSchema.extend({
  needs_info: z
    .object({ value: z.boolean().nullable(), missing: z.array(z.string()).nullable().optional(), evidence: z.string().nullable().optional() })
    .nullable()
    .optional(),
});

/** A validated, normalised triage answer. `ok` says whether each quote was found in the text the model saw. */
export type Triage = {
  ticket: "TICKET" | "NON_TICKET";
  reason: TriageReason | null;
  severity: Severity | null;
  mood: Mood;
  confidence: number;
  evidence: { ticket: string; severity: string; mood: string; ok: { ticket: boolean; severity: boolean; mood: boolean } };
  /** Task 618 — TICKET only; null for a NON_TICKET or when the model gave no answer (optional so older fixtures still type-check). */
  needsInfo?: NeedsInfo | null;
};

/** Task 618 — does the client still have to tell us something before a developer can start? Display only. */
export type NeedsInfo = { value: boolean; missing: string[]; evidence: string };

export const TRIAGE_SYSTEM_PROMPT = `You triage email sent to the helpdesk of WebriQ, a web agency that builds and runs client websites. Answer four questions about ONE email.
Each answer is one allowed value plus "evidence": a short quote copied exactly from the email (max ~20 words). Never invent a quote.

1. ticket: is this a request from a client (or forwarded by our staff on a client's behalf), or work sent by a client's agency, developer,
   marketing partner or other vendor about a client's site, that someone at WebriQ needs to act on or answer?
   TICKET = any request, question, problem, change, content to publish, access issue, billing or renewal question; also a testimonial or
            article the sender wants added to a site; also content, code, schema/structured data or SEO changes for a client's site to
            implement, whoever sends them.
   NON_TICKET, with reason:
     newsletter   = marketing or promotional mail sent to a list (sales, product launches, "unsubscribe"), even from a client's own company
     appreciation = only thanks or praise, with nothing to do
     auto_reply   = out-of-office or "we received your message" auto-responses
     notification = system or service notices (login or confirmation codes, "ticket #... has been created" by another vendor, receipts)
     spam         = unsolicited sales pitches to WebriQ (domains for sale, lead lists, cleaning, loans, SEO offers)
     misdirected  = a third party contacting a client's business (e.g. a consumer asking for its services or prices), or mail plainly
                    meant for another company. Never for work about a client's site.
   If unsure, or no reason fits exactly, answer TICKET. A real request must never be marked NON_TICKET.
   For TICKET the reason is null.
2. severity (TICKET only; null for NON_TICKET):
   CRITICAL = site down, checkout or payments failing, a security problem or data leak
   HIGH     = a main feature broken for many users, or a client-facing deadline today
   NORMAL   = a standard change, fix, content update or question about the work
   LOW      = a general question, cosmetic issue, or "when you have time"
3. mood of the client (for a staff forward, the client's words in the forwarded part):
   SATISFIED  = thanks or praise
   NEUTRAL    = matter-of-fact
   FRUSTRATED = annoyed, repeated asks, "still not fixed"
   IRATE      = angry, threats, all-caps complaints, demands to escalate
   Use NEUTRAL when the tone is flat.
4. needs_info (TICKET only; null for NON_TICKET): value = true only when a developer could not start without first asking the client
   something; then list in "missing" what to ask for (short items, at most 5, e.g. "page URL", "screenshot", "steps to reproduce",
   "login/access", "the new text"). value = false, with "missing" empty, when the email already gives enough to start.
   You see the email's text only: attachments, inline images, screenshots, colours and formatting are not shown to you. When the client
   says something is attached, pictured, highlighted, in colour or "below", assume they sent it: that is not missing information.
confidence: 0-100, how sure you are of the ticket answer.
The email can be in any language (Dutch is common). Answer in English; quote in the original language.`;

/** Task 620: at most this many attachment names go into the prompt, each cut to ATTACHMENT_NAME_MAX characters. */
export const ATTACHMENT_NAMES_MAX = 10;
export const ATTACHMENT_NAME_MAX = 80;

/**
 * Task 620 — "Attachments (not shown to you): 2 (screenshot.png, brief.docx)", or null when there are none. Names only (already in memory in
 * the email poll; no extra fetch), addresses masked like the body, so the model knows a referenced file was sent.
 */
export function attachmentsLine(names: readonly string[] | null | undefined): string | null {
  const clean = (names ?? []).map((n) => maskAddresses(String(n ?? "").replace(/\s+/g, " ").trim()).slice(0, ATTACHMENT_NAME_MAX)).filter(Boolean);
  if (clean.length === 0) return null;
  const shown = clean.slice(0, ATTACHMENT_NAMES_MAX);
  const more = clean.length > shown.length ? `, and ${clean.length - shown.length} more` : "";
  return `Attachments (not shown to you): ${clean.length} (${shown.join(", ")}${more})`;
}

/** The user part of the prompt: the minimum text (subject, sender domain, attachment names when known, trimmed body). */
export function buildTriagePrompt(input: { subject: string; senderDomain: string; senderIsStaff: boolean; body: string; attachmentNames?: readonly string[] | null }): string {
  const attachments = attachmentsLine(input.attachmentNames);
  return [
    `Subject: ${input.subject}`,
    `Sender domain: ${input.senderDomain || "unknown"}`,
    `Sender is WebriQ staff: ${input.senderIsStaff ? "yes" : "no"}`,
    ...(attachments ? [attachments] : []),
    "",
    "Body:",
    input.body,
  ].join("\n");
}

const STAFF_DOMAINS = ["webriq.com", "webriq.services", "webriq.me", "webriq.us"]; // 609: webriq.us (TKT-21200)

export function senderDomainOf(address: string | null | undefined): string {
  const at = (address ?? "").lastIndexOf("@");
  return at < 0 ? "" : (address ?? "").slice(at + 1).trim().toLowerCase().replace(/[>\s].*$/, "");
}

export function isStaffDomain(domain: string): boolean {
  return STAFF_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#34": '"' };
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(Number(d)))
    .replace(/&([a-z]+|#\d+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
function safeChar(code: number): string {
  return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
}

/** HTML → plain text: drops style/script/head blocks and CSS-only leftovers, keeps line breaks at block tags, decodes entities. */
export function htmlToText(html: string): string {
  return decodeEntities(
    stripTags(
      dropComments(dropBlocks(html))
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table)>/gi, "\n"),
    ),
  );
}

// Task 634: the three steps below do what the regexes /<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, /<!--[\s\S]*?-->/g and /<[^>]+>/g did, in one
// pass each. The regexes re-scanned to the end of the text from every start that had no end (80,000 "<" took seconds); a closing mark that is
// missing once is missing for every later start, so these stop at the first miss.
/** Replaces each <style|script|head|title ...> ... </same name> block with a space. A block with no closing tag stays, as before. */
function dropBlocks(s: string): string {
  const open = /<(style|script|head|title)\b/gi;
  const closers = new Map<string, RegExp>();
  const missing = new Set<string>();
  let out = "";
  let copied = 0;
  let m: RegExpExecArray | null;
  while ((m = open.exec(s))) {
    const name = m[1].toLowerCase();
    if (missing.has(name)) continue;
    let close = closers.get(name);
    if (!close) closers.set(name, (close = new RegExp(`</${name}>`, "gi")));
    close.lastIndex = open.lastIndex;
    const c = close.exec(s);
    if (!c) { missing.add(name); continue; }
    out += s.slice(copied, m.index) + " ";
    copied = c.index + c[0].length;
    open.lastIndex = copied;
  }
  return copied === 0 && out === "" ? s : out + s.slice(copied);
}
/** Replaces each <!-- ... --> with a space; an unclosed <!-- stays. */
function dropComments(s: string): string {
  let out = "";
  let copied = 0;
  for (let i = s.indexOf("<!--"); i !== -1; i = s.indexOf("<!--", copied)) {
    const j = s.indexOf("-->", i + 4);
    if (j === -1) break;
    out += s.slice(copied, i) + " ";
    copied = j + 3;
  }
  return out + s.slice(copied);
}
/** Replaces each "<" up to the next ">" (at least one character between) with a space; a "<" with no ">" after it stays. */
function stripTags(s: string): string {
  let out = "";
  let copied = 0;
  for (let i = s.indexOf("<"); i !== -1; ) {
    const j = s.indexOf(">", i + 1);
    if (j === -1) break;
    if (j === i + 1) { i = s.indexOf("<", i + 1); continue; } // "<>" is not a tag
    out += s.slice(copied, i) + " ";
    copied = j + 1;
    i = s.indexOf("<", copied);
  }
  return out + s.slice(copied);
}

// Lines that start a quoted reply (not a forward): everything from here on is old conversation.
export const QUOTE_START = [
  /^On .{4,200}wrote:\s*$/i,
  /^Op .{4,200}schreef.{0,40}:\s*$/i, // Dutch
  /^-{2,}\s*Original Message\s*-{2,}/i,
  /^-{2,}\s*Oorspronkelijk bericht\s*-{2,}/i,
  /^From:\s.+\bSent:\s/i,
];
// Lines that start a forwarded block: the request is usually inside, so the block is kept (only its header lines go).
export const FORWARD_START = [/^-{3,}\s*Forwarded message\s*-{3,}/i, /^={3,}\s*Forwarded message\s*={3,}/i, /^Begin forwarded message:/i, /^-{3,}\s*Doorgestuurd bericht\s*-{3,}/i];
const HEADER_LINE = /^(From|To|Cc|Bcc|Date|Sent|Subject|Van|Aan|Datum|Onderwerp|Verzonden):\s/i;
// A signature: "-- " delimiter, or a mobile footer.
const SIGNATURE_START = [/^--\s*$/, /^Sent from my /i, /^Verzonden vanaf mijn /i];

/**
 * The text the model sees (task 596): plain text, no CSS, no quoted history, forward headers and signatures removed, email addresses masked to
 * their domain, capped at BODY_MAX characters. A forwarded block is kept (for a staff forward it IS the request); the forward header lines go.
 */
export function prepareTriageText(input: { html?: string | null; text?: string | null }): string {
  const raw = input.text && input.text.trim() ? input.text : input.html ? htmlToText(input.html) : "";
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t ]+/g, " ").trim());
  const out: string[] = [];
  let inForwardHeader = false;
  let inSignature = false;
  for (const line of lines) {
    if (QUOTE_START.some((re) => re.test(line))) break;
    if (line.startsWith(">")) continue;
    if (FORWARD_START.some((re) => re.test(line))) {
      inForwardHeader = true;
      inSignature = false; // a forward after a signature starts real content again
      continue;
    }
    if (inForwardHeader) {
      if (HEADER_LINE.test(line) || line === "") continue;
      inForwardHeader = false;
    }
    if (SIGNATURE_START.some((re) => re.test(line))) {
      inSignature = true;
      continue;
    }
    if (inSignature) continue;
    if (looksLikeCss(line)) continue;
    out.push(line);
  }
  const text = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return maskAddresses(text).slice(0, BODY_MAX).trim();
}

/** Task 634: /\b[a-z-]+\s*:\s*[^;]+;/.test(line) without the re-scan from every start: for each ":" the nearest ";" after it must leave at least one
 *  character between them, and a \b[a-z-]+ run (then optional whitespace) must end right before the ":". */
export function hasCssDeclaration(line: string): boolean {
  const isWord = (c: string) => /\w/.test(c);
  let semi = -2;
  for (let c = line.indexOf(":"); c !== -1; c = line.indexOf(":", c + 1)) {
    if (semi <= c) semi = line.indexOf(";", c + 1);
    if (semi === -1) return false; // no ";" left for any later colon either
    if (semi < c + 2) continue;
    let w = c - 1;
    while (w >= 0 && /\s/.test(line[w])) w--;
    // [a-z-] run ending at w; some start s in it must sit on a word boundary
    for (let s = w; s >= 0 && /[a-z-]/.test(line[s]); s--) {
      if ((s === 0 ? false : isWord(line[s - 1])) !== isWord(line[s])) return true;
    }
  }
  return false;
}

function looksLikeCss(line: string): boolean {
  return /[{};]/.test(line) && hasCssDeclaration(line) && !/[.!?]\s*$/.test(line) && (line.match(/[{};]/g)?.length ?? 0) >= 2;
}

/** "jane.doe@acme.com" → "…@acme.com": the brief allows the sender domain, not full addresses. */
export function maskAddresses(text: string): string {
  // Task 634: same matches as /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, found from each "@" instead of from every character (the
  // regex re-scanned a long run of address characters from each start: 80,000 letters took seconds). "@" is not an address character, so the local
  // part is the run right before it (not before the end of the previous match). The domain is the run after it, cut at the LAST "." that is
  // followed by two or more letters (the regex's greedy first success), plus that letter run.
  const code = (i: number) => text.charCodeAt(i);
  const alnum = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  const letter = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  const local = (c: number) => alnum(c) || c === 46 || c === 95 || c === 37 || c === 43 || c === 45;
  const domain = (c: number) => alnum(c) || c === 46 || c === 45;
  let out = "";
  let copied = 0;
  let bound = 0; // the end of the last match: a local part cannot start before it
  for (let at = text.indexOf("@"); at !== -1; ) {
    let start = at;
    while (start > bound && local(code(start - 1))) start--;
    let end = -1;
    if (start < at) {
      let d = at + 1;
      while (d < text.length && domain(code(d))) d++;
      for (let p = d - 3; p >= at + 2; p--) {
        if (code(p) === 46 && letter(code(p + 1)) && letter(code(p + 2))) {
          end = p + 3;
          while (end < d && letter(code(end))) end++;
          break;
        }
      }
    }
    if (end === -1) { at = text.indexOf("@", at + 1); continue; }
    out += `${text.slice(copied, start)}…@${text.slice(at + 1, end)}`;
    copied = bound = end;
    at = text.indexOf("@", end);
  }
  return out + text.slice(copied);
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Is the quote (whitespace and case normalised) really in the text the model saw? Empty quotes count as not found. */
export function evidenceFound(quote: string, text: string): boolean {
  const q = norm(quote).replace(/^["'“”‘’]+|["'“”‘’.…]+$/g, "");
  return q.length > 0 && norm(text).includes(q);
}

/**
 * Task 618 — the "missing" list made safe to store and show: trimmed, cut to NEEDS_INFO_ITEM_MAX, empties and repeats (case-insensitive)
 * dropped, at most NEEDS_INFO_MAX_ITEMS. Anything that is not a string is ignored.
 */
export function clampMissing(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    if (typeof raw !== "string") continue;
    const item = raw.replace(/\s+/g, " ").trim().slice(0, NEEDS_INFO_ITEM_MAX).trim();
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length === NEEDS_INFO_MAX_ITEMS) break;
  }
  return out;
}

/**
 * Validates and normalises a model answer. Returns null (= fail open: a normal ticket) when the answer is unusable or inconsistent:
 * NON_TICKET without a reason, or a confidence that is not a number. A TICKET with a stray reason keeps TICKET (reason dropped); a TICKET without
 * a severity gets NORMAL; a NON_TICKET's severity is dropped.
 */
export function parseTriage(value: unknown, seenText: string): Triage | null {
  const parsed = TriageParseSchema.safeParse(value);
  if (!parsed.success) return null;
  const r = parsed.data;
  if (r.ticket.value === "NON_TICKET" && !r.ticket.reason) return null;
  const isTicket = r.ticket.value === "TICKET";
  const cut = (s: string) => s.trim().slice(0, EVIDENCE_MAX);
  const ev = { ticket: cut(r.ticket.evidence), severity: cut(r.severity.evidence), mood: cut(r.mood.evidence) };
  return {
    ticket: r.ticket.value,
    reason: isTicket ? null : r.ticket.reason,
    severity: isTicket ? (r.severity.value ?? "NORMAL") : null,
    mood: r.mood.value,
    confidence: Math.round(r.confidence),
    evidence: { ...ev, ok: { ticket: evidenceFound(ev.ticket, seenText), severity: evidenceFound(ev.severity, seenText), mood: evidenceFound(ev.mood, seenText) } },
    // Task 618: a NON_TICKET never needs info; "not needed" carries no list.
    needsInfo: isTicket && typeof r.needs_info?.value === "boolean"
      ? { value: r.needs_info.value, missing: r.needs_info.value ? clampMissing(r.needs_info.missing) : [], evidence: cut(r.needs_info.evidence ?? "") }
      : null,
  };
}

/** Allen's rule: alert the customer's PMs when the client is IRATE, or FRUSTRATED on a HIGH or CRITICAL ticket. Never for a non-ticket. */
export function moodNeedsAlert(t: Pick<Triage, "ticket" | "mood" | "severity"> | null): boolean {
  if (!t || t.ticket !== "TICKET") return false;
  return t.mood === "IRATE" || (t.mood === "FRUSTRATED" && (t.severity === "HIGH" || t.severity === "CRITICAL"));
}

export type TriageRoute = {
  /** inbox.priority for the new row. */
  priority: "critical" | "high" | "normal" | "low";
  /** 594 tag to write (source 'ai'), or null. */
  kind: TicketKind | null;
  /** Send the customer "ticket created" confirmation (task 379). */
  notifyCustomer: boolean;
  /** Send the mood alert to the customer's PMs. */
  alert: boolean;
  /** Whether live routing acted on the answer (stored on the triage row). */
  applied: boolean;
  /** Task 630 — whether a StackShift ticket's priority is overwritten with `priority` (email rows are inserted with it). False when AI priority is off. */
  setsPriority: boolean;
};

const AS_TODAY: TriageRoute = { priority: "normal", kind: null, notifyCustomer: true, alert: false, applied: false, setsPriority: false };

/** Task 630 — the two Live switches (Settings › Desk triage). Both default to on, which is exactly the behaviour before 630. */
export type TriageSwitches = { aiPriority?: boolean; moodAlerts?: boolean };

/** A stored switch → boolean. Anything but an explicit false counts as on (a missing column or value never turns a Live part off). */
export const parseSwitch = (value: unknown): boolean => value !== false;

/**
 * What happens to a NEW email thread. `off` and `dry_run` behave exactly as before 596; so does a missing answer (error, timeout, empty body,
 * budget) in live. Live: a ticket gets the AI severity as its priority (and the mood alert when due); a confident non-ticket gets 594's tag and
 * no customer confirmation; an unsure non-ticket is a normal ticket.
 * Task 630: with `aiPriority` off a ticket keeps today's priority (Normal for email; for StackShift the caller sees `applied: false` and leaves
 * the help desk's own priority alone); with `moodAlerts` off there is no alert. A confident non-ticket is tagged as before, but with `aiPriority`
 * off it no longer overwrites the priority (`setsPriority` false).
 */
export function routeTriage(
  t: Triage | null,
  mode: TriageMode,
  threshold: number = DEFAULT_THRESHOLD,
  opts: { senderIsStaff?: boolean } & TriageSwitches = {},
): TriageRoute {
  if (mode !== "live" || !t) return AS_TODAY;
  // Task 609 — never hidden: a "misdirected" verdict or a WebriQ staff sender stays a normal ticket (no tag, confirmation sent); the verdict
  // is still stored in inbox_triage and the digest lists it under "Kept as tickets".
  if (neverHiddenBecause(t, opts.senderIsStaff === true)) return AS_TODAY;
  if (t.ticket === "TICKET") {
    const alert = opts.moodAlerts !== false && moodNeedsAlert(t);
    if (opts.aiPriority === false) return { priority: "normal", kind: null, notifyCustomer: true, alert, applied: false, setsPriority: false };
    return { priority: (t.severity ?? "NORMAL").toLowerCase() as TriageRoute["priority"], kind: null, notifyCustomer: true, alert, applied: true, setsPriority: true };
  }
  if (t.reason && t.confidence >= threshold) {
    // A filtered non-ticket keeps applied:true (the digest relies on it) and its tag; with AI priority off it no longer overwrites the priority.
    return { priority: "normal", kind: REASON_TO_KIND[t.reason], notifyCustomer: false, alert: false, applied: true, setsPriority: opts.aiPriority !== false };
  }
  return AS_TODAY;
}

/**
 * Task 609 (Allen, 2026-12-10) — why a NON_TICKET verdict is never hidden in live mode, or null. The evaluation showed "misdirected" catching
 * real client requests at the same confidence as genuine misdirected mail, and staff senders are never noise.
 */
export function neverHiddenBecause(t: Pick<Triage, "ticket" | "reason"> | null, senderIsStaff: boolean): "staff" | "misdirected" | null {
  if (!t || t.ticket !== "NON_TICKET") return null;
  if (senderIsStaff) return "staff";
  if (t.reason === "misdirected") return "misdirected";
  return null;
}

export function parseMode(value: unknown): TriageMode {
  return (TRIAGE_MODES as readonly string[]).includes(value as string) ? (value as TriageMode) : "off";
}

/**
 * Task 630 follow-up — what the Settings threshold box does with its text, given the LAST SAVED value (not the value the page loaded with):
 * `invalid` (show the 50-100 message), `none` (nothing to send) or `save` (send `value`; on failure put the box back to `undoTo`, on success the
 * saved value becomes `value`).
 */
export type ThresholdDecision = { action: "invalid" } | { action: "none" } | { action: "save"; value: number; undoTo: number };
export function thresholdDecision(text: string, saved: number): ThresholdDecision {
  const n = Number(text);
  if (text.trim() === "" || !Number.isInteger(n) || n < 50 || n > 100) return { action: "invalid" };
  return n === saved ? { action: "none" } : { action: "save", value: n, undoTo: saved };
}

export function parseThreshold(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 50 && n <= 100 ? n : DEFAULT_THRESHOLD;
}

export function parseMood(value: unknown): Mood | undefined {
  return (MOODS as readonly string[]).includes(value as string) ? (value as Mood) : undefined;
}

/** True when an error says the 235 tables are missing (the code then behaves as before 596). */
export function isTriageMissing(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (["42P01", "PGRST205", "42703", "PGRST204"].includes(e.code ?? "")) return true;
  return /(desk_triage_settings|inbox_triage).*(does not exist|schema cache|could not find)/i.test(e.message ?? "");
}

/** Task 630 — true when an error says migration 255's columns (ai_priority / mood_alerts) are missing. */
export function isSwitchColumnMissing(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (["42703", "PGRST204"].includes(e.code ?? "")) return true;
  return /(ai_priority|mood_alerts).*(does not exist|schema cache|could not find)/i.test(e.message ?? "");
}

export const TRIAGE_SETTINGS_COLS = "mode, nonticket_threshold";
export const TRIAGE_SWITCH_COLS = "ai_priority, mood_alerts";

export type TriageSettingsRead = {
  /** The row (null when none), read with the old columns at least. */
  row: Record<string, unknown> | null;
  error: unknown;
  /** false = migration 255 not applied (the row has no switch columns: both count as on). */
  switchesReady: boolean;
};

/**
 * Task 630 — reads the one settings row with the new switch columns, and when they are missing (42703, migration 255 not applied) re-reads the
 * old columns, so deploying before 255 never turns Live off. Any other failure is returned as `error` (callers keep their old fallback).
 */
export async function readTriageSettingsRow(
  read: (cols: string) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<TriageSettingsRead> {
  const full = await read(`${TRIAGE_SETTINGS_COLS}, ${TRIAGE_SWITCH_COLS}`);
  if (!full.error) return { row: (full.data ?? null) as Record<string, unknown> | null, error: null, switchesReady: true };
  if (!isSwitchColumnMissing(full.error)) return { row: null, error: full.error, switchesReady: false };
  const old = await read(TRIAGE_SETTINGS_COLS);
  if (old.error) return { row: null, error: old.error, switchesReady: false };
  return { row: (old.data ?? null) as Record<string, unknown> | null, error: null, switchesReady: false };
}

/** What the ticket page and the Inbox row show of a stored triage row (staff only). */
export type TriageView = {
  ticket: "TICKET" | "NON_TICKET";
  reason: TriageReason | null;
  severity: Severity | null;
  /** The AI's mood. */
  aiMood: Mood;
  /** What staff see now: the AI mood, or a staff correction. */
  mood: Mood;
  corrected: boolean;
  confidence: number;
  mode: "dry_run" | "live";
  applied: boolean;
  evidence: { ticket: string; severity: string; mood: string };
  /** Task 618 — set only for a TICKET the AI said needs more information (null otherwise, and before migration 244). */
  needsInfo: { missing: string[]; evidence: string } | null;
};

type TriageRowLike = {
  ticket: string; reason: string | null; severity: string | null; mood: string; mood_current: string | null; confidence: number;
  mode: string; applied: boolean; evidence: unknown; mood_override_at?: string | null;
  /** Task 618 (migration 244): absent when the row was read without the new columns. */
  needs_info?: boolean | null; needs_info_missing?: unknown; needs_info_evidence?: string | null;
};

export function toTriageView(row: TriageRowLike | null | undefined): TriageView | null {
  if (!row) return null;
  const aiMood = parseMood(row.mood);
  if (!aiMood || (row.ticket !== "TICKET" && row.ticket !== "NON_TICKET")) return null;
  const ev = (row.evidence ?? {}) as Partial<Record<"ticket" | "severity" | "mood", unknown>>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const mood = parseMood(row.mood_current) ?? aiMood;
  return {
    ticket: row.ticket,
    reason: (TRIAGE_REASONS as readonly string[]).includes(row.reason ?? "") ? (row.reason as TriageReason) : null,
    severity: (SEVERITIES as readonly string[]).includes(row.severity ?? "") ? (row.severity as Severity) : null,
    aiMood,
    mood,
    corrected: !!row.mood_override_at && mood !== aiMood,
    confidence: row.confidence,
    mode: row.mode === "live" ? "live" : "dry_run",
    applied: row.applied,
    evidence: { ticket: str(ev.ticket), severity: str(ev.severity), mood: str(ev.mood) },
    needsInfo: row.ticket === "TICKET" && row.needs_info === true
      ? { missing: clampMissing(row.needs_info_missing), evidence: str(row.needs_info_evidence).slice(0, EVIDENCE_MAX) }
      : null,
  };
}

export const TRIAGE_SELECT = "inbox_id, ticket, reason, severity, mood, mood_current, confidence, mode, applied, evidence, mood_override_at";
/** Task 618 — migration 244's columns. Read through withNeedsInfoFallback so a database without them still shows the rest of the triage. */
export const NEEDS_INFO_COLS = "needs_info, needs_info_missing, needs_info_evidence";
export const TRIAGE_SELECT_WITH_NEEDS_INFO = `${TRIAGE_SELECT}, ${NEEDS_INFO_COLS}`;

/** Task 618 — the error a read or write gets when migration 244 is not applied (undefined column, or not in PostgREST's schema cache). */
export function isNeedsInfoMissing(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (e.code === "42703" || e.code === "PGRST204") return true;
  return /needs_info.*(does not exist|schema cache|could not find)/i.test(e.message ?? "");
}

/**
 * Task 618 — runs a query with migration 244's columns, and once more without them when they are missing. Nothing is cached, so the new
 * columns are used from the first request after Allen applies 244. Any other error is returned as it is (the caller handles it as before).
 */
export async function withNeedsInfoFallback<R extends { error: unknown }>(run: (withNeedsInfo: boolean) => PromiseLike<R>): Promise<R> {
  const first = await run(true);
  return first.error && isNeedsInfoMissing(first.error) ? run(false) : first;
}

/** Task 618 — the columns migration 244 stores for one answer, or null when there is nothing to store (a NON_TICKET, or no answer). */
export function needsInfoColumns(t: Pick<Triage, "ticket" | "needsInfo">): { needs_info: boolean; needs_info_missing: string[]; needs_info_evidence: string } | null {
  if (t.ticket !== "TICKET" || !t.needsInfo) return null;
  return { needs_info: t.needsInfo.value, needs_info_missing: t.needsInfo.missing, needs_info_evidence: t.needsInfo.evidence };
}

/** The Inbox row shows the mood pill only when it says something (not NEUTRAL). */
export function isMoodShownOnRow(t: Pick<TriageView, "mood">): boolean {
  return t.mood !== "NEUTRAL";
}

/**
 * The API answer for a failed triage write (settings PATCH, mood PATCH): a missing 235 table or column (42P01 / PGRST205 / 42703 / PGRST204,
 * or the "schema cache" message) is a clear 409 `not_migrated`, never a 500. Anything else is a 500 with the given message.
 */
export function triageWriteFailure(error: unknown, fallback: string): { status: 409 | 500; body: { error: string } } {
  return isTriageMissing(error) ? { status: 409, body: { error: "not_migrated" } } : { status: 500, body: { error: fallback } };
}
