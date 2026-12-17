import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/supabase/admin";
import { sendHelpdeskInviteEmail } from "@/lib/email/mailer";
import { BAN_FOREVER } from "@/lib/users/deactivate";
import { HELPDESK_SET_PASSWORD } from "@/lib/helpdesk/paths";
import type { Database } from "@/types/database";

// Task 666 (R1) — WebriQ Helpdesk client users: who may sign in to the Helpdesk for which customer.
// Server-only (adminClient): Auth admin calls (create, ban, recovery link) and the writes behind the staff "Helpdesk users"
// section, made after the route's helpdesk.manage_client_users check. Listing reads go through the caller's session (RLS).

/** Postgres "undefined table" / PostgREST "not in schema cache": migration 259 isn't applied. */
export const HELPDESK_TABLE_MISSING = new Set(["42P01", "PGRST205"]);
export const HELPDESK_NOT_APPLIED = "The Helpdesk isn't switched on yet (migration 259 is not applied).";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const isValidEmail = (email: string) => EMAIL_RE.test(email) && email.length <= 254;

export type HelpdeskUserStatus = "active" | "invited" | "removed";
export type HelpdeskUserView = {
  userId: string;
  email: string;
  fullName: string | null;
  addedAt: string;
  addedByName: string | null;
  lastSignInAt: string | null;
  status: HelpdeskUserStatus;
};

export function helpdeskUserStatus(row: { removed_at: string | null; joined_at: string | null }): HelpdeskUserStatus {
  if (row.removed_at) return "removed";
  return row.joined_at ? "active" : "invited";
}

/**
 * Whether this account may use the Helpdesk now: profile role client with a customer, and a helpdesk_users row for that
 * customer that isn't removed. Fails closed (any read error → false), so a missing migration never lets anyone in.
 */
export async function isActiveHelpdeskClient(userId: string): Promise<boolean> {
  const [hu, profile] = await Promise.all([
    adminClient.from("helpdesk_users").select("customer_id, removed_at").eq("user_id", userId).maybeSingle(),
    adminClient.from("profiles").select("role, customer_id").eq("id", userId).maybeSingle(),
  ]);
  if (hu.error || profile.error || !hu.data || !profile.data) return false;
  return !hu.data.removed_at && profile.data.role === "client" && profile.data.customer_id === hu.data.customer_id;
}

/** An active Helpdesk user by email (Helpdesk forgot-password). Null for unknown, removed or not applied. */
export async function findActiveHelpdeskUserByEmail(email: string): Promise<{ id: string; email: string } | null> {
  const { data, error } = await adminClient
    .from("helpdesk_users").select("user_id, email").eq("email", normalizeEmail(email)).is("removed_at", null).maybeSingle();
  if (error || !data) return null;
  return { id: data.user_id, email: data.email };
}

/** The customer's Helpdesk users for the staff section, through the caller's session (helpdesk_users_staff_read). */
export async function listHelpdeskUsers(
  supabase: SupabaseClient<Database>,
  customerId: string
): Promise<{ users: HelpdeskUserView[] } | { notApplied: true } | { error: string }> {
  const { data, error } = await supabase
    .from("helpdesk_users")
    .select("user_id, email, added_by, added_at, joined_at, removed_at")
    .eq("customer_id", customerId)
    .order("added_at", { ascending: true });
  if (error) return HELPDESK_TABLE_MISSING.has(error.code) ? { notApplied: true } : { error: error.message };
  const rows = data ?? [];
  const profileIds = [...new Set(rows.flatMap((r) => [r.user_id, r.added_by]).filter((v): v is string => !!v))];
  const [{ data: profiles }, signIns] = await Promise.all([
    profileIds.length ? supabase.from("profiles").select("id, full_name").in("id", profileIds) : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    // Last sign-in lives only in Auth. A customer has a handful of client users, so one admin lookup each is fine.
    Promise.all(rows.map(async (r) => {
      const { data: u } = await adminClient.auth.admin.getUserById(r.user_id);
      return [r.user_id, u.user?.last_sign_in_at ?? null] as const;
    })),
  ]);
  const nameById = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));
  const signInById = new Map(signIns);
  return {
    users: rows.map((r) => ({
      userId: r.user_id,
      email: r.email,
      fullName: nameById.get(r.user_id) ?? null,
      addedAt: r.added_at,
      addedByName: r.added_by ? nameById.get(r.added_by) ?? null : null,
      lastSignInAt: signInById.get(r.user_id) ?? null,
      status: helpdeskUserStatus(r),
    })),
  };
}

