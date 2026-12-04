import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { loadViewStats } from "../_shared/_recent-sort";
import { CLOSED_STATUSES, toDateKey } from "@/lib/list-filters/params";
import { excludingChecklist } from "@/lib/tasks/exclude-checklist";
import {
  DEFAULT_AT_RISK_THRESHOLDS, isTicketStale, riskReasons,
  type ProjectDisplayStatus, type RiskReason,
} from "@/lib/projects/at-risk";
import { CLASSIFICATION_TABS, tabIdsForClassifications, type ClassificationTabId } from "../_classification-tabs";
import { applyListingVisibility, classificationOrFilter, loadListingVisibility, LISTING_CREATED_FROM } from "../_v2-listing/_visibility";

// Task 534 — counts + at-risk signals for the Projects nav panels (By product / By customer).
// Session client throughout: RLS hides test rows from non-Test Users exactly as on the listing, and
// the shared visibility gate (_visibility.ts) applies the membership / developer rules, so a panel
// count always equals what the matching listing shows. Every read is paged (PostgREST truncates at
// 1000) and id lists are chunked to keep request URLs short. A failing signal query degrades to
// counts without at-risk markers — the panel never breaks the page.
//
// Task 535 — split for streaming: loadNavProjects() (one paged query — totals, awaited by pages) and
// loadNavRisk() (signals — passed to the panels as a promise and read with use(), so badges stream
// in and never hold up the page). Signals come from the project_risk_signals RPC (migration 197) in
// one round trip; until it's applied the chunked queries below are the fallback.

type Supabase = Awaited<ReturnType<typeof createClient>>;

const PAGE = 1000;
const ID_CHUNK = 150;
const CLOSED = `(${CLOSED_STATUSES.join(",")})`;

export type NavProject = {
  id: string;
  project_id: string | null;
  name: string;
  customer_id: string;
  company_name: string;
  tabs: ClassificationTabId[];
  status: ProjectDisplayStatus;
  created_at: string;
};

export type ProjectSignals = {
  overdueTasks: number;
  openTickets: number;
  staleTickets: number;
  /** Newest activity inside the inactivity window; null = none in the window. */
  lastActivityAt: string | null;
  reasons: RiskReason[];
};

type Result<T> = { data: T[] | null; error: { message: string; code?: string } | null };

async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<Result<T>>): Promise<{ rows: T[]; error: Result<T>["error"] }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) return { rows, error };
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE) return { rows, error: null };
  }
}

function chunks<T>(items: T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const ANY_CLASSIFICATION_FILTER = classificationOrFilter(null);

function displayStatus(status: string | null, onboardingStatus: string | null): ProjectDisplayStatus {
  if (status === "on_hold" || status === "archived") return status;
  const s = onboardingStatus ?? "draft";
  return (["draft", "scheduled", "in_progress", "completed"].includes(s) ? s : "draft") as ProjectDisplayStatus;
}

/** Every v2 project the viewer can see in the listing's default working set (archived excluded). */
async function loadVisibleProjects(supabase: Supabase, userId: string, role: string | null): Promise<NavProject[]> {
  const visibility = await loadListingVisibility(supabase, userId, role);
  const { rows } = await fetchAll((from, to) => {
    let q = supabase
      .from("projects")
      .select("id, project_id, name, customer_id, status, onboarding_status, created_at, customers(company_name), customer_products!inner(classification, classifications)")
      .gte("created_at", LISTING_CREATED_FROM)
      .neq("status", "deleted")
      .neq("status", "archived")
      .not("customer_product_id", "is", null)
      .filter("merged_into_project_id", "is", null)
      .or(ANY_CLASSIFICATION_FILTER, { referencedTable: "customer_products" });
    q = applyListingVisibility(q, visibility);
    return q.order("id").range(from, to);
  });

  return rows.map((p) => {
    const product = p.customer_products as unknown as { classification: string | null; classifications: string[] | null } | null;
    const tabs = tabIdsForClassifications([...(product?.classifications ?? []), product?.classification]);
    return {
      id: p.id,
      project_id: p.project_id,
      name: p.name,
      customer_id: p.customer_id,
      company_name: (p.customers as unknown as { company_name: string } | null)?.company_name ?? "Unknown",
      tabs,
      status: displayStatus(p.status, p.onboarding_status),
      created_at: p.created_at,
    };
  }).filter((p) => p.tabs.length > 0);
}

type RpcSignalRow = {
  project_id: string;
  open_tasks: number;
  overdue_tasks: number;
  open_tickets: number;
  stale_tickets: number;
  last_activity_at: string | null;
};

// Postgres "function does not exist" / PostgREST "not in schema cache" / "column does not exist"
// (migration 163's tasks.kind) — the RPC isn't usable yet, so the chunked queries take over.
const RPC_MISSING = new Set(["42883", "PGRST202", "42703"]);

/** One round trip via migration 197; null = not available (or failed) → caller falls back. */
async function loadSignalsViaRpc(
  supabase: Supabase,
  ids: string[],
  args: { today: string; activitySince: string; ticketStaleBefore: string },
): Promise<RpcSignalRow[] | null> {
  if (ids.length === 0) return [];
  const { rows, error } = await fetchAll<RpcSignalRow>((from, to) =>
    // project_risk_signals isn't in the generated Database types until `supabase gen types` re-runs.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .rpc("project_risk_signals", {
        p_project_ids: ids,
        p_today: args.today,
        p_activity_since: args.activitySince,
        p_ticket_stale_before: args.ticketStaleBefore,
      })
      .order("project_id")
      .range(from, to) as PromiseLike<Result<RpcSignalRow>>);
  if (error) {
    if (!RPC_MISSING.has(error.code ?? "")) console.warn("[projects nav] project_risk_signals failed, using fallback:", error.message);
    return null;
  }
  return rows;
}

