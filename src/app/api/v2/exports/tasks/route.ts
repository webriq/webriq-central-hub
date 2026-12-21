import { NextResponse, type NextRequest } from "next/server";
import { excludingChecklist } from "@/lib/tasks/exclude-checklist";
import { applyTaskListFilters } from "@/lib/list-filters/list-query";
import { loadTaskHours } from "@/lib/tasks/hours-totals";
import { EXPORT_PAGE_SIZE, EXPORT_ROW_CAP } from "@/lib/exports/created-range";
import type { TaskExportRow } from "@/lib/exports/columns";
import {
  absoluteItemLink, exportFailed, exportPageResponse, loadProfileNames, readExportRequest, tooManyResponse, type ExportProjectEmbed,
} from "@/lib/exports/server";

// GET /api/v2/exports/tasks (task 665) — one page (1,000 rows) of the Quick Links › Tasks export: the list page's own filters
// (`search`, `due`, `assignee`, `project`) + `created_from` (inclusive) / `created_to` (exclusive) + `offset`. Ordered
// created_at desc, id desc so pages are stable; the page's `sort=` is ignored. Session client only, so RLS hides exactly what the
// list hides (test data included). Same role gate as `dashboard/tasks/page.tsx`. The browser loops until `nextOffset` is null.

type TaskRow = {
  id: string;
  title: string;
  display_id: string | null;
  status: string;
  priority: string | null;
  assignees: string[] | null;
  start_date: string | null;
  due_date: string | null;
  estimate_hours: number | null;
  completed_on: string | null;
  created_at: string;
  updated_at: string | null;
  projects: ExportProjectEmbed;
};

const SELECT =
  "id, title, display_id, status, priority, assignees, start_date, due_date, estimate_hours, completed_on, created_at, updated_at, projects(project_id, external_project_id, name, customer_id)";

export async function GET(req: NextRequest) {
  const ctx = await readExportRequest(req.nextUrl);
  if (ctx instanceof NextResponse) return ctx;
  const { supabase, role, search, listFilters, today, createdFrom, createdTo, offset } = ctx;
  if (role !== "admin" && role !== "super_admin" && role !== "pm") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data, count, error } = await excludingChecklist((exclude) => {
    let query = supabase.from("tasks").select(SELECT, { count: "exact" });
    if (exclude) query = query.eq("kind", "task");
    query = applyTaskListFilters(query, { search, listFilters, today });
    if (createdFrom) query = query.gte("created_at", createdFrom);
    if (createdTo) query = query.lt("created_at", createdTo);
    return query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + EXPORT_PAGE_SIZE - 1);
  });
  if (error) return exportFailed("tasks", error.message);
  const rows = (data ?? []) as unknown as TaskRow[];
  const total = count ?? 0;
  // Over the cap: answer before the per-row lookups, and send no rows.
  if (total > EXPORT_ROW_CAP) return tooManyResponse(total);

  const [{ hours, error: hoursError }, names] = await Promise.all([
    loadTaskHours(supabase, rows.map((r) => r.id)),
    loadProfileNames(rows.flatMap((r) => r.assignees ?? [])),
  ]);
  if (hoursError) return exportFailed("tasks", hoursError);

  const origin = req.nextUrl.origin;
  const out: TaskExportRow[] = rows.map((t) => ({
    id: t.id,
    displayId: t.display_id,
    title: t.title,
    projectName: t.projects?.name ?? null,
    customerId: t.projects?.customer_id ?? null,
    status: t.status,
    priority: t.priority,
    assigneeNames: (t.assignees ?? []).map((id) => names.get(id) ?? "Unknown"),
    startDate: t.start_date,
    dueDate: t.due_date,
    estimateHours: t.estimate_hours === null ? null : Number(t.estimate_hours),
    hoursLogged: hours[t.id] ?? 0,
    completedOn: t.completed_on,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    link: absoluteItemLink(origin, t.projects, "task", t.display_id),
  }));

  return exportPageResponse(out, total, offset);
}
