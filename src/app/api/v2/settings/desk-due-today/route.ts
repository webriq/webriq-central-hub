import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSettingsViewer } from "@/lib/test-data";
import { parseSettingsRow, SETTINGS_COLS, validatePatch } from "@/lib/desk/due-today";

// Task 641 — Settings › Desk reminder. GET reads the singleton, PATCH changes it. admin / super_admin only; the session client is used so migration 260's
// RLS (admins read and update) is the second gate. Before 260 (42P01 / 42703 / PGRST205 / PGRST204): 409 { error: "not_migrated" } (the section shows
// "Needs migration 260"), never a 500.
const MISSING = new Set(["42P01", "42703", "PGRST205", "PGRST204"]);
const CHECK_VIOLATION = "23514";
const NEEDS_263 = "Needs migration 263 (the new recipient roles). Nothing was saved.";
type Loose = { from: (t: string) => { select: (c: string) => { maybeSingle: () => PromiseLike<{ data: unknown; error: { code: string; message: string } | null }> }; update: (v: unknown) => { eq: (c: string, v: unknown) => { select: (c: string) => PromiseLike<{ data: unknown[] | null; error: { code: string; message: string } | null }> } } } };

async function admin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
  if (!(await getSettingsViewer(user.id)).isAdmin) return { denied: NextResponse.json({ error: "Forbidden" }, { status: 403 }) } as const;
  return { db: supabase as unknown as Loose, user } as const;
}

export async function GET() {
  const a = await admin();
  if ("denied" in a) return a.denied;
  const { data, error } = await a.db.from("desk_due_today_settings").select(SETTINGS_COLS).maybeSingle();
  if (error) {
    if (MISSING.has(error.code)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
    console.error("[api/v2/settings/desk-due-today] read failed:", error.message);
    return NextResponse.json({ error: "Failed to read the Desk reminder settings" }, { status: 500 });
  }
  return NextResponse.json({ settings: parseSettingsRow(data as Record<string, unknown> | null) });
}

export async function PATCH(req: NextRequest) {
  const a = await admin();
  if ("denied" in a) return a.denied;
  const v = validatePatch(await req.json().catch(() => null));
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  const { data, error } = await a.db.from("desk_due_today_settings").update({ ...v.set, updated_by: a.user.id, updated_at: new Date().toISOString() }).eq("id", true).select("id");
  if (error) {
    if (MISSING.has(error.code)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
    // Task 649: the six roles need migration 263 (it widens the recipient_roles CHECK). A database without it refuses a new role here, not as a 500.
    if (error.code === CHECK_VIOLATION && "recipient_roles" in v.set) return NextResponse.json({ error: NEEDS_263 }, { status: 409 });
    console.error("[api/v2/settings/desk-due-today] update failed:", error.message);
    return NextResponse.json({ error: "Failed to save the Desk reminder settings" }, { status: 500 });
  }
  if (!data?.length) return NextResponse.json({ error: "Settings row not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
