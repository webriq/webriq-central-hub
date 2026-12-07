import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { chainsByEntity, deadlineInForce, entityKey, loggedBeforeDeadline, type ChainRow } from "@/lib/scorecard/exceptions-inforce";
import { fetchByIds, MeasureUnavailable } from "@/lib/scorecard/paginate";

const PAGE_MAX = 100;

// project_deliverables.baseline_due_date exists from migration 221; before it the select retries without the column (baseline stays null).
async function loadDeliverables(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]) {
  const withBaseline = await supabase.from("project_deliverables").select("id, name, project_id, baseline_due_date").in("id", ids);
  if (!withBaseline.error) return withBaseline;
  if (withBaseline.error.code !== "42703") return withBaseline;
  return supabase.from("project_deliverables").select("id, name, project_id").in("id", ids);
}
type Entity = { title: string | null; project_id: string | null; baseline: string | null };

// GET /api/performance/exceptions?status=pending|all&page=&pageSize= (tasks 512 / 526) — deadline changes (pending: oldest first; all: newest first), with the
// entity, its project, the reason, from → to, recorded_at, the before / after-deadline flag (`logged_before_deadline`, judged against `deadline_in_force`, rule B), the decision and whether the caller may
// decide (`can_decide`, `blocked_reason` own_project | own_change | null). Session client: deadline_changes RLS (migration 219)
// already limits rows to entities the caller can open, test data included, so nothing from a hidden project is ever returned
// (R19; no viewerProjectFilter needed). `pending` = undecided, excluding baseline_correction rows (audit only).
// Also lists inbox tickets on hold with no reason (R3) as `kind: "hold_reason_missing"` rows; that needs inbox.hold_reason (task 533),
// so until then there are none. Before migration 219: { items: [], unavailable: true }.
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!["admin", "super_admin", "pm", "developer"].includes(profile?.role ?? "")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const sp = req.nextUrl.searchParams;
  const pendingOnly = sp.get("status") !== "all";
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(PAGE_MAX, Math.max(1, parseInt(sp.get("pageSize") ?? "25", 10) || 25));
  const from = (page - 1) * pageSize;

  // Pending rows are listed oldest first: under rule B (migration 224) a chained extension is approvable only after its predecessor.
  // `status=all` is the history view and stays newest first.
  const q0 = supabase.from("deadline_changes").select("*", { count: "exact" });
  let q = (pendingOnly ? q0.order("recorded_at", { ascending: true }).order("id", { ascending: true }) : q0.order("recorded_at", { ascending: false }).order("id", { ascending: false })).range(from, from + pageSize - 1);
  if (pendingOnly) q = q.is("decision", null).or("reason.is.null,reason.neq.baseline_correction");
  const { data: rows, count, error } = await q;
  if (error) {
    if (error.code === "42P01" || error.code === "42703") return NextResponse.json({ items: [], unavailable: true });
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // Entities the caller can read (session client): title, project, baseline.
  const ids = (type: string) => [...new Set((rows ?? []).filter((r) => r.entity_type === type).map((r) => r.entity_id))];
  const [tasks, tickets, phases, deliverables] = await Promise.all([
    ids("task").length ? supabase.from("tasks").select("id, title, project_id, baseline_due_date").in("id", ids("task")) : { data: [] },
    ids("ticket").length ? supabase.from("tickets").select("id, title, project_id, baseline_due_date").in("id", ids("ticket")) : { data: [] },
    ids("project_phase").length ? supabase.from("project_phases").select("id, name, project_id, baseline_due_date").in("id", ids("project_phase")) : { data: [] },
    ids("project_deliverable").length ? loadDeliverables(supabase, ids("project_deliverable")) : { data: [] },
  ]);
  const entity = new Map<string, Entity>();
  for (const t of (tasks.data ?? []) as { id: string; title: string; project_id: string | null; baseline_due_date: string | null }[]) entity.set(`task:${t.id}`, { title: t.title, project_id: t.project_id, baseline: t.baseline_due_date });
  for (const t of (tickets.data ?? []) as { id: string; title: string; project_id: string | null; baseline_due_date: string | null }[]) entity.set(`ticket:${t.id}`, { title: t.title, project_id: t.project_id, baseline: t.baseline_due_date });
  for (const p of (phases.data ?? []) as { id: string; name: string; project_id: string; baseline_due_date: string | null }[]) entity.set(`project_phase:${p.id}`, { title: p.name, project_id: p.project_id, baseline: p.baseline_due_date });
  for (const d of (deliverables.data ?? []) as { id: string; name: string; project_id: string; baseline_due_date?: string | null }[]) entity.set(`project_deliverable:${d.id}`, { title: d.name, project_id: d.project_id, baseline: d.baseline_due_date ?? null });

  // The other changes of the same entities, for the deadline in force (rule B). Session client: the same RLS that scoped `rows` scopes these.
  let chains = new Map<string, ChainRow[]>();
  try {
    const entityIds = [...new Set((rows ?? []).map((r) => r.entity_id))];
    chains = chainsByEntity(await fetchByIds<ChainRow>("deadline_changes", entityIds, (chunk, f, t) =>
      supabase.from("deadline_changes").select("id, entity_type, entity_id, reason, decision, reason_set_at, recorded_at, new_date").in("entity_id", chunk).order("id").range(f, t),
    ));
  } catch (e) {
    if (!(e instanceof MeasureUnavailable)) throw e; // columns missing: fall back to the baseline alone
  }

  const projectIds = [...new Set([...entity.values()].map((e) => e.project_id).filter((v): v is string => !!v))];
  const [projects, owned] = await Promise.all([
    projectIds.length ? supabase.from("projects").select("id, name").in("id", projectIds) : { data: [] },
    projectIds.length ? supabase.from("project_members").select("project_id").eq("user_id", user.id).eq("is_owner", true).in("project_id", projectIds) : { data: [] },
  ]);
  const projectName = new Map(((projects.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const ownedProjects = new Set(((owned.data ?? []) as { project_id: string }[]).map((m) => m.project_id));
  const hasKey = can(await loadPermissions(profile?.role), "performance.approve_exception") !== "none";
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
      can_decide: hasKey && decidable && !blocked && !needsAdmin,
      blocked_reason: decidable && hasKey ? blocked : null,
    };
  });

  // R3 — inbox tickets on hold with no reason (needs inbox.hold_reason from task 533; 42703 → none).
  let holdRows: { id: string; subject: string; customer_id: string | null }[] = [];
  if (page === 1 && pendingOnly) {
    const hold = await supabase.from("inbox").select("id, subject, customer_id").eq("status", "on_hold").filter("hold_reason", "is", null).limit(PAGE_MAX);
    if (!hold.error) holdRows = (hold.data ?? []) as typeof holdRows;
  }
  const holdItems = holdRows.map((h) => ({ kind: "hold_reason_missing" as const, entity_type: "inbox" as const, entity_id: h.id, entity_title: h.subject, customer_id: h.customer_id }));

  return NextResponse.json({ items: [...holdItems, ...items], total: count ?? items.length, page, pageSize });
}
