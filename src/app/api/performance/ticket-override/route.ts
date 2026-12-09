import { revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { withKindFallback } from "@/lib/desk/ticket-kind";
import { guardProjectScope } from "@/lib/scorecard/project-scope-guard";
import { OVERRIDE_QUARTER, planOverride } from "@/lib/scorecard/ticket-override";

type DbError = { code?: string; message: string };
type Table = {
  upsert: (v: unknown, o: { onConflict: string }) => PromiseLike<{ error: DbError | null }>;
  delete: () => { eq: (c: string, v: string) => { select: (c: string) => PromiseLike<{ data: unknown[] | null; error: DbError | null }> } };
};
const missing = (e: DbError) => e.code === "42P01" || e.code === "PGRST205";

// Task 601 — GET: the trial's ticket overrides with their reasons, for the Exceptions page (admins and PMs; session reads under the table's RLS).
// A missing table (migration 237) gives an empty list.
export async function GET() {
  const guard = await guardProjectScope();
  if (guard instanceof NextResponse) return guard;
  const supabase = await createClient();
  const db = supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => PromiseLike<{ data: { inbox_id: string; reason: string; set_by: string | null; set_at: string }[] | null; error: DbError | null }> } } } } };
  const { data, error } = await db.from("performance_ticket_override").select("inbox_id, reason, set_by, set_at").eq("quarter", OVERRIDE_QUARTER).order("set_at", { ascending: false }).limit(500);
  if (error) {
    if (missing(error)) return NextResponse.json({ quarter: OVERRIDE_QUARTER, overrides: [], can_edit: guard.canEdit });
    console.error("[api/performance/ticket-override] read failed:", error.message);
    return NextResponse.json({ error: "Failed to load" }, { status: 500 });
  }
  const rows = data ?? [];
  const ticketIds = rows.map((r) => r.inbox_id);
  const userIds = [...new Set(rows.map((r) => r.set_by).filter((x): x is string => !!x))];
  const [tickets, people] = await Promise.all([
    ticketIds.length ? supabase.from("inbox").select("id, ticket_id, subject").in("id", ticketIds) : { data: [] },
    userIds.length ? supabase.from("profiles").select("id, full_name").in("id", userIds) : { data: [] },
  ]);
  const tMap = new Map((tickets.data ?? []).map((t) => [t.id, t as { id: string; ticket_id: string; subject: string }]));
  const uName = new Map((people.data ?? []).map((p) => [p.id, (p.full_name as string | null) ?? null]));
  return NextResponse.json({
    quarter: OVERRIDE_QUARTER, can_edit: guard.canEdit,
    overrides: rows.map((r) => ({ inbox_id: r.inbox_id, ticket: tMap.get(r.inbox_id)?.ticket_id ?? null, subject: tMap.get(r.inbox_id)?.subject ?? "Unknown ticket", reason: r.reason, by: (r.set_by && uName.get(r.set_by)) || null, at: r.set_at })),
  });
}

// Task 601 — PATCH { inbox_id, action: "set" | "clear", reason? } — admins and super admins only. Counts one Desk ticket as Met (SLA) and on time
// (On-time) for the December 2026 trial. Written with the caller's SESSION (the table's RLS lets admin and super_admin write, and its trigger
// logs every set and clear), after this route's own role check. A ticket tagged not-a-ticket (task 594) is out of scoring and refused.
export async function PATCH(req: NextRequest) {
  const guard = await guardProjectScope();
  if (guard instanceof NextResponse) return guard;
  if (!guard.canEdit) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { inbox_id?: unknown; action?: unknown; reason?: unknown };
  const plan = planOverride(body);
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: plan.error === "reason_required" ? 422 : 400 });

  const supabase = await createClient();
  const table = supabase as unknown as { from: (t: string) => Table };

  if (plan.action === "clear") {
    const { data, error } = await table.from("performance_ticket_override").delete().eq("inbox_id", plan.inboxId).select("inbox_id");
    if (error) {
      if (missing(error)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
      if (error.code === "42501") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      console.error("[api/performance/ticket-override] clear failed:", error.message);
      return NextResponse.json({ error: "Failed to remove the override" }, { status: 500 });
    }
    if ((data ?? []).length > 0) revalidateTag("scorecard", { expire: 0 }); // task 598: the cached scorecard must show the change now
    return NextResponse.json({ ok: true, cleared: (data ?? []).length });
  }

  // set: the ticket must exist and must be a real ticket
  let ticket: { id: string; not_a_ticket_kind?: string | null } | null;
  try {
    ticket = await withKindFallback(async (withKind) => {
      const { data, error } = await supabase.from("inbox").select(withKind ? "id, not_a_ticket_kind" : "id").eq("id", plan.inboxId).is("deleted_at", null).maybeSingle();
      if (error) throw error;
      return data as unknown as { id: string; not_a_ticket_kind?: string | null } | null;
    });
  } catch (e) {
    console.error("[api/performance/ticket-override] ticket lookup failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Failed to save the override" }, { status: 500 });
  }
  if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  if (ticket.not_a_ticket_kind) return NextResponse.json({ error: "not_a_ticket" }, { status: 409 });

  const { error } = await table.from("performance_ticket_override").upsert(
    { inbox_id: plan.inboxId, quarter: OVERRIDE_QUARTER, reason: plan.reason, set_by: guard.userId, set_at: new Date().toISOString() },
    { onConflict: "inbox_id" },
  );
  if (error) {
    if (missing(error)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
    if (error.code === "42501") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (error.code === "23514") return NextResponse.json({ error: "reason_required" }, { status: 422 });
    console.error("[api/performance/ticket-override] save failed:", error.message);
    return NextResponse.json({ error: "Failed to save the override" }, { status: 500 });
  }
  revalidateTag("scorecard", { expire: 0 }); // task 598: only after the write succeeded
  return NextResponse.json({ ok: true });
}
