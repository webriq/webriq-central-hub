import { NextRequest, NextResponse } from "next/server";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { manilaDate } from "@/lib/scorecard/deadline";
import { MeasureUnavailable } from "@/lib/scorecard/paginate";
import { drawSpotCheck } from "@/lib/scorecard/spot-check-draw";
import { shiftMonth } from "@/lib/scorecard/spot-check";

// Task 525 — POST /api/cron/spot-check-draw[?month=YYYY-MM]: draws the monthly spot-check sample (D6, R14).
// `month` = the SAMPLED month (default: last month, Manila). Accepts `x-cron-secret` or a staff session (admin, super_admin, pm).
// pg_cron (supabase/manual/229b) calls it every day at 00:30 Manila WITHOUT `month`; a cron call without `month` only draws on the
// 1st (Manila) and answers {skipped} otherwise. Idempotent: an already-drawn month returns its stored sample and inserts nothing.
export async function POST(req: NextRequest) {
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;

  const now = new Date();
  const today = manilaDate(now.toISOString());
  const param = new URL(req.url).searchParams.get("month");
  if (param !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(param)) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });
  if (auth.isCron && param === null && today.slice(8, 10) !== "01") return NextResponse.json({ skipped: "not the 1st (Manila)", today });

  const month = param ?? shiftMonth(today.slice(0, 7), -1);
  if (month >= today.slice(0, 7)) return NextResponse.json({ error: "Only a finished month can be drawn" }, { status: 400 });

  try {
    return NextResponse.json(await drawSpotCheck(month, now));
  } catch (e) {
    if (e instanceof MeasureUnavailable) return NextResponse.json({ error: "Spot-checks are not set up yet", detail: e.message }, { status: 503 });
    console.error("[spot-check-draw]", e);
    return NextResponse.json({ error: "Draw failed" }, { status: 500 });
  }
}
