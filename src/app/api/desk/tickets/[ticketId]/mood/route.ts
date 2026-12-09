import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { deskCan } from "@/lib/desk/permissions";
import { parseMood, triageWriteFailure } from "@/lib/desk/triage";

// Task 596 — staff correct the AI's client mood on a ticket. Same gate as the kind (594) and status routes: session + desk.set_status, then the
// write with adminClient (inbox_triage has no session write policy; its guard trigger refuses session writes and keeps the AI answer fixed).
// Only mood_current and who/when change; the original AI mood stays for the accuracy report.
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
  const mood = parseMood((body as { mood?: unknown }).mood);
  if (!mood) return NextResponse.json({ error: "Invalid mood" }, { status: 400 });

  const { data, error } = await adminClient
    .from("inbox_triage")
    .update({ mood_current: mood, mood_override_by: user.id, mood_override_at: new Date().toISOString() })
    .eq("inbox_id", ticketId)
    .select("inbox_id");
  if (error) {
    const f = triageWriteFailure(error, "Failed to update the mood");
    if (f.status === 500) console.error("[api/desk/tickets/[ticketId]/mood] update failed:", error.message);
    return NextResponse.json(f.body, { status: f.status });
  }
  if (!data?.length) return NextResponse.json({ error: "This ticket has no AI triage" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
