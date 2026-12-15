import type { Metadata } from "next";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { V2_ROUTES } from "@/config/constants";
import { mapServicesToClassifications } from "@/lib/stackshift-orders/service-map";
import { matchCustomer } from "@/lib/stackshift-orders/match-customer";
import { PROGRAMME_PHASES } from "@/config/customer-phases";
import OrderReview, { type LinkedProject, type OrderDetail } from "./_components/order-review";
import { projectResolverHref } from "@/app/(hub)/projects/_classification-tabs";
import { visiblePhases } from "@/lib/projects/work-breakdown-visibility";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Order" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  if (!UUID_RE.test(orderId)) notFound();

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) redirect(V2_ROUTES.AUTH_LOGIN);

  const userId = claims.claims.sub as string;
  const { data: profile } = await supabase.from("profiles").select("role, department_id").eq("id", userId).maybeSingle();
  const role = profile?.role ?? null;
  // Task 504 — pm restored (task 375 had removed it); matches requireOrderReviewer().
  if (role !== "admin" && role !== "super_admin" && role !== "pm") redirect(V2_ROUTES.DASHBOARD);

  let departmentName: string | null = null;
  if (profile?.department_id) {
    const { data: department } = await supabase.from("departments").select("name").eq("id", profile.department_id).maybeSingle();
    departmentName = department?.name ?? null;
  }
  const readOnly = departmentName === "Finance";

  const { data: order, error } = await supabase
    .from("stackshift_orders")
    .select("*")
    .eq("id", orderId)
    .maybeSingle();
  if (error) console.error("[stackshift-orders] detail query error:", error);
  if (!order || order.deleted_at) notFound(); // task 498 — soft-deleted orders are gone

  const mapped = mapServicesToClassifications(order.services);

  // Advisory match — never auto-acts.
  const match =
    order.status === "pending_review"
      ? await matchCustomer(supabase, {
          companyName: order.company_name,
          businessEmail: order.business_email,
          website: order.website,
        })
      : null;

  // Resolve linked customer/project names for a converted order.
  let linkedCustomerName: string | null = null;
  let linkedProject: LinkedProject | null = null;
  if (order.customer_id) {
    const { data: c } = await supabase
      .from("customers")
      .select("company_name")
      .eq("customer_id", order.customer_id)
      .maybeSingle();
    linkedCustomerName = c?.company_name ?? null;
  }
  if (order.project_id) {
    const { data: pr } = await supabase
      .from("projects")
      .select("id, name, project_id, status, uses_customer_phases_engine, programme_started_at")
      .eq("id", order.project_id)
      .maybeSingle();
    if (pr) {
      const [{ count: milestoneCount }, { data: phaseRows }] = await Promise.all([
        visiblePhases(supabase.from("project_phases").select("id", { count: "exact", head: true }).eq("project_id", pr.id)),
        pr.uses_customer_phases_engine
          ? supabase
              .from("project_phases")
              .select("phase_number, status, position")
              .eq("project_id", pr.id)
              .eq("source", "programme")
              .order("position")
          : Promise.resolve({ data: [] as { phase_number: number | null; status: string; position: number | null }[] }),
      ]);
      const phases = phaseRows ?? [];
      const current = phases.find((p) => p.status === "active") ?? phases.find((p) => p.status === "planned");
      linkedProject = {
        name: pr.name,
        href: projectResolverHref(pr.project_id ?? pr.id),
        status: pr.status,
        usesEngine: pr.uses_customer_phases_engine,
        programmeStarted: !!pr.programme_started_at || phases.length > 0,
        milestoneCount: milestoneCount ?? 0,
        currentPhaseLabel: current
          ? `Phase ${current.phase_number}: ${PROGRAMME_PHASES.find((d) => d.number === current.phase_number)?.name ?? "Custom"}`
          : null,
      };
    }
  }

  const detail: OrderDetail = {
    ...order,
    _mappedClassifications: mapped.classifications,
    _unknownServices: mapped.unknownServices,
    _validCombo: mapped.validCombo,
    _match: match,
    _linkedCustomerName: linkedCustomerName,
    _linkedProject: linkedProject,
  };

  return <OrderReview order={detail} readOnly={readOnly} />;
}
