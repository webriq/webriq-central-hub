import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { guardPerformance } from "@/lib/scorecard/guard";
import { GUIDE_BUCKET, guideImageKeys, imagePath } from "@/app/(hub)/performance/_lib/guide-content";

// Task 585 — GET /api/performance/guide/image/[key]: a Team Performance guide screenshot. The private `performance-guide` bucket (migration 231)
// holds real client data, so the bytes are never public: this route checks the session and can("nav.team_performance") (guardPerformance),
// accepts only a key the guide content lists, and 302s to a 60-second signed URL minted with the CALLER's session (the bucket's SELECT policy
// is the second lock; no adminClient). The redirect itself is cached privately for 50 s, so a browser re-checks about once per image per minute.
const SIGNED_URL_TTL_SECONDS = 60;
const KEYS = new Set(guideImageKeys());

export async function GET(_req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  const { key } = await params;
  if (!KEYS.has(key)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(GUIDE_BUCKET).createSignedUrl(imagePath(key), SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const res = NextResponse.redirect(data.signedUrl, 302);
  res.headers.set("Cache-Control", "private, max-age=50");
  return res;
}
