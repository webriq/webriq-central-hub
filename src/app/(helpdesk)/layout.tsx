import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { LogOut, Wrench } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { signOutHelpdesk } from "@/app/(auth)/actions";
import { HelpdeskLogo } from "@/components/helpdesk/helpdesk-logo";
import { HELPDESK_LOGIN, isHelpdeskAccount, safeHelpdeskReturnTo } from "@/lib/helpdesk/paths";

// absolute: the root template would add "| WebriQ Central Hub" to a client-facing tab (task 666).
export const metadata: Metadata = { title: { absolute: "WebriQ Helpdesk", template: "%s | WebriQ Helpdesk" } };

// Task 666 (R2/R3) — the signed-in WebriQ Helpdesk shell (/helpdesk/*, except the sign-in pages in `(helpdesk-auth)`).
// Only Helpdesk client accounts get in; staff go to their dashboard. src/proxy.ts already sends signed-out visitors to
// /helpdesk/login; this re-checks. Every read below and in the pages uses the session client (RLS, migration 259).
export default async function HelpdeskLayout({ children }: { children: React.ReactNode }) {
  const pathname = (await headers()).get("x-pathname") ?? "";
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect(`${HELPDESK_LOGIN}?returnTo=${encodeURIComponent(safeHelpdeskReturnTo(pathname))}`);
  if (!isHelpdeskAccount(data.claims.app_metadata)) redirect("/dashboard");

  const [probe, customer] = await Promise.all([
    supabase.rpc("helpdesk_rls_applied"),
    supabase.from("customers").select("company_name").maybeSingle(),
  ]);
  const switchedOn = !probe.error && probe.data === true;

  return (
    <div className="helpdesk-light min-h-dvh bg-helpdesk-bg font-sans text-sm text-helpdesk-text">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-helpdesk-ink focus:shadow">
        Skip to content
      </a>
      <header className="border-b border-helpdesk-line bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <HelpdeskLogo />
          {customer.data?.company_name && (
            <span className="hidden border-l border-helpdesk-line pl-4 text-helpdesk-muted sm:inline">{customer.data.company_name}</span>
          )}
          <form action={signOutHelpdesk} className="ml-auto">
            <button
              type="submit"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-helpdesk-line bg-white px-3.5 py-1.5 font-medium text-helpdesk-text transition-colors hover:border-auth-blue/40 hover:text-helpdesk-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-auth-blue focus-visible:ring-offset-2"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {switchedOn ? children : (
          <div className="mx-auto max-w-md rounded-2xl border border-helpdesk-line bg-white p-8 text-center shadow-sm">
            <Wrench className="mx-auto h-8 w-8 text-helpdesk-muted" aria-hidden />
            <h1 className="mt-3 font-heading text-lg font-semibold text-helpdesk-ink">The Helpdesk isn&apos;t switched on yet</h1>
            <p className="mt-1.5 text-helpdesk-muted">We&apos;re finishing the setup. Please check back soon, or email your WebriQ contact in the meantime.</p>
          </div>
        )}
      </main>
    </div>
  );
}
