"use client";

import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import { LEVEL_WORD, fmtDay, type AttentionRow } from "../_lib/overview-view";
import { TargetLink } from "./target-link";

const LEVEL_CLASS: Record<string, string> = {
  critical: "bg-[#FDE8E4] text-[#B42318]", overdue: "bg-[#FDE8E4] text-[#B42318]", high_risk: "bg-[#FFF3D6] text-[#8A5A00]", stale: "bg-slate-100 text-slate-600", all_hands: "bg-[#FDE8E4] text-[#B42318]",
};
export const ATTENTION_SHOWN = 4;

export function AttentionCard({ rows, hidden, total }: { rows: AttentionRow[]; hidden: number; total: number }) {
  const shown = rows.slice(0, ATTENTION_SHOWN);
  return (
    <SectionCard
      title="Needs attention"
      trailing={<TargetLink target="escalations" href={`${V2_ROUTES.PERFORMANCE}/escalations`} className="text-[12px] font-semibold text-[#0063D6] hover:underline" idleClassName="text-[12px] font-medium text-slate-400">All escalations</TargetLink>}
    >
      {shown.length === 0 ? (
        <div className="flex items-center gap-2 text-[13px] text-slate-600">
          <CheckCircle2 size={16} className="text-[#177E48]" aria-hidden="true" />
          <span>Nothing needs attention. Every item is on track.</span>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {shown.map((r) => (
            <li key={`${r.type}:${r.id}`} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                {r.level && <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", LEVEL_CLASS[r.level] ?? "bg-slate-100 text-slate-600")}>{LEVEL_WORD[r.level] ?? r.level}</span>}
                {r.href ? <Link href={r.href} className="min-w-0 truncate text-[13px] font-medium text-slate-900 hover:underline">{r.title}</Link> : <span className="min-w-0 truncate text-[13px] font-medium text-slate-900">{r.title}</span>}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                {r.display_id && <span className="font-mono">{r.display_id}</span>}
                {r.project && <span className="truncate">{r.project}</span>}
                {r.due && <span>Due {fmtDay(r.due)}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {total > shown.length && <p className="mt-3 text-[11px] text-slate-500">Showing {shown.length} of {total.toLocaleString("en-US")}</p>}
      {hidden > 0 && <p className="mt-3 text-[11px] text-slate-500">{hidden} more in projects you can&apos;t open.</p>}
    </SectionCard>
  );
}
