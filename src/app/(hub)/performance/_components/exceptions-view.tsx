"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { V2_ROUTES } from "@/config/constants";
import {
  DECISION_LABEL, ENTITY_WORD, REASON_WORD, blockedText, cappedText, dateMoveText, decidedText, errorText, frozenApprovalLine, loggedText, pageCount, pausedText, rowActions, statusPill, trackNote,
  type ClaimRow, type DeadlineRow, type DecisionKind, type ExceptionsResponse, type HoldRow,
} from "../_lib/exceptions-view";
import { PageHeader } from "./page-header";
import { Pill } from "./pill";
import { Pagination } from "./pagination";
import { OutcomesSection } from "./outcomes-section";
import { ScopeChangesCard } from "./scope-changes-card";
import { CountedOnlyLine } from "./counted-only-line";
import { outsideLine } from "../_lib/project-scope-view";
import { TicketOverridesCard } from "./ticket-overrides-card";
import { usePerformanceFetch } from "./use-performance-fetch";

// Task 526 — /performance/exceptions. Deadline changes awaiting a decision (D5). The database decides who may act and which decision fits
// (`can_decide`, `excusable`); the UI only shows that and the server's error if a decision is refused. Rows are limited by RLS to projects the viewer can open.

type Override = { decision: DecisionKind; at: string };

