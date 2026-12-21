// Task 603 — AI triage daily review digest: the pure parts (period, grouping, the "Review first" rules, rendering). No AI calls, no writes.
// The cron route (src/app/api/cron/desk-triage-digest) loads 596's inbox_triage rows plus their inbox fields and hands them here.
import { MOOD_LABEL, REASON_LABEL, REASON_TO_KIND, isStaffDomain, neverHiddenBecause, type Mood, type Severity, type TriageReason } from "./triage";
import { KIND_LABEL, type TicketKind } from "./ticket-kind";

const DAY = 86_400_000;
const MANILA_OFFSET = 8 * 3_600_000; // UTC+8, no DST
export const MAX_PERIOD_DAYS = 3;
/** Slack on the cap so a Monday run that fires a little later than Friday's still covers everything since Friday's digest. */
const CAP_MARGIN_MS = 3_600_000;
export const LIST_CAP = 25;

/** 00:00 Asia/Manila of the day `now` falls on, as a UTC Date. */
export function manilaDayStart(now: Date): Date {
  return new Date(Math.floor((now.getTime() + MANILA_OFFSET) / DAY) * DAY - MANILA_OFFSET);
}

/** One digest per Manila day: claim only when there was none yet today. */
export function digestDue(lastDigestAt: Date | null, now: Date): boolean {
  return !lastDigestAt || lastDigestAt.getTime() < manilaDayStart(now).getTime();
}

/** The digest covers "since the last digest", never more than MAX_PERIOD_DAYS (+1 h slack; a Monday digest covers the weekend). */
export function digestPeriodStart(lastDigestAt: Date | null, now: Date): Date {
  const cap = now.getTime() - MAX_PERIOD_DAYS * DAY - CAP_MARGIN_MS;
  return new Date(Math.max(lastDigestAt?.getTime() ?? cap, cap));
}

/** One triaged ticket with its current inbox state. */
export type DigestItem = {
  inboxId: string;
  ticketNumber: number | null;
  subject: string;
  senderDomain: string;
  /** inbox.channel (task 606): 'api' (Desk poll) and 'stackshift' (direct) show as StackShift; email and the rest show nothing extra. */
  channel?: string | null;
  isTest: boolean;
  ticket: "TICKET" | "NON_TICKET";
  reason: TriageReason | null;
  severity: Severity | null;
  mood: Mood;
  moodCurrent: Mood | null;
  confidence: number;
  mode: "dry_run" | "live";
  applied: boolean;
  classifiedAt: string;
  alertedAt: string | null;
  moodOverrideAt: string | null;
  /** 594 tag now on the ticket (null = a Request). */
  kind: TicketKind | null;
  kindSource: "manual" | "ai" | null;
  kindAt: string | null;
  /** Task 618 — the AI said a developer can't start without more from the client (null/absent: not flagged, or migration 244 not applied). */
  needsInfo?: { missing: string[] } | null;
  /** Task 649 — the ticket's customer and the staff who wrote in its thread, for the ticket-scoped digest recipients (src/lib/desk/digest-recipients.ts digestLists). Absent = none known. */
  customerId?: string | null;
  assignees?: readonly string[];
};

export type ReviewLine = { inboxId: string; ticketNumber: number | null; subject: string; senderDomain: string; note: string; confidence: number; via?: string };

/** Task 606 — where a review-first ticket came from, when it is not email. */
export const channelLabel = (channel: string | null | undefined): string | undefined =>
  channel === "api" || channel === "stackshift" ? "StackShift" : undefined;

export type Digest = {
  start: string;
  end: string;
  threshold: number;
  triaged: number;
  tickets: number;
  nonTickets: number;
  byMode: { dry_run: number; live: number };
  byReason: Partial<Record<TriageReason, number>>;
  bySeverity: Partial<Record<Severity, number>>;
  /** Non-NEUTRAL moods only (the AI's answer). */
  byMood: Partial<Record<Mood, number>>;
  hidden: ReviewLine[];
  /** Task 609 — confident non-tickets that live mode never hides (misdirected, or a staff sender): they stay normal tickets. */
  kept: ReviewLine[];
  corrected: ReviewLine[];
  unsure: ReviewLine[];
  moodAlerts: ReviewLine[];
  /** Task 618 — tickets classified in the period that need more information from the client (display only, dry run and live alike). */
  needsInfo: ReviewLine[];
  /** Totals before LIST_CAP. */
  counts: { hidden: number; kept: number; corrected: number; unsure: number; moodAlerts: number; needsInfo: number };
};

