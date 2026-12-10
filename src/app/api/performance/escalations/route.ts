import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { getSettingsViewer, loadTestScope } from "@/lib/test-data";
import { guardPerformance } from "@/lib/scorecard/guard";
import { viewerProjectFilter } from "@/lib/scorecard/visibility";
import { RISK_LEVELS, lastActivity, type RiskLevel } from "@/lib/scorecard/escalation";
import { fetchAll, fetchByIds, MeasureUnavailable } from "@/lib/scorecard/paginate";
import { committedWithException, loadDeadlineChanges, loadStatusEvents } from "@/lib/scorecard/measures/data";
import { paginate } from "@/lib/scorecard/compose";
import { buildItemHref, buildProjectHref } from "@/lib/projects/deep-links";
import { V2_ROUTES } from "@/config/constants";
import { loadDirectory, loadRules, loadThreadStaff, loadTicketPmFallback } from "@/lib/escalation/run";
import { countsByLevel, neverReaches, noChannels, scopedRows, stillRaised, visibleRows } from "@/lib/escalation/list";
import { currentScopeQuarter, loadPageScope } from "@/lib/scorecard/page-scope-data";
import { resolveRecipients } from "@/lib/escalation/plan";

// GET /api/performance/escalations?level=critical|overdue|high_risk|stale|all_hands&page=1 (task 524, shape agreed with 526).
// Items with a stored risk_level. Guard: nav.team_performance. Returns { items, counts, hidden_count, no_recipients, page, pages }.
// R19: team-wide counts are NOT used; `counts` come from the rows this viewer may open, rows of projects they cannot open are dropped and
// counted in `hidden_count` only (no title, display id, client or id). R15: test-project / test-customer rows go to Test Users only and are
// not counted for anyone else. Read with adminClient after the guard (a team-wide aggregate, like src/lib/scorecard/**).
// Task 587: rows whose status is now cleared (isRiskCleared, the run's own rule) are dropped before anything is counted: they keep their stored
// level until the next daily run clears it, but are not listed, counted or included in hidden_count.

type Row = {
  entityType: "task" | "inbox"; id: string; level: RiskLevel; projectId: string | null; customerId: string | null; isTest: boolean; raisedAt: string | null;
  displayId: string | null; title: string; project: string | null; href: string | null; due: string | null; lastActivityAt: string | null;
  assigneeIds: string[]; status: string; recipients: number;
};