export function ExceptionsView({ role }: { role: string }) {
  const [status, setStatus] = useState<"pending" | "all">("pending");
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = usePerformanceFetch<ExceptionsResponse>(`/api/performance/exceptions?status=${status}&page=${page}&pageSize=25`);
  const [saving, setSaving] = useState<Set<number>>(new Set());
  const [rowError, setRowError] = useState<Record<number, string>>({});
  const [decided, setDecided] = useState<Record<number, Override>>({});

  const items = data?.items ?? [];
  const holds = items.filter((i): i is HoldRow => i.kind === "hold_reason_missing");
  const changes = items.filter((i): i is DeadlineRow => i.kind === "deadline_change");
  const claims = items.filter((i): i is ClaimRow => i.kind === "client_wait_claim");
  const pages = data ? pageCount(data) : 1;
  const holdsCapped = cappedText(holds.length, data?.hold_total, "tickets on hold without a reason");
  const claimsCapped = cappedText(claims.length, data?.claim_total, "tickets waiting on the client");

  async function decide(r: DeadlineRow, decision: DecisionKind) {
    setSaving((s) => new Set(s).add(r.id));
    setRowError((e) => ({ ...e, [r.id]: "" }));
    try {
      const res = await fetch(`/api/performance/exceptions/${r.id}/decision`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }) });
      if (res.ok) setDecided((d) => ({ ...d, [r.id]: { decision, at: new Date().toISOString() } }));
      else {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setRowError((e) => ({ ...e, [r.id]: errorText(res.status, body) }));
      }
    } catch {
      setRowError((e) => ({ ...e, [r.id]: "Could not save. Check your connection and try again." }));
    } finally {
      setSaving((s) => { const n = new Set(s); n.delete(r.id); return n; });
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Exceptions" subtitle="Deadline changes waiting for a decision. Tracks the team, never individuals." />
      <CountedOnlyLine />

      <div role="group" aria-label="Filter" className="flex gap-2">
        {(["pending", "all"] as const).map((s) => (
          <button
            key={s} type="button" aria-pressed={status === s} onClick={() => { setStatus(s); setPage(1); }}
            className={cn("min-h-11 rounded-full border px-3 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-9", status === s ? "border-[#007BFF] bg-[#E5F1FF] text-[#0063D6]" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50")}
          >
            {s === "pending" ? "Pending" : "All"}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-[#F0C2BC] bg-[#FDE8E4] px-3 py-2 text-[13px] text-[#B42318]">
          <AlertTriangle size={14} aria-hidden="true" />{error}
          <button type="button" onClick={reload} className="min-h-11 px-3 font-semibold underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">Retry</button>
        </p>
      )}

      <ScopeChangesCard />
      <TicketOverridesCard />

      <SectionCard title="Deadline changes" noPad>
        {loading && !data ? <p role="status" className="px-5 py-6 text-[13px] text-slate-500">Loading…</p>
          : changes.length === 0 && holds.length === 0 ? (
            <div className="flex items-center gap-2 px-5 py-6 text-[13px] text-slate-600">
              <CheckCircle2 size={16} className="text-[#177E48]" aria-hidden="true" />
              <span>{status === "pending" ? "No deadline changes are waiting for a decision." : "No deadline changes yet."}</span>
            </div>
          ) : (
            <ul className={cn("divide-y divide-slate-100", loading && "opacity-60")}>
              {holdsCapped && <li className="px-5 py-2 text-[12px] text-slate-500">{holdsCapped}</li>}
              {holds.map((h) => (
                <li key={`hold:${h.entity_id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <span className="min-w-0">
                    <span className="text-[11px] font-medium text-slate-500">{ENTITY_WORD.inbox} on hold</span>
                    <span className="block truncate text-[13px] font-medium text-slate-900">{h.entity_title ?? "Ticket"}</span>
                    <span className="text-[11px] text-slate-500">On hold with no reason yet</span>
                  </span>
                  <Link href={`${V2_ROUTES.DESK_INBOX}/${h.entity_id}`} className="inline-flex min-h-11 items-center text-[12px] font-semibold text-[#0063D6] hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">Add a reason</Link>
                </li>
              ))}
              {changes.map((r) => {
                const o = decided[r.id];
                const view: DeadlineRow = o ? { ...r, decision: o.decision, approved_at: o.at, approved_by_name: "you" } : r;
                const actions = rowActions(view);
                const blocked = blockedText(view);
                const busy = saving.has(r.id);
                const pill = statusPill(view);
                const note = trackNote(view);
                return (
                  <li key={r.id} id={`change-${r.id}`} className="scroll-mt-20 px-5 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[11px] font-medium text-slate-500">{ENTITY_WORD[r.entity_type] ?? r.entity_type}</span>
                        <span className="block text-[13px] font-medium text-slate-900">{r.entity_title ?? "Item"}</span>
                        {r.project_name && <span className="block text-[11px] text-slate-500">{r.project_name}</span>}
                      </div>
                      <Pill tone={pill.tone}>{pill.text}</Pill>
                    </div>
                    <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-[12px] min-[560px]:grid-cols-3">
                      <div><dt className="inline text-slate-500">Reason: </dt><dd className="inline text-slate-800">{r.reason ? REASON_WORD[r.reason] ?? r.reason : "None yet"}</dd></div>
                      <div><dt className="inline text-slate-500">Date: </dt><dd className="inline text-slate-800">{dateMoveText(r)}</dd></div>
                      <div><dt className="inline text-slate-500">Logged: </dt><dd className="inline text-slate-800">{loggedText(r)}</dd></div>
                    </dl>
                    {r.note && <p className="mt-1 text-[12px] text-slate-600">&ldquo;{r.note}&rdquo;</p>}
                    {decidedText(view) && <p className="mt-1 text-[12px] text-slate-600">{decidedText(view)}</p>}
                    {frozenApprovalLine(view) && <p className="mt-1 text-[12px] font-medium text-[#8A5A00]">{frozenApprovalLine(view)}</p>}
                    {blocked && <p className="mt-2 text-[12px] font-medium text-slate-600">{blocked}</p>}
                    {actions.length > 0 && (
                      <div className="mt-3 flex flex-col gap-2 min-[560px]:flex-row min-[560px]:items-center">
                        {actions.map((a) => (
                          <button
                            key={a} type="button" disabled={busy} onClick={() => void decide(r, a)}
                            className={cn("inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg px-4 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-60 min-[560px]:w-auto md:min-h-9", a === "reject" ? "border border-slate-300 text-slate-700 hover:bg-slate-50" : "bg-[#007BFF] text-white hover:bg-[#0063D6]")}
                          >
                            {busy && <Loader2 size={13} className="motion-safe:animate-spin" aria-hidden="true" />}{DECISION_LABEL[a]}
                          </button>
                        ))}
                        {note && <span className="text-[12px] text-slate-500">{note}</span>}
                      </div>
                    )}
                    {rowError[r.id] && <p role="alert" className="mt-2 text-[12px] font-medium text-[#B42318]">{rowError[r.id]}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        <Pagination page={page} pages={pages} onPage={setPage} busy={loading} />
        {outsideLine((data?.outside_count ?? 0) + (data?.hold_outside_count ?? 0)) && (
          <p className="border-t border-slate-100 px-5 py-3 text-[12px] text-slate-500">{outsideLine((data?.outside_count ?? 0) + (data?.hold_outside_count ?? 0))}</p>
        )}
      </SectionCard>

      {status === "pending" && claims.length > 0 && (
        <SectionCard title="Waiting on the client" noPad>
          <p className="px-5 pt-3 text-[12px] text-slate-600">These tickets are on hold waiting on the client, so their SLA clock is paused. Nothing to decide here.</p>
          <ul className={cn("divide-y divide-slate-100", loading && "opacity-60")}>
            {claimsCapped && <li className="px-5 py-2 text-[12px] text-slate-500">{claimsCapped}</li>}
            {claims.map((c) => (
              <li key={`claim:${c.entity_id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium text-slate-900">{c.entity_title ?? "Ticket"}</span>
                  <span className="block text-[11px] text-slate-500">{pausedText(c)}</span>
                  {c.hold_note && <span className="block text-[12px] text-slate-600">&ldquo;{c.hold_note}&rdquo;</span>}
                </span>
                <Link href={`${V2_ROUTES.DESK_INBOX}/${c.entity_id}`} className="inline-flex min-h-11 items-center text-[12px] font-semibold text-[#0063D6] hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">Open ticket</Link>
              </li>
            ))}
          </ul>
          {outsideLine(data?.claim_outside_count) && <p className="border-t border-slate-100 px-5 py-3 text-[12px] text-slate-500">{outsideLine(data?.claim_outside_count)}</p>}
        </SectionCard>
      )}

      <OutcomesSection role={role} deadlinesLoaded={data !== null} />
    </div>
  );
}
