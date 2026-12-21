import { NextRequest, NextResponse } from "next/server";
import { helpdeskUserOfCustomer, requireHelpdeskManager } from "@/lib/helpdesk/staff-guard";
import { removeHelpdeskUser, restoreHelpdeskUser } from "@/lib/helpdesk/client-users";

// Task 666 (R1) — PATCH { action: "remove" | "restore" }. Remove bans the login and ends its sessions; the profile and
// everything the person wrote stay. Restore lifts the ban (no new invite: they keep their password).
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ customerId: string; userId: string }> }) {
  const { customerId, userId } = await params;
  const guard = await requireHelpdeskManager(customerId);
  if (!guard.ok) return guard.response;
  if (!(await helpdeskUserOfCustomer(guard.manager, customerId, userId))) {
    return NextResponse.json({ error: "Helpdesk user not found" }, { status: 404 });
  }

  const { action } = (await req.json().catch(() => ({}))) as { action?: unknown };
  if (action !== "remove" && action !== "restore") return NextResponse.json({ error: "Unknown action" }, { status: 400 });

  const result = action === "remove" ? await removeHelpdeskUser(userId, guard.manager.userId) : await restoreHelpdeskUser(userId);
  if (!result.ok) {
    console.error(`[helpdesk-users] ${action} failed:`, result.error);
    return NextResponse.json({ error: action === "remove" ? "Couldn't remove access. Try again." : "Couldn't restore access. Try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
