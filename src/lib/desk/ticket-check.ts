// Task 625 — Desk › Tickets daily check: the pure parts (settings row, the seven checks, ordering, who sees which ticket, the once-a-day guard,
// the digest and its rendering). No I/O and no AI calls here; the cron run (src/app/api/cron/ticket-daily-check/run.ts) loads the rows and
// delivers. The check only reads and reports: it never changes a ticket. Run by _docs/task/625-ticket-check.check.ts.
import { manilaDayStart } from "./triage-digest";

const DAY = 86_400_000;
const MANILA_OFFSET = 8 * 3_600_000; // UTC+8, no DST

// ── Settings ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The checks an admin can switch on or off. "Escalated" (status escalated) is always listed and has no switch. */
export const TOGGLE_CHECKS = ["unassigned", "no_severity", "overdue", "no_due", "stale", "on_hold_long"] as const;
export type ToggleCheck = (typeof TOGGLE_CHECKS)[number];
export type CheckKey = ToggleCheck | "escalated";
export const CHECK_ORDER: readonly CheckKey[] = [...TOGGLE_CHECKS, "escalated"];
export const CHECK_LABEL: Record<CheckKey, string> = {
  unassigned: "Unassigned", no_severity: "No severity", overdue: "Overdue", no_due: "No due date", stale: "Stale", on_hold_long: "On hold too long", escalated: "Escalated",
};

export const RECIPIENT_KINDS = ["assignees", "project_pm", "all_pm", "admins"] as const;
export type RecipientKind = (typeof RECIPIENT_KINDS)[number];
export const RECIPIENT_LABEL: Record<RecipientKind, string> = { assignees: "Assignees", project_pm: "Project PMs", all_pm: "All PMs", admins: "Admins" };

export const RUN_DAYS = ["weekdays", "daily"] as const;
export type RunDays = (typeof RUN_DAYS)[number];

export const STALE_DAYS = { min: 1, max: 60, default: 3 } as const;
export const ON_HOLD_DAYS = { min: 1, max: 90, default: 7 } as const;
export const MAX_AI_TICKETS = 30;
export const LIST_CAP = 25;
export const MAX_NAMED = 50;

export type TicketCheckSettings = {
  enabled: boolean;
  runDays: RunDays;
  staleDays: number;
  onHoldDays: number;
  checks: Record<ToggleCheck, boolean>;
  recipientRoles: RecipientKind[];
  recipientProfileIds: string[];
  aiSuggestions: boolean;
  lastRunAt: string | null;
};

export const DEFAULT_SETTINGS: TicketCheckSettings = {
  enabled: false, runDays: "weekdays", staleDays: STALE_DAYS.default, onHoldDays: ON_HOLD_DAYS.default,
  checks: { unassigned: true, no_severity: true, overdue: true, no_due: true, stale: true, on_hold_long: true },
  recipientRoles: ["assignees", "project_pm", "admins"], recipientProfileIds: [], aiSuggestions: true, lastRunAt: null,
};

/** The columns the run and the Settings page read from ticket_check_settings (migration 245). */
export const SETTINGS_COLS = "enabled, run_days, stale_days, on_hold_days, checks, ai_suggestions, recipient_roles, recipient_profile_ids, last_run_at";

type Row = {
  enabled?: unknown; run_days?: unknown; stale_days?: unknown; on_hold_days?: unknown; checks?: unknown; ai_suggestions?: unknown;
  recipient_roles?: unknown; recipient_profile_ids?: unknown; last_run_at?: unknown;
};

