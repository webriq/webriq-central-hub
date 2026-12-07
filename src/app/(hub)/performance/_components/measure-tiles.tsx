"use client";

import { cn } from "@/lib/utils";
import { V2_ROUTES } from "@/config/constants";
import { TILE_WORD, barPercent, pointsText, resultText, targetText, tileState, type OverviewMeasure, type TileState } from "../_lib/overview-view";
import { TargetLink } from "./target-link";

const WORD_CLASS: Record<TileState, string> = {
  full: "bg-[#E3F5EA] text-[#177E48]", short: "bg-[#FFF3D6] text-[#8A5A00]", low: "bg-[#FDE8E4] text-[#B42318]",
  nothing_due: "bg-slate-100 text-slate-600", unavailable: "bg-slate-100 text-slate-500",
};
const BAR_CLASS: Record<TileState, string> = { full: "bg-[#2FB36B]", short: "bg-[#E0A000]", low: "bg-[#D93A2B]", nothing_due: "bg-[#2FB36B]", unavailable: "bg-slate-300" };
// Static width lookup in steps of 5% (no runtime-built class names).
const WIDTHS = ["w-0", "w-[5%]", "w-[10%]", "w-[15%]", "w-[20%]", "w-[25%]", "w-[30%]", "w-[35%]", "w-[40%]", "w-[45%]", "w-1/2", "w-[55%]", "w-[60%]", "w-[65%]", "w-[70%]", "w-[75%]", "w-[80%]", "w-[85%]", "w-[90%]", "w-[95%]", "w-full"];
export const barWidth = (m: OverviewMeasure) => WIDTHS[Math.round(barPercent(m) / 5)];
export const measureHref = (key: string) => `${V2_ROUTES.PERFORMANCE}/${key}`;

export function MeasureTiles({ measures }: { measures: OverviewMeasure[] }) {
  return (
    <ul aria-label="The six measures" className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-3 min-[1180px]:grid-cols-6">
      {measures.map((m) => {
        const st = tileState(m);
        const result = resultText(m);
        const name = `${m.name}, ${st === "unavailable" ? "not available yet" : `${result}, ${pointsText(m)} points, ${TILE_WORD[st]}`}`;
        return (
          <li key={m.key} className="min-w-0">
            <TargetLink
              target="measures" href={measureHref(m.key)} ariaLabel={name}
              idleClassName="flex h-full flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
              className="flex h-full min-h-11 flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.05)] transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF]"
            >
              <span className="truncate text-[12px] font-medium text-slate-500">{m.name}</span>
              {st === "unavailable" ? (
                <span className="font-heading text-[15px] font-semibold text-slate-500">Not available yet</span>
              ) : (
                <>
                  <span className="font-heading text-[24px] font-bold leading-none text-slate-900">{result}</span>
                  <span className="hidden text-[11px] text-slate-500 min-[560px]:block">Target {targetText(m)}</span>
                  <span className="font-mono text-[12px] text-slate-700">{pointsText(m)} pts</span>
                </>
              )}
              <span className="mt-auto flex items-center gap-2">
                <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", WORD_CLASS[st])}>{st === "unavailable" ? "Not measured" : TILE_WORD[st]}</span>
              </span>
              <span aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <span className={cn("block h-full rounded-full", BAR_CLASS[st], barWidth(m))} />
              </span>
            </TargetLink>
          </li>
        );
      })}
    </ul>
  );
}
