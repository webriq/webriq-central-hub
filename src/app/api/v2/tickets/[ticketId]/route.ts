import { asTestRole } from "@/lib/test-data";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import { getTicketEditPermission } from "@/lib/tickets/permissions";
import { addProjectMember } from "@/lib/programme/phase-membership";
import { buildTicketAssigneeSync } from "@/lib/tickets/assignee-sync";
import { touchProject } from "@/lib/projects/touch-project";
import { loadPermissions } from "@/lib/permissions/load";
import { parseDateChange } from "@/lib/scorecard/deadline";
import { applyDueDate, loadCommittedDate } from "@/lib/scorecard/set-due-date";
import { FOR_CLIENT_APPROVAL, parseAcceptance } from "@/lib/scorecard/acceptance";
import { applyStatus } from "@/lib/scorecard/acceptance-rpc";
import { localizeDeskInlineImages } from "@/lib/desk/localize-inline-images";

const VALID_STATUS = ["open", "in_progress", "ready_for_qa", "testing_completed", "for_client_approval", "ready_to_merge", "post_live_qa", "closed"] as const;
const VALID_SEVERITY = ["Show stopper", "Critical", "Major", "Minor", "None"] as const;
type TicketUpdate = Database["public"]["Tables"]["tickets"]["Update"];

// Task 234 — fields an assignee-only developer (not the creator) may still touch: status.
// Tickets have no `position` column (unlike tasks — no board drag-and-drop reordering here).
const ASSIGNEE_ALLOWED_FIELDS = new Set(["status"]);
// Task 509e — who a ticket is assigned to is its own key (`tickets.assign`), no longer part of the edit tier.
const ASSIGN_FIELDS = new Set(["assignees", "assignee_id", "assignee_name", "assignee_email"]);