/**
 * Risk signals per project. Returns null when a required query fails (callers hide at-risk markers).
 * `withOpenTaskCounts` adds the open-task total (By customer view only — it's a small project set).
 */
export async function loadProjectSignals(
  supabase: Supabase,
  projects: Pick<NavProject, "id" | "status" | "created_at">[],
  opts: { withOpenTaskCounts?: boolean } = {},
): Promise<{ signals: Map<string, ProjectSignals>; openTasks: Map<string, number> } | null> {
  const thresholds = DEFAULT_AT_RISK_THRESHOLDS;
  const now = new Date();
  const today = toDateKey(now);
  const cutoff = new Date(now.getTime() - thresholds.inactiveDays * 86_400_000).toISOString();

  const overdue = new Map<string, number>();
  const openTickets = new Map<string, number>();
  const staleTickets = new Map<string, number>();
  const lastActivity = new Map<string, string>();
  const openTasks = new Map<string, number>();
  const bump = (m: Map<string, number>, id: string) => m.set(id, (m.get(id) ?? 0) + 1);
  const touch = (id: string, at: string | null) => {
    if (!at) return;
    const prev = lastActivity.get(id);
    if (!prev || at > prev) lastActivity.set(id, at);
  };

  const viaRpc = await loadSignalsViaRpc(supabase, projects.map((p) => p.id), {
    today,
    activitySince: cutoff,
    ticketStaleBefore: new Date(now.getTime() - thresholds.ticketStaleDays * 86_400_000).toISOString(),
  });
  if (viaRpc) {
    for (const r of viaRpc) {
      overdue.set(r.project_id, r.overdue_tasks);
      openTasks.set(r.project_id, r.open_tasks);
      openTickets.set(r.project_id, r.open_tickets);
      staleTickets.set(r.project_id, r.stale_tickets);
      touch(r.project_id, r.last_activity_at);
    }
  }

  for (const ids of viaRpc ? [] : chunks(projects.map((p) => p.id))) {
    const [overdueRes, ticketsRes, taskActivityRes, logActivityRes, ticketActivityRes, commentRes, openTaskRes] = await Promise.all([
      // Overdue = open task due before today; checklist rows are never tasks.
      fetchAll<{ project_id: string }>((from, to) =>
        excludingChecklist((exclude) => {
          let q = supabase.from("tasks").select("project_id").in("project_id", ids).lt("due_date", today).not("status", "in", CLOSED);
          if (exclude) q = q.eq("kind", "task");
          return q.order("id").range(from, to);
        })),
      fetchAll<{ project_id: string | null; due_date: string | null; updated_at: string | null; created_at: string }>((from, to) =>
        supabase.from("tickets").select("project_id, due_date, updated_at, created_at").in("project_id", ids).not("status", "in", CLOSED).order("id").range(from, to)),
      fetchAll<{ project_id: string; updated_at: string | null }>((from, to) =>
        supabase.from("tasks").select("project_id, updated_at").in("project_id", ids).gte("updated_at", cutoff).order("id").range(from, to)),
      fetchAll<{ project_id: string | null; created_at: string }>((from, to) =>
        supabase.from("time_logs").select("project_id, created_at").in("project_id", ids).gte("created_at", cutoff).order("id").range(from, to)),
      // Any ticket touched in the window (closing one is activity too).
      fetchAll<{ project_id: string | null; updated_at: string | null }>((from, to) =>
        supabase.from("tickets").select("project_id, updated_at").in("project_id", ids).gte("updated_at", cutoff).order("id").range(from, to)),
      // Optional signal: a failure here (e.g. relationship not exposed) only drops comments from "activity".
      fetchAll<{ created_at: string; tasks: { project_id: string } | null }>((from, to) =>
        supabase.from("task_comments").select("created_at, tasks!inner(project_id)").in("tasks.project_id", ids).gte("created_at", cutoff).order("id").range(from, to) as unknown as PromiseLike<Result<{ created_at: string; tasks: { project_id: string } | null }>>),
      opts.withOpenTaskCounts
        ? fetchAll<{ project_id: string }>((from, to) =>
            excludingChecklist((exclude) => {
              let q = supabase.from("tasks").select("project_id").in("project_id", ids).not("status", "in", CLOSED);
              if (exclude) q = q.eq("kind", "task");
              return q.order("id").range(from, to);
            }))
        : Promise.resolve({ rows: [] as { project_id: string }[], error: null }),
    ]);

    const required = [overdueRes, ticketsRes, taskActivityRes, logActivityRes, ticketActivityRes, openTaskRes];
    const failed = required.find((r) => r.error);
    if (failed) {
      console.warn("[projects nav] risk signals unavailable:", failed.error?.message);
      return null;
    }

    for (const r of overdueRes.rows) bump(overdue, r.project_id);
    for (const r of openTaskRes.rows) bump(openTasks, r.project_id);
    for (const t of ticketsRes.rows) {
      if (!t.project_id) continue;
      bump(openTickets, t.project_id);
      if (isTicketStale(t, today, now, thresholds)) bump(staleTickets, t.project_id);
    }
    for (const t of ticketActivityRes.rows) if (t.project_id) touch(t.project_id, t.updated_at);
    for (const r of taskActivityRes.rows) touch(r.project_id, r.updated_at);
    for (const r of logActivityRes.rows) if (r.project_id) touch(r.project_id, r.created_at);
    if (!commentRes.error) for (const r of commentRes.rows) if (r.tasks) touch(r.tasks.project_id, r.created_at);
  }

  const signals = new Map<string, ProjectSignals>();
  for (const p of projects) {
    const s = {
      overdueTasks: overdue.get(p.id) ?? 0,
      openTickets: openTickets.get(p.id) ?? 0,
      staleTickets: staleTickets.get(p.id) ?? 0,
      lastActivityAt: lastActivity.get(p.id) ?? null,
    };
    signals.set(p.id, {
      ...s,
      reasons: riskReasons({
        status: p.status,
        overdueTasks: s.overdueTasks,
        staleTickets: s.staleTickets,
        recentActivity: s.lastActivityAt !== null,
        createdRecently: p.created_at >= cutoff,
      }),
    });
  }
  return { signals, openTasks };
}

