import { NextRequest, NextResponse } from "next/server";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { manilaDate } from "@/lib/scorecard/deadline";
import { MeasureUnavailable } from "@/lib/scorecard/paginate";
import { drawSpotCheck, monthFullyDrawn } from "@/lib/scorecard/spot-check-draw";
import { CRON_DRAW_LAST_DAY, cronDrawAction, shiftMonth } from "@/lib/scorecard/spot-check";

// Task 525 — POST /api/cron/spot-check-draw[?month=YYYY-MM]: draws the monthly spot-check sample (D6, R14).
// `month` = the SAMPLED month (default: last month, Manila). Accepts `x-cron-secret` or a staff session (admin, super_admin, pm).
// pg_cron (supabase/manual/229b) calls it every day at 00:30 Manila WITHOUT `month`. Task 581: a cron call without `month` draws last
// month on any day from the 1st to the 10th (Manila) until that month is fully drawn (its row and every sampled item), so a failed or
// half-written run on the 1st is retried the next day; a fully drawn month answers {skipped} without drawing, and days 11–31 answer {skipped}. The schedule SQL is unchanged: the route decides.
// due_on counts 8 business days from the DRAW day, so a late draw never shortens the review window. Idempotent: an already-drawn month
// returns its stored sample and inserts nothing.
export async function POST(req: NextRequest) {
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;

  const now = new Date();
  const today = manilaDate(now.toISOString());
  const param = new URL(req.url).searchParams.get("month");
  if (param !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(param)) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });

  const month = param ?? shiftMonth(today.slice(0, 7), -1);
  if (month >= today.slice(0, 7)) return NextResponse.json({ error: "Only a finished month can be drawn" }, { status: 400 });

  try {
    if (auth.isCron && param === null) {
      // Outside the window, skip before any read; inside it, one cheap read decides.
      const action = +today.slice(8, 10) > CRON_DRAW_LAST_DAY ? cronDrawAction(today, false) : cronDrawAction(today, await monthFullyDrawn(month));
      if (action === "outside_window") return NextResponse.json({ skipped: `not the 1st–${CRON_DRAW_LAST_DAY}th (Manila)`, today });
      if (action === "already_drawn") return NextResponse.json({ skipped: "already drawn", month, today });
    }
    return NextResponse.json(await drawSpotCheck(month, now));
  } catch (e) {
    if (e instanceof MeasureUnavailable) return NextResponse.json({ error: "Spot-checks are not set up yet", detail: e.message }, { status: 503 });
    console.error("[spot-check-draw]", e);
    return NextResponse.json({ error: "Draw failed" }, { status: 500 });
  }
}
