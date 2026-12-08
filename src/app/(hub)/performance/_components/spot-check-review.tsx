"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, ClipboardCheck, Loader2, Lock } from "lucide-react";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import { cn } from "@/lib/utils";
import {
  ALL_HIDDEN_LINE, RULE_LINE, UNAVAILABLE_LINE, drawnLine, emptyKind, headerTitle, hiddenLine, monthLabel, monthNav, notDrawnLine, progressText, quarterLine,
  reviewerLine, isMonthKey, type SpotData, type SpotItem,
} from "../_lib/spot-check-page";
import { SpotCheckItem } from "./spot-check-item";

// Task 527 — /performance/spot-checks. One GET of /api/performance/spot-checks?month= (task 525); the API decides who can mark, what is
// locked and what the viewer may see (R19 hidden_count). After each save the numbers are re-read so the header progress stays the API's
// whole-sample figure. The month is a prop (the page validates `?month=`), so changing month re-mounts this component.

const NAV_BTN = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9 md:min-w-9";

export function SpotCheckReview({ month, currentMonth }: { month: string; currentMonth: string }) {
  const router = useRouter();
  const [data, setData] = useState<SpotData | null>(null);
  const [failed, setFailed] = useState(false);
  const inflight = useRef(0);

  const [attempt, setAttempt] = useState(0);

  const read = useCallback(async (): Promise<SpotData> => {
    const res = await fetch(`/api/performance/spot-checks?month=${month}`, { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as SpotData;
  }, [month]);

  useEffect(() => {
    let live = true;
    read().then((d) => { if (live) { setData(d); setFailed(false); } }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [read, attempt]);

  // After a save: re-read the whole-sample numbers. Skipped while another save is in flight, which would otherwise undo its optimistic click.
  const refresh = useCallback(() => {
    read().then((d) => { if (inflight.current === 0) setData(d); }).catch(() => {});
  }, [read]);

  const change = useCallback((id: string, fn: (i: SpotItem) => SpotItem) => {
    setData((d) => (d ? { ...d, items: d.items.map((i) => (i.id === id ? fn(i) : i)) } : d));
  }, []);
  const busy = useCallback((on: boolean) => { inflight.current += on ? 1 : -1; }, []);

  const nav = monthNav(month, currentMonth);
  const header = (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold text-slate-900">{headerTitle(month)}</h1>
        {data?.drawn && !data.unavailable && <p className="mt-1 text-[13px] text-slate-600">{drawnLine(data)}{quarterLine(data) ? ` · ${quarterLine(data)}` : ""}</p>}
      </div>
      <nav aria-label="Review month" className="flex items-center gap-2">
        <Link href={`${V2_ROUTES.PERFORMANCE}/spot-checks?month=${nav.prev}`} aria-label={`Earlier month: ${monthLabel(nav.prev)}`} className={NAV_BTN}><ChevronLeft size={16} aria-hidden="true" /></Link>
        <label className="sr-only" htmlFor="spot-month">Review month</label>
        <input
          id="spot-month"
          type="month"
          value={month}
          max={currentMonth}
          onChange={(e) => { if (isMonthKey(e.target.value) && e.target.value <= currentMonth) router.push(`${V2_ROUTES.PERFORMANCE}/spot-checks?month=${e.target.value}`); }}
          className="min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-[13px] text-slate-900 focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9"
        />
        {nav.next ? (
          <Link href={`${V2_ROUTES.PERFORMANCE}/spot-checks?month=${nav.next}`} aria-label={`Later month: ${monthLabel(nav.next)}`} className={NAV_BTN}><ChevronRight size={16} aria-hidden="true" /></Link>
        ) : (
          <span aria-hidden="true" className={cn(NAV_BTN, "cursor-not-allowed opacity-40 hover:bg-white")}><ChevronRight size={16} /></span>
        )}
      </nav>
    </header>
  );

  if (!data) {
    return (
      <div className="space-y-5">
        {header}
        {failed ? (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">
            Couldn&apos;t load the spot-check.{" "}
            <button type="button" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }} className="font-medium underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">Try again</button>
          </p>
        ) : (
          <p className="flex items-center gap-2 text-[13px] text-slate-600" role="status"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading…</p>
        )}
      </div>
    );
  }

  const kind = emptyKind(data);
  if (kind === "unavailable" || kind === "not_drawn") {
    return (
      <div className="space-y-5">
        {header}
        <EmptyState text={kind === "unavailable" ? UNAVAILABLE_LINE : notDrawnLine(month, currentMonth)} />
      </div>
    );
  }

  const locked = data.locked === true;
  return (
    <div className="space-y-5">
      {header}
      <SectionCard
        title={progressText(data)}
        trailing={locked ? <span className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-600"><Lock size={12} aria-hidden="true" /> Closed · read-only</span> : null}
      >
        <div className="space-y-1 text-[13px] text-slate-700">
          <p>{reviewerLine(data.can_review)}</p>
          <p className="text-slate-600">{RULE_LINE}</p>
        </div>
      </SectionCard>

      {kind === "all_hidden" ? (
        <EmptyState text={ALL_HIDDEN_LINE} />
      ) : (
        <SectionCard title="Sampled items" noPad>
          {data.items.map((item) => <SpotCheckItem key={item.id} item={item} locked={locked} onChange={change} onBusy={busy} onSaved={refresh} />)}
        </SectionCard>
      )}
      {kind === null && data.hidden_count > 0 && <p className="text-[12px] text-slate-600">{hiddenLine(data.hidden_count)}</p>}
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white p-10 text-center">
      <ClipboardCheck size={20} className="text-slate-400" aria-hidden="true" />
      <p className="max-w-md text-[13px] text-slate-700">{text}</p>
    </div>
  );
}
