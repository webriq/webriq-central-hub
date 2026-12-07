import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronOrStaff } from "@/lib/stackshift-support/cron-auth";
import { runEscalation, type Scope } from "@/lib/escalation/run";

// Task 524 — POST /api/cron/performance-escalation?scope=daily|allhands[&dry_run=1]
// x-cron-secret (pg_cron, supabase/manual/524-escalation-cron.sql) or a staff session. dry_run=1 computes and reports, writes and sends nothing.
export const maxDuration = 300;

async function handle(req: NextRequest) {
  const auth = await authorizeCronOrStaff(req);
  if ("denied" in auth) return auth.denied;
  const scope = req.nextUrl.searchParams.get("scope");
  if (scope !== "daily" && scope !== "allhands") return NextResponse.json({ error: "scope must be daily or allhands" }, { status: 400 });
  const dryRun = req.nextUrl.searchParams.get("dry_run") === "1";
  try {
    return NextResponse.json(await runEscalation({ scope: scope as Scope, dryRun }));
  } catch (err) {
    console.error("[performance-escalation] run failed:", err);
    return NextResponse.json({ error: "escalation run failed" }, { status: 500 });
  }
}

export const POST = handle;
