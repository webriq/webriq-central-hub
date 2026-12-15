import { asTestRole } from "@/lib/test-data";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { getInternalDeliverable, internalDeliverablesForSubPhase, getDeliverable } from "@/config/customer-phases";
import { notifyProjectMembers } from "@/lib/notifications";
import { getProgrammeDeliverable } from "@/lib/programme/store";
import { deriveSubPhaseStatus, type ChecklistStatus } from "@/lib/programme/checklist-tasks";
import { syncChecklistTask } from "@/lib/programme/checklist-store";
import { projectResolverHref } from "@/app/(hub)/projects/_classification-tabs";

const STATUSES = ["pending", "in_progress", "done"];

// Status cycling for Bert's internal-only deliverables (QBR 2.3) — never shown to PM/dev/hr.
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; deliverableKey: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: profileRow } = await supabase.from("profiles").select("role, full_name").eq("id", user.id).maybeSingle()

    const profile = await asTestRole(profileRow, user.id, { projectId: (await params).projectId }); // task 476
    if (!profile?.role || can(await loadPermissions(profile.role), "programme.update_deliverables") !== "all") {
      return NextResponse.json({ error: "Not permitted to update internal deliverables" }, { status: 403 });
    }

    const body = await request.json();
    const status = body?.status;
    if (!STATUSES.includes(status)) {
      return NextResponse.json({ error: "status must be one of pending, in_progress, done" }, { status: 400 });
    }

    const { projectId, deliverableKey } = await params;
    const internalConfig = getInternalDeliverable(deliverableKey);
    if (!internalConfig) {
      return NextResponse.json({ error: "Unknown internal deliverable" }, { status: 400 });
    }

    // Upsert rather than a strict update — a project seeded before this deliverable_key existed
    // in INTERNAL_DELIVERABLES (i.e. its backfill migration hasn't run yet, or hasn't run at
    // all) would otherwise have 0 matching rows here, and .single() throws PGRST116 on an
    // empty result instead of creating the row on first toggle.
    // Task 509e N5: never send an explicit created_at here. The onboarding_internal_deliverables guard (migration 251) refuses any
    // created_at other than now() on INSERT for key holders, and an upsert can take the INSERT path.
    const { data, error } = await supabase
      .from("onboarding_internal_deliverables")
      .upsert(
        { project_id: projectId, deliverable_key: deliverableKey, status, updated_at: new Date().toISOString() },
        { onConflict: "project_id,deliverable_key" }
      )
      .select()
      .single();

    if (error) {
      console.error("PATCH .../internal-deliverables/[deliverableKey] error:", error);
      return NextResponse.json({ error: "Failed to update internal deliverable" }, { status: 500 });
    }

    // Task 434: mirror onto the checklist `tasks` row (dual-write; a no-op for a project that has none yet).
    await syncChecklistTask(supabase, projectId, deliverableKey, status);

    // Auto-derive the parent deliverable's status from all sibling internal checklist items —
    // status is no longer manually toggled for sub-phases that have a checklist (task 127).
    let updatedDeliverable = null;
    const siblingKeys = internalDeliverablesForSubPhase(internalConfig.subPhaseKey).map((d) => d.key);
    const { data: siblings } = await supabase
      .from("onboarding_internal_deliverables")
      .select("status")
      .eq("project_id", projectId)
      .in("deliverable_key", siblingKeys);

    const computedStatus = deriveSubPhaseStatus((siblings ?? []).map((s) => s.status as ChecklistStatus));

    const currentDeliverable = await getProgrammeDeliverable(supabase, projectId, 1, internalConfig.subPhaseKey);

    if (currentDeliverable && currentDeliverable.status !== computedStatus) {
      const { data: newDeliverable, error: deliverableError } = await supabase
        .from("project_deliverables")
        .update({ status: computedStatus, completed_at: computedStatus === "done" ? new Date().toISOString() : null })
        .eq("id", currentDeliverable.id)
        .select()
        .single();
      if (deliverableError) {
        console.error("PATCH .../internal-deliverables/[deliverableKey] auto-status error:", deliverableError);
      } else {
        updatedDeliverable = newDeliverable;

        // Notify only on the transition into "done" — mirrors the external deliverables route.
        // The internal checklist itself stays Bert-only; this fires on the parent deliverable
        // it derives (e.g. "kickoff"), which PM/dev already see, so it's safe to surface.
        if (computedStatus === "done") {
          const deliverableConfig = getDeliverable(1, internalConfig.subPhaseKey);
          const { data: project } = await supabase.from("projects").select("project_id, name").eq("id", projectId).maybeSingle();
          const actorName = profile.full_name ?? "Someone";
          await notifyProjectMembers(projectId, {
            type: "deliverable_complete",
            title: "Deliverable complete",
            body: `${actorName} marked "${deliverableConfig?.name ?? internalConfig.subPhaseKey}" done — Phase 1${project?.name ? ` · ${project.name}` : ""}.`,
            url: project?.project_id ? projectResolverHref(project.project_id) : undefined,
            actorId: user.id,
          });
        }
      }
    }

    return NextResponse.json({ internalDeliverable: data, deliverable: updatedDeliverable });
  } catch (err) {
    console.error("PATCH .../internal-deliverables/[deliverableKey] unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