const clampInt = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** A row (or none) → settings. Anything missing or invalid falls back to the default; unknown roles are dropped. Never throws. */
export function parseSettingsRow(row: Row | null | undefined): TicketCheckSettings {
  if (!row) return DEFAULT_SETTINGS;
  const rawChecks = row.checks && typeof row.checks === "object" && !Array.isArray(row.checks) ? (row.checks as Record<string, unknown>) : {};
  const checks = { ...DEFAULT_SETTINGS.checks };
  for (const k of TOGGLE_CHECKS) if (typeof rawChecks[k] === "boolean") checks[k] = rawChecks[k] as boolean;
  const roles = Array.isArray(row.recipient_roles) ? (row.recipient_roles.filter((r) => (RECIPIENT_KINDS as readonly unknown[]).includes(r)) as RecipientKind[]) : DEFAULT_SETTINGS.recipientRoles;
  const ids = Array.isArray(row.recipient_profile_ids) ? row.recipient_profile_ids.filter((x): x is string => typeof x === "string") : [];
  return {
    enabled: row.enabled === true,
    runDays: row.run_days === "daily" ? "daily" : "weekdays",
    staleDays: clampInt(row.stale_days, STALE_DAYS.min, STALE_DAYS.max, STALE_DAYS.default),
    onHoldDays: clampInt(row.on_hold_days, ON_HOLD_DAYS.min, ON_HOLD_DAYS.max, ON_HOLD_DAYS.default),
    checks, recipientRoles: [...new Set(roles)], recipientProfileIds: [...new Set(ids)],
    aiSuggestions: row.ai_suggestions !== false,
    lastRunAt: typeof row.last_run_at === "string" ? row.last_run_at : null,
  };
}

export type SettingsPatch = Partial<Pick<TicketCheckSettings, "enabled" | "runDays" | "staleDays" | "onHoldDays" | "aiSuggestions" | "recipientRoles" | "recipientProfileIds">> & { checks?: Partial<Record<ToggleCheck, boolean>> };

/** Validates a PATCH body for the Settings API: only known keys, each checked. Returns the DB columns to write (without updated_by/at). */
export function validatePatch(body: unknown): { ok: true; set: Record<string, unknown> } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Send a JSON object" };
  const b = body as Record<string, unknown>;
  const set: Record<string, unknown> = {};
  if (b.enabled !== undefined) { if (typeof b.enabled !== "boolean") return { ok: false, error: "enabled must be true or false" }; set.enabled = b.enabled; }
  if (b.run_days !== undefined) { if (!(RUN_DAYS as readonly unknown[]).includes(b.run_days)) return { ok: false, error: "run_days must be weekdays or daily" }; set.run_days = b.run_days; }
  if (b.stale_days !== undefined) {
    const n = b.stale_days;
    if (typeof n !== "number" || !Number.isInteger(n) || n < STALE_DAYS.min || n > STALE_DAYS.max) return { ok: false, error: `stale_days must be a whole number from ${STALE_DAYS.min} to ${STALE_DAYS.max}` };
    set.stale_days = n;
  }
  if (b.on_hold_days !== undefined) {
    const n = b.on_hold_days;
    if (typeof n !== "number" || !Number.isInteger(n) || n < ON_HOLD_DAYS.min || n > ON_HOLD_DAYS.max) return { ok: false, error: `on_hold_days must be a whole number from ${ON_HOLD_DAYS.min} to ${ON_HOLD_DAYS.max}` };
    set.on_hold_days = n;
  }
  if (b.ai_suggestions !== undefined) { if (typeof b.ai_suggestions !== "boolean") return { ok: false, error: "ai_suggestions must be true or false" }; set.ai_suggestions = b.ai_suggestions; }
  if (b.checks !== undefined) {
    if (!b.checks || typeof b.checks !== "object" || Array.isArray(b.checks)) return { ok: false, error: "checks must be an object" };
    const c = b.checks as Record<string, unknown>;
    for (const [k, v] of Object.entries(c)) {
      if (!(TOGGLE_CHECKS as readonly string[]).includes(k)) return { ok: false, error: `Unknown check "${k.slice(0, 40)}"` };
      if (typeof v !== "boolean") return { ok: false, error: `checks.${k} must be true or false` };
    }
    set.checks = c; // the route merges it over the stored object
  }
  if (b.recipient_roles !== undefined) {
    const r = b.recipient_roles;
    if (!Array.isArray(r) || !r.every((x) => (RECIPIENT_KINDS as readonly unknown[]).includes(x))) return { ok: false, error: `recipient_roles must be a list of: ${RECIPIENT_KINDS.join(", ")}` };
    set.recipient_roles = [...new Set(r as string[])];
  }
  if (b.recipient_profile_ids !== undefined) {
    const r = b.recipient_profile_ids;
    if (!Array.isArray(r) || r.length > MAX_NAMED || !r.every((x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x))) return { ok: false, error: `recipient_profile_ids must be a list of up to ${MAX_NAMED} profile ids` };
    set.recipient_profile_ids = [...new Set(r as string[])];
  }
  if (!Object.keys(set).length) return { ok: false, error: "Nothing to save" };
  return { ok: true, set };
}

