"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { AlertTriangle, Clock, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import { STATE_WORD } from "../_lib/overview-view";
import { PERFORMANCE_RULES_HREF } from "../../_components/performance-nav";
import {
  BAR_TONE, MINIMUM_SCORE, TARGET_SCORE, TRIAL_NOTE_LEAD, barPercent, chartSummary, chipFor, endsText, helpLine, measureCells, scoreCell, visibleQuarters,
  type Chip, type QuarterRow, type QuartersResponse,
} from "../_lib/quarters-view";

// Task 530 — Quarter history. One GET /api/performance/quarters?year= per year shown. The page shows exactly what the API returns (a final
// quarter is its frozen snapshot) and never renders a trial row (R18). No CTA here, and no money amounts (D8).

const CHIP_TONE: Record<Chip["tone"], string> = {
  info: "border-[#BFDBFE] bg-[#EFF6FF] text-[#0063D6]",
  warn: "border-[#F0D896] bg-[#FFF3D6] text-[#8A5A00]",
  neutral: "border-slate-300 bg-slate-100 text-slate-700",
  muted: "border-slate-200 bg-white text-slate-500",
};

/** The year's quarters with any trial row dropped; null on failure. */
async function fetchQuarters(year: number): Promise<QuarterRow[] | null> {
  try {
    const res = await fetch(`/api/performance/quarters?year=${year}`, { cache: "no-store" });
    if (!res.ok) return null;
    return visibleQuarters(((await res.json()) as QuartersResponse).quarters);
  } catch {
    return null;
  }
}

