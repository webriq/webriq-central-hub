// Task 661 — the I/O half of the daily "Work to reassign" alert, run by the 07:00 whos-out-digest
// route after its weekend/holiday/dedupe checks. adminClient on purpose: a cron has no session, and it
// reads every person's leaves and every project's open work to notify project owners.
import { adminClient } from "@/lib/supabase/admin";
import { createNotification } from "@/lib/notifications";
import { filterRecipientsForProject } from "@/lib/test-data";
import { excludingChecklist } from "@/lib/tasks/exclude-checklist";
import { ASSIGNEE_PARAM, CLOSED_STATUSES, RISK_CLEARED_STATUSES, assigneeOrFilter } from "@/lib/list-filters/params";
import { V2_ROUTES } from "@/config/constants";
import { addWorkingDays } from "./dates";
import { fanOut } from "./notify";
import { fetchAll } from "./queries";
import { loadCalendarLeaves } from "./queries-requests";
import { alertKey, groupByRecipient, hitsFor, summaryBody, withoutSent, type LeaveHit, type WorkItem } from "./at-risk-work";

const WINDOW_WORKING_DAYS = 5; // D1
// Pre-filter only (cuts old finished rows from the read); isOpenStatus() stays the case-insensitive rule.
const NOT_OPEN = `(${[...RISK_CLEARED_STATUSES, ...CLOSED_STATUSES].join(",")})`;

type Row = { id: string; display_id: string | null; project_id: string; status: string; due_date: string | null; assignees: string[] | null; assignee_id?: string | null };

function toItem(kind: WorkItem["kind"], r: Row): WorkItem | null {
  if (!r.due_date) return null; // D3: no due date → skipped
  const assigneeIds = r.assignees?.length ? r.assignees : r.assignee_id ? [r.assignee_id] : [];
  return { kind, id: r.id, displayId: r.display_id, projectId: r.project_id, status: r.status, dueDate: r.due_date.slice(0, 10), assigneeIds };
}

/** Open work at risk for `today`, minus what was already reported. Read-only. */
export async function loadAtRiskWork(today: string): Promise<LeaveHit[]> {
  const db = adminClient;
  const { data: hol, error: holErr } = await db.from("hr_holidays").select("holiday_date").gte("holiday_date", today).lte("holiday_date", `${Number(today.slice(0, 4)) + 1}-12-31`);
  if (holErr) throw holErr;
  const holidays = new Set((hol ?? []).map((h) => h.holiday_date));
  const windowEnd = addWorkingDays(today, WINDOW_WORKING_DAYS, holidays);

  const leaves = (await loadCalendarLeaves(today, windowEnd, db)).filter((l) => l.profile_id);
  if (!leaves.length) return [];
  const people = [...new Set(leaves.map((l) => l.profile_id!))];
  const firstDay = leaves.reduce((m, l) => (l.start_date < m ? l.start_date : m), windowEnd);
  const lastDay = leaves.reduce((m, l) => (l.end_date > m ? l.end_date : m), today);

  const tasks = await fetchAll<Row>((a, b) =>
    excludingChecklist((exclude) => {
      let q = db.from("tasks").select("id, display_id, project_id, status, due_date, assignees").overlaps("assignees", people).not("status", "in", NOT_OPEN).gte("due_date", firstDay).lte("due_date", lastDay);
      if (exclude) q = q.eq("kind", "task");
      return q.order("id").range(a, b);
    }) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>
  );
  const tickets = await fetchAll<Row>((a, b) =>
    db
      .from("tickets")
      .select("id, display_id, project_id, status, due_date, assignees, assignee_id")
      .or(assigneeOrFilter(people, { scalarColumn: "assignee_id" })!)
      .not("status", "in", NOT_OPEN)
      .gte("due_date", firstDay)
      .lte("due_date", `${lastDay}T23:59:59`)
      .order("id")
      .range(a, b) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>
  );
  const items = [...tasks.map((r) => toItem("task", r)), ...tickets.map((r) => toItem("ticket", r))].filter((i): i is WorkItem => i !== null);

  const hits = hitsFor(leaves, items, today);
  if (!hits.length) return [];
  const { data: sentRows, error: sentErr } = await db
    .from("hr_leave_work_alerts")
    .select("leave_request_id, item_kind, item_id, alert_kind")
    .in("leave_request_id", hits.map((h) => h.leave.id));
  if (sentErr) throw sentErr; // PGRST205 = migration 258 (formerly 240) not applied → the route logs it and still sends "Out today"
  return withoutSent(hits, new Set((sentRows ?? []).map((r) => alertKey(r.leave_request_id, r.item_kind, r.item_id, r.alert_kind))));
}

