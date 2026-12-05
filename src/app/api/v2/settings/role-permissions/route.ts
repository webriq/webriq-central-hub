import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSettingsViewer } from "@/lib/test-data";
import { validateCell } from "@/lib/permissions/catalog";
import type { Json } from "@/types/database";
import { ROLE_PERMISSIONS_MISSING, TABLE_MISSING, rlsConvertedAreas } from "@/lib/permissions/load";

// Task 508 — Settings › Role permissions: PATCH one cell { role, action, scope, params }.
// admin / super_admin only (D2). Written with the session client: RLS (migration 196) also limits
// writes to admins, and the triggers stamp updated_by and log the change to role_permissions_history.

export async function PATCH(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await getSettingsViewer(user.id)).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => null)) as { role?: unknown; action?: unknown; scope?: unknown; params?: unknown } | null;
  const { role, action, scope, params = null } = body ?? {};
  if (typeof role !== "string" || typeof action !== "string" || typeof scope !== "string") {
    return NextResponse.json({ error: "role, action and scope are required" }, { status: 400 });
  }
  const invalid = validateCell(action, role, scope, params, await rlsConvertedAreas(supabase));
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const { error } = await supabase
    .from("role_permissions")
    .upsert(
      { role: role as "pm", action, scope: scope as "all", params: (params ?? null) as Json },
      { onConflict: "role,action" }
    );
  if (error) {
    if (TABLE_MISSING.has(error.code)) return NextResponse.json({ error: ROLE_PERMISSIONS_MISSING }, { status: 503 });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