export type NavTotals = {
  projects: NavProject[];
  byClassification: Record<ClassificationTabId, number>;
  /** Alphabetical. */
  customers: { customer_id: string; company_name: string; total: number }[];
};

export type NavRisk = {
  /** False when signals are unavailable — badges and "At risk only" are hidden. */
  available: boolean;
  byClassification: Record<ClassificationTabId, number>;
  byCustomer: Record<string, number>;
  atRiskProjectIds: string[];
};

/** Visible projects + totals per classification / customer. One paged query; per-request memoised. */
export const loadNavProjects = cache(async (userId: string, role: string | null): Promise<NavTotals> => {
  const supabase = await createClient();
  const projects = await loadVisibleProjects(supabase, userId, role);

  const byClassification = Object.fromEntries(CLASSIFICATION_TABS.map((t) => [t.id, 0])) as Record<ClassificationTabId, number>;
  const byCustomer = new Map<string, { customer_id: string; company_name: string; total: number }>();
  for (const p of projects) {
    for (const tab of p.tabs) byClassification[tab] += 1;
    const c = byCustomer.get(p.customer_id) ?? { customer_id: p.customer_id, company_name: p.company_name, total: 0 };
    c.total += 1;
    byCustomer.set(p.customer_id, c);
  }
  return {
    projects,
    byClassification,
    customers: [...byCustomer.values()].sort((a, b) => a.company_name.localeCompare(b.company_name)),
  };
});

