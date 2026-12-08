import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { isMeasureKey } from "../_lib/measure-view";
import { MeasurePage } from "../_components/measure-page";

export const metadata: Metadata = { title: "Team Performance" };
export const dynamic = "force-dynamic";

// Task 526 — /performance/[measure]. Static siblings (escalations, exceptions, spot-checks, improvements, quarters, rules) win over this route.
export default async function PerformanceMeasurePage({ params }: { params: Promise<{ measure: string }> }) {
  const { measure } = await params;
  if (!isMeasureKey(measure)) notFound();
  await requirePerformanceViewer();
  return (
    <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
      <MeasurePage measureKey={measure} />
    </div>
  );
}
