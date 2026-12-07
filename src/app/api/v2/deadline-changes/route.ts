import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { committedDate, type DeadlineChangeRow } from "@/lib/scorecard/deadline";
import { ENTITY_TYPES, UUID_RE, type EntityType } from "@/lib/scorecard/deadline-rpc";

const BASELINE_TABLE = { task: "tasks", ticket: "tickets", project_phase: "project_phases" } as const;

// GET /api/v2/deadline-changes?entity_type=&entity_id=  (task 512) — the baseline, the committed date and the change log of one
// entity. Session client: deadline_changes RLS (migration 219) shows only rows of entities the caller can read, test data included.
// Before the migration is applied: { items: [], unavailable: true }.
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!["admin", "super_admin", "pm", "developer"].includes(profile?.role ?? "")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const entityType = req.nextUrl.searchParams.get("entity_type") ?? "";
  const entityId = req.nextUrl.searchParams.get("entity_id") ?? "";
  if (!(ENTITY_TYPES as readonly string[]).includes(entityType) || !UUID_RE.test(entityId)) {
    return NextResponse.json({ error: "entity_type and entity_id are required" }, { status: 400 });
  }
  const type = entityType as EntityType;

  let baseline: string | null = null;
  let projectId: string | null = null;
  if (type !== "project_deliverable") {
    const { data, error } = await supabase.from(BASELINE_TABLE[type]).select("baseline_due_date, project_id").eq("id", entityId).maybeSingle();
    if (error) {
      if (error.code === "42703" || error.code === "42P01") return NextResponse.json({ baseline_due_date: null, committed_date: null, items: [], unavailable: true });
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    baseline = (data as { baseline_due_date?: string | null } | null)?.baseline_due_date ?? null;
    projectId = (data as { project_id?: string | null } | null)?.project_id ?? null;
  }
  // Task 514 (additive) — the reason dialog tells a project owner they can't approve their own change (D5), and shows
  // "Correct original date" to admin / PM only. The owner flag is read with the session client, so RLS applies.
  let viewerOwnsProject = false;
  if (projectId) {
    const { data: own } = await supabase.from("project_members").select("project_id").eq("project_id", projectId).eq("user_id", user.id).eq("is_owner", true).maybeSingle();
    viewerOwnsProject = !!own;
  }
  const canCorrectBaseline = ["admin", "super_admin", "pm"].includes(profile?.role ?? "");

  const { data: items, error } = await supabase
    .from("deadline_changes")
    .select("*")
    .eq("entity_type", type)
    .eq("entity_id", entityId)
    .order("recorded_at", { ascending: false });
  if (error) {
    if (error.code === "42703" || error.code === "42P01") return NextResponse.json({ baseline_due_date: null, committed_date: null, items: [], unavailable: true });
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({
    baseline_due_date: baseline,
    committed_date: committedDate(baseline, (items ?? []) as DeadlineChangeRow[]),
    items: items ?? [],
    project_id: projectId,
    viewer_owns_project: viewerOwnsProject,
    can_correct_baseline: canCorrectBaseline,
  });
}
