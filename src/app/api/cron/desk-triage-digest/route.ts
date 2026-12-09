import { NextRequest, NextResponse } from "next/server";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { runTriageDigest } from "./run";

// Task 603 — AI triage daily review digest. pg_cron (migration 238) calls it Mon-Fri 08:00 Asia/Manila with x-cron-secret; staff may call it
// with a session (same once-a-day claim, so it never sends twice). Never throws: any failure is logged and answered with ok:false.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;
  const result = await runTriageDigest(new Date());
  console.log("[cron/desk-triage-digest] run", JSON.stringify(result));
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