// PATCH /api/v2/tickets/[ticketId]
// Partial update — also the board drag-and-drop endpoint (status only, no position column on tickets).
// RLS: PM/Admin full write (issues_pm_write, migration 051); developers may write to tickets they
// created or are assigned to (issues_developer_update, migration 100) — but field/value
// restriction for the assignee-only case is enforced here, via getTicketEditPermission (single
// source of truth, shared with the client-side UI gating), mirroring
// api/v2/tasks/[taskId]/route.ts's own pattern.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> }
) {
  const { ticketId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [{ data: existingTicket }, { data: profileRow }] = await Promise.all([
    supabase.from("tickets").select("created_by, assignee_id, assignees, project_id, status").eq("id", ticketId).maybeSingle(),
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
  ]);
  if (!existingTicket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

  // Task 476 — a Test User acts as pm on a test project (D4).
  const profile = await asTestRole(profileRow, user.id, { projectId: existingTicket.project_id });
  const perm = getTicketEditPermission(profile?.role, user.id, existingTicket, await loadPermissions(profile?.role));
  if (!perm.canChangeStatus && !perm.canEditDetails && !perm.canAssign) {
    return NextResponse.json({ error: "You don't have permission to edit this ticket" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));

  // Each submitted field needs its own key: assignment fields `tickets.assign`, status the edit or assignee tier, the rest `tickets.edit`.
  const disallowed = Object.keys(body).filter((f) => (ASSIGN_FIELDS.has(f) ? !perm.canAssign : !perm.canEditDetails && !ASSIGNEE_ALLOWED_FIELDS.has(f)));
  if (disallowed.length > 0) {
    return NextResponse.json({ error: `Not permitted to edit: ${disallowed.join(", ")}` }, { status: 403 });
  }

  // Task 512 — a due-date change goes through set_due_date() (date + reason in one transaction, logged in deadline_changes;
  // baseline set once). Whether a later / cleared date needs a reason is DATE_CHANGE_REASON_REQUIRED (src/lib/scorecard/deadline.ts).
  let dueDateSaved = false;
  if (perm.canEditDetails && "due_date" in body) {
    const dc = parseDateChange(body.date_change);
    if (!dc.ok) return NextResponse.json({ error: dc.error }, { status: 400 });
    const applied = await applyDueDate(supabase, "ticket", ticketId, body.due_date || null, dc.value);
    if (!applied.ok) return NextResponse.json(applied.body, { status: applied.status });
    dueDateSaved = true;
  }

  const patch: TicketUpdate = { updated_at: new Date().toISOString() };

  if (perm.canEditDetails) {
    if (typeof body.title === "string") patch.title = body.title.trim();
    // Task 664 — copies any Desk inline images into the ticket's own image storage (Developers can't load Desk's).
    if ("description" in body) {
      patch.description = (await localizeDeskInlineImages(supabase, body.description?.trim?.() || null, existingTicket.project_id)).html;
    }
    if ("due_time" in body) patch.due_time = body.due_time || null;
    if ("notes" in body) {
      patch.notes = (await localizeDeskInlineImages(supabase, body.notes?.trim?.() || null, existingTicket.project_id)).html;
    }
    if ("flag" in body) patch.flag = body.flag?.trim?.() || null;
    if ("severity" in body) {
      if (body.severity !== null && !(VALID_SEVERITY as readonly string[]).includes(body.severity)) {
        return NextResponse.json({ error: "invalid severity" }, { status: 400 });
      }
      patch.severity = body.severity;
    }
  }
  if (perm.canAssign) {
    if ("assignee_name" in body) patch.assignee_name = body.assignee_name?.trim?.() || null;
    if ("assignee_email" in body) patch.assignee_email = body.assignee_email?.trim?.() || null;
    // Task 351 — multi-assignee (`tickets.assignees`). Prefer `assignees: []`; the scalar
    // `assignee_id`/`assignee_name` columns are derived from it. The legacy single `assignee_id`
    // branch below stays for callers not yet migrated.
    if ("assignees" in body) {
      const sync = await buildTicketAssigneeSync(supabase, body.assignees);
      patch.assignees = sync.assignees.length > 0 ? sync.assignees : null;
      patch.assignee_id = sync.assignee_id;
      patch.assignee_name = sync.assignee_name;
      patch.assignee_email = sync.assignee_email;
      // Task 287 — each assignee gets persistent project access (project_members), so it
      // survives the ticket being unassigned/deleted later. Best-effort.
      if (sync.assignees.length > 0) {
        void Promise.all(sync.assignees.map((id) => addProjectMember(existingTicket.project_id, id, user.id)))
          .catch((err) => console.error("[api/v2/tickets/[id]] project_members sync failed:", err));
      }
    } else if ("assignee_id" in body) {
      patch.assignee_id = body.assignee_id || null;
      patch.assignees = body.assignee_id ? [body.assignee_id] : null;
      if (patch.assignee_id) {
        void addProjectMember(existingTicket.project_id, patch.assignee_id, user.id)
          .catch((err) => console.error("[api/v2/tickets/[id]] project_members sync failed:", err));
      }
    }
  }
  if (typeof body.status === "string") {
    if (!(VALID_STATUS as readonly string[]).includes(body.status)) {
      return NextResponse.json({ error: "invalid status" }, { status: 400 });
    }
    if (perm.allowedStatusValues !== "all" && !perm.allowedStatusValues.includes(body.status)) {
      return NextResponse.json({ error: "Not permitted to set this status" }, { status: 403 });
    }
    patch.status = body.status;
  }

  // Task 523 — leaving for_client_approval goes through set_status_with_acceptance() (status + the client's outcome in one
  // transaction); every other status change stays in the plain update below. See api/v2/tasks/[taskId]/route.ts.
  let statusSaved = false;
  if (patch.status && existingTicket.status === FOR_CLIENT_APPROVAL && patch.status !== FOR_CLIENT_APPROVAL) {
    const acc = parseAcceptance(body.acceptance);
    if (!acc.ok) return NextResponse.json({ error: acc.error }, { status: 400 });
    const applied = await applyStatus(supabase, "ticket", ticketId, patch.status, existingTicket.status, acc.value, profile?.role, "tickets");
    if (!applied.ok) return NextResponse.json(applied.body, { status: applied.status });
    delete patch.status;
    statusSaved = true;
  }

  const { data, error } = await supabase
    .from("tickets")
    .update(patch)
    .eq("id", ticketId)
    .select()
    .single();

  if (error || !data) {
    if (error) console.error("[api/v2/tickets/[id]] patch failed:", error.message);
    if (dueDateSaved || statusSaved) {
      // The date (with its reason) and the status (with the client's outcome) are already saved in their own transactions; name what was not.
      const notSaved = Object.keys(patch).filter((k) => k !== "updated_at");
      const saved = [...(dueDateSaved ? ["due_date"] : []), ...(statusSaved ? ["status"] : [])];
      return NextResponse.json({ error: `${saved.includes("due_date") ? "Due date" : "Status"} saved, but the other fields were not`, saved, not_saved: notSaved }, { status: 500 });
    }
    return NextResponse.json({ error: error?.message ?? "Ticket not found or not permitted" }, { status: 403 });
  }
  touchProject(existingTicket.project_id);
  return NextResponse.json(dueDateSaved ? { ...data, committed_date: await loadCommittedDate(supabase, "ticket", ticketId) } : data);
}

// DELETE /api/v2/tickets/[ticketId] — `tickets.delete` (pm all, developer own = creator by default); RLS (migration 216) is the second gate.
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> }
) {
  const { ticketId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [{ data: existingTicket }, { data: profileRow }] = await Promise.all([
    supabase.from("tickets").select("created_by, assignee_id, assignees, project_id").eq("id", ticketId).maybeSingle(),
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
  ]);
  if (!existingTicket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

  const profile = await asTestRole(profileRow, user.id, { projectId: existingTicket.project_id });
  const perm = getTicketEditPermission(profile?.role, user.id, existingTicket, await loadPermissions(profile?.role));
  if (!perm.canDelete) {
    return NextResponse.json({ error: "You don't have permission to delete this ticket" }, { status: 403 });
  }

  const { data: deleted, error } = await supabase.from("tickets").delete().eq("id", ticketId).select("id");
  if (error) {
    console.error("[api/v2/tickets/[id]] delete failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (!deleted || deleted.length === 0) {
    return NextResponse.json({ error: "Ticket not found or not permitted" }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
