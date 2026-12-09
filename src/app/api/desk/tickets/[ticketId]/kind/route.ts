import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { deskCan } from "@/lib/desk/permissions";
import { parseKind } from "@/lib/desk/ticket-kind";
import { setTicketKind } from "@/lib/desk/ticket-kind-server";

// Task 594 — tag a Desk ticket as a non-ticket (spam, marketing, ...) or clear the tag ("This is a ticket": kind null). Same gate as the status
// route: session + desk.set_status, then the write with adminClient. Open or closed tickets alike.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ ticketId: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await adminClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!(await deskCan(profile?.role, "desk.set_status"))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { ticketId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticketId)) {
    return NextResponse.json({ error: "Invalid ticket id" }, { status: 400 });
  }

  const body = await request.json().catch(() => ({}));
  const kind = parseKind((body as { kind?: unknown }).kind);
  if (kind === undefined) return NextResponse.json({ error: "Invalid kind" }, { status: 400 });

  const r = await setTicketKind(ticketId, kind, { source: "manual", by: user.id });
  if (r.ok) return NextResponse.json({ ok: true });
  if (r.reason === "not_migrated") return NextResponse.json({ error: "not_migrated" }, { status: 409 });
  if (r.reason === "not_found") return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  console.error("[api/desk/tickets/[ticketId]/kind] update failed:", r.message);
  return NextResponse.json({ error: "Failed to update the ticket type" }, { status: 500 });
}
