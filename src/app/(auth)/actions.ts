"use server";

import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { randomBytes, createHash } from "node:crypto";
import { sendOtpEmail, sendInvitationEmail, sendPasswordResetOtpEmail } from "@/lib/email/mailer";
import { setGateCookie, clearGateCookie } from "@/lib/auth/gate-cookies";
import { checkOtpLockout, registerOtpFailure, resetOtpAttempts } from "@/lib/auth/otp-lockout";
import { getDepartmentHome, isPathAllowedForDepartment } from "@/lib/auth/department-map";
import { isHubUserActive } from "@/lib/users/status";
import { emailErrorForLog } from "@/lib/escalation/email-test";
import { HELPDESK_LOGIN, HELPDESK_SET_PASSWORD, HELPDESK_VERIFY, isHelpdeskAccount, safeHelpdeskReturnTo } from "@/lib/helpdesk/paths";
import { findActiveHelpdeskUserByEmail, isActiveHelpdeskClient, markHelpdeskUserJoined } from "@/lib/helpdesk/client-users";
import { HELPDESK_CANNOT_SIGN_IN, HELPDESK_LINK_EXPIRED, HELPDESK_STAFF_REFUSED } from "@/lib/helpdesk/copy";

// device_sessions and otp_codes are not yet in generated types — use untyped alias until supabase gen types is re-run
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = adminClient as any;

// Task 666 (R2b) — the same sign-in logic serves two surfaces: the Hub (`/auth/*`, staff) and WebriQ Helpdesk
// (`/helpdesk/*`, client users). `surface` only picks the pages, the email branding and which kind of account may sign in;
// it defaults to "hub" so every existing caller behaves exactly as before. ("use server" files export async functions only,
// so these stay private; the client-facing messages live in src/lib/helpdesk/copy.ts.)
type AuthSurface = "hub" | "helpdesk";
const SURFACE_PATHS: Record<AuthSurface, { login: string; verify: string; changePassword: string }> = {
  hub: { login: "/auth/login", verify: "/auth/verify", changePassword: "/auth/change-password" },
  helpdesk: { login: HELPDESK_LOGIN, verify: HELPDESK_VERIFY, changePassword: HELPDESK_SET_PASSWORD },
};

export async function signOut() {
  const supabase = await createClient();
  // Task 635 — "local" ends only this browser's session. The default scope is "global", which
  // would also sign this account out on every other device (and out of colleagues on a shared account).
  await supabase.auth.signOut({ scope: "local" });
  redirect("/auth/login");
}

/** Task 666 — Helpdesk "Sign out": this browser only, back to the Helpdesk sign-in. */
export async function signOutHelpdesk() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect(HELPDESK_LOGIN);
}

// Task 376 — postLoginGate's trusted-device destination needs to know the user's department to
// land Finance users on Orders instead of Dashboard. Local to this file (layout.tsx's own combined
// profiles select stays as-is; not worth an extra shared module for one caller).
async function getUserDepartmentName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string
): Promise<string | null> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("department_id")
    .eq("id", userId)
    .maybeSingle();
  if (!profile?.department_id) return null;
  const { data: department } = await supabase
    .from("departments")
    .select("name")
    .eq("id", profile.department_id)
    .maybeSingle();
  return department?.name ?? null;
}