type CustomerInfo = { customer_id: string; company_name: string; is_test: boolean };

async function loadCustomer(customerId: string): Promise<CustomerInfo | null> {
  const { data } = await adminClient.from("customers").select("customer_id, company_name, is_test").eq("customer_id", customerId).maybeSingle();
  return (data as CustomerInfo | null) ?? null;
}

/** Recovery link → /helpdesk/set-password (built here, like the staff invite, so no Auth redirect allow-list is needed). */
export async function sendHelpdeskInvite(userId: string, invitedByName: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: hu, error } = await adminClient
    .from("helpdesk_users").select("email, customer_id, removed_at").eq("user_id", userId).maybeSingle();
  if (error || !hu) return { ok: false, error: "Helpdesk user not found." };
  if (hu.removed_at) return { ok: false, error: "This user's access was removed. Restore it first." };
  const [customer, { data: profile }] = await Promise.all([
    loadCustomer(hu.customer_id),
    adminClient.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
  ]);
  const { data: link, error: linkErr } = await adminClient.auth.admin.generateLink({ type: "recovery", email: hu.email });
  const hashed = link?.properties?.hashed_token;
  if (linkErr || !hashed) {
    console.error("[helpdesk/invite] generateLink failed:", linkErr?.message);
    return { ok: false, error: "Couldn't create the invite link. Try again." };
  }
  const url = `${process.env.NEXT_PUBLIC_APP_URL ?? ""}${HELPDESK_SET_PASSWORD}?token_hash=${encodeURIComponent(hashed)}&type=recovery`;
  const firstName = profile?.full_name?.trim().split(/\s+/)[0] || hu.email.split("@")[0];
  try {
    await sendHelpdeskInviteEmail(hu.email, firstName, customer?.company_name ?? "your company", invitedByName, url);
  } catch (e) {
    console.error("[helpdesk/invite] email failed:", e);
    return { ok: false, error: "The invite email couldn't be sent. Use Resend invite to try again." };
  }
  return { ok: true };
}

export type AddHelpdeskUserResult =
  | { ok: true; userId: string; restored: boolean; inviteError?: string }
  | { ok: false; status: number; error: string };

/**
 * Adds (or restores) a client user for a customer and emails the invite. Refuses staff emails and emails that already
 * belong to another customer's Helpdesk. A brand-new auth user is rolled back if any later write fails.
 */
