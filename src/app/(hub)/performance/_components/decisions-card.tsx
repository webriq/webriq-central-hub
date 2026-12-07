"use client";

import { ChevronRight } from "lucide-react";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import { isPerformanceTargetLive } from "../../_components/performance-nav";
import { decisionLines, type DecisionLine, type Decisions } from "../_lib/overview-view";
import { TargetLink } from "./target-link";

const HREF: Record<DecisionLine["target"], string> = {
  exceptions: `${V2_ROUTES.PERFORMANCE}/exceptions`,
  outcomes: `${V2_ROUTES.PERFORMANCE}/exceptions?tab=outcomes`,
  "spot-checks": `${V2_ROUTES.PERFORMANCE}/spot-checks`,
  improvements: `${V2_ROUTES.PERFORMANCE}/improvements`,
};

export function DecisionsCard({ decisions }: { decisions: Decisions | null }) {
  return (
    <SectionCard title="Waiting on a decision">
      <ul className="divide-y divide-slate-100">
        {decisionLines(decisions).map((l) => (
          <li key={l.key} className="py-2.5 first:pt-0 last:pb-0">
            <TargetLink target={l.target} href={HREF[l.target]} idleClassName="flex items-center justify-between gap-3 text-[13px]" className="flex min-h-11 items-center justify-between gap-3 text-[13px] hover:text-[#0063D6] focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">
              <span className="min-w-0">
                <span className={l.unavailable ? "text-slate-500" : "font-medium text-slate-900"}>{l.text}</span>
                {l.unavailable && <span className="ml-2 text-[11px] text-slate-500">Not available yet</span>}
                {l.detail && <span className="block text-[11px] text-slate-500">{l.detail}</span>}
              </span>
              {isPerformanceTargetLive(l.target) && <ChevronRight size={14} className="shrink-0 text-slate-400" aria-hidden="true" />}
            </TargetLink>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