/** D2: project owners, else the creator; then test-project filtering (A-5, fails closed). */
async function recipientsByProject(projectIds: string[]): Promise<Map<string, string[]>> {
  const [{ data: owners, error: oErr }, { data: projects, error: pErr }] = await Promise.all([
    adminClient.from("project_members").select("project_id, user_id").in("project_id", projectIds).eq("is_owner", true),
    adminClient.from("projects").select("id, created_by").in("id", projectIds),
  ]);
  if (oErr) throw oErr;
  if (pErr) throw pErr;
  const out = new Map<string, string[]>();
  for (const p of projects ?? []) {
    const own = (owners ?? []).filter((o) => o.project_id === p.id).map((o) => o.user_id);
    const ids = own.length ? own : p.created_by ? [p.created_by] : [];
    if (!ids.length) console.warn(`[hr] at-risk work: project ${p.id} has no owner or creator; its items are not reported`);
    out.set(p.id, await filterRecipientsForProject(ids, p.id));
  }
  return out;
}

/** Runs the alert for `today`; returns what was sent. Throws on a lookup error (the route catches it). */
export async function runAtRiskWork(today: string): Promise<{ items: number; recipients: number }> {
  const hits = await loadAtRiskWork(today);
  if (!hits.length) return { items: 0, recipients: 0 };

  const byRecipient = groupByRecipient(hits, await recipientsByProject([...new Set(hits.flatMap((h) => h.items.map((i) => i.projectId)))]));
  await fanOut([...byRecipient.keys()], (recipient) => {
    const entries = byRecipient.get(recipient)!;
    const n = entries.reduce((s, e) => s + e.items.length, 0);
    const first = entries[0];
    const hasTask = first.items.some((i) => i.kind === "task");
    const url = `${hasTask ? V2_ROUTES.DASHBOARD_TASKS : V2_ROUTES.DESK_TICKETS}?${ASSIGNEE_PARAM}=${first.leave.profile_id}`;
    return createNotification(recipient, { type: "hr_leave_work_at_risk", title: `Work to reassign · ${n}`, body: summaryBody(entries, today), url });
  });

  // Marked after every send (createNotification logs rather than throws). Items whose project had no
  // recipient stay unmarked, so they're reported once an owner is set.
  const reported = new Set([...byRecipient.values()].flat().flatMap((e) => e.items.map((i) => alertKey(e.leave.id, i.kind, i.id, e.alertKind))));
  const rows = hits.flatMap((h) =>
    h.items
      .filter((i) => reported.has(alertKey(h.leave.id, i.kind, i.id, h.alertKind)))
      .map((i) => ({ leave_request_id: h.leave.id, item_kind: i.kind, item_id: i.id, alert_kind: h.alertKind, sent_on: today }))
  );
  if (rows.length) {
    const { error } = await adminClient.from("hr_leave_work_alerts").upsert(rows, { onConflict: "leave_request_id,item_kind,item_id,alert_kind", ignoreDuplicates: true });
    if (error) console.error("[hr] at-risk work: marking sent failed (items may repeat tomorrow):", error.message);
  }
  return { items: reported.size, recipients: byRecipient.size };
}
