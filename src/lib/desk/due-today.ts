// Task 641 — Desk › the morning "due today" reminder: the pure parts (settings row, the once-a-day guard, the three groups, who gets it, the bell text and
// the email). No I/O here; the cron run (src/app/api/cron/desk-due-today/run.ts) loads the tickets and delivers. It only reports: it never changes a ticket.
// Dates and deadlines come from the SAME per-ticket helper as the ticket page's Deadlines card (src/lib/scorecard/ticket-sla.ts), so a line always agrees
// with its card. Run by _docs/task/641-due-today.check.ts.
import { runDue } from "./ticket-check";
import { legOf, type Leg } from "@/lib/scorecard/ticket-sla-card";
import type { TicketFacts } from "@/lib/scorecard/ticket-sla";
import { SLA_SEVERITY_LABEL, SLA_SEVERITY_ORDER } from "@/lib/scorecard/sla-versions";
import { isAcceptedRole, isTicketScoped, normalizeRoles, resolveDeskRecipients, DESK_RECIPIENT_ROLES, type DeskDirectory, type DeskRecipientRole } from "./recipients";
import type { TicketPmFallback } from "@/lib/escalation/plan";

// ── Settings ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The two roles the Desk triage DIGEST still offers (task 646; it moves to the six roles in task 649 PR3). The reminder itself uses DeskRecipientRole. */
export const RECIPIENT_KINDS = ["admins", "all_pm"] as const;
export type RecipientKind = (typeof RECIPIENT_KINDS)[number];
export const RECIPIENT_LABEL: Record<RecipientKind, string> = { admins: "All admins", all_pm: "All PMs" };
export const MAX_NAMED = 50;
export const RUN_TIME_TEXT = "06:00 Manila, every day";

/** Task 649: the reminder takes the same six roles as every Desk section (src/lib/desk/recipients.ts). */
export type DueTodaySettings = { enabled: boolean; recipientRoles: DeskRecipientRole[]; recipientProfileIds: string[]; lastRunAt: string | null };
export const DEFAULT_SETTINGS: DueTodaySettings = { enabled: false, recipientRoles: [], recipientProfileIds: [], lastRunAt: null };
export const SETTINGS_COLS = "enabled, recipient_roles, recipient_profile_ids, last_run_at";

type Row = { enabled?: unknown; recipient_roles?: unknown; recipient_profile_ids?: unknown; last_run_at?: unknown };

/** A row (or none) → settings. Anything missing or invalid falls back to the default; unknown roles are dropped. Never throws. */
export function parseSettingsRow(row: Row | null | undefined): DueTodaySettings {
  if (!row) return DEFAULT_SETTINGS;
  const roles = Array.isArray(row.recipient_roles) ? normalizeRoles(row.recipient_roles) : [];
  const ids = Array.isArray(row.recipient_profile_ids) ? row.recipient_profile_ids.filter((x): x is string => typeof x === "string") : [];
  return { enabled: row.enabled === true, recipientRoles: [...new Set(roles)], recipientProfileIds: [...new Set(ids)], lastRunAt: typeof row.last_run_at === "string" ? row.last_run_at : null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates a PATCH body for the Settings API: only known keys, each checked. Returns the DB columns to write (without updated_by/at). */
export function validatePatch(body: unknown): { ok: true; set: Record<string, unknown> } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Send a JSON object" };
  const b = body as Record<string, unknown>;
  const set: Record<string, unknown> = {};
  for (const k of Object.keys(b)) if (!["enabled", "recipient_roles", "recipient_profile_ids"].includes(k)) return { ok: false, error: `Unknown setting "${k.slice(0, 40)}"` };
  if (b.enabled !== undefined) { if (typeof b.enabled !== "boolean") return { ok: false, error: "enabled must be true or false" }; set.enabled = b.enabled; }
  if (b.recipient_roles !== undefined) {
    if (!Array.isArray(b.recipient_roles) || b.recipient_roles.some((r) => !isAcceptedRole(r))) return { ok: false, error: `recipient_roles may only hold: ${DESK_RECIPIENT_ROLES.join(", ")}` };
    set.recipient_roles = normalizeRoles(b.recipient_roles);
  }
  if (b.recipient_profile_ids !== undefined) {
    const ids = b.recipient_profile_ids;
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string" || !UUID.test(x))) return { ok: false, error: "recipient_profile_ids must be a list of user ids" };
    if (new Set(ids).size > MAX_NAMED) return { ok: false, error: `Name at most ${MAX_NAMED} people` };
    set.recipient_profile_ids = [...new Set(ids as string[])];
  }
  if (!Object.keys(set).length) return { ok: false, error: "Nothing to save" };
  return { ok: true, set };
}

export type SkipReason = "off" | "already sent today";
/** Why the run does nothing now, or null when it should go on and claim the day (one run per Manila day; every day of the week). */
export function skipReason(s: DueTodaySettings, now: Date): SkipReason | null {
  if (!s.enabled) return "off";
  if (!runDue(s.lastRunAt ? new Date(s.lastRunAt) : null, now)) return "already sent today";
  return null;
}

// ── The three groups ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type DueItem = {
  facts: TicketFacts; customerName: string | null;
  /** Task 649: the ticket's customer (customers.customer_id) and its thread's staff authors, for the ticket-scoped roles. Absent = none known. */
  customerId?: string | null; assignees?: readonly string[];
};
export type DueLine = {
  id: string; displayId: string; subject: string; customer: string | null; severity: string;
  /** Manila date (YYYY-MM-DD) of the leg that put the ticket in its group. */
  dueDate: string;
  /** In words: "First reply due today", "Close overdue by 2 days"; the other open leg follows ("Close due Dec 20"). */
  detail: string;
  href: string;
};
export type GroupKey = "overdue" | "reply_today" | "close_today";
export const GROUP_ORDER: readonly GroupKey[] = ["reply_today", "close_today", "overdue"];
export const GROUP_LABEL: Record<GroupKey, string> = { reply_today: "Reply due today", close_today: "Close due today", overdue: "Overdue" };
export const LIST_CAP = 25;
export type Groups = Record<GroupKey, DueLine[]> & { more: Record<GroupKey, number>; total: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-18" → "Dec 18, 2026" (fixed words, no locale). */
export const dateWords = (ymd: string): string => `${MONTHS[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8, 10))}, ${ymd.slice(0, 4)}`;
export const manilaYmd = (iso: string): string => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 10);

