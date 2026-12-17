import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { asTestRole } from "@/lib/test-data";
import { loadPermissions } from "@/lib/permissions/load";
import { hasPermission } from "@/lib/permissions/can";
import type { Database } from "@/types/database";

export type HelpdeskManager = { userId: string; name: string; supabase: SupabaseClient<Database> };

/**
 * Task 666 (R1, N1) — the staff "Helpdesk users" routes: signed in, `helpdesk.manage_client_users` (a Test User acts as pm on
 * a test customer, task 476), and the customer visible to the caller (RLS hides test customers from everyone else) → 404.
 */
export async function requireHelpdeskManager(customerId: string): Promise<{ ok: true; manager: HelpdeskManager } | { ok: false; response: NextResponse }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const { data: profileRow } = await adminClient.from("profiles").select("role, full_name").eq("id", user.id).maybeSingle();
  const profile = await asTestRole(profileRow, user.id, { customerId });
  if (!profile || !hasPermission(await loadPermissions(profile.role), "helpdesk.manage_client_users")) {
    return { ok: false, response: NextResponse.json({ error: "You don't have permission to manage Helpdesk users." }, { status: 403 }) };
  }

  const { data: customer } = await supabase.from("customers").select("customer_id").eq("customer_id", customerId).maybeSingle();
  if (!customer) return { ok: false, response: NextResponse.json({ error: "Customer not found" }, { status: 404 }) };

  return { ok: true, manager: { userId: user.id, name: profileRow?.full_name?.trim() || "The WebriQ team", supabase } };
}

/** The Helpdesk user must belong to this customer (read through the manager's session) → else 404. */
export async function helpdeskUserOfCustomer(manager: HelpdeskManager, customerId: string, userId: string): Promise<boolean> {
  const { data } = await manager.supabase
    .from("helpdesk_users").select("user_id").eq("customer_id", customerId).eq("user_id", userId).maybeSingle();
  return !!data;
}
