"use client";

import Link from "next/link";
import { AlertTriangle, ArrowLeft, Building2, ChevronRight, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { V2_ROUTES } from "@/config/constants";
import { RISK_REASON_LABEL, type RiskReason } from "@/lib/projects/at-risk";
import { Chip, OnboardingStatusPill } from "../../dashboard/_components/dashboard-shared";
import { canOpenListedProject, ProjectPhaseLine } from "../_v2-listing/_project-card-parts";
import type { OnboardingProjectListItem } from "../_v2-listing/_onboarding-list";
import { customersViewHref, labelForTab, projectHref, tabIdsForClassifications } from "../_classification-tabs";
import { TestPill } from "@/components/test-pill";
import RecordCustomerView from "./_record-customer-view";

// Task 534 — By customer main area: every project of one customer across all classifications, so a
// StackShift I project never hides the same customer's FlowForge work.

export type CustomerProjectSignals = {
  openTasks: number;
  overdueTasks: number;
  openTickets: number;
  staleTickets: number;
  lastActivityAt: string | null;
  reasons: RiskReason[];
};

type Props = {
  customer: { customer_id: string; company_name: string } | null;
  projects: OnboardingProjectListItem[];
  signals: Record<string, CustomerProjectSignals>;
  signalsAvailable: boolean;
  role: string | null;
  currentUserId: string;
  /** Task 535 — record a customer_views access (only for an explicit ?customer= pick). */
  recordView?: boolean;
};

function relativeActivity(iso: string | null): string {
  if (!iso) return "No activity in 14+ days";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "Active today";
  if (days === 1) return "Active yesterday";
  return `Active ${days} days ago`;
}

function Stat({ label, value, alert }: { label: string; value: number; alert?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-[12px]", alert && value > 0 ? "font-semibold text-[#C0392B]" : "text-[#5F6A88]")}>
      {alert && value > 0 && <AlertTriangle size={11} aria-hidden />}
      <span className="tabular-nums">{value}</span> {label}
    </span>
  );
}

export default function CustomerProjects({ customer, projects, signals, signalsAvailable, role, currentUserId, recordView = false }: Props) {
  if (!customer) {
    return (
      <div className="max-w-350 mx-auto px-4 sm:px-8 py-6">
        <div className="flex flex-col items-center justify-center gap-3 rounded-[14px] border border-[#E2E7F2] bg-white py-20 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F0F7FF]">
            <Users size={26} className="text-[#007BFF]" aria-hidden />
          </div>
          <p className="text-[15px] font-semibold text-[#0B1533]">No customer projects are visible to you yet</p>
          <Link href={V2_ROUTES.CUSTOMERS} className="rounded-full border border-[#E2E7F2] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#3A4565] transition-colors hover:border-[#A8C6F5] hover:text-[#0B1533]">
            Go to Customers
          </Link>
        </div>
      </div>
    );
  }


  const atRiskCount = projects.filter((p) => (signals[p.id]?.reasons.length ?? 0) > 0).length;
  const totals = Object.values(signals).reduce(
    (t, s) => ({ overdue: t.overdue + s.overdueTasks, tickets: t.tickets + s.openTickets }),
    { overdue: 0, tickets: 0 },
  );

  return (
    <div className="max-w-350 mx-auto px-4 sm:px-8 pt-6 pb-8">
      {recordView && <RecordCustomerView customerId={customer.customer_id} />}
      <Link href={customersViewHref()} className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-[12px] font-medium text-[#5F6A88] transition-colors hover:text-[#0B1533] md:hidden">
        <ArrowLeft size={13} aria-hidden /> All customers
      </Link>

      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[18px] font-bold text-[#0B1533]">
            <Building2 size={18} className="shrink-0 text-[#5F6A88]" aria-hidden />
            <span className="truncate">{customer.company_name}</span>
          </h2>
          <p className="mt-0.5 text-[13px] text-[#5F6A88]">
            {projects.length} project{projects.length === 1 ? "" : "s"}
            {signalsAvailable && (
              <>
                {" · "}<span className={atRiskCount > 0 ? "font-semibold text-[#C0392B]" : undefined}>{atRiskCount} at risk</span>
                {` · ${totals.overdue} overdue task${totals.overdue === 1 ? "" : "s"} · ${totals.tickets} open ticket${totals.tickets === 1 ? "" : "s"}`}
              </>
            )}
          </p>
        </div>
        <Link
          href={`${V2_ROUTES.CUSTOMERS}/${encodeURIComponent(customer.customer_id)}`}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#E2E7F2] bg-white px-[15px] py-2 text-[12px] font-semibold text-[#3A4565] transition-colors hover:border-[#A8C6F5] hover:text-[#0B1533] sm:min-h-0"
        >
          Customer profile <ChevronRight size={13} aria-hidden />
        </Link>
      </div>

      {projects.length === 0 ? (
        <p className="rounded-[14px] border border-[#E2E7F2] bg-white px-4 py-6 text-center text-[13px] text-[#5F6A88]">No active projects for this customer.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {projects.map((item) => {
            const tabs = tabIdsForClassifications([...item.classifications, item.classification]);
            const s = signals[item.id];
            const open = canOpenListedProject(role, currentUserId, item);
            const href = projectHref(tabs[0] ?? "unclassified", item.project_id ?? item.id, "timeline");
            const body = (
              <div className={cn(
                "flex flex-col gap-2 rounded-[14px] border bg-white px-4 py-3 transition-colors",
                // At risk: a soft red outline; the reason chips below carry the meaning in text.
                s?.reasons.length
                  ? "border-[#F5C6C1] hover:border-[#E89A92]"
                  : open ? "border-[#E2E7F2] hover:border-[#A8C6F5]" : "border-[#EDF0F7]",
              )}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="min-w-0 truncate text-[13.5px] font-semibold text-[#0B1533]">{item.project_name}</span>
                  {item.project_id && <span className="font-mono text-[11px] text-[#5F6A88]">{item.project_id}</span>}
                  {item.is_test && <TestPill />}
                  <div className="flex flex-wrap gap-1">
                    {tabs.map((t) => <Chip key={t} tone="migrate">{labelForTab(t)}</Chip>)}
                  </div>
                  <div className="ml-auto"><OnboardingStatusPill status={item.status} /></div>
                </div>
                <ProjectPhaseLine item={item} />
                {signalsAvailable && s && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <Stat label="open tasks" value={s.openTasks} />
                    <Stat label="overdue" value={s.overdueTasks} alert />
                    <Stat label="open tickets" value={s.openTickets} />
                    <Stat label="stale tickets" value={s.staleTickets} alert />
                    <span className="text-[12px] text-[#5F6A88]">{relativeActivity(s.lastActivityAt)}</span>
                    {s.reasons.length > 0 && (
                      <span className="flex flex-wrap gap-1">
                        {s.reasons.map((r) => <Chip key={r} tone="late"><AlertTriangle size={10} aria-hidden />{RISK_REASON_LABEL[r]}</Chip>)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
            return (
              <li key={item.id}>
                {open ? (
                  <Link href={href} className="block rounded-[14px] outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/30">{body}</Link>
                ) : body}
              </li>
            );
          })}
        </ul>
      )}
      {!signalsAvailable && projects.length > 0 && (
        <p className="mt-3 text-[11.5px] text-[#5F6A88]">Task and ticket counts are unavailable right now.</p>
      )}
    </div>
  );
}
