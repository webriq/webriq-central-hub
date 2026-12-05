import { Suspense } from "react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSettingsViewer } from "@/lib/test-data";
import {
  GREETING_UNTIL_COOKIE,
  TILES_HEIGHT_NARROW_COOKIE,
  TILES_HEIGHT_WIDE_COOKIE,
  PROGRAMME_COUNT_COOKIE,
  isGreetingFaded,
  parseProgrammeCount,
  parseTilesHeight,
} from "@/lib/dashboard/layout-hints";
import DashboardView from "../_components/dashboard-view";
import DevDashboardLoader from "../_dev/_dev-dashboard-loader";
import DevDashboardSkeleton from "../_dev/_skeleton";

export const metadata: Metadata = { title: "Dashboard" };

// Task 360 — the developer dashboard is per-user and time-sensitive (due today, logged today),
// so this page must never be statically cached.
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();

  if (!data?.claims) {
    redirect("/auth/login");
  }

  const userId = data.claims.sub as string;
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, full_name")
    .eq("id", userId)
    .single();

  const role        = (profile?.role as string | null) ?? null;
  const displayName = (profile?.full_name as string | null) ?? null;

  // Task 360 — the developer dashboard reads the developer's own assigned tasks/tickets, live
  // timer and time logs. `displayName` is forwarded rather than re-queried inside the loader so
  // the legacy `issues.assignee_name` lookup doesn't add a second round trip; the Suspense
  // boundary lets the hub shell paint before those queries resolve.
  if (role === "developer") {
    return (
      <Suspense fallback={<DevDashboardSkeleton />}>
        <DevDashboardLoader userId={userId} displayName={displayName} />
      </Suspense>
    );
  }

  // Task 476 — RLS shows test rows to Test Users only, so only their counts need the explicit filter (D8).
  const excludeTest = (await getSettingsViewer(userId)).isTestUser;
  // Task 551 — layout hints from cookies (placeholder heights only), so the server render already
  // reserves the 120-Day Programme card's rows, the greeting block and the stat-tile row.
  const cookieStore = await cookies();
  const initialProgrammeCount = parseProgrammeCount(cookieStore.get(PROGRAMME_COUNT_COOKIE)?.value);
  const greetingHidden = isGreetingFaded(cookieStore.get(GREETING_UNTIL_COOKIE)?.value);
  const tilesMinHeight = {
    narrow: parseTilesHeight(cookieStore.get(TILES_HEIGHT_NARROW_COOKIE)?.value),
    wide: parseTilesHeight(cookieStore.get(TILES_HEIGHT_WIDE_COOKIE)?.value),
  };
  return (
    <DashboardView
      role={role}
      displayName={displayName}
      userId={userId}
      excludeTest={excludeTest}
      initialProgrammeCount={initialProgrammeCount}
      greetingHidden={greetingHidden}
      tilesMinHeight={tilesMinHeight}
    />
  );
}