const legWords = (name: string, leg: Leg): string => (leg.state === "overdue" ? `${name} overdue by ${leg.days} day${leg.days === 1 ? "" : "s"}` : leg.state === "due_today" ? `${name} due today` : `${name} due ${dateWords(leg.dueDate)}`);

/**
 * The still-open tickets split into Reply due today, Close due today and Overdue (reply or close past due, still open). A ticket is listed once: Overdue first,
 * then Reply, then Close. Both legs use legOf (the card's rule: Manila dates, the end of the due day is on time). Sorted by severity, then due date, then number.
 * `items` must already be the counted, open tickets (the loader applies the SLA page's exclusions).
 */
export function groupDue(items: readonly DueItem[], nowIso: string): Groups {
  const raw: Record<GroupKey, (DueLine & { rank: number })[]> = { overdue: [], reply_today: [], close_today: [] };
  for (const { facts: t, customerName } of items) {
    const reply = t.first_response_at ? null : legOf(t.responseDeadline, false, false, nowIso);
    const close = legOf(t.resolutionDeadline, false, false, nowIso);
    const overdueLegs = [reply?.state === "overdue" ? { name: "First reply", leg: reply } : null, close.state === "overdue" ? { name: "Close", leg: close } : null].filter((x): x is { name: string; leg: Leg } => !!x);
    const base = { id: t.id, displayId: t.ticket_id, subject: t.subject, customer: customerName, severity: SLA_SEVERITY_LABEL[t.severity], href: `/desk/inbox/${t.id}`, rank: SLA_SEVERITY_ORDER.indexOf(t.severity) };
    const otherOpen = (skip: "First reply" | "Close") => [reply && skip !== "First reply" ? legWords("First reply", reply) : null, skip !== "Close" ? legWords("Close", close) : null].filter(Boolean) as string[];
    if (overdueLegs.length) {
      const first = overdueLegs[0];
      raw.overdue.push({ ...base, dueDate: first.leg.dueDate, detail: [overdueLegs.map((o) => legWords(o.name, o.leg)).join("; "), ...otherOpen(first.name as "First reply" | "Close").filter((x) => !overdueLegs.some((o) => x.startsWith(o.name)))].join(". ") });
    } else if (reply?.state === "due_today") {
      raw.reply_today.push({ ...base, dueDate: reply.dueDate, detail: [legWords("First reply", reply), ...otherOpen("First reply")].join(". ") });
    } else if (close.state === "due_today") {
      raw.close_today.push({ ...base, dueDate: close.dueDate, detail: [legWords("Close", close), ...(reply ? [legWords("First reply", reply)] : [])].join(". ") });
    }
  }
  const sorted = (xs: (DueLine & { rank: number })[]) => [...xs].sort((a, b) => a.rank - b.rank || a.dueDate.localeCompare(b.dueDate) || a.displayId.localeCompare(b.displayId, undefined, { numeric: true }) || a.id.localeCompare(b.id));
  const out = { overdue: [] as DueLine[], reply_today: [] as DueLine[], close_today: [] as DueLine[], more: { overdue: 0, reply_today: 0, close_today: 0 }, total: 0 };
  for (const k of GROUP_ORDER) {
    const all = sorted(raw[k]).map(({ rank: _rank, ...l }) => l);
    out[k] = all.slice(0, LIST_CAP);
    out.more[k] = Math.max(0, all.length - LIST_CAP);
    out.total += all.length;
  }
  return out;
}

