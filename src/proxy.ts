import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { HELPDESK_HOME, HELPDESK_LOGIN, HELPDESK_PUBLIC_PATHS, HELPDESK_SET_PASSWORD, HELPDESK_VERIFY, isHelpdeskAccount, isHelpdeskPath } from "@/lib/helpdesk/paths";

export async function proxy(request: NextRequest) {
  // Skip session refresh if Supabase isn't configured yet (local dev without .env.local)
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    return NextResponse.next({ request });
  }

  // Forward the requested path to server components so auth guards can build ?returnTo=
  const pathnameValue = request.nextUrl.pathname + request.nextUrl.search;

  // Builds the forwarded-request headers from the CURRENT request.headers (not a snapshot
  // taken before any cookie refresh) so a mid-request token refresh — triggered below by
  // getClaims() — is visible to this same request's Server Components, not just the next
  // navigation. Task 262: reusing a pre-refresh clone here caused Server Components to see
  // an expired session cookie and bounce to /auth/login right after a successful refresh.
  function buildForwardedHeaders(): Headers {
    const headers = new Headers(request.headers);
    headers.set("x-pathname", pathnameValue);
    return headers;
  }

  let supabaseResponse = NextResponse.next({ request: { headers: buildForwardedHeaders() } });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request: { headers: buildForwardedHeaders() } });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh session if expired — getClaims validates JWT signature against project keys
  //
  // Task 378 — this is the actual per-request gate for every hub route (not (hub)/layout.tsx's
  // own getClaims() call, which is secondary). getClaims() here only checks the JWT's signature
  // and expiry — it does NOT re-check auth.users.banned_until or session-table state. So a
  // deactivated user's still-valid access token keeps passing isAuthenticated until it expires
  // naturally, or until a refresh is attempted and fails against the refresh token that
  // force_logout_user (migration 144) deleted. If you're debugging "why can a deactivated user
  // still browse the hub," this is where that gap lives — see src/lib/users/status.ts and
  // src/lib/users/deactivate.ts for the deactivation side, and (auth)/actions.ts's postLoginGate
  // for the narrower, non-overlapping gate that covers a session re-entering the login flow.
  const { data } = await supabase.auth.getClaims();
  const isAuthenticated = !!data?.claims;

  // Task 255 — hub pages now live at root alongside auth/public/API routes (no more
  // /v2/ prefix to distinguish them), so this gate excludes the known non-hub prefixes
  // instead of matching a hub-specific one.
  const pathname = request.nextUrl.pathname;
  // "/.well-known/" (task 488): MCP OAuth discovery documents must be reachable with no
  // session — gating them redirected every new connector setup to /auth/login.
  // "/onboard/" and "/tickets/" (task 567): the customer-facing `(public)` pages — the onboarding
  // form (`/onboard/[customerId]`) and the password-gated ticket view (`/tickets/[ticketId]`) — are
  // opened by customers with no Hub session. The trailing slashes keep look-alikes such as
  // "/ticketsx" gated; no `(hub)` page starts with either prefix (hub tickets live under /desk and
  // /projects; the staff onboarding page is /customers/onboard).
  const nonHubPrefixes = ["/auth/", "/api/", "/callback", "/onboarding", "/onboard/", "/tickets/", "/.well-known/"];
  // Task 666 (R2b) — WebriQ Helpdesk (/helpdesk/*) is gated like a hub page, but with its own sign-in pages (exact paths,
  // reachable signed out) and its own redirect targets. A Helpdesk client account (app_metadata.account_type = 'client',
  // in the JWT) is kept inside /helpdesk.
  const isHelpdeskRoute = isHelpdeskPath(pathname);
  const isHelpdeskPublic = HELPDESK_PUBLIC_PATHS.has(pathname);
  const isClientAccount = isAuthenticated && isHelpdeskAccount(data?.claims?.app_metadata);
  // "/offline" (task 522): the PWA precaches this fallback at install time, usually while signed
  // out on /auth/login. Gating it cached the login page as the offline page. It is a static page
  // with no data. The exact match is deliberate (not a prefix), so "/offline-x" stays gated.
  const isHubRoute =
    pathname !== "/" && pathname !== "/offline" && !isHelpdeskPublic && !nonHubPrefixes.some((prefix) => pathname.startsWith(prefix));

  // A directly-invoked Server Action (e.g. signOut()) POSTs to the current hub page's own URL.
  // It must never be intercepted with a bare redirect — Next's client runtime requires either an
  // RSC response or an `x-action-redirect` header, and a raw NextResponse.redirect() satisfies
  // neither, throwing "An unexpected response was received from the server" (task 370). Every
  // Server Action already performs its own auth check where one is needed, so letting the
  // request through here does not weaken enforcement for real page navigations.
  const isServerAction = request.headers.has("next-action");

  // Already authenticated users shouldn't land back on the login form. Scoped to GET only —
  // the login form's own postLoginGate Server Action POSTs to this same /auth/login URL right
  // after signInWithPassword sets the session cookie, so a method-agnostic check here would
  // hijack that in-flight action and break the login redirect (task 269).
  if (request.method === "GET" && pathname === "/auth/login" && isAuthenticated) {
    return NextResponse.redirect(new URL(isClientAccount ? HELPDESK_HOME : "/dashboard", request.url));
  }
  // Same rule for the Helpdesk sign-in (GET only, so its Server Action isn't hijacked — task 269). A signed-in staff
  // member is left on the page: signing in there refuses them with a message instead.
  if (request.method === "GET" && pathname === HELPDESK_LOGIN && isClientAccount) {
    return NextResponse.redirect(new URL(HELPDESK_HOME, request.url));
  }
  // A client opening any Hub page goes to the Helpdesk (pages only; API routes check roles themselves).
  if (request.method === "GET" && isClientAccount && isHubRoute && !isHelpdeskRoute && !isServerAction) {
    return NextResponse.redirect(new URL(HELPDESK_HOME, request.url));
  }

  // Unauthenticated users can't reach hub routes — bounce to login with a returnTo so the
  // post-login gate (postLoginGate) can send them back to what they asked for.
  if (isHubRoute && !isAuthenticated && !isServerAction) {
    const login = isHelpdeskRoute ? HELPDESK_LOGIN : "/auth/login";
    return NextResponse.redirect(new URL(`${login}?returnTo=${encodeURIComponent(pathnameValue)}`, request.url));
  }

  if (isHubRoute && !isServerAction) {
    if (request.cookies.get("change_password_required")?.value) {
      return NextResponse.redirect(new URL(isHelpdeskRoute ? HELPDESK_SET_PASSWORD : "/auth/change-password", request.url));
    }
    if (request.cookies.get("mfa_pending")?.value) {
      return NextResponse.redirect(new URL(isHelpdeskRoute ? HELPDESK_VERIFY : "/auth/verify", request.url));
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    // Static files under public/ (e.g. /assets/team-work.lottie, /webriq_logo.webp)
    // must never hit the proxy: when a hub-gate cookie (mfa_pending, change_password_required)
    // is set, the isHubRoute redirect above would hijack the asset request and return the
    // redirected page's HTML instead of the file — e.g. corrupting the auth-verify Lottie fetch.
    // Excluding any path whose last segment has a file extension covers all of those generically.
    "/((?!_next/static|_next/image|favicon.ico|icons|manifest.json|sw.js|workbox-.*\\.js|.*\\.[a-zA-Z0-9]+$).*)",
  ],
};
