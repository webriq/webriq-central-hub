import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { GUIDE_BUCKET, guideFor, guideImageKeys, imagePath } from "../_lib/guide-content";
import { loadSlaLimits } from "@/lib/scorecard/sla-policies";
import type { SlaLimits } from "@/lib/scorecard/sla-versions";
import { GuideView } from "../_components/guide-view";

export const metadata: Metadata = { title: "Guide · Team Performance" };
export const dynamic = "force-dynamic";

// Task 585 — the Team Performance guide. Same gate as the other Team Performance pages (requirePerformanceViewer: session, staff role,
// can("nav.team_performance")), so a role whose key is 'none' (developer, marketing, client in production) is redirected even by direct URL. The screenshots live in the private
// `performance-guide` bucket (migration 231); the page only learns WHICH ones exist (a list with the caller's session, covered by the bucket's
// SELECT policy) and the browser loads each through /api/performance/guide/image/[key]. A missing image, or a bucket that isn't there yet
// (migration not applied), is a placeholder, never a broken image.
async function presentImages(): Promise<Set<string>> {
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(GUIDE_BUCKET).list("", { limit: 1000 });
  if (error || !data) return new Set();
  const names = new Set(data.map((o) => o.name));
  return new Set(guideImageKeys().filter((k) => names.has(imagePath(k))));
}

// Task 638: the SLA step shows the days in force today. If they cannot be read the step names the setting instead of showing numbers that might be wrong.
async function currentLimits(): Promise<SlaLimits | null> {
  try { return await loadSlaLimits(); } catch (e) { console.error("[performance/guide] SLA days could not be read:", e instanceof Error ? e.message : e); return null; }
}

export default async function GuidePage() {
  await requirePerformanceViewer();
  const [present, limits] = await Promise.all([presentImages(), currentLimits()]);
  const guide = guideFor(limits);
  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <GuideView guide={guide} present={[...present]} />
    </div>
  );
}