const inPeriod = (iso: string | null, start: number, end: number) => {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return t >= start && t <= end;
};

const line = (i: DigestItem, note: string): ReviewLine => {
  const via = channelLabel(i.channel);
  return { inboxId: i.inboxId, ticketNumber: i.ticketNumber, subject: i.subject, senderDomain: i.senderDomain, note, confidence: i.confidence, ...(via ? { via } : {}) };
};
const where = (l: ReviewLine) => `${l.senderDomain || "unknown"}${l.via ? ` · ${l.via}` : ""}`;
const bump = <K extends string>(rec: Partial<Record<K, number>>, k: K) => { rec[k] = (rec[k] ?? 0) + 1; };

/** What staff changed against the AI's answer in this period, or null. Feeds the go-live gate. */
export function correctionOf(i: DigestItem, start: number, end: number): string | null {
  const notes: string[] = [];
  if (inPeriod(i.moodOverrideAt, start, end) && i.moodCurrent && i.moodCurrent !== i.mood) notes.push(`mood ${MOOD_LABEL[i.mood]} → ${MOOD_LABEL[i.moodCurrent]}`);
  if (i.kindSource === "manual" && i.kind && inPeriod(i.kindAt, start, end)) {
    if (i.ticket === "TICKET") notes.push(`AI said ticket; staff tagged ${KIND_LABEL[i.kind]}`);
    else if (i.reason && REASON_TO_KIND[i.reason] !== i.kind) notes.push(`tag changed to ${KIND_LABEL[i.kind]} (AI: ${REASON_LABEL[i.reason]})`);
  }
  // A live AI tag that is gone again: staff chose "This is a ticket". Only detectable for rows classified in this period (inbox has no
  // reliable change timestamp for a cleared tag).
  if (i.mode === "live" && i.applied && i.ticket === "NON_TICKET" && i.kind === null && inPeriod(i.classifiedAt, start, end)) notes.push("AI tag cleared: staff said it is a ticket");
  return notes.length ? notes.join("; ") : null;
}

const byConfidence = (a: ReviewLine, b: ReviewLine) => a.confidence - b.confidence || (a.ticketNumber ?? 0) - (b.ticketNumber ?? 0);

/**
 * Groups the items into the digest. `items` may include rows classified before the period (they matter only for corrections and mood
 * alerts made in the period); counts and the hidden/unsure lists use rows classified in the period.
 */
