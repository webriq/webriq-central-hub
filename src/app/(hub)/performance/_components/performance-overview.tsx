"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { PERFORMANCE_RULES_HREF } from "../../_components/performance-nav";
import { REFRESH_MS, isPastView, isStale, mergeAttention, monitorMode, overviewSubtitle, pastAttentionText, totalOf, type AttentionRow, type OverviewData } from "../_lib/overview-view";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { VitalSignsMonitor } from "./vital-signs-monitor";
import { StatusBar } from "./status-bar";
import { QuarterSelect } from "./quarter-select";
import { AttentionCard } from "./attention-card";
import { CountedOnlyLine } from "./counted-only-line";
import { DecisionsCard } from "./decisions-card";
import { MeasuresTable } from "./measures-table";

// Task 521 — Team Performance overview. One fetch of /api/performance/overview every 5 minutes while the tab is visible (and again when it
// becomes visible with data older than 5 minutes). The needs-attention list prefers /api/performance/escalations (524: it carries the
// risk level) and lists them first, then the overview's own attention[] rows not already listed (task 581: before, any escalation hid
// those rows). An escalations error just leaves the overview's rows. The page filters nothing:
// the API excludes test data and limits rows to the viewer's projects.

type Escalations = { items: AttentionRow[]; counts?: unknown; hidden_count?: number; outside_count?: number; unavailable?: boolean };