export async function postLoginGate(
  deviceId: string,
  returnTo?: string,
  surface: AuthSurface = "hub"
): Promise<{ redirect: string; error?: string; warning?: string; locked?: boolean; lockedUntil?: string }> {
  const paths = SURFACE_PATHS[surface];
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { redirect: paths.login };

  // Task 666 (R2b) — each sign-in is for one kind of account. Checked before anything else, so a staff member on the
  // Helpdesk page never gets a code email, and a client never reaches a Hub page.
  const isClientAccount = isHelpdeskAccount(user.app_metadata);
  if (surface === "helpdesk" && !isClientAccount) {
    await supabase.auth.signOut({ scope: "local" });
    return { redirect: HELPDESK_LOGIN, error: HELPDESK_STAFF_REFUSED };
  }
  if (surface === "hub" && isClientAccount) {
    await supabase.auth.signOut({ scope: "local" });
    return { redirect: `${HELPDESK_LOGIN}?from=hub` };
  }
  if (surface === "helpdesk" && !(await isActiveHelpdeskClient(user.id))) {
    await supabase.auth.signOut({ scope: "local" });
    return { redirect: HELPDESK_LOGIN, error: HELPDESK_CANNOT_SIGN_IN };
  }

  // Account-level OTP lockout blocks login entirely, before any other gate —
  // "wait 1 hour to relogin" applies regardless of device trust or forced-password state.
  // Run alongside the deactivation check below: independent single-row reads on unrelated
  // tables (profiles.otp_locked_until vs hub_users.status), so there's no reason to serialize
  // them — lockout wins first when both apply, same precedence as before this was combined.
  const [{ locked, lockedUntil }, isActive] = await Promise.all([
    checkOtpLockout(user.id),
    isHubUserActive(user.id),
  ]);
  if (locked) {
    return { redirect: paths.verify, locked: true, lockedUntil: lockedUntil! };
  }

  // Task 378 — Gate 0.5: deactivated account. deactivateUser() bans FIRST and only flips
  // hub_users.status LAST, so a fresh sign-in for an already-deactivated account already fails
  // at signInWithPassword itself (mapped to a friendly message on the login page) and never
  // reaches here — this gate is not closing a race with that ban. What it actually covers is
  // narrower: a session established BEFORE deactivation that re-invokes postLoginGate without
  // a fresh sign-in (e.g. a re-verification prompt when device trust expires, or /auth/verify
  // hit directly with a still-valid JWT). It does NOT cover a live session already inside
  // (hub) pages — src/proxy.ts's getClaims() is the actual per-request gate there, and it only
  // validates the JWT's signature/expiry, not banned_until or session-table state, so that case
  // is closed only by force_logout_user (migration 144) invalidating the session outright, not
  // by this check (see the signpost comment on proxy.ts's isAuthenticated check).
  if (!isActive) {
    // Deliberately global (task 635): the account is deactivated, so end all of its sessions.
    await supabase.auth.signOut({ scope: "global" });
    return {
      redirect: paths.login,
      error: "This account has been deactivated. Please contact your administrator.",
    };
  }

  // Gate 1: forced password change
  if (user.user_metadata?.force_password_change) {
    await setGateCookie("change_password_required", "1", 3600);
    return { redirect: paths.changePassword };
  }

  // Gate 2: device/inactivity check
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: deviceSession, error: dsErr } = await db
    .from("device_sessions")
    .select("last_verified_at")
    .eq("user_id", user.id)
    .eq("device_id", deviceId)
    .single() as { data: { last_verified_at: string } | null; error: { code?: string } | null };

  // PGRST116 = no matching row ("first login on this device") — expected, falls through to OTP.
  // Any other error is a genuine DB/RLS failure and must not be treated the same way.
  if (dsErr && dsErr.code !== "PGRST116") {
    console.error("[postLoginGate] device_sessions lookup failed:", dsErr);
    return { redirect: paths.login, error: "Something went wrong checking your device. Please try again." };
  }

  if (!deviceSession || deviceSession.last_verified_at < sevenDaysAgo) {
    const bytes = randomBytes(4);
    const code = String(bytes.readUInt32BE(0) % 900000 + 100000);
    const codeHash = createHash("sha256").update(code).digest("hex");

    const { error: otpErr } = await db.from("otp_codes").insert({
      user_id: user.id,
      code_hash: codeHash,
      purpose: "device_verification",
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });

    if (otpErr) {
      console.error("[postLoginGate] OTP insert failed:", otpErr);
      return { redirect: paths.verify, error: "Could not generate a verification code. Please try resending." };
    }

    let warning: string | undefined;
    try {
      await sendOtpEmail(user.email!, code, surface);
    } catch (emailErr) {
      console.error("[postLoginGate] OTP email FAILED:", emailErrorForLog(emailErr));
      warning = "We couldn't send the verification email. Use \"Resend code\" to try again.";
    }

    await setGateCookie("mfa_pending", "1", 600);
    return { redirect: paths.verify, warning };
  }

  // Device is trusted — clear any lingering gate cookies from a previous incomplete session
  await clearGateCookie("mfa_pending");
  await clearGateCookie("change_password_required");

  // Task 666 — a client lands on the Helpdesk (a returnTo only counts when it is a Helpdesk page).
  if (surface === "helpdesk") return { redirect: safeHelpdeskReturnTo(returnTo) };

  const departmentName = await getUserDepartmentName(supabase, user.id);
  const home = getDepartmentHome(departmentName);
  const requested = returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : home;
  const safe = isPathAllowedForDepartment(requested, departmentName) ? requested : home;
  return { redirect: safe };
}