export const hasContent = (g: Groups): boolean => g.total > 0;

// ── Who gets it ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type StaffRow = { id: string; role: string | null };
/**
 * The chosen people: all admins / all PMs when picked, plus the named profiles. Clients and anyone with no role are never included; inactive staff are dropped;
 * and so is a role that may not open Desk › Inbox (`canView`), because the list names tickets and customers. `staff` is every profile that could match.
 */
export function pickRecipients(s: Pick<DueTodaySettings, "recipientRoles" | "recipientProfileIds">, staff: readonly StaffRow[], inactive: ReadonlySet<string>, canView: (role: string) => boolean): { ids: string[]; skippedNoAccess: number } {
  const named = new Set(s.recipientProfileIds);
  const chosen = staff.filter((p) => {
    if (!p.role || p.role === "client") return false;
    if (named.has(p.id)) return true;
    if (s.recipientRoles.includes("admins") && (p.role === "admin" || p.role === "super_admin")) return true;
    return s.recipientRoles.includes("all_pm") && p.role === "pm";
  });
  const active = chosen.filter((p) => !inactive.has(p.id));
  const ok = active.filter((p) => canView(p.role!));
  return { ids: [...new Set(ok.map((p) => p.id))], skippedNoAccess: active.length - ok.length };
}

/** Task 649: Assignees, Assigned PMs and Project owner PM get only the tickets that are theirs; the other roles and named people get every ticket. */
export type ReminderAudience = Pick<DueTodaySettings, "recipientRoles" | "recipientProfileIds">;

/**
 * recipient id → their list of items (in the input order), before any inactive / client / access filtering. Someone reached by a whole-group role or by name gets
 * every item; otherwise each person gets the items that resolve to them through a ticket-scoped role (assignees = the thread's staff, assigned PM = the customer's PMs else
 * `fallback`, project owner PM = owners of the customer's projects). A ticket with no customer never uses the PM fallback. Pure.
 */
export function recipientLists(items: readonly DueItem[], s: ReminderAudience, dir: DeskDirectory, fallback: TicketPmFallback): Map<string, DueItem[]> {
  const roles = normalizeRoles(s.recipientRoles);
  const scoped = roles.filter(isTicketScoped);
  const group = roles.filter((r) => !isTicketScoped(r));
  const everyone = new Set(resolveDeskRecipients(group, s.recipientProfileIds, { projectId: null, assignees: [] }, dir, fallback));
  const out = new Map<string, DueItem[]>();
  for (const id of everyone) out.set(id, [...items]);
  if (!scoped.length) return out;
  const own = new Map<string, DueItem[]>();
  for (const it of items) {
    const ctx = { projectId: null, assignees: it.assignees ?? [], customerId: it.customerId ?? null };
    for (const id of resolveDeskRecipients(scoped, [], ctx, dir, fallback)) if (!everyone.has(id)) own.set(id, [...(own.get(id) ?? []), it]);
  }
  for (const [id, list] of own) out.set(id, list);
  return out;
}

/**
 * Task 649: the final filter over already-resolved ids (the reminder's, from recipientLists): clients and people with no role are never included; inactive staff are dropped;
 * and so is a role that may not open Desk › Inbox (`canView`), because the list names tickets and customers. `staff` holds a row for each id that exists as a profile.
 * Same rules as pickRecipients (which the digest still uses until PR3), applied to ids instead of roles.
 */
