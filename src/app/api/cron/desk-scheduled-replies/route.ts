import { NextRequest, NextResponse } from "next/server";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { deliverScheduledReply, dueScheduledIds, sweepStuckSending } from "@/lib/desk/deliver-scheduled";

// Task 628 — fallback delivery of scheduled Desk replies. pg_cron (migration 250) calls it every 5 minutes with x-cron-secret; staff may call it
// with a session. It sends overdue 'scheduled' rows (QStash unconfigured, or a delivery that never arrived) through the same atomic claim as
// the QStash callback, and fails rows stuck in 'sending' (never retried: they may already be out).
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;
  const now = new Date();
  const swept = await sweepStuckSending(now);
  const due = await dueScheduledIds(now);
  const counts = { sent: 0, failed: 0, cancelled: 0, skipped: 0 };
  for (const id of due.ids) counts[(await deliverScheduledReply(id, { requireDue: true })).outcome]++;
  const result = { ok: true, migrated: !due.missing, swept, due: due.ids.length, ...counts };
  console.log("[cron/desk-scheduled-replies] run", JSON.stringify(result));
  return NextResponse.json(result);
}
