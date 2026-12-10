// Task 596 — AI triage of incoming Desk email: the pure parts (no server imports), shared by the email poll, the ticket page and the check
// script. Three answers per new email thread (Allen's spec, 2026-12-09): ticket or not (with a reason), severity, client mood. Each is one fixed
// value plus a short quote from the email as evidence. Everything fails open: when in doubt the email is a normal ticket, exactly as before 596.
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

// Loose on lengths on purpose: a long quote must not make the whole answer fail validation (that would fail open for no reason).
// parseTriage truncates the quotes instead.
export const TriageSchema = z.object({
  ticket: z.object({ value: z.enum(["TICKET", "NON_TICKET"]), reason: z.enum(TRIAGE_REASONS).nullable(), evidence: z.string() }),
  severity: z.object({ value: z.enum(SEVERITIES).nullable(), evidence: z.string() }),
  mood: z.object({ value: z.enum(MOODS), evidence: z.string() }),
  confidence: z.number().min(0).max(100),
});
export type TriageRaw = z.infer<typeof TriageSchema>;

/** A validated, normalised triage answer. `ok` says whether each quote was found in the text the model saw. */
export type Triage = {
  ticket: "TICKET" | "NON_TICKET";
  reason: TriageReason | null;
  severity: Severity | null;
  mood: Mood;
  confidence: number;
  evidence: { ticket: string; severity: string; mood: string; ok: { ticket: boolean; severity: boolean; mood: boolean } };
};

export const TRIAGE_SYSTEM_PROMPT = `You triage email sent to the helpdesk of WebriQ, a web agency that builds and runs client websites. Answer three questions about ONE email.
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
confidence: 0-100, how sure you are of the ticket answer.
The email can be in any language (Dutch is common). Answer in English; quote in the original language.`;

/** The user part of the prompt: the minimum text (subject, sender domain, trimmed body). */
export function buildTriagePrompt(input: { subject: string; senderDomain: string; senderIsStaff: boolean; body: string }): string {
  return [
    `Subject: ${input.subject}`,
    `Sender domain: ${input.senderDomain || "unknown"}`,
    `Sender is WebriQ staff: ${input.senderIsStaff ? "yes" : "no"}`,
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
    html
      .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  );
}

// Lines that start a quoted reply (not a forward): everything from here on is old conversation.
const QUOTE_START = [
  /^On .{4,200}wrote:\s*$/i,
  /^Op .{4,200}schreef.{0,40}:\s*$/i, // Dutch
  /^-{2,}\s*Original Message\s*-{2,}/i,
  /^-{2,}\s*Oorspronkelijk bericht\s*-{2,}/i,
  /^From:\s.+\bSent:\s/i,
];
// Lines that start a forwarded block: the request is usually inside, so the block is kept (only its header lines go).
const FORWARD_START = [/^-{3,}\s*Forwarded message\s*-{3,}/i, /^={3,}\s*Forwarded message\s*={3,}/i, /^Begin forwarded message:/i, /^-{3,}\s*Doorgestuurd bericht\s*-{3,}/i];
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

function looksLikeCss(line: string): boolean {
  return /[{};]/.test(line) && /\b[a-z-]+\s*:\s*[^;]+;/.test(line) && !/[.!?]\s*$/.test(line) && (line.match(/[{};]/g)?.length ?? 0) >= 2;
}

/** "jane.doe@acme.com" → "…@acme.com": the brief allows the sender domain, not full addresses. */
export function maskAddresses(text: string): string {
  return text.replace(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, "…@$1");
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Is the quote (whitespace and case normalised) really in the text the model saw? Empty quotes count as not found. */
export function evidenceFound(quote: string, text: string): boolean {
  const q = norm(quote).replace(/^["'“”‘’]+|["'“”‘’.…]+$/g, "");
  return q.length > 0 && norm(text).includes(q);
}

/**
 * Validates and normalises a model answer. Returns null (= fail open: a normal ticket) when the answer is unusable or inconsistent:
 * NON_TICKET without a reason, or a confidence that is not a number. A TICKET with a stray reason keeps TICKET (reason dropped); a TICKET without
 * a severity gets NORMAL; a NON_TICKET's severity is dropped.
 */
export function parseTriage(value: unknown, seenText: string): Triage | null {
  const parsed = TriageSchema.safeParse(value);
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
};

const AS_TODAY: TriageRoute = { priority: "normal", kind: null, notifyCustomer: true, alert: false, applied: false };

/**
 * What happens to a NEW email thread. `off` and `dry_run` behave exactly as before 596; so does a missing answer (error, timeout, empty body,
 * budget) in live. Live: a ticket gets the AI severity as its priority (and the mood alert when due); a confident non-ticket gets 594's tag and
 * no customer confirmation; an unsure non-ticket is a normal ticket.
 */
export function routeTriage(t: Triage | null, mode: TriageMode, threshold: number = DEFAULT_THRESHOLD, opts: { senderIsStaff?: boolean } = {}): TriageRoute {
  if (mode !== "live" || !t) return AS_TODAY;
  // Task 609 — never hidden: a "misdirected" verdict or a WebriQ staff sender stays a normal ticket (no tag, confirmation sent); the verdict
  // is still stored in inbox_triage and the digest lists it under "Kept as tickets".
  if (neverHiddenBecause(t, opts.senderIsStaff === true)) return AS_TODAY;
  if (t.ticket === "TICKET") {
    return { priority: (t.severity ?? "NORMAL").toLowerCase() as TriageRoute["priority"], kind: null, notifyCustomer: true, alert: moodNeedsAlert(t), applied: true };
  }
  if (t.reason && t.confidence >= threshold) {
    return { priority: "normal", kind: REASON_TO_KIND[t.reason], notifyCustomer: false, alert: false, applied: true };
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
};

type TriageRowLike = {
  ticket: string; reason: string | null; severity: string | null; mood: string; mood_current: string | null; confidence: number;
  mode: string; applied: boolean; evidence: unknown; mood_override_at?: string | null;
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
  };
}

export const TRIAGE_SELECT = "inbox_id, ticket, reason, severity, mood, mood_current, confidence, mode, applied, evidence, mood_override_at";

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