/** At-risk counts for the panels. Pages pass this promise down un-awaited (except "At risk only"). */
export const loadNavRisk = cache(async (userId: string, role: string | null): Promise<NavRisk> => {
  const { projects } = await loadNavProjects(userId, role);
  const supabase = await createClient();
  const result = await loadProjectSignals(supabase, projects);
  const byClassification = Object.fromEntries(CLASSIFICATION_TABS.map((t) => [t.id, 0])) as Record<ClassificationTabId, number>;
  const byCustomer: Record<string, number> = {};
  if (!result) return { available: false, byClassification, byCustomer, atRiskProjectIds: [] };

  const atRiskProjectIds: string[] = [];
  for (const p of projects) {
    if (!result.signals.get(p.id)?.reasons.length) continue;
    atRiskProjectIds.push(p.id);
    for (const tab of p.tabs) byClassification[tab] += 1;
    byCustomer[p.customer_id] = (byCustomer[p.customer_id] ?? 0) + 1;
  }
  return { available: true, byClassification, byCustomer, atRiskProjectIds };
});

export type RecentCustomer = {
  customer_id: string;
  company_name: string;
  total: number;
  /** Most recently opened project of this customer; null = only picked in the panel. */
  lastProjectName: string | null;
};

const RECENT_LIMIT = 5;
const MISSING_TABLE = new Set(["42P01", "PGRST205"]);

/**
 * Up to 5 visible customers by the viewer's latest access: the newer of any of their projects'
 * project_views (task 416) and customer_views (migration 196). Either table missing → ignored.
 */
export async function loadRecentCustomers(userId: string, totals: NavTotals): Promise<RecentCustomer[]> {
  const supabase = await createClient();
  const [projectViews, customerViews] = await Promise.all([
    loadViewStats(supabase, userId),
    fetchAll<{ customer_id: string; last_accessed_at: string }>((from, to) =>
      // customer_views isn't in the generated Database types until `supabase gen types` re-runs.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any).from("customer_views").select("customer_id, last_accessed_at").eq("user_id", userId)
        .order("customer_id").range(from, to) as PromiseLike<Result<{ customer_id: string; last_accessed_at: string }>>),
  ]);
  if (customerViews.error && !MISSING_TABLE.has(customerViews.error.code ?? "")) {
    console.warn("[projects nav] customer_views unavailable:", customerViews.error.message);
  }

  // Per customer: latest access of any kind (`at`) and the most recently opened project.
  const latest = new Map<string, { at: string; projectAt: string; projectName: string | null }>();
  const entry = (id: string) => latest.get(id) ?? latest.set(id, { at: "", projectAt: "", projectName: null }).get(id)!;
  for (const p of totals.projects) {
    const viewedAt = projectViews.get(p.id)?.lastAccessedAt;
    if (!viewedAt) continue;
    const e = entry(p.customer_id);
    if (viewedAt > e.projectAt) { e.projectAt = viewedAt; e.projectName = p.name; }
    if (viewedAt > e.at) e.at = viewedAt;
  }
  for (const v of customerViews.error ? [] : customerViews.rows) {
    const e = entry(v.customer_id);
    if (v.last_accessed_at > e.at) e.at = v.last_accessed_at;
  }

  const byId = new Map(totals.customers.map((c) => [c.customer_id, c]));
  return [...latest.entries()]
    .filter(([id]) => byId.has(id))
    .sort(([, a], [, b]) => b.at.localeCompare(a.at))
    .slice(0, RECENT_LIMIT)
    .map(([id, v]) => ({ ...byId.get(id)!, lastProjectName: v.projectName }));
}
