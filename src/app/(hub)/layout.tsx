import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { Toaster } from "@/components/ui/sonner";
import { getDepartmentHome, isPathAllowedForDepartment } from "@/lib/auth/department-map";
import V2HubShell from "./_components/v2-hub-shell";
import { PermissionsProvider } from "@/components/permissions-provider";
import { loadPermissions } from "@/lib/permissions/load";
import { HELPDESK_HOME, isHelpdeskAccount } from "@/lib/helpdesk/paths";

export default async function HubLayout({ children }: { children: React.ReactNode }) {
  const pathname = (await headers()).get("x-pathname") ?? "";

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();

  if (!data?.claims) {
    const returnTo = pathname && pathname.startsWith("/") && !pathname.startsWith("//")
      ? `?returnTo=${encodeURIComponent(pathname)}`
      : "";
    redirect(`/auth/login${returnTo}`);
  }

  // Task 666 (R2) — a WebriQ Helpdesk client never sees Hub pages (src/proxy.ts redirects first; this covers anything it
  // lets through). Keyed on the account marker, not profiles.role: staff awaiting a role also have role 'client'.
  if (isHelpdeskAccount(data.claims.app_metadata)) redirect(HELPDESK_HOME);

  const userId = data.claims.sub as string;
  let userRole: string | null = null;
  let userDisplayName: string | null = null;
  let userAvatarUrl: string | null = null;
  let departmentName: string | null = null;

  if (userId) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, full_name, avatar_url, department_id")
      .eq("id", userId)
      .single();

    if (profile) {
      userRole = profile.role;
      userDisplayName = profile.full_name;
      userAvatarUrl = profile.avatar_url;

      if (profile.department_id) {
        const { data: department } = await supabase
          .from("departments")
          .select("name")
          .eq("id", profile.department_id)
          .maybeSingle();
        departmentName = department?.name ?? null;
      }
    }
  }

  // Task 435 — drives the sidebar's "Team requests" link. SECURITY DEFINER RPC in `public`, so it
  // works without exposing the hr schema; an error (e.g. migration 164 not applied yet) = false.
  let hasDirectReports = false;
  if (userRole && userRole !== "client") {
    const { data } = await supabase.rpc("hr_has_direct_reports");
    hasDirectReports = data === true;
  }

  // Task 476 — Test Users see Settings. Separate query so a missing column (migration 181 not
  // applied) only means "not a test user" instead of failing the profile load above.
  let isTestUser = false;
  if (userId) {
    const { data, error } = await supabase.from("profiles").select("is_test_user").eq("id", userId).maybeSingle();
    isTestUser = !error && data?.is_test_user === true;
  }

  // Task 508 — role permissions for the sidebar and Client Components. A Test User also gets pm's,
  // since they act as pm on test projects (task 476 D4).
  const permissionsByRole = Object.fromEntries(
    await Promise.all(
      [...new Set([userRole, isTestUser ? "pm" : null].filter((r): r is string => !!r))].map(
        async (role) => [role, await loadPermissions(role)] as const
      )
    )
  );

  if (!isPathAllowedForDepartment(pathname, departmentName)) {
    redirect(getDepartmentHome(departmentName));
  }

  return (
    <PermissionsProvider value={permissionsByRole}>
      <V2HubShell
        userId={userId}
        userRole={userRole}
        departmentName={departmentName}
        displayName={userDisplayName}
        avatarUrl={userAvatarUrl}
        hasDirectReports={hasDirectReports}
        isTestUser={isTestUser}
      >
        {children}
      </V2HubShell>
      <Toaster position="bottom-right" />
    </PermissionsProvider>
  );
}