export function QuarterHistory({ initialYear, years, beforeQuarters }: { initialYear: number; years: number[]; beforeQuarters: boolean }) {
  const [year, setYear] = useState(initialYear);
  const [rows, setRows] = useState<QuarterRow[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  const apply = useCallback((r: QuarterRow[] | null) => {
    if (r) { setRows(r); setError(false); } else setError(true);
    setLoading(false);
  }, []);
  const load = useCallback((y: number) => fetchQuarters(y).then(apply), [apply]);

  useEffect(() => {
    let alive = true;
    void fetchQuarters(year).then((r) => { if (alive) apply(r); });
    return () => { alive = false; };
  }, [apply, year]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-[22px] font-semibold text-slate-900">Quarter history</h1>
          <p className="text-[13px] text-slate-500">
            Each quarter&apos;s team score and its six measures · a quarter stays provisional for 5 business days after it ends, then it&apos;s final ·{" "}
            <Link href={PERFORMANCE_RULES_HREF} className="text-[#0063D6] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">How the score works</Link>
          </p>
        </div>
        {years.length > 1 && (
          <label className="flex items-center gap-2 text-[13px] text-slate-700">
            Year
            <select value={year} onChange={(e) => { setLoading(true); setYear(+e.target.value); }} className="min-h-11 rounded-lg border border-slate-200 bg-white px-2 text-[13px] focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9">
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        )}
      </div>

      {beforeQuarters && (
        <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-600">
          {TRIAL_NOTE_LEAD}{" "}
          <Link href={V2_ROUTES.PERFORMANCE} className="text-[#0063D6] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">see the overview</Link>.
        </p>
      )}

      {error ? (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-[#F5C2BD] bg-[#FDECEA] px-3 py-2 text-[13px] text-[#B42318]">
          <AlertTriangle size={14} aria-hidden="true" /> Couldn&apos;t load the quarters.
          <button type="button" onClick={() => { setLoading(true); void load(year); }} className="ml-auto font-semibold underline-offset-2 hover:underline">Try again</button>
        </p>
      ) : !rows ? (
        <div className="flex items-center gap-2 text-[13px] text-slate-500"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading quarters…</div>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 bg-white px-4 py-6 text-center text-[13px] text-slate-500">No quarters to show for {year}.</p>
      ) : (
        <div className={cn("flex flex-col gap-5 transition-opacity", loading && "opacity-60")} aria-busy={loading}>
          <QuarterChart rows={rows} />
          <QuarterTable rows={rows} />
        </div>
      )}
    </div>
  );
}

// ── Chart: plain divs, one bar per quarter on a 0–100 axis, with labelled 70 and 90 lines ──

const linePos = (v: number) => ({ "--pos": `${v}%` }) as CSSProperties;

function QuarterChart({ rows }: { rows: QuarterRow[] }) {
  const summary = chartSummary(rows);
  return (
    <SectionCard title="Team score by quarter">
      <figure className="relative">
        <figcaption className="sr-only">{summary}</figcaption>
        <div aria-hidden="true" className="flex gap-2">
          <div className="relative h-56 w-8 shrink-0 text-[10px] text-slate-400">
            {[100, 50, 0].map((v) => (
              <span key={v} style={linePos(v)} className="absolute bottom-[var(--pos)] right-1 translate-y-1/2">{v}</span>
            ))}
          </div>
          <div className="relative h-56 flex-1 border-b border-l border-slate-200">
            {[{ v: MINIMUM_SCORE, label: `Minimum ${MINIMUM_SCORE}`, tone: "border-[#D93A2B] text-[#B42318]" }, { v: TARGET_SCORE, label: `Target ${TARGET_SCORE}`, tone: "border-[#2FB36B] text-[#1E7A47]" }].map((l) => (
              <div key={l.v} style={linePos(l.v)} className={cn("pointer-events-none absolute inset-x-0 bottom-[var(--pos)] z-10 border-t border-dashed", l.tone)}>
                <span className="absolute -top-4 right-1 bg-white px-1 text-[10px] font-semibold">{l.label}</span>
              </div>
            ))}
            <div className="absolute inset-0 grid grid-cols-4 gap-3 px-3">
              {rows.map((r) => {
                const pct = barPercent(r);
                const provisional = r.phase === "provisional";
                return (
                  <div key={r.key} className="relative flex h-full items-end justify-center">
                    {pct === null ? (
                      <span className="mb-2 text-center text-[11px] text-slate-400">{r.phase === "not_started" ? "Not started" : "No score yet"}</span>
                    ) : (
                      <div style={linePos(pct)} className={cn("relative h-[var(--pos)] w-full max-w-16 rounded-t", r.state ? BAR_TONE[r.state] : "bg-slate-300", provisional && "border-2 border-b-0 border-dashed border-slate-900/60 opacity-80")}>
                        <span className="absolute -top-5 inset-x-0 text-center text-[11px] font-semibold text-slate-900">{r.score!.toFixed(1)}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div aria-hidden="true" className="ml-10 mt-2 grid grid-cols-4 gap-3 px-3 text-center text-[11px]">
          {rows.map((r) => (
            <span key={r.key} className="flex flex-col">
              <span className="font-semibold text-slate-700">{r.label}</span>
              {r.phase === "provisional" && <span className="text-[#8A5A00]">Provisional</span>}
              {r.phase === "in_progress" && <span className="text-slate-500">To date</span>}
            </span>
          ))}
        </div>
      </figure>
    </SectionCard>
  );
}

// ── Table: one row per quarter; stacked cards under 560px ──

function StateChip({ row }: { row: QuarterRow }) {
  const chip = chipFor(row);
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold", CHIP_TONE[chip.tone])}>
      {chip.clock && <Clock size={11} aria-hidden="true" />}
      {chip.label}
    </span>
  );
}

function ScoreText({ row }: { row: QuarterRow }) {
  return (
    <span className="font-mono text-slate-900">
      {scoreCell(row)}
      {row.state && row.phase !== "not_started" && <span className="ml-2 font-sans text-[11px] font-normal text-slate-500">{STATE_WORD[row.state]}</span>}
    </span>
  );
}

function QuarterTable({ rows }: { rows: QuarterRow[] }) {
  const heads = measureCells(rows[0]);
  return (
    <SectionCard title="Quarters" noPad>
      <div className="relative hidden overflow-x-auto min-[560px]:block">
        <table className="w-full min-w-[900px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <th scope="col" className="px-5 py-2.5">Quarter</th>
              {heads.map((h) => <th key={h.key} scope="col" className="px-3 py-2.5 text-right">{h.label} <span className="font-normal normal-case">/{h.weight}</span></th>)}
              <th scope="col" className="px-3 py-2.5 text-right">Team score</th>
              <th scope="col" className="px-5 py-2.5">State</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const help = helpLine(r);
              return (
                <tr key={r.key} className="border-b border-slate-100 align-top transition-colors hover:bg-slate-50">
                  <th scope="row" className="px-5 py-2.5 text-left font-medium text-slate-900">
                    {r.label}
                    <span className="block text-[11px] font-normal text-slate-500">{endsText(r)}</span>
                  </th>
                  {measureCells(r).map((c) => <td key={c.key} className="px-3 py-2.5 text-right font-mono text-slate-700">{c.text}</td>)}
                  <td className="px-3 py-2.5 text-right"><ScoreText row={r} /></td>
                  <td className="px-5 py-2.5">
                    <StateChip row={r} />
                    {help && <span className="mt-1 block max-w-60 text-[11px] text-slate-500">{help}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-slate-100 min-[560px]:hidden">
        {rows.map((r) => {
          const help = helpLine(r);
          return (
            <li key={r.key} className="flex flex-col gap-2 px-4 py-3 text-[13px]">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-slate-900">{r.label}<span className="block text-[11px] font-normal text-slate-500">{endsText(r)}</span></span>
                <StateChip row={r} />
              </div>
              {help && <p className="text-[11px] text-slate-500">{help}</p>}
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
                {measureCells(r).map((c) => (
                  <div key={c.key} className="contents">
                    <dt className="text-slate-500">{c.label} <span className="text-slate-400">/{c.weight}</span></dt>
                    <dd className="text-right font-mono text-slate-800">{c.text}</dd>
                  </div>
                ))}
                <dt className="font-semibold text-slate-900">Team score</dt>
                <dd className="text-right"><ScoreText row={r} /></dd>
              </dl>
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}
