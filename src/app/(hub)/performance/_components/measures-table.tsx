"use client";

import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { TILE_WORD, measureSubline, resultText, scoreText, targetWords, tileState, type OverviewData } from "../_lib/overview-view";
import { barWidth, measureHref } from "./measure-tiles";
import { isPerformanceTargetLive } from "../../_components/performance-nav";
import { TargetLink } from "./target-link";

export function MeasuresTable({ data }: { data: OverviewData }) {
  const router = useRouter();
  return (
    <SectionCard title="Six measures" trailing={<span className="text-[12px] text-slate-500">Click a row for every counted item</span>} noPad>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <th scope="col" className="px-5 py-2.5">Measure</th>
              <th scope="col" className="px-3 py-2.5">Target</th>
              <th scope="col" className="px-3 py-2.5">Result</th>
              <th scope="col" className="w-40 px-3 py-2.5">Points</th>
              <th scope="col" className="px-5 py-2.5 text-right">Earned</th>
            </tr>
          </thead>
          <tbody>
            {data.measures.map((m) => {
              const st = tileState(m);
              const href = measureHref(m.key);
              // The whole row is the click target (a row-level handler for the mouse); the measure name inside is the real link for keyboards.
              return (
                <tr key={m.key} onClick={() => { if (isPerformanceTargetLive("measures")) router.push(href); }} className={cn("border-b border-slate-100 transition-colors hover:bg-slate-50", isPerformanceTargetLive("measures") && "cursor-pointer")}>
                  <td className="px-5 py-2.5">
                    <TargetLink target="measures" href={href} idleClassName="block" className="block font-medium text-slate-900 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">{m.name}</TargetLink>
                    <span className="block text-[11px] text-slate-500">{measureSubline(m)}</span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">{targetWords(m)}</td>
                  <td className="px-3 py-2.5 text-slate-900">
                    {st === "unavailable" ? <span className="text-slate-500">Not available yet</span> : resultText(m)}
                    {st !== "unavailable" && st !== "nothing_due" && <span className="ml-2 text-[11px] text-slate-500">{TILE_WORD[st]}</span>}
                  </td>
                  <td className="px-3 py-2.5">
                    <span aria-hidden="true" className="block h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <span className={cn("block h-full rounded-full", st === "unavailable" ? "bg-slate-300" : st === "low" ? "bg-[#D93A2B]" : st === "short" ? "bg-[#E0A000]" : "bg-[#2FB36B]", barWidth(m))} />
                    </span>
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-slate-900">{m.unavailable || m.points === null ? "—" : <><b className="font-semibold">{m.points.toFixed(1)}</b> / {m.weight}</>}</td>
                </tr>
              );
            })}
            <tr className="bg-slate-50 font-semibold text-slate-900">
              <th scope="row" className="px-5 py-2.5">Team score{data.complete ? "" : " (partial)"}</th>
              <td colSpan={3} className="px-3 py-2.5 text-[12px] font-normal text-slate-500">70 minimum · 90 target</td>
              <td className="px-5 py-2.5 text-right font-mono">{scoreText(data.score)} <span className="font-normal text-slate-500">of 100</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}
