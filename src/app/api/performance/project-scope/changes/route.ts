import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { guardProjectScope } from "@/lib/scorecard/project-scope-guard";
import { manilaDate } from "@/lib/scorecard/deadline";
import { quarterOf } from "@/lib/scorecard/quarter";
import { periodForKey } from "@/lib/scorecard/compose";

type LogRow = { id: number; quarter: string; project_id: string; counts: boolean; reason: string | null; set_by: string | null; set_at: string };

// Task 597 — GET: the CURRENT quarter's list changes that carry a reason (a change made after the quarter started), newest first, for the
// Exceptions page. Admins and PMs only. A missing table (migration 234) returns an empty list.
export async function GET() {
  const guard = await guardProjectScope();
  if (guard instanceof NextResponse) return guard;
  const quarter = quarterOf(manilaDate(new Date().toISOString()));
  const start = quarter ? periodForKey(quarter)?.start : null;
  if (!quarter || !start) return NextResponse.json({ quarter: null, changes: [] });

  // Session reads throughout: admins and PMs read the log, projects and profiles under RLS (migration 234).
  const supabase = await createClient();
  const db = supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { not: (c: string, o: string, v: null) => { order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => PromiseLike<{ data: LogRow[] | null; error: { code?: string; message: string } | null }> } } } } } };
  const { data, error } = await db.from("performance_project_scope_log").select("id, quarter, project_id, counts, reason, set_by, set_at").eq("quarter", quarter).not("reason", "is", null).order("set_at", { ascending: false }).limit(200);
  if (error) {
    if ((error.code === "42P01" || error.code === "PGRST205")) return NextResponse.json({ quarter, changes: [] });
    console.error("[api/performance/project-scope/changes] read failed:", error.message);
    return NextResponse.json({ error: "Failed to load" }, { status: 500 });
  }
  const rows = data ?? [];
  const projectIds = [...new Set(rows.map((r) => r.project_id))];
  const userIds = [...new Set(rows.map((r) => r.set_by).filter((x): x is string => !!x))];
  const [projects, people] = await Promise.all([
    projectIds.length ? supabase.from("projects").select("id, name, project_id").in("id", projectIds) : { data: [] },
    userIds.length ? supabase.from("profiles").select("id, full_name").in("id", userIds) : { data: [] },
  ]);
  const pName = new Map((projects.data ?? []).map((p) => [p.id, p.name as string]));
  const uName = new Map((people.data ?? []).map((p) => [p.id, (p.full_name as string | null) ?? null]));
  return NextResponse.json({
    quarter,
    changes: rows.map((r) => ({ id: r.id, project: pName.get(r.project_id) ?? "Unknown project", counts: r.counts, reason: r.reason, by: (r.set_by && uName.get(r.set_by)) || null, at: r.set_at })),
  });
}
