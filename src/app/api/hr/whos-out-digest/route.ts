import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { getHrViewer, isManager } from "@/lib/hr/access";
import { isWeekend, todayInTz } from "@/lib/hr/dates";
import { notifyWhosOut } from "@/lib/hr/notify";
import { loadCalendarLeaves } from "@/lib/hr/queries-requests";

// Daily 07:00 Manila cron target (pg_cron → pg_net, migration 234, task 659). Same auth as
// holiday-reminders: `x-cron-secret` === CRONJOB_SECRET_KEY, or a signed-in HR manager (manual re-run).
// The hr_whos_out_digests row is inserted FIRST, even when nobody is out: a unique violation means
// today already ran, and the row is what the approve route checks before sending "Also out today".
export async function POST(req: NextRequest) {
  const secret = process.env.CRONJOB_SECRET_KEY;
  const isCron = !!secret && req.headers.get("x-cron-secret") === secret;
  if (!isCron) {
    const viewer = await getHrViewer();
    if (!viewer || !isManager(viewer)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const today = todayInTz();
  // adminClient: cron has no session; reads every approved leave + fans out to admins and PMs.
  const db = adminClient;
  if (isWeekend(today)) return NextResponse.json({ today, skipped: "weekend" });
  const { data: holiday } = await db.from("hr_holidays").select("id").eq("holiday_date", today).limit(1).maybeSingle();
  if (holiday) return NextResponse.json({ today, skipped: "holiday" });

  const { error: dupe } = await db.from("hr_whos_out_digests").insert({ digest_date: today, leave_count: 0 });
  if (dupe) return NextResponse.json({ today, skipped: "already sent" }); // or 234 not applied — either way don't send

  const leaves = await loadCalendarLeaves(today, today, db);
  await db.from("hr_whos_out_digests").update({ leave_count: leaves.length }).eq("digest_date", today);
  if (!leaves.length) return NextResponse.json({ today, leaves: 0, notificationsSent: 0 });

  const notificationsSent = await notifyWhosOut(leaves);
  return NextResponse.json({ today, leaves: leaves.length, notificationsSent });
}
