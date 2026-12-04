import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";

// Route Handler guard for internal pipeline routes (task 548). `/api/*` gets no role gate from
// `proxy.ts`, and every signup is `role='client'`, so a signed-in check alone lets clients in.
// Same role read and staff list as `stackshift-support/cron-auth.ts` and `classification/[id]/assign`.
export const API_STAFF_ROLES = ["admin", "super_admin", "pm"] as const;

export async function requireStaffApi(): Promise<
  { denied: NextResponse } | { userId: string; role: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const { data: profile } = await adminClient
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  const role = profile?.role ?? "";
  if (!(API_STAFF_ROLES as readonly string[]).includes(role)) {
    return { denied: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { userId: user.id, role };
}
