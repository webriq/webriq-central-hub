import { NextRequest, NextResponse } from "next/server";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { runTicketCheck } from "./run";

// Task 625 — Desk › Tickets daily check. pg_cron (migration 245) calls it every day 05:00 Asia/Manila with x-cron-secret; "Run on: Mon-Fri" is
// decided in code. Staff may call it with a session: it goes through the same once-a-day claim, so it never sends twice. Never throws: any
// failure is logged and answered with ok:false.
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;
  const result = await runTicketCheck(new Date());
  console.log("[cron/ticket-daily-check] run", JSON.stringify(result));
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
