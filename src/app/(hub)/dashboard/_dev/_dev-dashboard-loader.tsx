import { AlertTriangle } from "lucide-react";
import { TestScopeError } from "@/lib/test-recipients";
import { loadDevDashboard } from "./_load-dev-dashboard";
import DevDashboard from "./_dev-dashboard";

// Task 360 — async server component holding the developer dashboard's data fetch, so `page.tsx`
// can wrap just this branch in a Suspense boundary and stream the hub shell immediately rather
// than blocking the whole page on the queries (`async-suspense-boundaries`).
// Task 581 — the test scope fails closed: when it can't be read, show a retry line instead of numbers that might count test projects.

export default async function DevDashboardLoader({
  userId,
  displayName,
}: {
  userId: string;
  displayName: string | null;
}) {
  const data = await loadDevDashboard(userId, displayName).catch((err: unknown) => {
    if (!(err instanceof TestScopeError)) throw err;
    console.error("[dev-dashboard] test scope unavailable:", err.message);
    return null;
  });
  if (!data) {
    return (
      <p role="alert" className="flex items-center gap-2 rounded-lg border border-[#F0D896] bg-[#FFF3D6] px-3 py-2 text-[13px] text-[#8A5A00]">
        <AlertTriangle size={14} aria-hidden="true" />
        Your dashboard couldn&apos;t load just now. Refresh the page to try again.
      </p>
    );
  }
  return <DevDashboard data={data} displayName={displayName} />;
}
