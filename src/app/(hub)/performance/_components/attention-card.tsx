"use client";

import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import { attentionFooter, attentionPill, fmtDay, type AttentionRow } from "../_lib/overview-view";
import { TargetLink } from "./target-link";

const LEVEL_CLASS: Record<string, string> = {
  critical: "bg-[#FDE8E4] text-[#B42318]", overdue: "bg-[#FDE8E4] text-[#B42318]", high_risk: "bg-[#FFF3D6] text-[#8A5A00]", stale: "bg-slate-100 text-slate-600", all_hands: "bg-[#FDE8E4] text-[#B42318]",
};
export const ATTENTION_SHOWN = 4;

export function AttentionCard({ rows, hidden, escalations, others, othersByKind }: {
  rows: AttentionRow[]; hidden: number; escalations: number; others: number; othersByKind: Record<string, number>;
}) {
  const shown = rows.slice(0, ATTENTION_SHOWN);
  const footer = attentionFooter(shown.length, escalations, others, othersByKind);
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
            <li key={`${r.type}:${r.id}`} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              {(() => { const pill = attentionPill(r); return pill && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", pill.level ? (LEVEL_CLASS[pill.level] ?? "bg-slate-100 text-slate-600") : "bg-slate-100 text-slate-600")}>{pill.text}</span>; })()}
              <div className="min-w-0 flex-1">
                {r.href ? <Link href={r.href} className="block truncate text-[13px] font-medium text-slate-900 hover:underline">{r.title}</Link> : <span className="block truncate text-[13px] font-medium text-slate-900">{r.title}</span>}
                <div className="flex gap-x-2 text-[11px] text-slate-500">
                  {r.display_id && <span className="font-mono">{r.display_id}</span>}
                  {r.display_id && r.project && <span aria-hidden="true">·</span>}
                  {r.project && <span className="truncate">{r.project}</span>}
                </div>
              </div>
              {r.due && <span className="shrink-0 text-[12px] text-slate-500">due {fmtDay(r.due)}</span>}
            </li>
          ))}
        </ul>
      )}
      {footer.map((line, i) => <p key={line} className={cn("text-[11px] text-slate-500", i === 0 ? "mt-3" : "mt-1")}>{line}</p>)}
      {hidden > 0 && <p className="mt-3 text-[11px] text-slate-500">{hidden} more in projects you can&apos;t open.</p>}
    </SectionCard>
  );
}
