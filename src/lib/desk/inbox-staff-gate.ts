import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { deskCan } from "@/lib/desk/permissions";
import type { PermissionKey } from "@/lib/permissions/catalog";

// Desk Inbox staff gate (tasks 489/490, task 509c) — the role must hold the given desk key (default `desk.view_inbox`;
// defaults = admin/super_admin/pm). Returns the session client so callers can read with RLS, or a 401/403 response to
// return as-is.

export type InboxStaffSession = { userId: string; supabase: Awaited<ReturnType<typeof createClient>> };

export async function requireInboxStaff(key: PermissionKey = "desk.view_inbox"): Promise<InboxStaffSession | NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!(await deskCan(profile?.role, key))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return { userId: user.id, supabase };
}

export const INBOX_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