export async function confirmPasswordChange(
  newPassword: string
): Promise<{ error?: string }> {
  if (newPassword.length < 8) return { error: "Password must be at least 8 characters." };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Session expired. Please log in again." };

  const { error } = await adminClient.auth.admin.updateUserById(user.id, {
    password: newPassword,
    user_metadata: { ...user.user_metadata, force_password_change: false },
  });
  if (error) return { error: error.message };

  await clearGateCookie("change_password_required");
  return {};
}

export async function verifyOtpCode(
  code: string,
  deviceId: string,
  surface: AuthSurface = "hub"
): Promise<{ error?: string; attemptsRemaining?: number; locked?: boolean; lockedUntil?: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Session expired." };

  const { locked, lockedUntil } = await checkOtpLockout(user.id);
  if (locked) {
    return { error: "Too many attempts.", locked: true, lockedUntil: lockedUntil! };
  }

  const codeHash = createHash("sha256").update(code).digest("hex");
  const { data: otpRecord } = await db
    .from("otp_codes")
    .select("id")
    .eq("user_id", user.id)
    .eq("code_hash", codeHash)
    .eq("purpose", "device_verification")
    .eq("used", false)
    .gte("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .single() as { data: { id: string } | null; error: unknown };

  if (!otpRecord) {
    const failure = await registerOtpFailure(user.id, user.email!, surface);
    return { error: "Incorrect or expired code.", ...failure };
  }

  await db.from("otp_codes").update({ used: true }).eq("id", otpRecord.id);
  await db.from("device_sessions").upsert(
    { user_id: user.id, device_id: deviceId, last_verified_at: new Date().toISOString() },
    { onConflict: "user_id,device_id" }
  );
  await resetOtpAttempts(user.id);

  await clearGateCookie("mfa_pending");
  return {};
}

async function getUserIdByEmail(email: string): Promise<{ id: string; email: string } | null> {
  const { data } = await adminClient
    .from("hub_users")
    .select("id, email")
    .eq("email", email)
    .maybeSingle();
  return data;
}

// Task 666 — Helpdesk clients have no hub_users row; their sign-in email lives on helpdesk_users (active users only).
function findResetTarget(email: string, surface: AuthSurface) {
  return surface === "helpdesk" ? findActiveHelpdeskUserByEmail(email) : getUserIdByEmail(email);
}

export async function requestPasswordReset(email: string, surface: AuthSurface = "hub"): Promise<{ ok: true }> {
  const target = await findResetTarget(email, surface);
  if (target) {
    const { locked } = await checkOtpLockout(target.id);
    // Invited accounts start with no completed sign-in (Zoho import creates the Auth
    // user with no password; a fresh invite creates one with an unused temp password).
    // last_sign_in_at stays null until they actually finish registration — using it here
    // stops an expired/never-clicked invite from being resurrected via Forgot Password.
    const { data: authUser } = await adminClient.auth.admin.getUserById(target.id);
    const hasRegistered = !!authUser.user?.last_sign_in_at;
    if (!locked && hasRegistered) {
      const bytes = randomBytes(4);
      const code = String(bytes.readUInt32BE(0) % 900000 + 100000);
      const codeHash = createHash("sha256").update(code).digest("hex");
      await db.from("otp_codes").insert({
        user_id: target.id,
        code_hash: codeHash,
        purpose: "password_reset",
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
      try {
        await sendPasswordResetOtpEmail(target.email, code, surface);
      } catch (e) {
        console.error("[requestPasswordReset] email failed:", emailErrorForLog(e));
      }
    }
  }
  // Always generic — no enumeration signal either way (unknown email, locked account, or success).
  return { ok: true };
}

export async function verifyPasswordResetOtp(
  email: string,
  code: string,
  surface: AuthSurface = "hub"
): Promise<{ error?: string; attemptsRemaining?: number; locked?: boolean; lockedUntil?: string | null; hashedToken?: string }> {
  const target = await findResetTarget(email, surface);
  if (!target) return { error: "Incorrect or expired code." };

  const { locked, lockedUntil } = await checkOtpLockout(target.id);
  if (locked) return { error: "Too many attempts.", locked: true, lockedUntil: lockedUntil! };

  const codeHash = createHash("sha256").update(code).digest("hex");
  const { data: otpRecord } = await db
    .from("otp_codes")
    .select("id")
    .eq("user_id", target.id)
    .eq("code_hash", codeHash)
    .eq("purpose", "password_reset")
    .eq("used", false)
    .gte("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .single() as { data: { id: string } | null; error: unknown };

  if (!otpRecord) {
    const failure = await registerOtpFailure(target.id, target.email, surface);
    return { error: "Incorrect or expired code.", ...failure };
  }

  await db.from("otp_codes").update({ used: true }).eq("id", otpRecord.id);
  await resetOtpAttempts(target.id);

  const { data, error } = await adminClient.auth.admin.generateLink({
    type: "recovery",
    email: target.email,
  });
  if (error || !data) return { error: "Could not complete verification. Please try again." };

  return { hashedToken: data.properties.hashed_token };
}

export async function inviteUser(
  email: string,
  fullName: string,
  role: "admin" | "hr" | "pm" | "developer" | "super_admin"
): Promise<{ tempPassword?: string; error?: string; emailSent?: false }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated." };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  const callerRole = profile?.role;
  if (callerRole !== "admin" && callerRole !== "super_admin") {
    return { error: "Admin access required." };
  }
  if (role === "super_admin" && callerRole !== "super_admin") {
    return { error: "Only a Super Admin can invite Super Admin users." };
  }

  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%";
  const tempBytes = randomBytes(12);
  const tempPassword = Array.from(tempBytes as Uint8Array)
    .map((b) => chars[b % chars.length])
    .join("");

  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      display_name: fullName,
      force_password_change: true,
    },
  });
  if (error) return { error: error.message };

  if (data.user) {
    await adminClient.from("profiles").update({ role, full_name: fullName }).eq("id", data.user.id);
  }

  // Task 667 — the account exists by now: a failed send must not throw (the raw mail error can quote the address, and the admin would never see the temp
  // password). Log it masked and return the password with emailSent:false so the page can say "share it yourself".
  try {
    await sendInvitationEmail(email, fullName, tempPassword);
  } catch (e) {
    console.error("[inviteUser] invitation email failed:", emailErrorForLog(e));
    return { tempPassword, emailSent: false };
  }
  return { tempPassword };
}

export async function registerFromInvite(
  password: string,
  deviceId: string,
  surface: AuthSurface = "hub"
): Promise<{ redirect?: string; error?: string }> {
  if (password.length < 8) return { error: "Password must be at least 8 characters." };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { error: surface === "helpdesk" ? HELPDESK_LINK_EXPIRED : "Session expired. Request a new invite from your administrator." };
  }
  // Task 666 — the Helpdesk set-password page only sets passwords for client accounts (checked before the change).
  if (surface === "helpdesk" && !isHelpdeskAccount(user.app_metadata)) {
    await supabase.auth.signOut({ scope: "local" });
    return { error: HELPDESK_STAFF_REFUSED };
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };

  if (surface === "helpdesk") {
    await markHelpdeskUserJoined(user.id);
  } else {
    await adminClient
      .from("hub_users")
      .update({ joined_at: new Date().toISOString() })
      .eq("id", user.id);
  }

  return postLoginGate(deviceId, undefined, surface);
}
