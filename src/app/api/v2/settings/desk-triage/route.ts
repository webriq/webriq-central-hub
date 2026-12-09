import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSettingsViewer } from "@/lib/test-data";
import { TRIAGE_MODES, triageWriteFailure, type TriageMode } from "@/lib/desk/triage";

// Task 596 — Settings › Desk triage: PATCH { mode?: off|dry_run|live, nonticket_threshold?: 50-100 }. admin / super_admin only; written with
// the session client so migration 235's RLS (admin update) is the second gate. Before 235: 409 { error: "not_migrated" } (the section shows
// its "not applied" note), never a 500.

export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await getSettingsViewer(user.id)).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => null)) as { mode?: unknown; nonticket_threshold?: unknown } | null;
  const patch: { mode?: TriageMode; nonticket_threshold?: number } = {};
  if (body?.mode !== undefined) {
    if (!(TRIAGE_MODES as readonly unknown[]).includes(body.mode)) return NextResponse.json({ error: "mode must be off, dry_run or live" }, { status: 400 });
    patch.mode = body.mode as TriageMode;
  }
  if (body?.nonticket_threshold !== undefined) {
    const n = body.nonticket_threshold;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 50 || n > 100) return NextResponse.json({ error: "nonticket_threshold must be a whole number from 50 to 100" }, { status: 400 });
    patch.nonticket_threshold = n;
  }
  if (!Object.keys(patch).length) return NextResponse.json({ error: "Send mode or nonticket_threshold" }, { status: 400 });

  const { data, error } = await supabase
    .from("desk_triage_settings")
    .update({ ...patch, updated_by: user.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error) {
    const f = triageWriteFailure(error, "Failed to save the Desk triage settings");
    if (f.status === 500) console.error("[api/v2/settings/desk-triage] update failed:", error.message);
    return NextResponse.json(f.body, { status: f.status });
  }
  if (!data?.length) return NextResponse.json({ error: "Settings row not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