// ── The run guard ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** 0 = Sunday … 6 = Saturday, on the Manila calendar. */
export function manilaWeekday(now: Date): number {
  return new Date(now.getTime() + MANILA_OFFSET).getUTCDay();
}

/** The cron fires every day (`0 21 * * *` UTC = 05:00 Manila, migration 245); "weekdays" skips Saturday and Sunday here, in code. */
export function isRunDay(runDays: RunDays, now: Date): boolean {
  if (runDays === "daily") return true;
  const d = manilaWeekday(now);
  return d >= 1 && d <= 5;
}

/** One run per Manila day: due when nothing was claimed yet today. */
export function runDue(lastRunAt: Date | null, now: Date): boolean {
  return !lastRunAt || lastRunAt.getTime() < manilaDayStart(now).getTime();
}

export type SkipReason = "off" | "not a run day" | "already sent today";
/** Why the run does nothing now, or null when it should go on and claim the day. */
export function skipReason(s: TicketCheckSettings, now: Date): SkipReason | null {
  if (!s.enabled) return "off";
  if (!isRunDay(s.runDays, now)) return "not a run day";
  if (!runDue(s.lastRunAt ? new Date(s.lastRunAt) : null, now)) return "already sent today";
  return null;
}

// ── The checks ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type TicketRow = {
  id: string;
  displayId: string | null;
  title: string;
  projectId: string | null;
  projectName: string | null;
  severity: string | null;
  status: string;
  /** tickets.assignees, or [assignee_id] when the array is empty. A legacy row with only a name or email has none: it counts as unassigned. */
  assignees: string[];
  dueDate: string | null; // yyyy-mm-dd
  dueTime: string | null; // HH:MM[:SS], Manila
  createdAt: string;
  updatedAt: string;
  /** The last move into on_hold (status_events), or null when unknown: the check then uses updatedAt. */
  onHoldSince: string | null;
  /** The ticket's own page (the project route), or null. */
  href: string | null;
  /** For the AI context only (never in the digest): the description, and the Inbox thread it was filed from. */
  description: string | null;
  sourceInboxId: string | null;
  isTest: boolean;
};

/** Allen 2026-12-14: the check covers every ticket that is not closed (Open, On hold, Escalated, In progress, Ready for QA, and any future status),
 *  so the run loads with `status <> 'closed'` rather than a fixed list. "On hold too long" still applies only to on_hold. */
export const isListedStatus = (status: string | null | undefined): boolean => typeof status === "string" && status.trim() !== "" && status.trim().toLowerCase() !== "closed";

const STATUS_WORDS: Record<string, string> = { open: "Open", on_hold: "On hold", escalated: "Escalated", in_progress: "In progress", ready_for_qa: "Ready for QA", closed: "Closed" };
/** A status in words for the digest; an unknown one shows as it is. */
export const statusLabel = (status: string): string => STATUS_WORDS[status.trim().toLowerCase()] ?? status;

const SEVERITY_RANK: Record<string, number> = { "show stopper": 0, critical: 1, major: 2, minor: 3 };
const NO_SEVERITY_RANK = 5;

/** Lowercase, trimmed, "showstopper"/"show-stopper" → "show stopper". null / '' / "None" → null (no severity). */
export function severityKey(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim().toLowerCase().replace(/[-_]+/g, " ").replace(/^show ?stopper$/, "show stopper");
  return !v || v === "none" ? null : v;
}

export function severityRank(raw: string | null | undefined): number {
  const k = severityKey(raw);
  return k === null ? NO_SEVERITY_RANK : SEVERITY_RANK[k] ?? 4; // an unknown label still counts as "has a severity"
}

