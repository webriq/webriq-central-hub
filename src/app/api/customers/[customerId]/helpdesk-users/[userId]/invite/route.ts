import { NextRequest, NextResponse } from "next/server";
import { helpdeskUserOfCustomer, requireHelpdeskManager } from "@/lib/helpdesk/staff-guard";
import { sendHelpdeskInvite } from "@/lib/helpdesk/client-users";

// Task 666 (R1/R2b) — "Resend invite" (or a set-password link for someone who forgot theirs): a fresh link to
// /helpdesk/set-password. Refused for a removed user.
export async function POST(_req: NextRequest, { params }: { params: Promise<{ customerId: string; userId: string }> }) {
  const { customerId, userId } = await params;
  const guard = await requireHelpdeskManager(customerId);
  if (!guard.ok) return guard.response;
  if (!(await helpdeskUserOfCustomer(guard.manager, customerId, userId))) {
    return NextResponse.json({ error: "Helpdesk user not found" }, { status: 404 });
  }

  const result = await sendHelpdeskInvite(userId, guard.manager.name);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 502 });
  return NextResponse.json({ ok: true });
}
