import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSettingsViewer } from "@/lib/test-data";
import { loadSlaVersions } from "@/lib/scorecard/sla-policies";
import { checkSave, latestVersion, type SlaVersion } from "@/lib/scorecard/sla-versions";
import { SLA_SEVERITIES, type SlaSeverity } from "@/lib/scorecard/severity";

// Task 638 — POST /api/v2/settings/sla-deadlines: Settings › SLA deadlines. admin / super_admin only; the session client is used so migration 257's RLS (admins
// insert) is the second gate, and its trigger (not this route) sets who saved and from when. Body: { changes: [{ severity, reply_days, close_days, based_on }] }.
// Only changed severities are stored, in ONE insert (all or none). Before 257: 409 { error: "not_migrated" }. Someone saved first: 409. Never a 500 for those.
const MISSING = new Set(["42P01", "PGRST205"]);

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await getSettingsViewer(user.id)).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let versions: SlaVersion[] | null;
  try { versions = await loadSlaVersions(supabase as never); } catch (e) {
    console.error("[api/v2/settings/sla-deadlines] read failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Failed to read the current SLA days" }, { status: 500 });
  }
  if (versions === null) return NextResponse.json({ error: "not_migrated" }, { status: 409 });

  const current: Partial<Record<SlaSeverity, SlaVersion>> = {};
  for (const s of SLA_SEVERITIES) { const v = latestVersion(versions, s); if (v) current[s] = v; }
  const check = checkSave(await req.json().catch(() => null), current);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const { error } = await supabase.from("sla_policy_versions").insert(check.rows as never);
  if (error) {
    if (error.code && MISSING.has(error.code)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
    if (error.code === "40001" || error.code === "23505" || error.code === "40P01") return NextResponse.json({ error: "Someone else saved at the same time. Reload and try again." }, { status: 409 });
    if (error.code === "23514") return NextResponse.json({ error: "Those days are not allowed." }, { status: 400 });
    console.error("[api/v2/settings/sla-deadlines] insert failed:", error.message);
    return NextResponse.json({ error: "Failed to save the SLA days" }, { status: 500 });
  }
  revalidateTag("scorecard", { expire: 0 }); // task 598: only after the write succeeded; the cached scorecard is rebuilt with the new rule for later tickets
  return NextResponse.json({ ok: true, saved: check.rows.length });
}
