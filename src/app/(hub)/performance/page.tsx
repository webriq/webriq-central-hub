import type { Metadata } from "next";
import { requirePerformanceViewer } from "./_lib/page-guard";
import { PerformanceOverview } from "./_components/performance-overview";

export const metadata: Metadata = { title: "Team Performance" };
export const dynamic = "force-dynamic";

// Task 521 — the Team Performance overview. Needs a session and can("nav.team_performance") (task 520), the same check the API routes make.
// It is reachable by URL while TEAM_PERFORMANCE_PAGE_LIVE is false; that flag only controls the sidebar entry.
export default async function PerformancePage() {
  await requirePerformanceViewer(); // task 581 (578 item 4): the shared page gate
  return (
    <div className="w-full p-[clamp(16px,3vw,36px)]">
      <PerformanceOverview />
    </div>
  );
}
