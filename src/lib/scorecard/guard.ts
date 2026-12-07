import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";

// Task 519 — the guard for the Team Performance GET routes: a session, a staff role, and can("nav.team_performance") (task 520).
// 401 without a session, 403 for clients and for roles an operator switched off. Runs outside the cached computation.
export async function guardPerformance(): Promise<{ userId: string; role: string } | NextResponse> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = profile?.role ?? "";
  if (!role || role === "client") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (can(await loadPermissions(role), "nav.team_performance") === "none") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return { userId: user.id, role };
}
