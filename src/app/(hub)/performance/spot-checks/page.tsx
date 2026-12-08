import type { Metadata } from "next";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { manilaDate } from "@/lib/scorecard/deadline";
import { SpotCheckReview } from "../_components/spot-check-review";
import { clampMonth } from "../_lib/spot-check-page";

export const metadata: Metadata = { title: "Spot-checks · Team Performance" };
export const dynamic = "force-dynamic";

// Task 527 — the monthly spot-check review. Same gate as the overview (session + can("nav.team_performance"), task 520); the API routes make the
// same check and decide who may mark. `?month=YYYY-MM` is the review month (default and maximum: the current Manila month).
export default async function SpotChecksPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  await requirePerformanceViewer(); // task 581 (578 item 4): the shared page gate

  const current = manilaDate(new Date().toISOString()).slice(0, 7);
  const raw = (await searchParams).month;
  const month = clampMonth(Array.isArray(raw) ? raw[0] : raw, current);
  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <SpotCheckReview key={month} month={month} currentMonth={current} />
    </div>
  );
}