export async function addHelpdeskUser(input: { customerId: string; email: string; fullName: string; addedBy: string; addedByName: string }): Promise<AddHelpdeskUserResult> {
  const email = normalizeEmail(input.email);
  const fullName = input.fullName.trim().replace(/\s+/g, " ");
  if (!isValidEmail(email)) return { ok: false, status: 400, error: "Enter a valid email address." };
  if (fullName.length < 1 || fullName.length > 120) return { ok: false, status: 400, error: "Enter the person's full name." };

  const customer = await loadCustomer(input.customerId);
  if (!customer) return { ok: false, status: 404, error: "Customer not found." };

  const [staff, existing] = await Promise.all([
    // ilike: hub_users emails keep their original case; escape the pattern characters an email can contain.
    adminClient.from("hub_users").select("id").ilike("email", email.replace(/[\\%_]/g, "\\$&")).limit(1).maybeSingle(),
    adminClient.from("helpdesk_users").select("user_id, customer_id, removed_at").eq("email", email).maybeSingle(),
  ]);
  if (existing.error && HELPDESK_TABLE_MISSING.has(existing.error.code)) return { ok: false, status: 503, error: HELPDESK_NOT_APPLIED };
  if (staff.error || existing.error) return { ok: false, status: 500, error: "Couldn't check this email. Try again." };
  if (staff.data) return { ok: false, status: 409, error: "This email belongs to a WebriQ team member, so it can't be a Helpdesk user." };

  if (existing.data) {
    if (existing.data.customer_id !== customer.customer_id) {
      return { ok: false, status: 409, error: "This email is already a Helpdesk user for another customer." };
    }
    if (!existing.data.removed_at) return { ok: false, status: 409, error: "This person already has Helpdesk access." };
    const restored = await restoreHelpdeskUser(existing.data.user_id);
    if (!restored.ok) return { ok: false, status: 500, error: restored.error };
    const invite = await sendHelpdeskInvite(existing.data.user_id, input.addedByName);
    return { ok: true, userId: existing.data.user_id, restored: true, ...(invite.ok ? {} : { inviteError: invite.error }) };
  }

  const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: fullName, role: "client" },
    // app_metadata is not user-editable: it is what marks a Helpdesk client everywhere (proxy, sign-in, handle_new_hub_user).
    app_metadata: { account_type: "client" },
  });
  if (createErr || !created.user) {
    const taken = /already|registered|exists/i.test(createErr?.message ?? "");
    return taken
      ? { ok: false, status: 409, error: "This email already has a WebriQ account that isn't a Helpdesk user. Ask an admin to check it." }
      : { ok: false, status: 500, error: createErr?.message ?? "Couldn't create the user." };
  }
  const userId = created.user.id;

  // handle_new_user() made the profile from user_metadata; set it explicitly (role, customer, N7 test flag) so this
  // doesn't depend on trigger internals. Service role: allowed to set is_test_user (181 guard).
  const { error: profileErr } = await adminClient.from("profiles").upsert(
    { id: userId, role: "client", full_name: fullName, customer_id: customer.customer_id, is_test_user: customer.is_test },
    { onConflict: "id" }
  );
  const { error: huErr } = profileErr
    ? { error: profileErr }
    : await adminClient.from("helpdesk_users").insert({ user_id: userId, customer_id: customer.customer_id, email, added_by: input.addedBy });
  if (profileErr || huErr) {
    console.error("[helpdesk/add] write failed, rolling back:", (profileErr ?? huErr)?.message);
    await adminClient.auth.admin.deleteUser(userId);
    return { ok: false, status: 500, error: "Couldn't add this user. Nothing was saved; try again." };
  }

  const invite = await sendHelpdeskInvite(userId, input.addedByName);
  return { ok: true, userId, restored: false, ...(invite.ok ? {} : { inviteError: invite.error }) };
}

/** Remove access: ban first (fail closed), end sessions, then mark removed. Profile and past comments stay (R1). */
export async function removeHelpdeskUser(userId: string, removedBy: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error: banErr } = await adminClient.auth.admin.updateUserById(userId, { ban_duration: BAN_FOREVER });
  if (banErr) return { ok: false, error: banErr.message };
  // Non-fatal, as in deactivateUser(): the ban already blocks new sign-ins and token refreshes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: rpcErr } = await (adminClient as any).rpc("force_logout_user", { target_user_id: userId });
  if (rpcErr) console.error("[helpdesk/remove] force_logout_user failed:", rpcErr.message);
  const { error } = await adminClient
    .from("helpdesk_users").update({ removed_at: new Date().toISOString(), removed_by: removedBy }).eq("user_id", userId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function restoreHelpdeskUser(userId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error: banErr } = await adminClient.auth.admin.updateUserById(userId, { ban_duration: "none" });
  if (banErr) return { ok: false, error: banErr.message };
  const { error } = await adminClient.from("helpdesk_users").update({ removed_at: null, removed_by: null }).eq("user_id", userId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** First password set from the invite (status Invited → Active). */
export async function markHelpdeskUserJoined(userId: string): Promise<void> {
  const { error } = await adminClient
    .from("helpdesk_users").update({ joined_at: new Date().toISOString() }).eq("user_id", userId).is("joined_at", null);
  if (error && !HELPDESK_TABLE_MISSING.has(error.code)) console.error("[helpdesk] joined_at update failed:", error.message);
}
