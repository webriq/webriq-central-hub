import { adminClient } from "@/lib/supabase/admin";
import { buildItemHref } from "@/lib/projects/deep-links";
import { manilaDate } from "../deadline";
import { fetchAll, fetchByIds } from "../paginate";
import type { AcceptanceOutcome, ReturnReason } from "../acceptance";
import { loadProjects, projectHref } from "./data";
import { scopeQuarterOf } from "../project-scope";
import type { MeasurePeriod } from "./types";

// Task 523 — the client outcomes recorded in a period, with their task / ticket, for the first-pass and rework loaders.
// Team-wide read (R19: the score is the same for every viewer; rows are limited per viewer afterwards). adminClient is allowed in
// src/lib/scorecard/**. Test data is excluded: loadProjects() leaves out test projects and projects of test customers, and an entity
// whose project is not in that map is dropped. Checklist rows are never reviewed (migration 223) and are dropped here as well.

export type ReviewRow = {
  id: string;
  entity_type: "task" | "ticket";
  entity_id: string;
  submission_no: number;
  outcome: AcceptanceOutcome;
  return_reason: ReturnReason | null;
  note: string | null;
  recorded_at: string;
  display_id: string | null;
  title: string;
  project: string | null;
  project_id: string;
  href: string | null;
};

// Manila is UTC+8 all year (no daylight saving): a Manila date is a fixed-offset window.
const manilaStart = (d: string) => `${d}T00:00:00+08:00`;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Reviews recorded in the period (Manila dates, inclusive), oldest first. A missing table surfaces as MeasureUnavailable (42P01). */
export async function loadReviews(period: MeasurePeriod): Promise<ReviewRow[]> {
  const raw = await fetchAll<{
    id: string; entity_type: "task" | "ticket"; entity_id: string; submission_no: number; outcome: AcceptanceOutcome;
    return_reason: ReturnReason | null; note: string | null; recorded_at: string;
  }>("acceptance_reviews", (from, to) =>
    adminClient
      .from("acceptance_reviews")
      .select("id, entity_type, entity_id, submission_no, outcome, return_reason, note, recorded_at")
      .gte("recorded_at", manilaStart(period.start))
      .lt("recorded_at", manilaStart(nextDay(period.end)))
      .order("recorded_at").order("id")
      .range(from, to),
  );
  if (raw.length === 0) return [];
  const projects = await loadProjects({ quarter: scopeQuarterOf(period.end) }); // task 597: only the projects that count this quarter
  const taskIds = raw.filter((r) => r.entity_type === "task").map((r) => r.entity_id);
  const ticketIds = raw.filter((r) => r.entity_type === "ticket").map((r) => r.entity_id);
  type Ent = { id: string; project_id: string | null; title: string; display_id: string | null; kind?: string };
  const tasks = await fetchByIds<Ent>("tasks", taskIds, (chunk, from, to) =>
    adminClient.from("tasks").select("id, project_id, title, display_id, kind").in("id", chunk).order("id").range(from, to));
  const tickets = await fetchByIds<Ent>("tickets", ticketIds, (chunk, from, to) =>
    adminClient.from("tickets").select("id, project_id, title, display_id").in("id", chunk).order("id").range(from, to));
  const task = new Map(tasks.map((t) => [t.id, t]));
  const ticket = new Map(tickets.map((t) => [t.id, t]));

  const rows: ReviewRow[] = [];
  for (const r of raw) {
    const e = (r.entity_type === "task" ? task : ticket).get(r.entity_id);
    if (!e || !e.project_id || e.kind === "checklist") continue;
    const p = projects.get(e.project_id);
    if (!p) continue; // test data (or a deleted project): never counted
    rows.push({
      ...r,
      display_id: e.display_id,
      title: e.title,
      project: p.name,
      project_id: e.project_id,
      href: buildItemHref(projectHref(p), r.entity_type, e.display_id),
    });
  }
  return rows;
}

export const recordedOn = (r: Pick<ReviewRow, "recorded_at">) => manilaDate(r.recorded_at);