export async function GET(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  const sp = req.nextUrl.searchParams;
  const levelParam = sp.get("level");
  if (levelParam && !(RISK_LEVELS as readonly string[]).includes(levelParam)) return NextResponse.json({ error: "Unknown level" }, { status: 400 });

  try {
    const scope = await loadTestScope();
    const testProjects = new Set(scope.projectIds);
    const testCustomers = new Set(scope.customerIds);
    const tasks = await fetchAll<{ id: string; project_id: string; title: string; status: string; due_date: string | null; baseline_due_date: string | null; display_id: string | null; assignees: string[] | null; created_at: string; risk_level: RiskLevel; risk_raised_at: string | null }>(
      "tasks", (from, to) => adminClient.from("tasks").select("id, project_id, title, status, due_date, baseline_due_date, display_id, assignees, created_at, risk_level, risk_raised_at").not("risk_level", "is", null).order("id").range(from, to) as never);
    const tickets = await fetchAll<{ id: string; ticket_id: string; subject: string; status: string; customer_id: string | null; risk_level: RiskLevel; risk_raised_at: string | null }>(
      "inbox", (from, to) => adminClient.from("inbox").select("id, ticket_id, subject, status, customer_id, risk_level, risk_raised_at").is("deleted_at", null).not("risk_level", "is", null).order("id").range(from, to) as never);

    const projectRows = await fetchByIds<{ id: string; name: string; project_id: string | null; customer_id: string | null; external_project_id: string | null }>(
      "projects", [...new Set(tasks.map((t) => t.project_id))], (chunk, from, to) => adminClient.from("projects").select("id, name, project_id, customer_id, external_project_id").in("id", chunk).order("id").range(from, to));
    const projects = new Map(projectRows.map((p) => [p.id, p]));
    const taskIds = tasks.map((t) => t.id);
    const changes = await loadDeadlineChanges("task", taskIds);
    const inProgress = tasks.filter((t) => t.status.toLowerCase() === "in_progress").map((t) => t.id);
    const logs = await fetchByIds<{ task_id: string | null; date_logged: string }>("time_logs", inProgress, (chunk, from, to) => adminClient.from("time_logs").select("task_id, date_logged").in("task_id", chunk).order("id").range(from, to));
    const comments = await fetchByIds<{ task_id: string; created_at: string }>("task_comments", inProgress, (chunk, from, to) => adminClient.from("task_comments").select("task_id, created_at").in("task_id", chunk).order("id").range(from, to));
    const events = await loadStatusEvents("task", inProgress);
    const rules = await loadRules();
    const staff = await loadThreadStaff(tickets.map((t) => t.id));
    const dir = await loadDirectory([...new Set(tasks.map((t) => t.project_id))], [...new Set(tickets.map((t) => t.customer_id).filter((c): c is string => !!c))]);
    const fallback = await loadTicketPmFallback();
    const by = <T extends { task_id: string | null }>(rs: T[], id: string) => rs.filter((r) => r.task_id === id);

    const rows: Row[] = stillRaised<Row>([
      ...tasks.map<Row>((t) => {
        const p = projects.get(t.project_id);
        const rule = rules.get(t.risk_level);
        const hasLast = t.status.toLowerCase() === "in_progress";
        return {
          entityType: "task", id: t.id, level: t.risk_level, projectId: t.project_id, customerId: p?.customer_id ?? null, raisedAt: t.risk_raised_at, displayId: t.display_id, title: t.title, status: t.status,
          isTest: testProjects.has(t.project_id) || testCustomers.has(p?.customer_id ?? ""),
          project: p?.name ?? null,
          href: p ? buildItemHref(buildProjectHref({ projectDisplayId: p.project_id, isLegacy: p.external_project_id != null }), "task", t.display_id) : null,
          due: committedWithException(t.baseline_due_date ?? t.due_date, changes.get(t.id)).committed,
          lastActivityAt: hasLast ? lastActivity({ logDates: by(logs, t.id).map((l) => l.date_logged), commentAts: comments.filter((c) => c.task_id === t.id).map((c) => c.created_at), statusAts: (events.get(t.id) ?? []).map((e) => e.at), createdAt: t.created_at }) : null,
          assigneeIds: t.assignees ?? [], recipients: resolveRecipients(rule, { projectId: t.project_id, assignees: t.assignees ?? [] }, dir).length,
        };
      }),
      ...tickets.map<Row>((t) => ({
        entityType: "inbox", id: t.id, level: t.risk_level, projectId: null, customerId: t.customer_id, raisedAt: t.risk_raised_at, displayId: t.ticket_id, title: t.subject, status: t.status,
        isTest: !!t.customer_id && testCustomers.has(t.customer_id), project: null, href: `${V2_ROUTES.DESK_INBOX}/${t.id}`, due: null, lastActivityAt: null,
        assigneeIds: staff.get(t.id) ?? [], recipients: resolveRecipients(rules.get(t.risk_level), { projectId: null, customerId: t.customer_id, assignees: staff.get(t.id) ?? [] }, dir, fallback).length,
      })),
    ]);

    // Task 612 — counted projects only (today's period list), before the viewer filter; the uncounted rows are only counted.
    const viewer = await getSettingsViewer(guard.userId);
    const scoped = scopedRows(rows, await loadPageScope(currentScopeQuarter()));
    const visible = visibleRows(scoped.kept, await viewerProjectFilter(guard.userId, guard.role), viewer.isTestUser);
    // Test rows are exempt from the scope, so `outside` never counts a test row for a viewer who couldn't see it.
    const outsideCount = scoped.outside;
    const counts = countsByLevel(visible.rows);
    const shown = (levelParam ? visible.rows.filter((r) => r.level === levelParam) : visible.rows)
      .sort((a, b) => RISK_LEVELS.indexOf(b.level) - RISK_LEVELS.indexOf(a.level) || (a.raisedAt ?? "").localeCompare(b.raisedAt ?? "") || a.id.localeCompare(b.id));
    const paged = paginate(shown, parseInt(sp.get("page") ?? "1", 10));

    const names = new Map<string, string>();
    const ids = [...new Set(paged.items.flatMap((r) => r.assigneeIds))];
    for (const p of await fetchByIds<{ id: string; full_name: string | null }>("profiles", ids, (chunk, from, to) => adminClient.from("profiles").select("id, full_name").in("id", chunk).order("id").range(from, to))) names.set(p.id, p.full_name ?? "Unknown");
    const sent = new Map<string, string[]>();
    const raiseLogs = await fetchByIds<{ entity_id: string | null; channels: string[]; run_at: string }>("escalation_log", paged.items.map((r) => r.id), (chunk, from, to) =>
      adminClient.from("escalation_log").select("entity_id, channels, run_at").eq("kind", "raise").in("entity_id", chunk).order("run_at", { ascending: false }).order("id").range(from, to));
    for (const l of raiseLogs) if (l.entity_id && !sent.has(l.entity_id)) sent.set(l.entity_id, l.channels);

    return NextResponse.json({
      items: paged.items.map((r) => ({
        type: r.entityType === "task" ? "task" : "ticket", id: r.id, display_id: r.displayId, title: r.title, project: r.project, level: r.level, status: r.status,
        due: r.due, last_activity_at: r.lastActivityAt, risk_raised_at: r.raisedAt, href: r.href,
        assignees: r.assigneeIds.map((id) => names.get(id) ?? "Unknown"), notified_channels: sent.get(r.id) ?? [], recipients: r.recipients, no_recipients: r.recipients === 0,
      })),
      counts, hidden_count: visible.hidden_count, outside_count: outsideCount,
      // Level × item type that can never reach anyone (rule off or empty for that type): shown in the list header so it is visible.
      no_recipients: RISK_LEVELS.flatMap((level) => (["task", "inbox"] as const).flatMap((type) =>
        neverReaches(rules.get(level), type) ? [{ level, type: type === "task" ? "task" : "ticket", reason: "no recipients" }] : [])),
      no_channels: RISK_LEVELS.filter((l) => noChannels(rules.get(l))),
      page: paged.page, pages: paged.pages,
    });
  } catch (e) {
    if (e instanceof MeasureUnavailable) return NextResponse.json({ items: [], counts: countsByLevel([]), hidden_count: 0, outside_count: 0, no_recipients: [], no_channels: [], unavailable: true, reason: e.message, page: 1, pages: 1 });
    console.error("[performance/escalations] failed:", e);
    return NextResponse.json({ error: "Could not load escalations" }, { status: 500 });
  }
}
