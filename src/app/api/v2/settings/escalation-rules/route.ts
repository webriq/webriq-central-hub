import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { getSettingsViewer } from "@/lib/test-data";
import { validateRulePatch, validateSettingsPatch } from "@/lib/escalation/validate";

// Task 524 — Settings › Escalation: PATCH { rule: {level, recipient_roles?, recipient_profile_ids?, channels?, is_active?} } or
// { settings: {go_live_date?, email_mode?, email_send_cap?, ticket_pm_fallback?, ticket_pm_fallback_profile_ids?, email_recipients?, email_only_to?} } (task 614). admin / super_admin only; written with the session client so RLS
// (migration 228: admin write) is the second gate. Named people must be existing staff (not clients).
const MISSING = new Set(["42P01", "PGRST205"]);
const NOT_APPLIED = "Migration 228 (escalation) is not applied yet.";

export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await getSettingsViewer(user.id)).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => null)) as { rule?: unknown; settings?: unknown } | null;
  if (!body || (body.rule === undefined) === (body.settings === undefined)) return NextResponse.json({ error: "Send either rule or settings" }, { status: 400 });
  const stamp = { updated_at: new Date().toISOString(), updated_by: user.id };

  if (body.rule !== undefined) {
    const v = validateRulePatch(body.rule);
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    const { level, ...patch } = v.value;
    if (patch.recipient_profile_ids?.length) {
      const { data, error } = await adminClient.from("profiles").select("id, role").in("id", patch.recipient_profile_ids);
      if (error) return NextResponse.json({ error: "Could not check the named people" }, { status: 500 });
      const ok = new Set((data ?? []).filter((p) => p.role !== "client").map((p) => p.id));
      if (patch.recipient_profile_ids.some((id) => !ok.has(id))) return NextResponse.json({ error: "Named people must be existing staff" }, { status: 400 });
    }
    const { data, error } = await supabase.from("escalation_rules").update({ ...patch, ...stamp }).eq("level", level).select("level");
    if (error) return NextResponse.json({ error: MISSING.has(error.code) ? NOT_APPLIED : error.message }, { status: MISSING.has(error.code) ? 503 : 500 });
    if (!data?.length) return NextResponse.json({ error: "Rule not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  const v = validateSettingsPatch(body.settings);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  if (v.value.ticket_pm_fallback_profile_ids?.length) {
    const { data: people, error: peopleError } = await adminClient.from("profiles").select("id, role").in("id", v.value.ticket_pm_fallback_profile_ids);
    if (peopleError) return NextResponse.json({ error: "Could not check the named people" }, { status: 500 });
    const ok = new Set((people ?? []).filter((p) => p.role !== "client").map((p) => p.id));
    if (v.value.ticket_pm_fallback_profile_ids.some((id) => !ok.has(id))) return NextResponse.json({ error: "Named people must be existing staff" }, { status: 400 });
  }
  const { data, error } = await supabase.from("escalation_settings").update({ ...v.value, ...stamp }).eq("id", true).select("id");
  // Task 592: the ticket fallback columns come with migration 232; before it is applied the update fails on the missing column.
  // Task 614: the Send to columns come with migration 240 (the page never sends them before it is applied; a direct call is told which).
  if (error && (error.code === "42703" || error.code === "PGRST204")) {
    const needs240 = v.value.email_recipients !== undefined || v.value.email_only_to !== undefined;
    return NextResponse.json({ error: needs240 ? "Migration 240 (escalation email Send to) is not applied yet." : "Migration 232 (ticket PM fallback) is not applied yet." }, { status: 503 });
  }
  if (error) return NextResponse.json({ error: MISSING.has(error.code) ? NOT_APPLIED : error.message }, { status: MISSING.has(error.code) ? 503 : 500 });
  if (!data?.length) return NextResponse.json({ error: "Settings row not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