export function PerformanceOverview() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [esc, setEsc] = useState<AttentionRow[]>([]);
  const [escTotal, setEscTotal] = useState(0);
  const [escHidden, setEscHidden] = useState(0);
  const [escOutside, setEscOutside] = useState(0); // task 612
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(0);
  const fetchedAt = useRef(0);
  const inflight = useRef(false);
  // Task 578 — the quarter picked in the dropdown (null = today's period). A pick starts a new load even while one is in flight; only the
  // latest load's answer is used, and the 5-minute refresh keeps the picked quarter.
  const [picked, setPicked] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const pickedRef = useRef<string | null>(null);
  const seq = useRef(0);
  const reloadRef = useRef<((force?: boolean) => Promise<void>) | null>(null); // `load` itself, for the failed-pick reload

  const load = useCallback(async (force = false) => {
    if (inflight.current && !force) return;
    inflight.current = true;
    const mine = ++seq.current;
    const quarter = pickedRef.current;
    setLoading(true);
    try {
      const [ov, es] = await Promise.allSettled([
        fetch(`/api/performance/overview${quarter ? `?quarter=${encodeURIComponent(quarter)}` : ""}`, { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<OverviewData>) : Promise.reject(new Error(String(r.status))))),
        // Escalations are today's items: a frozen past quarter keeps no item lists, so they aren't read there.
        quarter ? Promise.resolve<Escalations>({ items: [], unavailable: true }) : fetch("/api/performance/escalations?page=1", { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<Escalations>) : Promise.reject(new Error(String(r.status))))),
      ]);
      if (mine !== seq.current) return; // a newer pick superseded this load
      if (quarter && ov.status === "rejected") {
        // A picked past quarter that couldn't load: back to today's period. The data on screen may be ANOTHER past quarter (Q1 loaded, then
        // Q2 failed), so it is cleared and today's period is loaded again: the numbers always match the dropdown. The reload supersedes
        // this load (seq), so this load's finally leaves `loading` to it.
        pickedRef.current = null;
        setPicked(null);
        setPickError("That quarter couldn't be loaded. Showing today's period.");
        setData(null);
        void reloadRef.current?.(true);
        return;
      }
      if (ov.status === "fulfilled") { setData(ov.value); setFailed(false); } else setFailed(true);
      // An error or an empty list both fall back to the overview's attention rows (see `attention` below).
      setEsc(es.status === "fulfilled" && !es.value.unavailable && Array.isArray(es.value.items) ? es.value.items : []);
      setEscTotal(es.status === "fulfilled" && !es.value.unavailable ? totalOf(es.value.counts) : 0);
      setEscHidden(es.status === "fulfilled" && !es.value.unavailable && typeof es.value.hidden_count === "number" ? es.value.hidden_count : 0);
      setEscOutside(es.status === "fulfilled" && !es.value.unavailable && typeof es.value.outside_count === "number" ? es.value.outside_count : 0);
      fetchedAt.current = Date.now();
    } finally {
      if (mine === seq.current) {
        inflight.current = false;
        setLoading(false);
        setNow(Date.now());
      }
    }
  }, []);
  useEffect(() => { reloadRef.current = load; }, [load]);

  function pick(key: string) {
    const next = key === data?.current?.key ? null : key;
    pickedRef.current = next;
    setPicked(next);
    setPickError(null);
    void load(true);
  }

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      setNow(Date.now());
      // A frozen past quarter can't change: no refresh while one is picked.
      if (!pickedRef.current && document.visibilityState === "visible" && Date.now() - fetchedAt.current >= REFRESH_MS) void load();
    }, 30_000);
    const onVis = () => {
      if (!pickedRef.current && document.visibilityState === "visible" && Date.now() - fetchedAt.current >= REFRESH_MS) void load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVis); };
  }, [load]);

  const past = isPastView(data);
  // A frozen quarter's computed_at is its freeze time: it is final, never "stale".
  const stale = isStale(past ? null : data?.computed_at ?? null, now, failed);
  const mode = monitorMode(data, loading && !data, stale);
  const merged = mergeAttention(esc, escTotal, data?.attention ?? [], data?.attention_total ?? data?.attention.length ?? 0, undefined, data?.attention_by_kind ?? {});
  const q = data?.quarter ?? null;

  return (
    <div className="flex flex-col gap-[18px]">
      <div className="flex flex-col gap-3 min-[900px]:flex-row min-[900px]:items-start min-[900px]:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="font-heading text-[22px] font-semibold text-slate-900">Team performance</h1>
          <p className="text-[13px] text-slate-500">
            {overviewSubtitle(data)}<Link href={PERFORMANCE_RULES_HREF} className="text-[#0063D6] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">How the score works</Link>
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <StatusBar state={mode === "live" ? (data?.state ?? null) : null} />
          <QuarterSelect
            current={data?.current ?? (q ? { key: q.key, label: q.label } : null)} selected={picked ?? data?.current?.key ?? q?.key ?? null}
            today={data?.today ?? null} frozen={data?.frozen_quarters ?? []} onSelect={pick} busy={loading}
          />
        </div>
      </div>

      <VitalSignsMonitor data={data} mode={mode} loading={loading} onRetry={() => void load()} />

      {data && data.measures.length > 0 && !data.complete && (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-[#F0D896] bg-[#FFF3D6] px-3 py-2 text-[12px] text-[#8A5A00]">
          <AlertTriangle size={14} aria-hidden="true" />
          Some measures can&apos;t be scored yet. Their tiles say &quot;Not available yet&quot; and earn no points.
        </p>
      )}

      {pickError && <p role="alert" className="text-[12px] font-medium text-[#B42318]">{pickError}</p>}
      <CountedOnlyLine outside={past ? null : escOutside} quarter={past ? q?.key : null} />
      <div className="grid grid-cols-1 gap-5 min-[900px]:grid-cols-2">
        {past ? (
          // Needs attention and the decisions are today's work, not part of a frozen score.
          <div className="min-[900px]:col-span-2">
            <SectionCard title="Needs attention and decisions"><p className="text-[13px] text-slate-500">{pastAttentionText(data?.current)}</p></SectionCard>
          </div>
        ) : (
          <>
            <AttentionCard rows={merged.rows} hidden={Math.max(data?.hidden_count ?? 0, escHidden)} escalations={merged.escalations} others={merged.others} othersByKind={merged.othersByKind} />
            <DecisionsCard decisions={data?.decisions ?? null} phase={q?.phase ?? null} />
          </>
        )}
      </div>

      {data && data.measures.length > 0 && <MeasuresTable data={data} />}
    </div>
  );
}
