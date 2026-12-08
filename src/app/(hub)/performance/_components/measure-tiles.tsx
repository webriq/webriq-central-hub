"use client";

import { cn } from "@/lib/utils";
import { V2_ROUTES } from "@/config/constants";
import { SHORT_NAME, TILE_WORD, barPercent, tilePoints, tileState, tileTarget, tileValue, type OverviewMeasure, type TileState } from "../_lib/overview-view";
import { TargetLink } from "./target-link";

// Task 579 — the six channel tiles, inside the dark monitor card (prototype .chs / .ch). Colours are the monitor's own and live only here.
const TONE: Record<TileState, string> = {
  full: "text-[#46E39A]", nothing_due: "text-[#46E39A]", short: "text-[#FFD25E]", low: "text-[#FF9A85]", unavailable: "text-[#7C89B3]",
};
const METER: Record<TileState, string> = { full: "bg-[#46E39A]", nothing_due: "bg-[#46E39A]", short: "bg-[#FFD25E]", low: "bg-[#FF9A85]", unavailable: "bg-[#4A5A94]" };
// Static width lookup in steps of 5% (no runtime-built class names).
const WIDTHS = ["w-0", "w-[5%]", "w-[10%]", "w-[15%]", "w-[20%]", "w-[25%]", "w-[30%]", "w-[35%]", "w-[40%]", "w-[45%]", "w-1/2", "w-[55%]", "w-[60%]", "w-[65%]", "w-[70%]", "w-[75%]", "w-[80%]", "w-[85%]", "w-[90%]", "w-[95%]", "w-full"];
export const barWidth = (m: OverviewMeasure) => WIDTHS[Math.round(barPercent(m) / 5)];
export const measureHref = (key: string) => `${V2_ROUTES.PERFORMANCE}/${key}`;

const CARD = "block h-full rounded-[10px] border border-[#1B2C66] bg-[#0C1B4A] px-3 py-2.5";

export function MeasureTiles({ measures }: { measures: OverviewMeasure[] }) {
  return (
    <ul aria-label="The six measures" className="grid grid-cols-2 gap-2.5 min-[561px]:grid-cols-3 min-[1181px]:grid-cols-6">
      {measures.map((m) => {
        const st = tileState(m);
        const v = tileValue(m);
        const word = st === "unavailable" ? "Not available yet" : TILE_WORD[st];
        const label = `${m.name}, ${st === "unavailable" ? "not available yet" : `${v.main}${v.suffix ? ` ${v.suffix}` : ""}, ${tilePoints(m)}, ${word}`}`;
        const body = (
          <>
            <span className="flex items-baseline justify-between gap-1.5 text-[12.5px] text-[#93A3D4]">
              <span className="truncate">{SHORT_NAME[m.key] ?? m.name}</span>
              {st !== "unavailable" && <span className="hidden shrink-0 min-[561px]:inline">{tileTarget(m)}</span>}
            </span>
            <span className="mt-0.5 block font-heading text-[24px] font-semibold leading-tight tabular-nums text-white">
              {st === "unavailable" ? <span className="text-[15px] text-[#93A3D4]">Not available yet</span> : (
                <>{v.main}{v.suffix && <>{" "}<small className="ml-1 text-[0.6em] font-normal text-[#93A3D4]">{v.suffix}</small></>}</>
              )}
            </span>
            {st !== "unavailable" && (
              <span className="mt-0.5 flex items-baseline justify-between gap-1.5 text-[12.5px]">
                <span className="text-[#93A3D4]">{tilePoints(m)}</span>
                <b className={cn("font-semibold", TONE[st])}>{word}</b>
              </span>
            )}
            <span aria-hidden="true" className="mt-2 block h-1 overflow-hidden rounded bg-[#1B2C66]">
              <span className={cn("block h-full", METER[st], barWidth(m))} />
            </span>
          </>
        );
        return (
          <li key={m.key} className="min-w-0">
            <TargetLink
              target="measures" href={measureHref(m.key)} ariaLabel={label} idleClassName={CARD}
              className={cn(CARD, "text-[#C9D3F0] transition-colors hover:border-[#3D5BB8] hover:bg-[#102259] focus-visible:outline-2 focus-visible:outline-[#007BFF]")}
            >
              {body}
            </TargetLink>
          </li>
        );
      })}
    </ul>
  );
}
