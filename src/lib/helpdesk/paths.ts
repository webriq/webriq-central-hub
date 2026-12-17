// Task 666 — WebriQ Helpdesk paths and the "is this a Helpdesk client" marker. Pure and dependency-free: imported by
// src/proxy.ts, the auth Server Actions, pages and the check script (_docs/task/666-helpdesk.check.ts).

export const HELPDESK_HOME = "/helpdesk";
export const HELPDESK_LOGIN = "/helpdesk/login";
export const HELPDESK_VERIFY = "/helpdesk/verify";
export const HELPDESK_FORGOT_PASSWORD = "/helpdesk/forgot-password";
export const HELPDESK_SET_PASSWORD = "/helpdesk/set-password";
export const HELPDESK_ACCOUNT = "/helpdesk/account";

/** The sign-in pages, reachable without a session. Exact paths: every other /helpdesk/* path is gated (R2b). */
export const HELPDESK_PUBLIC_PATHS: ReadonlySet<string> = new Set([
  HELPDESK_LOGIN,
  HELPDESK_VERIFY,
  HELPDESK_FORGOT_PASSWORD,
  HELPDESK_SET_PASSWORD,
]);

export function isHelpdeskPath(pathname: string): boolean {
  return pathname === HELPDESK_HOME || pathname.startsWith(`${HELPDESK_HOME}/`);
}

/**
 * A Helpdesk client account: `app_metadata.account_type = 'client'`, set by the add-user route. App metadata is in the JWT
 * and users can't change it. Deliberately NOT `profiles.role = 'client'`: a staff member who signed in before an admin set
 * their role also has role 'client' (handle_new_user's default) and must keep today's pending flow.
 */
export function isHelpdeskAccount(appMetadata: unknown): boolean {
  return typeof appMetadata === "object" && appMetadata !== null
    && (appMetadata as Record<string, unknown>).account_type === "client";
}

/**
 * Where a Helpdesk sign-in may send the user: a same-origin path under /helpdesk that isn't a sign-in page; anything else
 * (another Hub page, `//evil.com`, `/helpdesk/../dashboard`, a full URL) → /helpdesk. Normalised through URL so dot
 * segments and their encoded forms can't climb out.
 */
export function safeHelpdeskReturnTo(returnTo: string | null | undefined): string {
  if (!returnTo || !returnTo.startsWith("/") || returnTo.startsWith("//") || returnTo.includes("\\")) return HELPDESK_HOME;
  let url: URL;
  try {
    url = new URL(returnTo, "http://helpdesk.invalid");
  } catch {
    return HELPDESK_HOME;
  }
  if (url.origin !== "http://helpdesk.invalid" || !isHelpdeskPath(url.pathname) || HELPDESK_PUBLIC_PATHS.has(url.pathname)) {
    return HELPDESK_HOME;
  }
  return url.pathname + url.search;
}
