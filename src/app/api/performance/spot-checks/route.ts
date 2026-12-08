import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { guardPerformance } from "@/lib/scorecard/guard";
import { manilaDate } from "@/lib/scorecard/deadline";
import { loadSpotCheckView } from "@/lib/scorecard/spot-check-view";

// Task 525 — GET /api/performance/spot-checks?month=YYYY-MM (527's page). `month` = the REVIEW month (the month the check was drawn in; it
// samples the month before, returned as source_month). Default: the current Manila month. Before the draw: { drawn: false, items: [] }.
// R19: items only from projects the caller can open + hidden_count; total / reviewed / passing cover the whole sample.
export async function GET(req: NextRequest) {
  const guard = await guardPerformance();
  if (guard instanceof NextResponse) return guard;
  const param = new URL(req.url).searchParams.get("month");
  if (param !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(param)) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });
  const now = new Date();
  const month = param ?? manilaDate(now.toISOString()).slice(0, 7);

  try {
    const view = await loadSpotCheckView(await createClient(), guard.userId, guard.role, month, now);
    return NextResponse.json(view);
  } catch (e) {
    // migration 229 not applied: nothing drawn yet
    const msg = e instanceof Error ? e.message : "";
    if (/42P01|does not exist|schema cache/.test(msg)) return NextResponse.json({ month, drawn: false, unavailable: true, items: [], hidden_count: 0, total: 0, reviewed: 0, passing: 0 });
    console.error("[spot-checks GET]", e);
    return NextResponse.json({ error: "Could not load the spot-check" }, { status: 500 });
  }
}