export function buildDigest(items: readonly DigestItem[], opts: { start: Date; end: Date; threshold: number }): Digest {
  const start = opts.start.getTime();
  const end = opts.end.getTime();
  const d: Digest = {
    start: opts.start.toISOString(), end: opts.end.toISOString(), threshold: opts.threshold,
    triaged: 0, tickets: 0, nonTickets: 0, byMode: { dry_run: 0, live: 0 }, byReason: {}, bySeverity: {}, byMood: {},
    hidden: [], kept: [], corrected: [], unsure: [], moodAlerts: [], needsInfo: [],
    counts: { hidden: 0, kept: 0, corrected: 0, unsure: 0, moodAlerts: 0, needsInfo: 0 },
  };
  const seen = new Set<string>();
  for (const i of items) {
    if (seen.has(i.inboxId)) continue;
    seen.add(i.inboxId);
    if (inPeriod(i.classifiedAt, start, end)) {
      d.triaged++;
      d.byMode[i.mode]++;
      if (i.mood !== "NEUTRAL") bump(d.byMood, i.mood);
      if (i.ticket === "TICKET") {
        d.tickets++;
        if (i.severity) bump(d.bySeverity, i.severity);
        if (i.needsInfo) d.needsInfo.push(line(i, i.needsInfo.missing.length ? `missing: ${i.needsInfo.missing.join(", ")}` : "not enough to start"));
      } else {
        d.nonTickets++;
        if (i.reason) bump(d.byReason, i.reason);
      }
      const keptBecause = neverHiddenBecause(i, isStaffDomain(i.senderDomain));
      if (i.ticket === "NON_TICKET" && i.confidence >= opts.threshold && keptBecause) {
        const said = `AI said ${i.reason ? REASON_LABEL[i.reason] : "not a ticket"}`;
        d.kept.push(line(i, `${i.mode === "live" ? "kept as a ticket" : "would be kept as a ticket"}: ${said}${keptBecause === "staff" ? ", staff sender" : ""}`));
      } else if (i.ticket === "NON_TICKET" && i.confidence >= opts.threshold) {
        d.hidden.push(line(i, `${i.mode === "live" ? "hidden" : "would have hidden"} as ${i.reason ? REASON_LABEL[i.reason] : "non-ticket"}`));
      } else if (i.confidence < opts.threshold) {
        d.unsure.push(line(i, `AI unsure: ${i.ticket === "TICKET" ? "ticket" : `not a ticket (${i.reason ? REASON_LABEL[i.reason] : "?"})`}`));
      }
    }
    const fix = correctionOf(i, start, end);
    if (fix) d.corrected.push(line(i, fix));
    if (inPeriod(i.alertedAt, start, end)) d.moodAlerts.push(line(i, `${MOOD_LABEL[i.moodCurrent ?? i.mood]}${i.severity ? ` · ${i.severity.charAt(0)}${i.severity.slice(1).toLowerCase()}` : ""}`));
  }
  d.hidden.sort(byConfidence);
  d.kept.sort(byConfidence);
  d.unsure.sort(byConfidence);
  d.corrected.sort((a, b) => (a.ticketNumber ?? 0) - (b.ticketNumber ?? 0));
  d.moodAlerts.sort((a, b) => (a.ticketNumber ?? 0) - (b.ticketNumber ?? 0));
  d.needsInfo.sort((a, b) => (a.ticketNumber ?? 0) - (b.ticketNumber ?? 0));
  d.counts = {
    hidden: d.hidden.length, kept: d.kept.length, corrected: d.corrected.length, unsure: d.unsure.length, moodAlerts: d.moodAlerts.length,
    needsInfo: d.needsInfo.length,
  };
  d.hidden = d.hidden.slice(0, LIST_CAP);
  d.kept = d.kept.slice(0, LIST_CAP);
  d.unsure = d.unsure.slice(0, LIST_CAP);
  d.corrected = d.corrected.slice(0, LIST_CAP);
  d.moodAlerts = d.moodAlerts.slice(0, LIST_CAP);
  d.needsInfo = d.needsInfo.slice(0, LIST_CAP);
  return d;
}

/** Brief: nothing is sent when nothing was triaged in the period. */
export function digestHasContent(d: Digest): boolean {
  return d.triaged > 0;
}

export const AI_VERDICTS_PATH = "/desk/inbox?status=ai_review";
const reviewTotal = (d: Digest) => d.counts.hidden + d.counts.kept + d.counts.corrected + d.counts.unsure;

