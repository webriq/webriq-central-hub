import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSettingsViewer } from "@/lib/test-data";
import { TRIAGE_MODES, triageWriteFailure, type TriageMode } from "@/lib/desk/triage";
import { validateDigestPatch } from "@/lib/desk/digest-recipients";
import { validateAlertPatch } from "@/lib/desk/alert-recipients";

const CHECK_VIOLATION = "23514";
const NEEDS_263 = "Needs migration 263 (the new recipient roles). Nothing was saved.";

// Task 596 — Settings › Desk triage: PATCH { mode?: off|dry_run|live, nonticket_threshold?: 50-100, ai_priority?: boolean, mood_alerts?: boolean (task 630) }. admin / super_admin only; written with
// the session client so migration 235's RLS (admin update) is the second gate. Before 235: 409 { error: "not_migrated" } (the section shows
// its "not applied" note), never a 500. Task 630: before 255, a body with ai_priority / mood_alerts gets the same 409 (the update names a missing column);
// mode and threshold alone still save. Task 646: digest_recipient_roles (admins | all_pm, or null = reset to the default audience) + digest_recipient_profile_ids
// (user ids, at most 50) come together; before migration 262 they get the same 409.

export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await getSettingsViewer(user.id)).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => null)) as { mode?: unknown; nonticket_threshold?: unknown; ai_priority?: unknown; mood_alerts?: unknown } | null;
  const patch: { mode?: TriageMode; nonticket_threshold?: number; ai_priority?: boolean; mood_alerts?: boolean } = {};
  if (body?.mode !== undefined) {
    if (!(TRIAGE_MODES as readonly unknown[]).includes(body.mode)) return NextResponse.json({ error: "mode must be off, dry_run or live" }, { status: 400 });
    patch.mode = body.mode as TriageMode;
  }
  if (body?.nonticket_threshold !== undefined) {
    const n = body.nonticket_threshold;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 50 || n > 100) return NextResponse.json({ error: "nonticket_threshold must be a whole number from 50 to 100" }, { status: 400 });
    patch.nonticket_threshold = n;
  }
  for (const key of ["ai_priority", "mood_alerts"] as const) {
    if (body?.[key] === undefined) continue;
    if (typeof body[key] !== "boolean") return NextResponse.json({ error: `${key} must be true or false` }, { status: 400 });
    patch[key] = body[key];
  }
  const digest = validateDigestPatch((body ?? {}) as Record<string, unknown>);
  if (!digest.ok) return NextResponse.json({ error: digest.error }, { status: 400 });
  const alerts = validateAlertPatch((body ?? {}) as Record<string, unknown>);
  if (!alerts.ok) return NextResponse.json({ error: alerts.error }, { status: 400 });
  if (!Object.keys(patch).length && !digest.set && !alerts.set) return NextResponse.json({ error: "Send mode, nonticket_threshold, ai_priority, mood_alerts, the digest recipients or the mood alert recipients" }, { status: 400 });

  const { data, error } = await supabase
    .from("desk_triage_settings")
    .update({ ...patch, ...digest.set, ...alerts.set, updated_by: user.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error) {
    // Task 649: the six roles need migration 263 (it widens the digest roles CHECK and adds the alert columns): refused here, not as a 500.
    if (error.code === CHECK_VIOLATION && (digest.set || alerts.set)) return NextResponse.json({ error: NEEDS_263 }, { status: 409 });
    const f = triageWriteFailure(error, "Failed to save the Desk triage settings");
    if (f.status === 500) console.error("[api/v2/settings/desk-triage] update failed:", error.message);
    return NextResponse.json(f.body, { status: f.status });
  }
  if (!data?.length) return NextResponse.json({ error: "Settings row not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
