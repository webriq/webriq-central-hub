import { NextRequest, NextResponse } from "next/server";
import { requireHelpdeskManager } from "@/lib/helpdesk/staff-guard";
import { addHelpdeskUser, HELPDESK_NOT_APPLIED, listHelpdeskUsers } from "@/lib/helpdesk/client-users";

// Task 666 (R1) — a customer's WebriQ Helpdesk users (staff, helpdesk.manage_client_users).
//   GET  → { users, notApplied? }    list through the caller's session (helpdesk_users_staff_read)
//   POST { email, fullName } → add (or restore a removed user with that email) and send the invite

export async function GET(_req: NextRequest, { params }: { params: Promise<{ customerId: string }> }) {
  const { customerId } = await params;
  const guard = await requireHelpdeskManager(customerId);
  if (!guard.ok) return guard.response;

  const result = await listHelpdeskUsers(guard.manager.supabase, customerId);
  if ("notApplied" in result) return NextResponse.json({ users: [], notApplied: true, message: HELPDESK_NOT_APPLIED });
  if ("error" in result) {
    console.error("[helpdesk-users] list failed:", result.error);
    return NextResponse.json({ error: "Couldn't load Helpdesk users." }, { status: 500 });
  }
  return NextResponse.json({ users: result.users });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ customerId: string }> }) {
  const { customerId } = await params;
  const guard = await requireHelpdeskManager(customerId);
  if (!guard.ok) return guard.response;

  const body = (await req.json().catch(() => ({}))) as { email?: unknown; fullName?: unknown };
  if (typeof body.email !== "string" || typeof body.fullName !== "string") {
    return NextResponse.json({ error: "Enter an email and a full name." }, { status: 400 });
  }

  const result = await addHelpdeskUser({
    customerId,
    email: body.email,
    fullName: body.fullName,
    addedBy: guard.manager.userId,
    addedByName: guard.manager.name,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ userId: result.userId, restored: result.restored, inviteError: result.inviteError ?? null }, { status: 201 });
}
