import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { V2_ROUTES } from "@/config/constants";
import { PerformanceOverview } from "./_components/performance-overview";

export const metadata: Metadata = { title: "Team Performance" };
export const dynamic = "force-dynamic";

// Task 521 — the Team Performance overview. Needs a session and can("nav.team_performance") (task 520), the same check the API routes make.
// It is reachable by URL while TEAM_PERFORMANCE_PAGE_LIVE is false; that flag only controls the sidebar entry.
export default async function PerformancePage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/auth/login");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.claims.sub as string).maybeSingle();
  const role = profile?.role ?? "";
  if (!role || role === "client" || can(await loadPermissions(role), "nav.team_performance") === "none") redirect(V2_ROUTES.DASHBOARD);
  return (
    <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
      <PerformanceOverview />
    </div>
  );
}
