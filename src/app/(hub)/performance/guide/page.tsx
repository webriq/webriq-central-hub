import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requirePerformanceViewer } from "../_lib/page-guard";
import { GUIDE, GUIDE_BUCKET, guideImageKeys, imagePath } from "../_lib/guide-content";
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

export default async function GuidePage() {
  await requirePerformanceViewer();
  const present = await presentImages();
  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <GuideView guide={GUIDE} present={[...present]} />
    </div>
  );
}
