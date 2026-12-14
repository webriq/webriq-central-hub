import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import { parseDateChange } from "@/lib/scorecard/deadline";
import { applyDueDate, loadCommittedDate } from "@/lib/scorecard/set-due-date";
import { MILESTONE_COLS, visiblePhases } from "@/lib/projects/work-breakdown-visibility";

const VALID_STATUS = ["planned", "active", "completed"] as const;
const NAME_MAX = 200;
type MilestoneUpdate = Database["public"]["Tables"]["project_phases"]["Update"];

// PATCH /api/v2/milestones/[milestoneId]  — update (PM/Admin via RLS)
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ milestoneId: string }> }
) {
  const { milestoneId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const patch: MilestoneUpdate = { updated_at: new Date().toISOString() };
  if (typeof body.name === "string") {
    const name = body.name.trim();
    if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
    if (name.length > NAME_MAX) {
      return NextResponse.json({ error: `name must be ${NAME_MAX} characters or fewer` }, { status: 400 });
    }
    patch.name = name;
  }
  if (typeof body.description === "string") patch.description = body.description.trim() || null;
  // Task 512 — a non-programme phase's due date goes through set_due_date() (date + reason in one transaction, logged in
  // deadline_changes; baseline set once). Programme phases (source = 'programme') keep today's plain update: their baseline and
  // log belong to task 532 (kickoff RPC), and set_due_date() refuses them. `dueDate` is applied after the checks below.
  let dueDate: string | null | undefined;
  let dateChange: ReturnType<typeof parseDateChange> | null = null;
  if ("due_date" in body) {
    dueDate = body.due_date || null;
    dateChange = parseDateChange(body.date_change);
    if (!dateChange.ok) return NextResponse.json({ error: dateChange.error }, { status: 400 });
  }
  if ("start_date" in body) patch.start_date = body.start_date || null;
  if (typeof body.position === "number") patch.position = body.position;
  if (typeof body.status === "string") {
    if (!(VALID_STATUS as readonly string[]).includes(body.status)) {
      return NextResponse.json({ error: "invalid status" }, { status: 400 });
    }
    patch.status = body.status as (typeof VALID_STATUS)[number];
  }

  // Task 412 — date-order check against the merged row when either date is patched.
  if ("start_date" in patch || dueDate !== undefined) {
    const { data: current } = await visiblePhases(supabase
      .from("project_phases")
      .select("start_date, due_date")
      .eq("id", milestoneId))
      .maybeSingle();
    if (!current) return NextResponse.json({ error: "Milestone not found" }, { status: 404 });
    const start = "start_date" in patch ? patch.start_date : current.start_date;
    const due = dueDate !== undefined ? dueDate : current.due_date;
    if (start && due && start > due) {
      return NextResponse.json({ error: "start date must be on or before due date" }, { status: 400 });
    }
  }

  let dueDateSaved = false;
  if (dueDate !== undefined && dateChange?.ok) {
    const { data: phase } = await supabase.from("project_phases").select("source").eq("id", milestoneId).maybeSingle();
    if (!phase) return NextResponse.json({ error: "Milestone not found" }, { status: 404 });
    if (phase.source === "programme") {
      patch.due_date = dueDate; // task 532 owns programme dates (baseline at kickoff, log); unchanged behaviour until then
    } else {
      const applied = await applyDueDate(supabase, "project_phase", milestoneId, dueDate, dateChange.value);
      if (!applied.ok) return NextResponse.json(applied.body, { status: applied.status });
      dueDateSaved = true;
    }
  }

  const { data, error } = await visiblePhases(supabase
    .from("project_phases")
    .update(patch)
    .eq("id", milestoneId))
    .select(MILESTONE_COLS)
    .single();

  if (error) {
    console.error("[api/v2/milestones/[id]] patch failed:", error.message);
    if (dueDateSaved) {
      const notSaved = Object.keys(patch).filter((k) => k !== "updated_at");
      return NextResponse.json({ error: "Due date saved, but the other fields were not", saved: ["due_date"], not_saved: notSaved }, { status: 500 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json(dueDateSaved ? { ...data, committed_date: await loadCommittedDate(supabase, "project_phase", milestoneId) } : data);
}

// DELETE /api/v2/milestones/[milestoneId]  — delete (PM/Admin via RLS)
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ milestoneId: string }> }
) {
  const { milestoneId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { error } = await visiblePhases(supabase.from("project_phases").delete().eq("id", milestoneId));
  if (error) {
    console.error("[api/v2/milestones/[id]] delete failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
