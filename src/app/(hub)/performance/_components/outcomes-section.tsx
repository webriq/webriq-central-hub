"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { useAcceptanceGate } from "@/components/reason-dialog/use-acceptance-gate";
import { FOR_CLIENT_APPROVAL } from "@/lib/scorecard/acceptance";
import { STATUS_WORD, type OutcomeRow } from "../_lib/exceptions-view";
import { fmtDay } from "../_lib/overview-view";
import { Pagination } from "./pagination";
import { usePerformanceFetch } from "./use-performance-fetch";
import { outsideLine } from "../_lib/project-scope-view";

// Task 526 — "Client outcomes to record" (#outcomes). Exits from for_client_approval with no client outcome yet. Only the project's owner PM or an
// admin can record (`can_record`, decided by the API); everyone else sees who does. The dialog is 523's "What did the client say?".

type Resp = { items: OutcomeRow[]; hidden_count: number; outside_count?: number; page: number; per_page: number; total: number; unavailable?: boolean };

export function OutcomesSection({ role, deadlinesLoaded }: { role: string; deadlinesLoaded: boolean }) {
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = usePerformanceFetch<Resp>(`/api/performance/outcomes?status=missing&page=${page}`);
  const { ask, dialog } = useAcceptanceGate(false, "Record outcome");
  const [saving, setSaving] = useState<number | null>(null);
  const [rowError, setRowError] = useState<Record<number, string>>({});
  const [done, setDone] = useState<Set<number>>(new Set());

  // The browser's own hash scroll runs before these lists render, so a link to #outcomes lands at the top of a page that is still short.
  // Once BOTH lists (this one and the deadline changes above) have loaded for the first time, scroll to the section once; never on a refetch.
  const sectionRef = useRef<HTMLElement>(null);
  const hashHandled = useRef(false);
  const loaded = data !== null && deadlinesLoaded;
  useEffect(() => {
    if (!loaded || hashHandled.current) return;
    hashHandled.current = true;
    if (window.location.hash === "#outcomes") sectionRef.current?.scrollIntoView({ block: "start" });
  }, [loaded]);

  const items = (data?.items ?? []).filter((r) => !done.has(r.exit_event_id));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.per_page)) : 1;

  async function record(r: OutcomeRow) {
    setRowError((e) => ({ ...e, [r.exit_event_id]: "" }));
    const ans = await ask({ from: FOR_CLIENT_APPROVAL, to: r.to_status ?? "closed", role, subject: `${r.display_id ?? (r.type === "task" ? "Task" : "Ticket")} · ${r.title}` });
    if (!ans.proceed) return;
    if (!ans.acceptance) { setRowError((e) => ({ ...e, [r.exit_event_id]: "Only a PM or an admin can record this." })); return; }
    setSaving(r.exit_event_id);
    try {
      const res = await fetch("/api/performance/outcomes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ exit_event_id: r.exit_event_id, ...ans.acceptance }) });
      if (res.ok || res.status === 409) setDone((d) => new Set(d).add(r.exit_event_id));
      else {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setRowError((e) => ({ ...e, [r.exit_event_id]: res.status === 403 ? "Only an admin or the project's owner PM can record this outcome." : body?.error ?? "Could not save. Try again." }));
      }
    } catch {
      setRowError((e) => ({ ...e, [r.exit_event_id]: "Could not save. Check your connection and try again." }));
    } finally {
      setSaving(null);
    }
  }

  return (
    <section ref={sectionRef} id="outcomes" aria-label="Client outcomes to record" className="scroll-mt-20">
      <SectionCard title="Client outcomes to record" noPad>
        {error && (
          <p role="alert" className="m-5 flex flex-wrap items-center gap-3 rounded-lg border border-[#F0C2BC] bg-[#FDE8E4] px-3 py-2 text-[13px] text-[#B42318]">
            <AlertTriangle size={14} aria-hidden="true" />{error}
            <button type="button" onClick={reload} className="min-h-11 px-3 font-semibold underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">Retry</button>
          </p>
        )}
        {loading && !data ? <p role="status" className="px-5 py-6 text-[13px] text-slate-500">Loading…</p>
          : data?.unavailable ? <p className="px-5 py-6 text-[13px] text-slate-600">Client outcomes aren&apos;t available yet.</p>
          : items.length === 0 ? (
            <div className="flex items-center gap-2 px-5 py-6 text-[13px] text-slate-600">
              <CheckCircle2 size={16} className="text-[#177E48]" aria-hidden="true" />
              <span>Every client outcome is recorded.</span>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {items.map((r) => (
                <li key={r.exit_event_id} className="px-5 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium text-slate-500">{r.type === "task" ? "Task" : "Ticket"}</span>
                      {r.display_id && <span className="ml-2 font-mono text-[11px] text-slate-500">{r.display_id}</span>}
                      <div>{r.href ? <Link href={r.href} className="text-[13px] font-medium text-slate-900 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">{r.title}</Link> : <span className="text-[13px] font-medium text-slate-900">{r.title}</span>}</div>
                      <div className="text-[11px] text-slate-500">
                        {r.project ? `${r.project} · ` : ""}Moved{r.moved_by ? ` by ${r.moved_by}` : ""} on {fmtDay(r.moved_at.slice(0, 10))} to {STATUS_WORD(r.to_status)}
                      </div>
                    </div>
                    {r.can_record ? (
                      <button
                        type="button" disabled={saving === r.exit_event_id} onClick={() => void record(r)}
                        className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-[#007BFF] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#0063D6] focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-60 min-[560px]:w-auto md:min-h-9"
                      >
                        {saving === r.exit_event_id && <Loader2 size={13} className="motion-safe:animate-spin" aria-hidden="true" />}Record outcome
                      </button>
                    ) : (
                      <span className="text-[12px] text-slate-500">The project PM records this</span>
                    )}
                  </div>
                  {rowError[r.exit_event_id] && <p role="alert" className="mt-2 text-[12px] font-medium text-[#B42318]">{rowError[r.exit_event_id]}</p>}
                </li>
              ))}
            </ul>
          )}
        <Pagination page={page} pages={pages} onPage={setPage} busy={loading} />
        {data && data.hidden_count > 0 && <p className="border-t border-slate-100 px-5 py-3 text-[12px] text-slate-500">{data.hidden_count} more from projects you can&apos;t open.</p>}
        {outsideLine(data?.outside_count) && <p className="border-t border-slate-100 px-5 py-3 text-[12px] text-slate-500">{outsideLine(data?.outside_count)}</p>}
      </SectionCard>
      {dialog}
    </section>
  );
}
