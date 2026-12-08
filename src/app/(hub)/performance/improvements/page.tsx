import type { Metadata } from "next";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { ImprovementsPage } from "../_components/improvements-page";

export const metadata: Metadata = { title: "Improvements · Team Performance" };
export const dynamic = "force-dynamic";

// Task 530 — the improvements register. Same access rule as the overview (nav.team_performance); the viewer's id, role and
// performance.verify_improvement decide which row actions show. The API and the 227 RPCs enforce the same rules.
export default async function PerformanceImprovementsPage() {
  const viewer = await requirePerformanceViewer();
  return (
    <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
      <ImprovementsPage viewer={viewer} />
    </div>
  );
}