/** The due moment in Manila: a date alone is due at the END of that day (so "due today" is not overdue until tomorrow). */
export function dueAt(dueDate: string | null, dueTime: string | null): Date | null {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
  const t = dueTime && /^\d{2}:\d{2}(:\d{2})?$/.test(dueTime) ? (dueTime.length === 5 ? `${dueTime}:00` : dueTime) : null;
  const d = new Date(`${dueDate}T${t ?? "23:59:59.999"}+08:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type Flagged = { ticket: TicketRow; checks: CheckKey[]; rank: number };

/** Which checks one ticket hits. Stale is CALENDAR days on updated_at, deliberately different from escalation's business-day Stale
 *  (task 524 counts working days of activity on tasks); this check is a plain "nobody touched it" rule, so weekends count. */
export function checksFor(t: TicketRow, s: Pick<TicketCheckSettings, "checks" | "staleDays" | "onHoldDays">, now: Date): CheckKey[] {
  const out: CheckKey[] = [];
  if (s.checks.unassigned && t.assignees.length === 0) out.push("unassigned");
  if (s.checks.no_severity && severityKey(t.severity) === null) out.push("no_severity");
  const due = dueAt(t.dueDate, t.dueTime);
  if (s.checks.overdue && due && due.getTime() < now.getTime()) out.push("overdue");
  if (s.checks.no_due && t.dueDate === null) out.push("no_due");
  if (s.checks.stale && now.getTime() - Date.parse(t.updatedAt) > s.staleDays * DAY) out.push("stale");
  if (s.checks.on_hold_long && t.status === "on_hold") {
    const since = Date.parse(t.onHoldSince ?? t.updatedAt);
    if (now.getTime() - since > s.onHoldDays * DAY) out.push("on_hold_long");
  }
  if (t.status === "escalated") out.push("escalated"); // always listed
  return out;
}

/** The tickets that hit at least one check: severity first (Show stopper … None), then most checks hit, then oldest. */
export function flagTickets(tickets: readonly TicketRow[], s: Pick<TicketCheckSettings, "checks" | "staleDays" | "onHoldDays">, now: Date): Flagged[] {
  const out: Flagged[] = [];
  for (const ticket of tickets) {
    if (!isListedStatus(ticket.status)) continue; // closed (or no status) is never listed
    const checks = checksFor(ticket, s, now);
    if (checks.length) out.push({ ticket, checks, rank: severityRank(ticket.severity) });
  }
  return out.sort((a, b) => a.rank - b.rank || b.checks.length - a.checks.length || Date.parse(a.ticket.createdAt) - Date.parse(b.ticket.createdAt) || a.ticket.id.localeCompare(b.ticket.id));
}

// ── Who sees which ticket ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type Directory = {
  adminIds: ReadonlySet<string>;
  pmIds: ReadonlySet<string>;
  /** project id → PMs who are members of it (loadDirectory().projectPmIds). */
  projectPmIds: ReadonlyMap<string, readonly string[]>;
};

/** Everyone who may be told about this ticket: assignees (their own tickets), PMs on its project, all PMs, admins, named people. A ticket with no
 *  project reaches Project PMs nobody, but still reaches admins, all PMs and named people. */
export function audienceFor(t: TicketRow, s: Pick<TicketCheckSettings, "recipientRoles" | "recipientProfileIds">, dir: Directory): Set<string> {
  const out = new Set<string>();
  for (const kind of s.recipientRoles) {
    if (kind === "assignees") for (const id of t.assignees) out.add(id);
    else if (kind === "project_pm") { if (t.projectId) for (const id of dir.projectPmIds.get(t.projectId) ?? []) out.add(id); }
    else if (kind === "all_pm") for (const id of dir.pmIds) out.add(id);
    else if (kind === "admins") for (const id of dir.adminIds) out.add(id);
  }
  for (const id of s.recipientProfileIds) out.add(id);
  return out;
}

/** recipient id → their flagged tickets, in the check order. Tickets with isTest are never part of the main map (the run builds them apart). */
export function groupByRecipient(flagged: readonly Flagged[], s: Pick<TicketCheckSettings, "recipientRoles" | "recipientProfileIds">, dir: Directory): Map<string, Flagged[]> {
  const out = new Map<string, Flagged[]>();
  for (const f of flagged) for (const id of audienceFor(f.ticket, s, dir)) out.set(id, [...(out.get(id) ?? []), f]);
  return out;
}

/** Task 625 (F1) — the test-data tickets' recipients. Each ticket's candidates go through `allow(ids, projectId)` (the run passes
 *  filterRecipientsForProject: only Test Users stay on a test project). It fails closed: a throw from `allow` propagates (the run then sends nothing for
 *  test data and restores the marker). A ticket with no project (can't be test data, but guarded) reaches nobody. */
export async function groupTestByRecipient(
  flagged: readonly Flagged[], s: Pick<TicketCheckSettings, "recipientRoles" | "recipientProfileIds">, dir: Directory,
  allow: (ids: string[], projectId: string) => Promise<string[]>,
): Promise<Map<string, Flagged[]>> {
  const out = new Map<string, Flagged[]>();
  for (const f of flagged) {
    if (!f.ticket.projectId) continue;
    const candidates = [...audienceFor(f.ticket, s, dir)];
    if (!candidates.length) continue;
    for (const id of await allow(candidates, f.ticket.projectId)) out.set(id, [...(out.get(id) ?? []), f]);
  }
  return out;
}

/** Task 625 (D1) — defence in depth after filterRecipientsForProject: a test ticket's recipient must be a Test User (profiles.is_test_user) who is still a
 *  known staff profile (`who` has no clients). filterRecipientsForProject only knows projects.is_test, so a test CUSTOMER's unflagged project would
 *  otherwise pass every candidate through. Returns a new map; the input is not changed. */
export function testUsersOnly(by: ReadonlyMap<string, Flagged[]>, who: { get(id: string): { isTest: boolean } | undefined }): Map<string, Flagged[]> {
  return new Map([...by].filter(([id]) => who.get(id)?.isTest === true));
}

// ── AI suggestions (Haiku-class, never written to the ticket) ───────────────────────────────────────────────────────────────────────────
export type Suggestion = { severity: string | null; needed: string | null };

/** The tickets that get an AI line: no severity (suggested severity) or stale / on hold too long (what's needed). Never a test ticket. At most
 *  MAX_AI_TICKETS, in the digest order, so a big backlog can't run up cost. */
export function pickForAi(flagged: readonly Flagged[], max = MAX_AI_TICKETS): Flagged[] {
  return flagged.filter((f) => !f.ticket.isTest && f.checks.some((c) => c === "no_severity" || c === "stale" || c === "on_hold_long")).slice(0, max);
}

export const AI_SEVERITIES = ["Show stopper", "Critical", "Major", "Minor"] as const;
export const NEEDED_MAX = 120;

/** The model's answer → a clean Suggestion: a severity only from the list (and only for a ticket with none), "needed" one line, clamped. */
export function cleanSuggestion(raw: { severity?: unknown; needed?: unknown } | null | undefined, ticket: Pick<TicketRow, "severity">): Suggestion {
  const sev = typeof raw?.severity === "string" ? AI_SEVERITIES.find((s) => s.toLowerCase() === raw.severity!.toString().trim().toLowerCase()) ?? null : null;
  const needed = typeof raw?.needed === "string" ? raw.needed.replace(/\s+/g, " ").trim().slice(0, NEEDED_MAX) : "";
  return { severity: severityKey(ticket.severity) === null ? sev : null, needed: needed || null };
}

// ── The digest ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type DigestLine = {
  id: string; displayId: string | null; title: string; project: string | null; severity: string; status: string; assignees: string[];
  due: string | null; checks: CheckKey[]; href: string | null; suggestion: Suggestion | null;
};
export type Digest = { tickets: number; byCheck: Partial<Record<CheckKey, number>>; lines: DigestLine[]; more: number; isTest: boolean };

export const manilaDate = (iso: string): string => new Date(Date.parse(iso) + MANILA_OFFSET).toISOString().slice(0, 10);

export function buildDigest(list: readonly Flagged[], opts: { names?: ReadonlyMap<string, string>; suggestions?: ReadonlyMap<string, Suggestion>; isTest?: boolean } = {}): Digest {
  const byCheck: Partial<Record<CheckKey, number>> = {};
  for (const f of list) for (const c of f.checks) byCheck[c] = (byCheck[c] ?? 0) + 1;
  const lines = list.slice(0, LIST_CAP).map<DigestLine>((f) => ({
    id: f.ticket.id, displayId: f.ticket.displayId, title: f.ticket.title, project: f.ticket.projectName,
    severity: severityKey(f.ticket.severity) === null ? "No severity" : (f.ticket.severity ?? "").trim(), status: f.ticket.status,
    assignees: f.ticket.assignees.map((id) => opts.names?.get(id) ?? "Someone"),
    due: f.ticket.dueDate, checks: f.checks, href: f.ticket.href, suggestion: opts.suggestions?.get(f.ticket.id) ?? null,
  }));
  return { tickets: list.length, byCheck, lines, more: Math.max(0, list.length - LIST_CAP), isTest: opts.isTest === true };
}

export const digestHasContent = (d: Digest) => d.tickets > 0;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const summaryOf = (d: Digest) => CHECK_ORDER.filter((c) => d.byCheck[c]).map((c) => `${d.byCheck[c]} ${CHECK_LABEL[c].toLowerCase()}`).join(", ");

/** The in-app notice (type ticket_daily_check). `canOpenList` = may open Desk › Tickets (admins and PMs); others link to their first ticket. */
export function digestNotification(d: Digest, canOpenList: boolean, title = "Tickets daily check"): { title: string; body: string; url: string } {
  const first = d.lines.find((l) => l.href)?.href ?? null;
  return {
    title,
    body: `${plural(d.tickets, "ticket needs", "tickets need")} a look: ${summaryOf(d)}.`,
    url: canOpenList ? "/desk/tickets" : first ?? "/desk/tickets",
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The email: subject, text and html. Each line links to its own ticket page (a developer can't open the list). */
export function renderDigestEmail(d: Digest, appUrl: string, canOpenList: boolean): { subject: string; text: string; html: string } {
  const abs = (h: string | null) => (h ? `${appUrl}${h}` : canOpenList ? `${appUrl}/desk/tickets` : appUrl);
  const subject = `Tickets daily check: ${plural(d.tickets, "ticket", "tickets")}${d.isTest ? " (test data)" : ""}`;
  const head = `${plural(d.tickets, "ticket needs", "tickets need")} a look: ${summaryOf(d)}.`;
  const lineText = (l: DigestLine) => {
    const bits = [l.displayId ?? "", l.title, l.project ? `(${l.project})` : "", `${l.severity}, ${statusLabel(l.status)}`,
      l.assignees.length ? `assigned to ${l.assignees.join(", ")}` : "unassigned", l.due ? `due ${l.due}` : "no due date"].filter(Boolean);
    const extra = [`  Checks: ${l.checks.map((c) => CHECK_LABEL[c]).join(", ")}`];
    if (l.suggestion?.severity) extra.push(`  AI suggests: ${l.suggestion.severity}`);
    if (l.suggestion?.needed) extra.push(`  Needed: ${l.suggestion.needed}`);
    return `- ${bits.join(" · ")}\n${extra.join("\n")}\n  ${abs(l.href)}`;
  };
  const more = d.more ? `\nand ${d.more} more${canOpenList ? ` in Desk › Tickets: ${appUrl}/desk/tickets` : ""}.` : "";
  const text = `${head}\n\n${d.lines.map(lineText).join("\n\n")}${more}\n`;
  const lineHtml = (l: DigestLine) => `<li style="margin:0 0 12px"><a href="${esc(abs(l.href))}" style="color:#0B3FBF;font-weight:600">${esc(l.displayId ?? "Ticket")}</a> ${esc(l.title)}${l.project ? ` <span style="color:#5F6A88">(${esc(l.project)})</span>` : ""}<br>`
    + `<span style="color:#5F6A88">${esc(l.severity)} · ${esc(statusLabel(l.status))} · ${l.assignees.length ? `assigned to ${esc(l.assignees.join(", "))}` : "unassigned"} · ${l.due ? `due ${esc(l.due)}` : "no due date"}</span><br>`
    + `<span>${l.checks.map((c) => esc(CHECK_LABEL[c])).join(" · ")}</span>`
    + `${l.suggestion?.severity ? `<br><em>AI suggests: ${esc(l.suggestion.severity)}</em>` : ""}${l.suggestion?.needed ? `<br><em>Needed: ${esc(l.suggestion.needed)}</em>` : ""}</li>`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0B1533"><p>${esc(head)}</p><ul style="padding-left:18px">${d.lines.map(lineHtml).join("")}</ul>`
    + `${d.more ? `<p>and ${d.more} more${canOpenList ? ` in <a href="${esc(appUrl)}/desk/tickets">Desk › Tickets</a>` : ""}.</p>` : ""}</div>`;
  return { subject, text, html };
}
