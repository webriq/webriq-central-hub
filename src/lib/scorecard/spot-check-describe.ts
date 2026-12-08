import { adminClient } from "@/lib/supabase/admin";
import { fetchByIds } from "./paginate";
import { inboxHref, loadProjects, projectHref, taskHref } from "./measures/data";
import type { SpotEntityType } from "./spot-check";

// Task 525 — what a sampled entity is called and where it lives (display id, title, project name, href), for the review list and the
// process measure's item list. Team-wide read (adminClient, scorecard exception); callers only pass items the viewer may see (R19).

export type Described = { display_id: string | null; title: string; project: string | null; href: string | null };

export async function describeEntities(items: readonly { entity_type: SpotEntityType; entity_id: string }[]): Promise<Map<string, Described>> {
  const out = new Map<string, Described>();
  const ids = (t: SpotEntityType) => items.filter((i) => i.entity_type === t).map((i) => i.entity_id);
  const projects = await loadProjects();

  const tasks = await fetchByIds<{ id: string; project_id: string | null; title: string; display_id: string | null }>("tasks", ids("task"), (chunk, from, to) =>
    adminClient.from("tasks").select("id, project_id, title, display_id").in("id", chunk).order("id").range(from, to));
  for (const t of tasks) {
    const p = t.project_id ? projects.get(t.project_id) : undefined;
    out.set(`task:${t.id}`, { display_id: t.display_id, title: t.title, project: p?.name ?? null, href: taskHref(p, t.display_id) });
  }
  const dels = await fetchByIds<{ id: string; project_id: string; name: string }>("project_deliverables", ids("project_deliverable"), (chunk, from, to) =>
    adminClient.from("project_deliverables").select("id, project_id, name").in("id", chunk).order("id").range(from, to));
  for (const d of dels) {
    const p = projects.get(d.project_id);
    out.set(`project_deliverable:${d.id}`, { display_id: null, title: d.name, project: p?.name ?? null, href: projectHref(p) });
  }
  const inbox = await fetchByIds<{ id: string; ticket_id: string; subject: string }>("inbox", ids("inbox"), (chunk, from, to) =>
    adminClient.from("inbox").select("id, ticket_id, subject").in("id", chunk).order("id").range(from, to));
  for (const i of inbox) out.set(`inbox:${i.id}`, { display_id: i.ticket_id, title: i.subject, project: null, href: inboxHref(i.id) });
  return out;
}