export function filterDeskRecipients(ids: Iterable<string>, staff: readonly StaffRow[], inactive: ReadonlySet<string>, canView: (role: string) => boolean): { ids: string[]; skippedNoAccess: number } {
  const wanted = new Set(ids);
  const chosen = staff.filter((p) => wanted.has(p.id) && p.role && p.role !== "client");
  const active = chosen.filter((p) => !inactive.has(p.id));
  const ok = active.filter((p) => canView(p.role!));
  return { ids: [...new Set(ok.map((p) => p.id))], skippedNoAccess: active.length - ok.length };
}

// ── The bell and the email ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const counts = (g: Groups): Record<GroupKey, number> => ({ reply_today: g.reply_today.length + g.more.reply_today, close_today: g.close_today.length + g.more.close_today, overdue: g.overdue.length + g.more.overdue });
const summaryOf = (g: Groups): string => { const c = counts(g); return GROUP_ORDER.filter((k) => c[k]).map((k) => `${c[k]} ${GROUP_LABEL[k].toLowerCase()}`).join(", "); };

/** The in-app notice (type desk_due_today). Links to the first ticket; nothing else is needed on a phone. */
export function reminderNotification(g: Groups): { title: string; body: string; url: string } {
  const first = GROUP_ORDER.map((k) => g[k][0]).find(Boolean);
  const c = counts(g);
  const allOverdue = c.overdue > 0 && c.reply_today === 0 && c.close_today === 0;
  const body = `${GROUP_ORDER.filter((k) => c[k]).map((k) => `${GROUP_LABEL[k]}: ${c[k]}`).join(" · ")} (Manila time)`;
  return { title: allOverdue ? "Desk tickets overdue" : "Desk tickets due today", body, url: first ? first.href : "/desk/inbox" };
}

const FOOTER = "Due means by the end of the day, Manila time. You get this because you're picked in Settings › Desk reminder.";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The email (subject, text, html). `todayYmd` is the Manila date it is sent for. Phone-first: one column, 16px text, no tables. */
export function renderReminderEmail(g: Groups, appUrl: string, todayYmd: string): { subject: string; text: string; html: string } {
  const abs = (h: string) => `${appUrl}${h}`;
  const subject = `Desk reminder: ${plural(g.total, "ticket", "tickets")} due today or overdue (${dateWords(todayYmd)})`;
  const head = `${plural(g.total, "ticket needs", "tickets need")} a look: ${summaryOf(g)}.`;
  const lineText = (l: DueLine) => `- ${l.displayId} · ${l.subject}${l.customer ? ` (${l.customer})` : ""} · ${l.severity}\n  ${l.detail}\n  ${abs(l.href)}`;
  const sections = GROUP_ORDER.filter((k) => g[k].length);
  const text = `${head}\n\n${sections.map((k) => `${GROUP_LABEL[k].toUpperCase()} (${g[k].length + g.more[k]})\n${g[k].map(lineText).join("\n\n")}${g.more[k] ? `\n\nand ${g.more[k]} more in Desk › Inbox: ${appUrl}/desk/inbox` : ""}`).join("\n\n")}\n\n${FOOTER}\n`;
  const lineHtml = (l: DueLine) => `<li style="margin:0 0 14px"><strong>${esc(l.displayId)}</strong> ${esc(l.subject)}<br>`
    + `<span style="color:#5F6A88">${l.customer ? `${esc(l.customer)} · ` : ""}${esc(l.severity)}</span><br><span>${esc(l.detail)}</span><br><a href="${esc(abs(l.href))}" style="display:inline-block;padding:13px 0;color:#0B3FBF;font-weight:600">Open ${esc(l.displayId)}</a></li>`;
  const sectionHtml = (k: GroupKey) => `<h2 style="font-size:16px;margin:20px 0 8px">${esc(GROUP_LABEL[k])} (${g[k].length + g.more[k]})</h2><ul style="padding-left:18px;margin:0">${g[k].map(lineHtml).join("")}</ul>`
    + `${g.more[k] ? `<p style="margin:0">and ${g.more[k]} more in <a href="${esc(appUrl)}/desk/inbox">Desk › Inbox</a>.</p>` : ""}`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.4;color:#0B1533;max-width:560px"><p style="margin:0 0 8px">${esc(head)}</p>${sections.map(sectionHtml).join("")}<p style="margin:20px 0 0;font-size:16px;color:#5F6A88">${esc(FOOTER)}</p></div>`;
  return { subject, text, html };
}