export function digestNotification(d: Digest, label = "AI triage digest"): { title: string; body: string; url: string } {
  const review = reviewTotal(d);
  return {
    title: `${label}: ${d.triaged} new thread${d.triaged === 1 ? "" : "s"}${review ? `, ${review} to review` : ""}`,
    body: `${d.tickets} ticket${d.tickets === 1 ? "" : "s"}, ${d.nonTickets} not a ticket${d.counts.moodAlerts ? `, ${d.counts.moodAlerts} mood alert${d.counts.moodAlerts === 1 ? "" : "s"}` : ""}${d.counts.needsInfo ? `, ${d.counts.needsInfo} need${d.counts.needsInfo === 1 ? "s" : ""} more info` : ""}.`,
    url: AI_VERDICTS_PATH,
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tkt = (l: ReviewLine) => (l.ticketNumber != null ? `TKT-${l.ticketNumber}` : "ticket");
const fmtCounts = (rec: Partial<Record<string, number>>, labels: Record<string, string>) =>
  Object.entries(rec).filter(([, n]) => (n ?? 0) > 0).map(([k, n]) => `${labels[k] ?? k} ${n}`).join(", ") || "none";
const SEVERITY_LABEL: Record<Severity, string> = { CRITICAL: "Critical", HIGH: "High", NORMAL: "Normal", LOW: "Low" };
const fmtDay = (iso: string) => new Date(new Date(iso).getTime() + MANILA_OFFSET).toISOString().slice(0, 16).replace("T", " ");

export function renderDigestEmail(d: Digest, appUrl: string): { subject: string; text: string; html: string } {
  const link = (id: string) => `${appUrl}/desk/inbox/${id}`;
  const sections: { title: string; lines: ReviewLine[]; total: number }[] = [
    { title: d.byMode.live > 0 ? "Hidden as not a ticket" : "Would have been hidden as not a ticket", lines: d.hidden, total: d.counts.hidden },
    { title: d.byMode.live > 0 ? "Kept as tickets (AI said not a ticket)" : "Would be kept as tickets (AI said not a ticket)", lines: d.kept, total: d.counts.kept },
    { title: "Corrected by staff", lines: d.corrected, total: d.counts.corrected },
    { title: `AI unsure (under ${d.threshold}%)`, lines: d.unsure, total: d.counts.unsure },
    { title: "Mood alerts sent", lines: d.moodAlerts, total: d.counts.moodAlerts },
    { title: "Needs more info", lines: d.needsInfo, total: d.counts.needsInfo },
  ];
  const n = digestNotification(d);
  const subject = `[Hub] ${n.title}`;
  const summary = [
    `Period: ${fmtDay(d.start)} to ${fmtDay(d.end)} (Manila)`,
    `Triaged: ${d.triaged} (dry run ${d.byMode.dry_run}, live ${d.byMode.live}) · tickets ${d.tickets} · not a ticket ${d.nonTickets}`,
    `Reasons: ${fmtCounts(d.byReason, REASON_LABEL)}`,
    `Severity: ${fmtCounts(d.bySeverity, SEVERITY_LABEL)}`,
    `Mood (not neutral): ${fmtCounts(d.byMood, MOOD_LABEL)}`,
  ];
  const text = [
    "AI triage daily review",
    "",
    ...summary,
    ...sections.flatMap((s) => (s.total === 0 ? [] : ["", `${s.title} (${s.total}):`, ...s.lines.map((l) => `- ${tkt(l)} ${l.subject} [${where(l)}] — ${l.note}, ${l.confidence}% ${link(l.inboxId)}`), ...(s.total > s.lines.length ? [`  …and ${s.total - s.lines.length} more`] : [])])),
    "",
    `Review all AI verdicts: ${appUrl}${AI_VERDICTS_PATH}`,
    "",
    "WebriQ Central Hub",
  ].join("\n");
  const row = (l: ReviewLine) =>
    `<tr><td style="padding:6px 0;border-bottom:1px solid #E2E7F2;font-size:13px;color:#3A4565;"><a href="${esc(link(l.inboxId))}" style="color:#0B1533;">${esc(tkt(l))} ${esc(l.subject)}</a> <span style="color:#5F6A88;">[${esc(where(l))}]</span><br>${esc(l.note)} · ${l.confidence}%</td></tr>`;
  const html = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FB;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;"><tr><td align="center">`,
    `<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#FFFFFF;border-radius:14px;border:1px solid #E2E7F2;padding:28px 32px;">`,
    `<tr><td><p style="margin:0 0 12px;font-size:15px;color:#0B1533;font-weight:bold;">AI triage daily review</p></td></tr>`,
    ...summary.map((s) => `<tr><td><p style="margin:0 0 4px;font-size:13px;color:#3A4565;">${esc(s)}</p></td></tr>`),
    ...sections.flatMap((s) => (s.total === 0 ? [] : [
      `<tr><td><p style="margin:16px 0 4px;font-size:14px;color:#0B1533;font-weight:bold;">${esc(s.title)} (${s.total})</p></td></tr>`,
      ...s.lines.map(row),
      ...(s.total > s.lines.length ? [`<tr><td><p style="margin:4px 0 0;font-size:12px;color:#5F6A88;">…and ${s.total - s.lines.length} more</p></td></tr>`] : []),
    ])),
    `<tr><td><p style="margin:20px 0 0;font-size:13px;"><a href="${esc(appUrl + AI_VERDICTS_PATH)}" style="color:#007BFF;">Review all AI verdicts</a></p></td></tr>`,
    `<tr><td><p style="margin:16px 0 0;font-size:12px;color:#5F6A88;">WebriQ Central Hub</p></td></tr>`,
    `</table></td></tr></table>`,
  ].join("");
  return { subject, text, html };
}
