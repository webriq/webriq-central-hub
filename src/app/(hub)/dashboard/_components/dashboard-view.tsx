import PMDashboard from "./pm-dashboard";
import type { TilesReserve } from "@/lib/dashboard/layout-hints";
import AdminDashboard from "./admin-dashboard";
import MarketingDashboard from "./marketing-dashboard";

interface DashboardViewProps {
  role: string | null;
  displayName: string | null;
  userId: string;
  excludeTest: boolean;
  initialProgrammeCount: number;
  greetingHidden: boolean;
  tilesMinHeight: TilesReserve;
}

/**
 * Role-gated dashboard. Each user sees exactly one dashboard, determined by their
 * session role (resolved server-side from `profiles.role` in page.tsx). There is no
 * tab switcher — users cannot view a dashboard their role does not own.
 *
 *   admin/super_admin → Admin dashboard
 *   developer          → Dev dashboard (task 360 — handled directly in page.tsx, so the
 *                        developer branch can stream behind its own Suspense boundary)
 *   marketing          → Marketing dashboard (Tracker-first)
 *   pm                 → PM dashboard
 *   hr/client          → PM dashboard (fallback; HR dashboard ships in Sprint 6)
 */
export default function DashboardView({ role, displayName, userId, excludeTest, initialProgrammeCount, greetingHidden, tilesMinHeight }: DashboardViewProps) {
  if (role === "admin" || role === "super_admin") {
    return <AdminDashboard userId={userId} displayName={displayName} role={role} excludeTest={excludeTest} initialProgrammeCount={initialProgrammeCount} greetingHidden={greetingHidden} tilesMinHeight={tilesMinHeight} />;
  }
  if (role === "marketing") {
    return <MarketingDashboard userId={userId} displayName={displayName} excludeTest={excludeTest} greetingHidden={greetingHidden} />;
  }
  return <PMDashboard displayName={displayName} role={role} excludeTest={excludeTest} initialProgrammeCount={initialProgrammeCount} greetingHidden={greetingHidden} tilesMinHeight={tilesMinHeight} />;
}
