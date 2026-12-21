import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSettingsViewer } from "@/lib/test-data";
import { parseSettingsRow, SETTINGS_COLS, validatePatch } from "@/lib/desk/ticket-check";

// Task 625 — Settings › Ticket check. GET reads the singleton, PATCH changes it. admin / super_admin only; the session client is used so migration 245's
// RLS (admins read and update) is the second gate. Before 245 (42P01 / 42703 / PGRST205 / PGRST204): 409 { error: "not_migrated" } (the section shows
// "Needs migration 245"), never a 500.
const MISSING = new Set(["42P01", "42703", "PGRST205", "PGRST204"]);
const CHECK_VIOLATION = "23514";
const NEEDS_263 = "Needs migration 263 (the new recipient roles). Nothing was saved.";

async function admin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
  if (!(await getSettingsViewer(user.id)).isAdmin) return { denied: NextResponse.json({ error: "Forbidden" }, { status: 403 }) } as const;
  return { supabase, user } as const;
}

export async function GET() {
  const a = await admin();
  if ("denied" in a) return a.denied;
  const { data, error } = await a.supabase.from("ticket_check_settings").select(SETTINGS_COLS).maybeSingle();
  if (error) {
    if (MISSING.has(error.code)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
    console.error("[api/v2/settings/ticket-check] read failed:", error.message);
    return NextResponse.json({ error: "Failed to read the ticket check settings" }, { status: 500 });
  }
  return NextResponse.json({ settings: parseSettingsRow(data as Record<string, unknown> | null) });
}

export async function PATCH(req: NextRequest) {
  const a = await admin();
  if ("denied" in a) return a.denied;
  const v = validatePatch(await req.json().catch(() => null));
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  const set = { ...v.set };
  if (set.checks) {
    // Merge over the stored object so a partial { unassigned: false } keeps the other switches.
    const { data, error } = await a.supabase.from("ticket_check_settings").select("checks").maybeSingle();
    if (error) {
      if (MISSING.has(error.code)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
      return NextResponse.json({ error: "Failed to save the ticket check settings" }, { status: 500 });
    }
    const stored = data?.checks && typeof data.checks === "object" && !Array.isArray(data.checks) ? (data.checks as Record<string, unknown>) : {};
    set.checks = { ...stored, ...(set.checks as Record<string, boolean>) };
  }
  const { data, error } = await a.supabase
    .from("ticket_check_settings")
    .update({ ...set, updated_by: a.user.id, updated_at: new Date().toISOString() } as never)
    .eq("id", true)
    .select("id");
  if (error) {
    if (MISSING.has(error.code)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
    // Task 649: the six roles need migration 263 (it widens the recipient_roles CHECK). Until then a save that holds a new role is refused here, not a 500.
    if (error.code === CHECK_VIOLATION && "recipient_roles" in set) return NextResponse.json({ error: NEEDS_263 }, { status: 409 });
    console.error("[api/v2/settings/ticket-check] update failed:", error.message);
    return NextResponse.json({ error: "Failed to save the ticket check settings" }, { status: 500 });
  }
  if (!data?.length) return NextResponse.json({ error: "Settings row not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
