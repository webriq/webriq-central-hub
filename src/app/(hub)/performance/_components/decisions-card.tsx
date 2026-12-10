"use client";

import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import { decisionRows, type DecisionRow, type Decisions, type PhaseName } from "../_lib/overview-view";
import { outsideLine } from "../_lib/project-scope-view";
import { TargetLink } from "./target-link";

const HREF: Record<DecisionRow["target"], string> = {
  exceptions: `${V2_ROUTES.PERFORMANCE}/exceptions`,
  outcomes: `${V2_ROUTES.PERFORMANCE}/exceptions#outcomes`,
  "spot-checks": `${V2_ROUTES.PERFORMANCE}/spot-checks`,
  improvements: `${V2_ROUTES.PERFORMANCE}/improvements`,
};
const BADGE: Record<DecisionRow["tone"], string> = { ok: "bg-[#E3F6EC] text-[#177E48]", warn: "bg-[#FFF3D6] text-[#8A5A00]", neutral: "bg-slate-100 text-slate-700" };

// Task 579 — prototype rows: count badge left, label, grey note right. A null count is "Not available yet", never 0.
export function DecisionsCard({ decisions, phase }: { decisions: Decisions | null; phase: PhaseName | null }) {
  return (
    <SectionCard title="Waiting on a decision">
      <ul className="divide-y divide-slate-100">
        {decisionRows(decisions, phase).map((r) => (
          <li key={r.key} className="py-2.5 first:pt-0 last:pb-0">
            <TargetLink target={r.target} href={HREF[r.target]} idleClassName="flex items-center gap-3 text-[13px]" className="flex min-h-11 items-center gap-3 text-[13px] hover:text-[#0063D6] focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">
              {r.badge && <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold tabular-nums", BADGE[r.tone])}>{r.badge}</span>}
              <span className={cn("min-w-0 flex-1", r.unavailable ? "text-slate-500" : "font-medium text-slate-900")}>{r.label}</span>
              {r.unavailable && <span className="shrink-0 text-[11px] text-slate-500">Not available yet</span>}
              {r.note && <span className="shrink-0 text-right text-[12px] text-slate-500">{r.note}</span>}
            </TargetLink>
          </li>
        ))}
      </ul>
      {outsideLine((decisions?.exceptions_outside ?? 0) + (decisions?.outcomes_outside ?? 0)) && (
        <p className="mt-2 border-t border-slate-100 pt-2 text-[12px] text-slate-500">
          {outsideLine((decisions?.exceptions_outside ?? 0) + (decisions?.outcomes_outside ?? 0))}
        </p>
      )}
    </SectionCard>
  );
}
