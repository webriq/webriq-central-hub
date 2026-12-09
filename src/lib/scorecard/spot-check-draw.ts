import { adminClient } from "@/lib/supabase/admin";
import { loadTestScope, notInList } from "@/lib/test-data";
import { manilaDate } from "./deadline";
import { deliveryOf, itemsFromTree, r8Flags, type TreeRow } from "./ontime";
import { MeasureUnavailable, fetchAll, raise } from "./paginate";
import { loadHolidaySet, loadProjects, loadStatusEvents } from "./measures/data";
import { loadTicketFacts } from "./measures/inbox-facts";
import { scopeQuarterOf } from "./project-scope";
import {
  addBusinessDays, autoLines, monthKey, pickSample, sampleSize, shiftMonth, workTypeOf, type SpotEntityType, type TemplateLine, type WorkType,
} from "./spot-check";

// Task 525 — the monthly draw (D6, R14, R20). Server only: team-wide reads with adminClient inside src/lib/scorecard/** (CLAUDE.md exception),
// test data excluded with loadTestScope(); the inserts are the only writes and use the service role (the cron route).

export type Candidate = { entity_type: SpotEntityType; entity_id: string; project_id: string | null; work_type: WorkType; r8: boolean };

type TaskRow = {
  id: string; project_id: string; parent_task_id: string | null; status: string; kind: "task" | "checklist";
  due_date: string | null; baseline_due_date: string | null; completed_on: string | null; updated_at: string;
};

