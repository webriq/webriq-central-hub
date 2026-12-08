import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { V2_ROUTES } from "@/config/constants";

export type PerformanceViewer = { userId: string; role: string; canVerify: boolean };

// Task 530 — the page-level check for Team Performance pages: a session (else login), a staff role and can("nav.team_performance")
// (else the dashboard), the same rule as the API guard (guardPerformance). canVerify = performance.verify_improvement (task 520); the
// verify RPC re-checks it, this only decides whether the Verify button shows.
export async function requirePerformanceViewer(): Promise<PerformanceViewer> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/auth/login");
  const userId = data.claims.sub as string;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = profile?.role ?? "";
  if (!role || role === "client") redirect(V2_ROUTES.DASHBOARD);
  const perms = await loadPermissions(role);
  if (can(perms, "nav.team_performance") === "none") redirect(V2_ROUTES.DASHBOARD);
  return { userId, role, canVerify: can(perms, "performance.verify_improvement") !== "none" };
}
