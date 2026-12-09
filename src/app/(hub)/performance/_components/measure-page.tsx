"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import { MEASURES } from "@/lib/scorecard/score";
import { isPerformanceTargetLive, PERFORMANCE_RULES_HREF } from "../../_components/performance-nav";
import { copyFor, hiddenLine, measureSentence, type MeasureResponse } from "../_lib/measure-view";
import { PageHeader } from "./page-header";
import { ScopeLine } from "./scope-line";
import { Pill } from "./pill";
import { MeasureItemsTable } from "./measure-items-table";
import { usePerformanceFetch } from "./use-performance-fetch";
import { targetText, type OverviewMeasure } from "../_lib/overview-view";

// Task 526 — /performance/[measure]: header, the calculation in one sentence, the what-if ladder, two panels and the counted items (50 a page).
// Totals, sentence and ladder are team-wide; the item table lists only projects the viewer can open (R19), with a line for the rest.

export function MeasurePage({ measureKey }: { measureKey: string }) {
  const [page, setPage] = useState(1);
  const def = MEASURES.find((m) => m.key === measureKey)!;
  const { data, loading, error, reload } = usePerformanceFetch<MeasureResponse>(`/api/performance/measures/${measureKey}?page=${page}`);
  const copy = copyFor(measureKey);
  const asOverview: OverviewMeasure = { key: def.key, name: def.label, weight: def.weight, points: null, numerator: null, denominator: null, target: def.target, nothing_due: false, unavailable: false };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={def.label} subtitle={`${def.weight} points · target ${targetText(asOverview)} · ${data?.quarter === null ? "No scored period yet" : "Quarter to date"}`} />
      <ScopeLine />

      {error && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-[#F0C2BC] bg-[#FDE8E4] px-3 py-2 text-[13px] text-[#B42318]">
          <AlertTriangle size={14} aria-hidden="true" />{error}
          <button type="button" onClick={reload} className="min-h-11 rounded-lg px-3 text-[13px] font-semibold underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">Retry</button>
        </p>
      )}
      {loading && !data && <p role="status" className="text-[13px] text-slate-500">Loading…</p>}

      {data?.unavailable && (
        <SectionCard title="Not available yet"><p className="text-[13px] text-slate-600">This measure can&apos;t be scored yet, so it shows no points. {data.reason ? `(${data.reason})` : ""}</p></SectionCard>
      )}

      {data && !data.unavailable && data.points != null && (
        <SectionCard title="The calculation">
          <p className="text-[14px] leading-relaxed text-slate-800">{measureSentence(data)}</p>
          {data.nothing_due && <p className="mt-2 flex items-center gap-1.5 text-[12px] text-slate-600"><CheckCircle2 size={14} className="text-[#177E48]" aria-hidden="true" />Nothing due</p>}
          {(
            <Link href={PERFORMANCE_RULES_HREF} className="mt-3 inline-flex min-h-11 items-center gap-1 text-[12px] font-semibold text-[#0063D6] hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">
              How the rules work<ExternalLink size={12} aria-hidden="true" />
            </Link>
          )}
        </SectionCard>
      )}

      {data && !data.unavailable && data.ladder && data.ladder.length > 0 && !data.nothing_due && (
        <SectionCard title="What if?">
          <ol className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-4" aria-label="What-if ladder">
            {data.ladder.map((s) => (
              <li key={s.count} className={cn("rounded-lg border p-3", s.current ? "border-[#007BFF] bg-[#E5F1FF]" : "border-slate-200 bg-white")} aria-current={s.current ? "step" : undefined}>
                <div className="font-heading text-[20px] font-bold text-slate-900">{s.count}</div>
                <div className="font-mono text-[12px] text-slate-700">{s.points.toFixed(1)} of {def.weight} pts</div>
                {s.current && <Pill tone="neutral" className="mt-1.5">Where we are</Pill>}
              </li>
            ))}
          </ol>
        </SectionCard>
      )}

      {copy && (
        <div className="grid grid-cols-1 gap-5 min-[900px]:grid-cols-2">
          <SectionCard title="Counts"><p className="text-[13px] leading-relaxed text-slate-700">{copy.counts}</p></SectionCard>
          <SectionCard title={copy.notCountedLabel}><p className="text-[13px] leading-relaxed text-slate-700">{copy.notCounted}</p></SectionCard>
          <p className="min-[900px]:col-span-2 text-[12px] text-slate-500">For example: {copy.example}</p>
        </div>
      )}

      {measureKey === "improve" ? (
        <SectionCard title="Improvements">
          <p className="text-[13px] text-slate-600">
            Improvements are kept in their own register, not as a counted-items list.{" "}
            {isPerformanceTargetLive("improvements")
              ? <Link href={`${V2_ROUTES.PERFORMANCE}/improvements`} className="font-semibold text-[#0063D6] hover:underline">Open the register</Link>
              : "The register page isn't available yet."}
          </p>
        </SectionCard>
      ) : (
        data && !data.unavailable && (
          <SectionCard title="Counted this quarter" noPad>
            <MeasureItemsTable measure={measureKey} items={data.items ?? []} nothingDue={!!data.nothing_due} page={data.page ?? 1} pages={data.pages ?? 1} onPage={setPage} busy={loading} canOverride={!!data.can_override} onOverrideChanged={reload} />
            {hiddenLine(data.hidden_count) && <p className="border-t border-slate-100 px-5 py-3 text-[12px] text-slate-500">{hiddenLine(data.hidden_count)}</p>}
          </SectionCard>
        )
      )}
    </div>
  );
}
