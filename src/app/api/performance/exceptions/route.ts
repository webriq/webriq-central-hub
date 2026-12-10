import { NextRequest, NextResponse } from "next/server";
import { approvedAfterFreeze, type FrozenMark } from "@/lib/scorecard/quarter-pick";
import { frozenQuartersOrNone } from "@/lib/scorecard/snapshot-data";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { chainsByEntity, deadlineInForce, entityKey, loggedBeforeDeadline, pausedDays, type ChainRow } from "@/lib/scorecard/exceptions-inforce";
import { guardPerformance } from "@/lib/scorecard/guard";
import { fetchAll, fetchByIds } from "@/lib/scorecard/paginate";
import { currentScopeQuarter, loadPageScope } from "@/lib/scorecard/page-scope-data";
import { inIdOrder, scopedPage, splitByScope, type PageScope } from "@/lib/scorecard/project-scope";
import { loadTestScope } from "@/lib/test-data";

const PAGE_MAX = 100;

type Entity = { title: string | null; project_id: string | null; baseline: string | null };

// GET /api/performance/exceptions?status=pending|all&page=&pageSize= (tasks 512 / 526) — deadline changes (pending: oldest first; all: newest first), with the
// entity, its project, the reason, from → to, recorded_at, the before / after-deadline flag (`logged_before_deadline`, judged against `deadline_in_force`, rule B), the decision and whether the caller may
// decide (`can_decide`, `blocked_reason` own_project | own_change | null). Session client: deadline_changes RLS (migration 219)
// already limits rows to entities the caller can open, test data included, so nothing from a hidden project is ever returned
// (R19; no viewerProjectFilter needed). `pending` = undecided, excluding baseline_correction rows (audit only).
// Also lists inbox tickets on hold with no reason (R3) as `kind: "hold_reason_missing"` rows (inbox.hold_reason, task 533 / migration 220).
// Task 581 — guarded like every Team Performance route (guardPerformance: a session, a staff role, nav.team_performance), so a role switched
// off there (developer, marketing) gets 403. `total` = deadline changes + every hold without a reason (`deadline_total` pages the list);
// `hold_total` / `claim_total` are exact even when the rows are capped at 100. Waiting-on-client holds come back as read-only
// `client_wait_claim` rows (578 item 1): the SLA pause is automatic (D12), the rows only show the claim.
export async function GET(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  const supabase = await createClient();
  const user = { id: guard.userId };
  const profile = { role: guard.role };

  const sp = req.nextUrl.searchParams;
  const pendingOnly = sp.get("status") !== "all";
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(PAGE_MAX, Math.max(1, parseInt(sp.get("pageSize") ?? "25", 10) || 25));
  const from = (page - 1) * pageSize;

  // Task 612 — counted projects only (today's period list; the history view uses it too). With no list the database pages as before.
  const pageScope = await loadPageScope(currentScopeQuarter());
  const testScope = pageScope.scope.listed ? await loadTestScope() : null;

  // Pending rows are listed oldest first: under rule B (migration 224) a chained extension is approvable only after its predecessor.
  // `status=all` is the history view and stays newest first.
  const ordered = <Q extends { order: (c: string, o: { ascending: boolean }) => Q }>(q: Q): Q =>
    pendingOnly ? q.order("recorded_at", { ascending: true }).order("id", { ascending: true }) : q.order("recorded_at", { ascending: false }).order("id", { ascending: false });
  let rows: DeadlineRow[] | null;
  let count: number | null;
  let outsideCount = 0;
  if (!pageScope.scope.listed) {
    let q = ordered(supabase.from("deadline_changes").select("*", { count: "exact" })).range(from, from + pageSize - 1);
    if (pendingOnly) q = q.is("decision", null).or("reason.is.null,reason.neq.baseline_correction");
    const res = await q;
    if (res.error) return NextResponse.json({ error: res.error.message }, { status: 400 });
    rows = res.data;
    count = res.count;
  } else {
    // A light pass over every matching change (the same RLS), split by project, then the page is read in full.
    try {
      const light = await fetchAll<{ id: number; entity_type: string; entity_id: string }>("deadline_changes", (f, t) => {
        let q = ordered(supabase.from("deadline_changes").select("id, entity_type, entity_id"));
        if (pendingOnly) q = q.is("decision", null).or("reason.is.null,reason.neq.baseline_correction");
        return q.range(f, t);
      });
      const projectOf = await entityProjects(supabase, light);
      // Test data keeps its own rules (a test project, or a project of a test customer, like the Escalations route): never hidden by the list.
      const testProjects = new Set(testScope?.projectIds ?? []);
      const testCustomers = new Set(testScope?.customerIds ?? []);
      const isTest = (pid: string) => testProjects.has(pid) || testCustomers.has(projectOf.customers.get(pid) ?? "");
      const scoped = scopedPage(light, (r) => {
        const pid = projectOf.projects.get(`${r.entity_type}:${r.entity_id}`) ?? null;
        return { kind: "project", projectId: pid, exempt: pid != null && isTest(pid) };
      }, pageScope, from, pageSize);
      outsideCount = scoped.outside;
      count = scoped.total;
      const full = scoped.pageIds.length ? await supabase.from("deadline_changes").select("*").in("id", scoped.pageIds) : { data: [], error: null };
      if (full.error) return NextResponse.json({ error: full.error.message }, { status: 400 });
      rows = inIdOrder(scoped.pageIds, (full.data ?? []) as DeadlineRow[]);
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Could not load deadline changes" }, { status: 400 });
    }
  }

  // Entities the caller can read (session client): title, project, baseline.
  const ids = (type: string) => [...new Set((rows ?? []).filter((r) => r.entity_type === type).map((r) => r.entity_id))];
  const [tasks, tickets, phases, deliverables] = await Promise.all([
    ids("task").length ? supabase.from("tasks").select("id, title, project_id, baseline_due_date").in("id", ids("task")) : { data: [] },
    ids("ticket").length ? supabase.from("tickets").select("id, title, project_id, baseline_due_date").in("id", ids("ticket")) : { data: [] },
    ids("project_phase").length ? supabase.from("project_phases").select("id, name, project_id, baseline_due_date").in("id", ids("project_phase")) : { data: [] },
    ids("project_deliverable").length ? supabase.from("project_deliverables").select("id, name, project_id, baseline_due_date").in("id", ids("project_deliverable")) : { data: [] },
  ]);
  const entity = new Map<string, Entity>();
  for (const t of (tasks.data ?? []) as { id: string; title: string; project_id: string | null; baseline_due_date: string | null }[]) entity.set(`task:${t.id}`, { title: t.title, project_id: t.project_id, baseline: t.baseline_due_date });
  for (const t of (tickets.data ?? []) as { id: string; title: string; project_id: string | null; baseline_due_date: string | null }[]) entity.set(`ticket:${t.id}`, { title: t.title, project_id: t.project_id, baseline: t.baseline_due_date });
  for (const p of (phases.data ?? []) as { id: string; name: string; project_id: string; baseline_due_date: string | null }[]) entity.set(`project_phase:${p.id}`, { title: p.name, project_id: p.project_id, baseline: p.baseline_due_date });
  for (const d of (deliverables.data ?? []) as { id: string; name: string; project_id: string; baseline_due_date?: string | null }[]) entity.set(`project_deliverable:${d.id}`, { title: d.name, project_id: d.project_id, baseline: d.baseline_due_date ?? null });

  // The other changes of the same entities, for the deadline in force (rule B). Session client: the same RLS that scoped `rows` scopes these.
  const entityIds = [...new Set((rows ?? []).map((r) => r.entity_id))];
  const chains = chainsByEntity(await fetchByIds<ChainRow>("deadline_changes", entityIds, (chunk, f, t) =>
    supabase.from("deadline_changes").select("id, entity_type, entity_id, reason, decision, reason_set_at, recorded_at, new_date").in("entity_id", chunk).order("id").range(f, t),
  ));

  const projectIds = [...new Set([...entity.values()].map((e) => e.project_id).filter((v): v is string => !!v))];
  const [projects, owned] = await Promise.all([
    projectIds.length ? supabase.from("projects").select("id, name").in("id", projectIds) : { data: [] },
    projectIds.length ? supabase.from("project_members").select("project_id").eq("user_id", user.id).eq("is_owner", true).in("project_id", projectIds) : { data: [] },
  ]);
  const projectName = new Map(((projects.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const ownedProjects = new Set(((owned.data ?? []) as { project_id: string }[]).map((m) => m.project_id));
  // Task 526 — the name of whoever decided, read with the SESSION client (profiles display field only).
  const deciderIds = [...new Set((rows ?? []).map((r) => r.approved_by).filter((v): v is string => !!v))];
  const deciders = deciderIds.length ? await supabase.from("profiles").select("id, full_name").in("id", deciderIds) : { data: [] };
  const deciderName = new Map(((deciders.data ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name]));
  const hasKey = can(await loadPermissions(profile?.role), "performance.approve_exception") !== "none";
  // Task 578 item 2 (D15) — one read of the frozen quarters per request, and only when the page has an approved change. A failed read = no line.
  const frozen: FrozenMark[] = (rows ?? []).some((r) => r.decision === "approve") ? await frozenQuartersOrNone("api/performance/exceptions") : [];
  const isAdmin = profile?.role === "admin" || profile?.role === "super_admin";

  const items = (rows ?? []).map((r) => {
    const e = entity.get(`${r.entity_type}:${r.entity_id}`);
    const baseline = e?.baseline ?? null;
    const inForce = deadlineInForce(baseline, chains.get(entityKey(r.entity_type, r.entity_id)), r);
    const decidable = !r.decision && !!r.reason && r.reason !== "baseline_correction";
    const blocked: "own_project" | "own_change" | null =
      e?.project_id && ownedProjects.has(e.project_id) ? "own_project" : r.recorded_by === user.id ? "own_change" : null;
    const needsAdmin = !e?.project_id && !isAdmin;
    return {
      kind: "deadline_change" as const,
      ...r,
      entity_title: e?.title ?? null,
      project_id: e?.project_id ?? null,
      project_name: e?.project_id ? projectName.get(e.project_id) ?? null : null,
      baseline_due_date: baseline,
      deadline_in_force: inForce,
      logged_before_deadline: loggedBeforeDeadline(r.reason_set_at, inForce),
      needs_reason: !r.reason,
      // Task 526 — approve fits only a scope change / client delay logged on or before the deadline in force (rule B); every other row is acknowledged.
      excusable: (r.reason === "scope_change" || r.reason === "client_delay") && loggedBeforeDeadline(r.reason_set_at, inForce) === true,
      approved_by_name: r.approved_by ? deciderName.get(r.approved_by) ?? null : null,
      can_decide: hasKey && decidable && !blocked && !needsAdmin,
      approved_after_freeze: approvedAfterFreeze({ decision: r.decision, approved_at: (r.approved_at as string | null) ?? null, deadline_in_force: inForce, old_date: (r.old_date as string | null) ?? null }, frozen),
      blocked_reason: decidable && hasKey ? blocked : null,
    };
  });

  // R3 — inbox tickets on hold with no reason (inbox.hold_reason, task 533), and 578 item 1 — holds waiting on the client, as claims.
  // Session client: inbox RLS (migration 215) hides test threads from non-test users. Best effort: a failed read lists none and is logged.
  const holdScope = { page: pageScope, testCustomers: new Set(testScope?.customerIds ?? []) };
  const holds = pendingOnly ? await onHold(supabase, "missing", holdScope) : EMPTY_HOLDS;
  const claims = pendingOnly && page === 1 ? await onHold(supabase, "waiting_on_client", holdScope) : EMPTY_HOLDS;
  const now = new Date();
  const holdItems = (page === 1 ? holds.rows : []).map((h) => ({ kind: "hold_reason_missing" as const, entity_type: "inbox" as const, entity_id: h.id, entity_title: h.subject, customer_id: h.customer_id }));
  const claimItems = claims.rows.map((h) => ({
    kind: "client_wait_claim" as const, entity_type: "inbox" as const, entity_id: h.id, entity_title: h.subject, customer_id: h.customer_id,
    hold_note: h.hold_note, hold_since: h.hold_since, paused_days: pausedDays(h.hold_since, now),
  }));
  const deadlineTotal = count ?? items.length;

  return NextResponse.json({
    items: [...holdItems, ...claimItems, ...items],
    total: deadlineTotal + holds.total, deadline_total: deadlineTotal, hold_total: holds.total, claim_total: claims.total, page, pageSize,
    // Task 612 — left out because their project (or, for a ticket, its customer) doesn't count this period. Counts only.
    outside_count: outsideCount, hold_outside_count: holds.outside, claim_outside_count: claims.outside, scope_listed: pageScope.scope.listed,
  });
}

type HoldRow = { id: string; subject: string; customer_id: string | null; hold_note: string | null; hold_since: string | null };
const EMPTY_HOLDS = { rows: [] as HoldRow[], total: 0, outside: 0 };
type DeadlineRow = { id: number; entity_type: string; entity_id: string; reason: string | null; decision: string | null; reason_set_at: string | null; recorded_at: string; new_date: string | null; approved_by: string | null; recorded_by: string | null; [k: string]: unknown };
type Supa = Awaited<ReturnType<typeof createClient>>;

/** Task 612 — the project of each changed entity, and each project's customer (session client, so RLS still applies). A missing entity or one
 *  with no project maps to nothing. */
async function entityProjects(supabase: Supa, rows: readonly { entity_type: string; entity_id: string }[]): Promise<{ projects: Map<string, string>; customers: Map<string, string> }> {
  const tables: Record<string, string> = { task: "tasks", ticket: "tickets", project_phase: "project_phases", project_deliverable: "project_deliverables" };
  const out = new Map<string, string>();
  for (const [type, table] of Object.entries(tables)) {
    const ids = [...new Set(rows.filter((r) => r.entity_type === type).map((r) => r.entity_id))];
    const found = await fetchByIds<{ id: string; project_id: string | null }>(table, ids, (chunk, f, t) =>
      // table names are fixed above; the typed client cannot take a dynamic name
      (supabase as unknown as { from: (t: string) => { select: (c: string) => { in: (c: string, v: string[]) => { order: (c: string) => { range: (a: number, b: number) => PromiseLike<{ data: { id: string; project_id: string | null }[] | null; error: { code?: string; message: string } | null }> } } } } })
        .from(table).select("id, project_id").in("id", chunk).order("id").range(f, t));
    for (const e of found) if (e.project_id) out.set(`${type}:${e.id}`, e.project_id);
  }
  const customers = new Map<string, string>();
  for (const p of await fetchByIds<{ id: string; customer_id: string | null }>("projects", [...new Set(out.values())], (chunk, f, t) =>
    supabase.from("projects").select("id, customer_id").in("id", chunk).order("id").range(f, t))) {
    if (p.customer_id) customers.set(p.id, p.customer_id);
  }
  return { projects: out, customers };
}

/** Tickets on hold with no reason ("missing") or waiting on the client: up to PAGE_MAX rows (longest on hold first) and the exact count.
 *  Task 612: with a project list, only tickets that count under the SLA rule (test customers exempt); `outside` counts the rest. */
async function onHold(supabase: Supa, which: "missing" | "waiting_on_client", scope: { page: PageScope; testCustomers: ReadonlySet<string> }): Promise<{ rows: HoldRow[]; total: number; outside: number }> {
  const select = () => {
    const base = supabase.from("inbox").select("id, subject, customer_id, hold_note, hold_since", { count: "exact" }).eq("status", "on_hold");
    return (which === "missing" ? base.filter("hold_reason", "is", null) : base.eq("hold_reason", "waiting_on_client")).order("hold_since", { ascending: true, nullsFirst: true }).order("id");
  };
  try {
    if (!scope.page.scope.listed) {
      const { data, count, error } = await select().limit(PAGE_MAX);
      if (error) throw new Error(error.message);
      return { rows: (data ?? []) as HoldRow[], total: count ?? (data?.length ?? 0), outside: 0 };
    }
    const all = await fetchAll<HoldRow>("inbox", (f, t) => select().range(f, t));
    const { kept, outside } = splitByScope(all, (h) => ({ kind: "ticket", customerId: h.customer_id, exempt: !!h.customer_id && scope.testCustomers.has(h.customer_id) }), scope.page);
    return { rows: kept.slice(0, PAGE_MAX), total: kept.length, outside };
  } catch (e) {
    console.error(`[api/performance/exceptions] ${which} hold read failed:`, e instanceof Error ? e.message : e);
    return EMPTY_HOLDS;
  }
}
