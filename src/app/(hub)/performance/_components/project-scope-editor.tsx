"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { quarterLabel } from "@/lib/scorecard/project-scope";
import { usePerformanceFetch } from "./use-performance-fetch";
import {
  STATUS_FILTERS, buildChanges, copyFromPrevious, countAllActive, countLine, effective, filterProjects, isNew, reasonOk, saveError,
  type Draft, type ScopeResponse, type StatusFilter,
} from "../_lib/project-scope-view";

// Task 597 — "Projects that count": which projects Team Performance scores in a quarter. Admins edit (Settings); PMs read it at
// /performance/project-scope (`canEdit` false). The server decides everything that matters (admin only, the quarter lock); this only shows it.
// Team Performance styling: unthemed slate, like the 521/530 components.

export function ProjectScopeEditor({ canEdit }: { canEdit: boolean }) {
  const [quarter, setQuarter] = useState<string | null>(null);
  const { data, loading, error, reload } = usePerformanceFetch<ScopeResponse>(`/api/performance/project-scope${quarter ? `?quarter=${quarter}` : ""}`);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [draft, setDraft] = useState<Draft>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const projects = data?.projects ?? [];
  const listed = !!data?.listed;
  const editable = canEdit && !!data?.can_edit && data?.lock !== "locked" && data?.migrated !== false;
  const shown = filterProjects(projects, q, status);
  const changes = buildChanges(projects, listed, draft);
  const dirty = Object.keys(draft).length > 0;
  const needsReason = data?.lock === "reason";
  const counted = projects.filter((p) => effective(p, listed, draft)).length;

  function pick(next: string) { setQuarter(next); setDraft({}); setReason(""); setMsg(null); }

  async function save() {
    if (!data?.quarter || saving || changes.length === 0) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/performance/project-scope", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quarter: data.quarter, changes, ...(needsReason ? { reason: reason.trim() } : {}) }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; changed?: number };
      if (!res.ok) { setMsg({ kind: "err", text: saveError(body.error) }); return; }
      setDraft({}); setReason("");
      setMsg({ kind: "ok", text: body.changed ? `Saved ${body.changed} change${body.changed === 1 ? "" : "s"}.` : "Nothing to change." });
      reload();
    } catch {
      setMsg({ kind: "err", text: "Network error. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="project-scope-heading" className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 id="project-scope-heading" className="text-[15px] font-semibold text-slate-900">Projects that count</h2>
      <p className="mt-1 text-[13px] text-slate-500">
        Team Performance scores only the projects switched on for the quarter. Tickets count when their customer has at least one counted project.
        With no list for a quarter, every project counts. A project added after the quarter starts counts from the next quarter.
      </p>

      {error && <p role="alert" className="mt-3 flex items-center gap-2 text-[13px] text-red-700"><AlertTriangle size={14} aria-hidden="true" />{error}</p>}
      {loading && !data && <p role="status" className="mt-3 text-[13px] text-slate-500">Loading…</p>}
      {data?.migrated === false && <p role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800">Migration 234 (project list) is not applied yet: every project counts.</p>}

      {data && data.quarter && (
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[12px] font-semibold text-slate-600">
              Quarter
              <select value={data.quarter} onChange={(e) => pick(e.target.value)} className="h-9 min-h-11 rounded-lg border border-slate-200 bg-white px-2 text-[13px] font-normal text-slate-900 md:min-h-0">
                {(data.quarters ?? [data.quarter]).map((k) => <option key={k} value={k}>{quarterLabel(k)}</option>)}
              </select>
            </label>
            <label className="relative flex min-w-[12rem] flex-1 flex-col gap-1 text-[12px] font-semibold text-slate-600">
              Search
              <Search size={14} aria-hidden="true" className="pointer-events-none absolute bottom-2.5 left-2.5 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Project, ID or customer" className="h-9 min-h-11 rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-[13px] font-normal text-slate-900 md:min-h-0" />
            </label>
            <label className="flex flex-col gap-1 text-[12px] font-semibold text-slate-600">
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className="h-9 min-h-11 rounded-lg border border-slate-200 bg-white px-2 text-[13px] font-normal text-slate-900 md:min-h-0">
                {STATUS_FILTERS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          </div>

          <p className="text-[13px] font-semibold text-slate-700">{countLine(data.label ?? data.quarter, listed || dirty, counted, projects.length)}</p>
          {data.lock === "locked" && <p className="text-[12px] text-slate-500">This quarter has ended; its list is locked.</p>}
          {data.lock === "reason" && editable && <p className="text-[12px] text-amber-800">This quarter has started: a change needs a reason, and it is listed on the Exceptions page. Choose the next quarter to plan without one.</p>}

          {editable && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setDraft(countAllActive(projects))} className="min-h-11 rounded-lg border border-slate-200 px-3 text-[12px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0 md:py-1.5">Count all active</button>
              <button type="button" disabled={!data.previous_has_list} onClick={() => setDraft(copyFromPrevious(projects, data.previous_counts ?? []))} title={data.previous_has_list ? undefined : "The previous quarter has no list"} className="min-h-11 rounded-lg border border-slate-200 px-3 text-[12px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-0 md:py-1.5">
                Copy from {data.previous_quarter ? quarterLabel(data.previous_quarter) : "last quarter"}
              </button>
            </div>
          )}

          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {shown.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-slate-500">No projects match.</li>}
            {shown.map((p) => {
              const on = effective(p, listed, draft);
              return (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                  <button
                    type="button" role="switch" aria-checked={on} aria-label={`${p.name} counts in ${data.label ?? data.quarter}`}
                    disabled={!editable} onClick={() => setDraft((d) => ({ ...d, [p.id]: !on }))}
                    className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:cursor-not-allowed disabled:opacity-60", on ? "bg-[#007BFF]" : "bg-slate-300")}
                  >
                    <span className={cn("absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform", on && "translate-x-5")} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold text-slate-900">{p.name}</div>
                    <div className="truncate text-[12px] text-slate-500">{[p.display_id, p.customer].filter(Boolean).join(" · ")}</div>
                  </div>
                  {isNew(p, listed) && <span className="shrink-0 rounded-full bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700">New · not in the list</span>}
                  <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold capitalize text-slate-600">{p.status.replace("_", " ")}</span>
                </li>
              );
            })}
          </ul>

          {editable && (
            <div className="flex flex-col gap-2">
              {needsReason && (
                <label className="flex flex-col gap-1 text-[12px] font-semibold text-slate-600">
                  Reason for changing a quarter that has started
                  <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="rounded-lg border border-slate-200 bg-white p-2 text-[13px] font-normal text-slate-900" />
                </label>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button" onClick={save} disabled={saving || changes.length === 0 || (needsReason && !reasonOk(reason))}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#007BFF] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#0063D6] focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-0 md:py-2"
                >
                  {saving && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}Save the list{dirty ? ` (${changes.length} change${changes.length === 1 ? "" : "s"})` : ""}
                </button>
                {dirty && <button type="button" onClick={() => { setDraft({}); setMsg(null); }} className="min-h-11 text-[13px] font-semibold text-slate-600 underline md:min-h-0">Discard</button>}
                {!listed && dirty && <span className="text-[12px] text-slate-500">Saving creates this quarter&apos;s list from every switch shown.</span>}
              </div>
            </div>
          )}
          {msg && (
            <p role={msg.kind === "err" ? "alert" : "status"} className={cn("flex items-center gap-2 text-[13px]", msg.kind === "err" ? "text-red-700" : "text-emerald-700")}>
              {msg.kind === "ok" ? <CheckCircle2 size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}{msg.text}
            </p>
          )}
          {!canEdit && <p className="text-[12px] text-slate-500">Admins set this list in <Link href="/settings?section=projects" className="font-semibold text-[#0063D6] hover:underline">Settings</Link>.</p>}
        </div>
      )}
    </section>
  );
}