/** First and last Manila day of a "YYYY-MM" month. */
export function monthBounds(month: string): { start: string; end: string } {
  const start = `${month.slice(0, 7)}-01`;
  const next = `${shiftMonth(month, 1)}-01`;
  return { start, end: new Date(Date.parse(`${next}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) };
}

/**
 * Last month's closed work (D6 population): items whose FIRST move to a delivered status falls in the month (519's DELIVERED sets, with
 * deliveryOf's completed_on fallback for rows delivered before status_events existed). Lowest-level dated tasks (itemsFromTree, R17) plus R8
 * leaves (no date anywhere above), Phase 1 checklist tasks and programme deliverables of confirmed programmes, and inbox tickets by final
 * close. Cancelled rows and test data are excluded.
 */
export async function loadPopulation(month: string, now: Date = new Date()): Promise<Candidate[]> {
  const { start, end } = monthBounds(month);
  const inMonth = (iso: string | null) => !!iso && manilaDate(iso) >= start && manilaDate(iso) <= end;
  const scope = await loadTestScope();
  const projects = await loadProjects({ quarter: scopeQuarterOf(start) }); // task 597: the draw honours the quarter's project list
  const out: Candidate[] = [];

  // tasks: a delivery in the month means the row was touched on or after its first day, so older rows can be skipped before the event read
  const all = await fetchAll<TaskRow>("tasks", (from, to) =>
    adminClient.from("tasks")
      .select("id, project_id, parent_task_id, status, kind, due_date, baseline_due_date, completed_on, updated_at")
      .not("project_id", "in", notInList(scope.projectIds)).order("id").range(from, to),
  );
  const live = all.filter((t) => t.status !== "cancelled" && projects.has(t.project_id));
  const plain = live.filter((t) => t.kind === "task");
  const dateOf = (t: TaskRow) => t.baseline_due_date ?? t.due_date;
  const tree: TreeRow[] = plain.map((t) => ({ id: t.id, parent_task_id: t.parent_task_id, due_date: dateOf(t) }));
  const flagged = new Set(r8Flags(tree));
  const wanted = new Set([...itemsFromTree(tree), ...flagged]);
  const recent = (t: TaskRow) => t.updated_at >= `${start}T00:00:00+08:00`;
  const taskRows = [...plain.filter((t) => wanted.has(t.id)), ...live.filter((t) => t.kind === "checklist" && projects.get(t.project_id)?.kickoff_confirmed_at)].filter(recent);
  const taskEvents = await loadStatusEvents("task", taskRows.map((t) => t.id));
  for (const t of taskRows) {
    const { at } = deliveryOf(taskEvents.get(t.id) ?? [], "task", { status: t.status, completedAt: t.completed_on, updatedAt: t.updated_at });
    if (!inMonth(at)) continue;
    out.push({
      entity_type: "task", entity_id: t.id, project_id: t.project_id, work_type: workTypeOf("task", t.kind === "checklist", false), r8: flagged.has(t.id),
    });
  }

  // programme deliverables of confirmed programmes
  const deliverables = await fetchAll<{ id: string; project_id: string; status: string; completed_at: string | null; updated_at: string }>("project_deliverables", (from, to) =>
    adminClient.from("project_deliverables").select("id, project_id, status, completed_at, updated_at")
      .eq("source", "programme").not("project_id", "in", notInList(scope.projectIds)).order("id").range(from, to),
  );
  const liveDel = deliverables.filter((d) => projects.get(d.project_id)?.kickoff_confirmed_at && d.updated_at >= `${start}T00:00:00+08:00`);
  const delEvents = await loadStatusEvents("project_deliverable", liveDel.map((d) => d.id));
  for (const d of liveDel) {
    const { at } = deliveryOf(delEvents.get(d.id) ?? [], "deliverable", { status: d.status, completedAt: d.completed_at, updatedAt: d.updated_at });
    if (!inMonth(at)) continue;
    out.push({ entity_type: "project_deliverable", entity_id: d.id, project_id: d.project_id, work_type: workTypeOf("project_deliverable", false, true), r8: false });
  }

  // inbox tickets by FINAL close (loadTicketFacts already excludes test customers)
  for (const t of await loadTicketFacts({ start, end }, now)) {
    if (!inMonth(t.finalClose)) continue;
    out.push({ entity_type: "inbox", entity_id: t.id, project_id: null, work_type: workTypeOf("inbox", false, false), r8: false });
  }
  return out;
}

export type DrawResult = {
  month: string; // sampled month "YYYY-MM"
  already_drawn: boolean;
  population: number;
  sample_size: number;
  inserted: number;
  due_on: string;
};

async function templates(): Promise<Map<string, TemplateLine[]>> {
  const { data, error } = await adminClient.from("checklist_templates").select("work_type, lines").eq("active", true);
  if (error) raise(error, "checklist_templates");
  return new Map((data ?? []).map((r) => [r.work_type as string, r.lines as TemplateLine[]]));
}

/**
 * Task 581 — whether a sampled month ("YYYY-MM") is fully drawn: its spot_checks row exists AND every sampled item is stored. A half-written
 * draw (a crash between the two inserts) is NOT complete, so the cron's retry window still calls drawSpotCheck, which completes it.
 */
export async function monthFullyDrawn(month: string): Promise<boolean> {
  const key = monthKey(month);
  const { data, error } = await adminClient.from("spot_checks").select("sample_size").eq("month", key).maybeSingle();
  if (error) raise(error, "spot_checks");
  if (!data) return false;
  const { count, error: e } = await adminClient.from("spot_check_items").select("id", { count: "exact", head: true }).eq("month", key);
  if (e) raise(e, "spot_check_items");
  return (count ?? 0) >= data.sample_size;
}

/**
 * Draws the sample for a sampled month ("YYYY-MM"). Idempotent (R14): a month that already has a spot_checks row keeps its sample and
 * recomputes nothing (the population can only change by edits made after the draw). Only a half-written draw (fewer stored items than
 * sample_size, e.g. a crash between the two inserts) is completed, from the same deterministic order, with `on conflict do nothing`.
 */
export async function drawSpotCheck(month: string, now: Date = new Date()): Promise<DrawResult> {
  const key = monthKey(month);
  const sampled = key.slice(0, 7);
  const existing = await adminClient.from("spot_checks").select("month, due_on, population, sample_size").eq("month", key).maybeSingle();
  if (existing.error) raise(existing.error, "spot_checks");
  let row = existing.data;
  let fresh = false;

  const tmpl = await templates();
  if (tmpl.size === 0) throw new MeasureUnavailable("checklist_templates: no active templates");

  let population: Candidate[] | null = null;
  if (!row) {
    population = await loadPopulation(sampled, now);
    const today = manilaDate(now.toISOString());
    const due_on = addBusinessDays(today, 8, await loadHolidaySet(today, addBusinessDays(today, 14)));
    const ins = await adminClient.from("spot_checks")
      .upsert({ month: key, drawn_at: now.toISOString(), due_on, population: population.length, sample_size: sampleSize(population.length) }, { onConflict: "month", ignoreDuplicates: true })
      .select("month, due_on, population, sample_size");
    if (ins.error) raise(ins.error, "spot_checks");
    row = ins.data?.[0] ?? null;
    fresh = !!row; // null = another run won the race; fall through as "already drawn"
    if (!row) {
      const again = await adminClient.from("spot_checks").select("month, due_on, population, sample_size").eq("month", key).single();
      if (again.error) raise(again.error, "spot_checks");
      row = again.data;
    }
  }

  const stored = await adminClient.from("spot_check_items").select("id", { count: "exact", head: true }).eq("month", key);
  if (stored.error) raise(stored.error, "spot_check_items");
  let inserted = 0;
  if (fresh || (stored.count ?? 0) < row.sample_size) {
    population ??= await loadPopulation(sampled, now);
    const picked = pickSample(population, sampled).slice(0, row.sample_size);
    const rows = picked.flatMap((c) => {
      const lines = tmpl.get(c.work_type);
      if (!lines) return [];
      const a = autoLines(c.r8, lines);
      return [{ month: key, entity_type: c.entity_type, entity_id: c.entity_id, project_id: c.project_id, work_type: c.work_type, lines, auto: a.auto, results: a.results }];
    });
    for (let i = 0; i < rows.length; i += 200) {
      const res = await adminClient.from("spot_check_items").upsert(rows.slice(i, i + 200), { onConflict: "month,entity_type,entity_id", ignoreDuplicates: true }).select("id");
      if (res.error) raise(res.error, "spot_check_items");
      inserted += res.data?.length ?? 0;
    }
  }
  return { month: sampled, already_drawn: !fresh, population: row.population, sample_size: row.sample_size, inserted, due_on: row.due_on };
}
