import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSettingsViewer } from "@/lib/test-data";
import { MISSING_CODES, validatePatch } from "@/lib/desk/reply-settings";

// Task 631 — PATCH /api/v2/settings/desk-reply: Settings › AI reply. admin / super_admin only; the session client is used so migration 256's RLS (admins
// update) is the second gate. Before 256: 409 { error: "not_migrated" }, never a 500. Strict validation, no coercion.
export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await getSettingsViewer(user.id)).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const v = validatePatch(await req.json().catch(() => null));
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });

  const { data, error } = await supabase
    .from("desk_reply_settings")
    .update({ ...v.set, updated_by: user.id, updated_at: new Date().toISOString() } as never)
    .eq("id", true)
    .select("id");
  if (error) {
    if (MISSING_CODES.has(error.code)) return NextResponse.json({ error: "not_migrated" }, { status: 409 });
    console.error("[api/v2/settings/desk-reply] update failed:", error.message);
    return NextResponse.json({ error: "Failed to save the AI reply settings" }, { status: 500 });
  }
  if (!data?.length) return NextResponse.json({ error: "Settings row not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
