import type { Metadata } from "next";
import { manilaDate } from "@/lib/scorecard/deadline";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { isBeforeQuarters, yearOptions, yearToShow } from "../_lib/quarters-view";
import { QuarterHistory } from "../_components/quarter-history";

export const metadata: Metadata = { title: "Quarter history · Team Performance" };
export const dynamic = "force-dynamic";

// Task 530 — Quarter history. Before Jan 1 2027 it asks for 2027 (four "Not started" quarters) and shows the trial note (R18 / 8a).
export default async function PerformanceQuartersPage() {
  await requirePerformanceViewer();
  const today = manilaDate(new Date().toISOString());
  return (
    <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
      <QuarterHistory initialYear={yearToShow(today)} years={yearOptions(today)} beforeQuarters={isBeforeQuarters(today)} />
    </div>
  );
}
