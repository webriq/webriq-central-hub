import { Suspense } from "react";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { V2_ROUTES } from "@/config/constants";
import ListingShell from "../_listing-shell";
import { loadOnboardingProjectsList } from "../_v2-listing/_load-list-data";
import { loadNavProjects, loadNavRisk, loadProjectSignals, loadRecentCustomers } from "../_nav-panel/_load-nav-counts";
import { CustomersPanel, CustomersPhoneList } from "../_nav-panel/_customers-panel";
import CustomerProjects, { type CustomerProjectSignals } from "./_customer-projects";
import { CustomerViewSkeleton } from "./_customer-view-skeleton";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Projects by customer" };

// Task 534 — By customer view. `customers` is a reserved slug: this static folder wins over
// /projects/[classification]. Left: every customer with a visible v2 project (same visibility as
// the classification listings, via _visibility.ts). Right: the selected customer's projects across
// every classification, with status, task/ticket counts and the at-risk reasons.
// Desktop with no ?customer= shows the first customer; a phone shows the customer list instead.
//
// Task 535 — the page awaits only the panel's totals + Recent group (fast); the panel's at-risk
// badges stream from an un-awaited promise, and the main area streams in its own Suspense
// boundary (CustomerViewSkeleton), so neither side waits for the other's slow part.

const MAX_PROJECTS = 200;

export default async function ProjectsByCustomerPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string }>;
}) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect(V2_ROUTES.AUTH_LOGIN);

  const userId = data.claims.sub as string;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = profile?.role ?? null;
  if (role === "client") redirect(V2_ROUTES.DASHBOARD);

  const { customer: customerParam } = await searchParams;
  const riskPromise = loadNavRisk(userId, role);
  const totals = await loadNavProjects(userId, role);
  const recent = await loadRecentCustomers(userId, totals);
  const requested = customerParam ? totals.customers.find((c) => c.customer_id === customerParam) : undefined;
  const selected = requested ?? totals.customers[0] ?? null;

  return (
    <ListingShell
      activeTab="customers"
      panel={{ aside: <CustomersPanel customers={totals.customers} recent={recent} selectedId={selected?.customer_id ?? null} risk={riskPromise} /> }}
    >
      {/* Phones: the list is the page until a customer is picked. */}
      {!requested && totals.customers.length > 0 && (
        <div className="md:hidden">
          <CustomersPhoneList customers={totals.customers} recent={recent} selectedId={null} risk={riskPromise} />
        </div>
      )}
      <div className={requested || totals.customers.length === 0 ? undefined : "hidden md:block"}>
        <Suspense key={selected?.customer_id ?? "none"} fallback={<CustomerViewSkeleton />}>
          <CustomerMain
            userId={userId}
            role={role}
            customer={selected ? { customer_id: selected.customer_id, company_name: selected.company_name } : null}
            explicit={!!requested}
          />
        </Suspense>
      </div>
    </ListingShell>
  );
}

/** The selected customer's projects + their signals (a handful of projects — one small round trip). */
async function CustomerMain({ userId, role, customer, explicit }: {
  userId: string;
  role: string | null;
  customer: { customer_id: string; company_name: string } | null;
  explicit: boolean;
}) {
  let projects: Awaited<ReturnType<typeof loadOnboardingProjectsList>>["projects"] = [];
  let signals: Record<string, CustomerProjectSignals> = {};
  let signalsAvailable = true;
  if (customer) {
    ({ projects } = await loadOnboardingProjectsList(userId, role, {
      search: "",
      statusValues: null,
      classification: null,
      customerId: customer.customer_id,
      sort: "name_asc",
      page: 1,
      pageSize: MAX_PROJECTS,
    }));
    const supabase = await createClient();
    const result = await loadProjectSignals(
      supabase,
      projects.map((p) => ({ id: p.id, status: p.status, created_at: p.created_at })),
      { withOpenTaskCounts: true },
    );
    signalsAvailable = result !== null;
    if (result) {
      signals = Object.fromEntries(projects.map((p) => {
        const s = result.signals.get(p.id);
        return [p.id, {
          openTasks: result.openTasks.get(p.id) ?? 0,
          overdueTasks: s?.overdueTasks ?? 0,
          openTickets: s?.openTickets ?? 0,
          staleTickets: s?.staleTickets ?? 0,
          lastActivityAt: s?.lastActivityAt ?? null,
          reasons: s?.reasons ?? [],
        }];
      }));
    }
  }

  return (
    <CustomerProjects
      customer={customer}
      projects={projects}
      signals={signals}
      signalsAvailable={signalsAvailable}
      role={role}
      currentUserId={userId}
      recordView={explicit}
    />
  );
}
