import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { V2_ROUTES } from "@/config/constants";
import { isClassificationTabId } from "../../_classification-tabs";
import StatusReportClient from "../../_status-report/_status-report-client";
import { loadNavProjects, loadNavRisk } from "../../_nav-panel/_load-nav-counts";
import { ProductsChips, ProductsPanel } from "../../_nav-panel/_products-panel";
import { PanelFrame } from "../../_nav-panel/_panel-parts";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Status Report" };

// Task 473 — one status report per classification, scoped by the URL slug (replaces the old
// all-classifications /projects/v2/status-report with its Classification filter).
export default async function ClassificationStatusReportPage({
  params,
}: {
  params: Promise<{ classification: string }>;
}) {
  const { classification: tabId } = await params;
  if (!isClassificationTabId(tabId)) notFound();

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect(V2_ROUTES.AUTH_LOGIN);

  const userId = data.claims.sub as string;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = profile?.role ?? null;

  if (role === "client") redirect(V2_ROUTES.DASHBOARD);

  // Task 534 — the By product panel sits beside the report too (never on project pages).
  // Task 535 — totals awaited (one query), at-risk badges stream in from the un-awaited promise.
  const riskPromise = loadNavRisk(userId, role);
  const { byClassification } = await loadNavProjects(userId, role);
  return (
    <div className="md:h-full">
      <PanelFrame
        aside={<ProductsPanel activeTab={tabId} totals={byClassification} risk={riskPromise} />}
        chips={<ProductsChips activeTab={tabId} totals={byClassification} risk={riskPromise} />}
      >
        <StatusReportClient role={role} tabId={tabId} />
      </PanelFrame>
    </div>
  );
}
