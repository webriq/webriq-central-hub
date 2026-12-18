import { NextRequest, NextResponse } from "next/server";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { runDueToday } from "./run";

// Task 641 — Desk › the morning "due today" reminder. pg_cron (migration 260) calls it every day at 06:00 Asia/Manila (22:00 UTC the day before; migration 261 moved it from 08:00) with x-cron-secret.
// Staff may call it with a session: it goes through the same once-a-day claim, so it never sends twice. Never throws: any failure is logged and
// answered with ok:false.
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;
  const result = await runDueToday(new Date());
  console.log("[cron/desk-due-today] run", JSON.stringify(result));
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
