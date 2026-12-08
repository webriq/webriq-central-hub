import { adminClient } from "@/lib/supabase/admin";
import { buildItemHref } from "@/lib/projects/deep-links";
import { fetchAll, fetchByIds } from "../paginate";
import { FOR_CLIENT_APPROVAL } from "../acceptance";
import { loadProjects, projectHref } from "./data";

// Task 523 — "Client outcomes to record": exits from for_client_approval (status_events, 217) that have no acceptance_reviews row yet
// (a developer moved the work, or the outcome was not required yet). Team-wide and newest first; the route limits the rows per viewer
// (R19) and works out `can_record`. Exits exist only from 217's apply date (2026-12-07; status_events has no back-fill), so there is
// no flood of old exits. Test data and checklist rows are excluded. A missing table surfaces as MeasureUnavailable (42P01).

export type MissingOutcome = {
  exit_event_id: number;
  type: "task" | "ticket";
  id: string;
  display_id: string | null;
  title: string;
  project: string | null;
  project_id: string;
  moved_by: string | null;
  moved_at: string;
  to_status: string | null;
  href: string | null;
  /** Internal: the project's owner PMs, for can_record. Removed from responses. */
  owner_ids: string[];
};

/** All missing exits (newest first), optionally only those at or after `sinceIso`. */
export async function loadMissingOutcomes(sinceIso?: string): Promise<MissingOutcome[]> {
  const exits = await fetchAll<{ id: number; entity_type: string; entity_id: string; to_status: string | null; actor_id: string | null; at: string }>(
    "status_events", (from, to) => {
      let q = adminClient
        .from("status_events")
        .select("id, entity_type, entity_id, to_status, actor_id, at")
        .eq("from_status", FOR_CLIENT_APPROVAL)
        .neq("to_status", FOR_CLIENT_APPROVAL)
        .in("entity_type", ["task", "ticket"]);
      if (sinceIso) q = q.gte("at", sinceIso);
      return q.order("id").range(from, to);
    });
  if (exits.length === 0) return [];

  const reviewed = new Set(
    (await fetchByIds<{ exit_event_id: number }>("acceptance_reviews", exits.map((e) => String(e.id)), (chunk, from, to) =>
      adminClient.from("acceptance_reviews").select("exit_event_id").in("exit_event_id", chunk.map(Number)).order("exit_event_id").range(from, to)
    )).map((r) => r.exit_event_id),
  );
  const open = exits.filter((e) => !reviewed.has(e.id));
  if (open.length === 0) return [];

  type Ent = { id: string; project_id: string | null; title: string; display_id: string | null; kind?: string };
  const taskIds = open.filter((e) => e.entity_type === "task").map((e) => e.entity_id);
  const ticketIds = open.filter((e) => e.entity_type === "ticket").map((e) => e.entity_id);
  const tasks = await fetchByIds<Ent>("tasks", taskIds, (chunk, from, to) =>
    adminClient.from("tasks").select("id, project_id, title, display_id, kind").in("id", chunk).order("id").range(from, to));
  const tickets = await fetchByIds<Ent>("tickets", ticketIds, (chunk, from, to) =>
    adminClient.from("tickets").select("id, project_id, title, display_id").in("id", chunk).order("id").range(from, to));
  const task = new Map(tasks.map((t) => [t.id, t]));
  const ticket = new Map(tickets.map((t) => [t.id, t]));
  const projects = await loadProjects();

  const projectIds = [...new Set([...tasks, ...tickets].map((e) => e.project_id).filter((x): x is string => !!x && projects.has(x)))];
  const owners = new Map<string, string[]>();
  for (const m of await fetchByIds<{ project_id: string; user_id: string }>("project_members", projectIds, (chunk, from, to) =>
    adminClient.from("project_members").select("project_id, user_id").eq("is_owner", true).in("project_id", chunk).order("project_id").range(from, to))) {
    owners.set(m.project_id, [...(owners.get(m.project_id) ?? []), m.user_id]);
  }
  const actorIds = [...new Set(open.map((e) => e.actor_id).filter((x): x is string => !!x))];
  const names = new Map(
    (await fetchByIds<{ id: string; full_name: string | null }>("profiles", actorIds, (chunk, from, to) =>
      adminClient.from("profiles").select("id, full_name").in("id", chunk).order("id").range(from, to))).map((p) => [p.id, p.full_name]),
  );

  const out: MissingOutcome[] = [];
  for (const e of open) {
    const ent = (e.entity_type === "task" ? task : ticket).get(e.entity_id);
    if (!ent || !ent.project_id || ent.kind === "checklist") continue;
    const p = projects.get(ent.project_id);
    if (!p) continue; // test data (or a deleted project)
    out.push({
      exit_event_id: e.id, type: e.entity_type === "ticket" ? "ticket" : "task", id: e.entity_id, display_id: ent.display_id, title: ent.title, project: p.name,
      project_id: ent.project_id, moved_by: e.actor_id ? names.get(e.actor_id) ?? null : null, moved_at: e.at, to_status: e.to_status,
      href: buildItemHref(projectHref(p), e.entity_type === "ticket" ? "ticket" : "task", ent.display_id), owner_ids: owners.get(ent.project_id) ?? [],
    });
  }
  return out.sort((a, b) => b.exit_event_id - a.exit_event_id);
}
