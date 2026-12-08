import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadPermissions } from "@/lib/permissions/load";
import { can } from "@/lib/permissions/can";
import { V2_ROUTES } from "@/config/constants";
import { manilaDate } from "@/lib/scorecard/deadline";
import { SpotCheckReview } from "../_components/spot-check-review";
import { clampMonth } from "../_lib/spot-check-page";

export const metadata: Metadata = { title: "Spot-checks · Team Performance" };
export const dynamic = "force-dynamic";

// Task 527 — the monthly spot-check review. Same gate as the overview (session + can("nav.team_performance"), task 520); the API routes make the
// same check and decide who may mark. `?month=YYYY-MM` is the review month (default and maximum: the current Manila month).
export default async function SpotChecksPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/auth/login");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.claims.sub as string).maybeSingle();
  const role = profile?.role ?? "";
  if (!role || role === "client" || can(await loadPermissions(role), "nav.team_performance") === "none") redirect(V2_ROUTES.DASHBOARD);

  const current = manilaDate(new Date().toISOString()).slice(0, 7);
  const raw = (await searchParams).month;
  const month = clampMonth(Array.isArray(raw) ? raw[0] : raw, current);
  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <SpotCheckReview key={month} month={month} currentMonth={current} />
    </div>
  );
}
