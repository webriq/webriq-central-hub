"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  NOTE_PENDING_LINE, OWN_PROJECT_LINE, OWN_TICKET_LINE, autoReasonText, canSaveNote, errorText, itemMode, noteDirty, noteRequired, pillText, pillTone, planClick, setLine, withPending,
  workTypeLabel, type LineResult, type Pending, type PillTone, type SpotItem, type SpotLine,
} from "../_lib/spot-check-page";

// Task 527 — one sampled item: a native <details> row. The summary shows the status pill, ID, work type and project; the body holds the
// checklist lines with Pass / Fail toggles, the note and a link to the item. Every toggle saves on click (PATCH) with an inline spinner and
// reverts with an inline error on failure. The API decides who may mark (can_mark / blocked_reason / locked); this component only obeys it.
// A fail that would finish the item with no note is held here, not sent, until the note is written (one PATCH with line + note).

const PILL: Record<PillTone, string> = {
  pass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  fail: "border-red-200 bg-red-50 text-red-800",
  todo: "border-slate-200 bg-slate-50 text-slate-700",
};

async function send(id: string, body: object): Promise<string | null> {
  const res = await fetch(`/api/performance/spot-checks/items/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (res?.ok) return null;
  const code = res ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null;
  return errorText(code);
}

export function SpotCheckItem({ item, locked, onChange, onBusy, onSaved }: {
  item: SpotItem; locked: boolean; onChange: (id: string, fn: (i: SpotItem) => SpotItem) => void; onBusy: (busy: boolean) => void; onSaved: () => void;
}) {
  const [pending, setPending] = useState<Pending>({});
  const [draft, setDraft] = useState(item.note ?? "");
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const patch = async (id: string, body: object) => {
    onBusy(true);
    try { return await send(id, body); } finally { onBusy(false); }
  };
  const noteBusy = useRef(false);
  const mode = itemMode(item, locked);
  const shown = withPending(item.lines, pending);
  const heldCount = Object.keys(pending).length;
  const needsNote = noteRequired(shown, draft);
  const dirty = noteDirty(item.note, draft, pending);

  async function mark(line: SpotLine, result: LineResult) {
    const plan = planClick(item, pending, line.key, result, draft);
    if (plan.kind === "none") return;
    setError(null);
    if (plan.kind === "hold") { setPending(plan.pending); return; }
    const prev = line.result;
    setPending((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== line.key)));
    onChange(item.id, (i) => setLine(i, line.key, result));
    setSaving(line.key);
    const msg = await patch(item.id, plan.body);
    setSaving(null);
    if (msg) { onChange(item.id, (i) => setLine(i, line.key, prev)); setError(msg); return; }
    if (plan.body.note !== undefined) onChange(item.id, (i) => ({ ...i, note: plan.body.note ?? null }));
    onSaved();
  }

  async function saveNote() {
    if (noteBusy.current || !dirty || !canSaveNote(draft, pending)) return;
    noteBusy.current = true;
    try {
      await saveNoteNow();
    } finally {
      noteBusy.current = false;
    }
  }

  async function saveNoteNow() {
    setError(null);
    const note = draft.trim();
    setSaving("note");
    // Held fails go out with the note, one PATCH each; stop at the first error and keep the rest held.
    for (const [key, result] of Object.entries(pending)) {
      const msg = await patch(item.id, { line: key, result, note });
      if (msg) { setSaving(null); setError(msg); return; }
      setPending((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== key)));
      onChange(item.id, (i) => ({ ...setLine(i, key, result), note }));
    }
    if (heldCount === 0) {
      const msg = await patch(item.id, { note });
      if (msg) { setSaving(null); setError(msg); return; }
      onChange(item.id, (i) => ({ ...i, note: note || null }));
    }
    setSaving(null);
    onSaved();
  }

  const result = item.result;
  const editable = mode === "editable";

  return (
    <details className="group border-b border-slate-100 last:border-b-0">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[13px] hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} className="shrink-0 text-slate-400 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium", PILL[pillTone(result, locked)])}>{pillText(result, locked)}</span>
        <span className="font-mono text-[12px] text-slate-700">{item.display_id ?? item.entity_id.slice(0, 8)}</span>
        <span className="min-w-0 text-slate-900">{workTypeLabel(item.work_type)}</span>
        {item.project && <span className="min-w-0 text-slate-500">{item.project}</span>}
      </summary>

      <div className="space-y-4 px-4 pb-4 pl-4 md:pl-10">
        {item.title && <p className="text-[13px] font-medium text-slate-900">{item.title}</p>}
        {mode === "own_project" && <p className="text-[12px] text-slate-600">{OWN_PROJECT_LINE}</p>}
        {mode === "own_ticket" && <p className="text-[12px] text-slate-600">{OWN_TICKET_LINE}</p>}

        <ul className="space-y-3">
          {shown.map((line) => {
            const held = line.key in pending;
            const label = `${line.label}${line.required ? "" : " (optional)"}`;
            return (
              <li key={line.key} className="space-y-1.5">
                <div className="flex items-center gap-2 text-[13px] text-slate-900">
                  <span id={`${item.id}-${line.key}`} className="min-w-0">{label}</span>
                  {saving === line.key && <Loader2 size={14} className="shrink-0 animate-spin text-slate-500" aria-label="Saving" />}
                </div>
                {line.auto && (
                  <p className="flex items-start gap-1.5 text-[12px] text-amber-800">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                    {autoReasonText(line.auto_reason)}
                  </p>
                )}
                {line.auto || mode === "readonly" ? (
                  <p className="text-[12px] font-medium text-slate-700">{line.result === "pass" ? "Pass" : line.result === "fail" ? "Fail" : "Not marked"}</p>
                ) : (
                  <div role="group" aria-labelledby={`${item.id}-${line.key}`} className="flex gap-2">
                    {(["pass", "fail"] as const).map((r) => {
                      const on = line.result === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          aria-pressed={on}
                          disabled={mode === "own_project" || mode === "own_ticket" || saving === line.key}
                          onClick={() => void mark(line, r)}
                          className={cn(
                            "min-h-11 min-w-11 flex-1 rounded-lg border px-4 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007BFF] disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none md:min-h-9",
                            !on && "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
                            on && r === "pass" && "border-emerald-700 bg-emerald-700 text-white",
                            on && r === "fail" && !held && "border-red-700 bg-red-700 text-white",
                            on && r === "fail" && held && "border-2 border-dashed border-red-700 bg-white text-red-800",
                          )}
                        >
                          {r === "pass" ? "Pass" : "Fail"}
                        </button>
                      );
                    })}
                  </div>
                )}
                {held && <p className="text-[12px] font-medium text-red-800">{NOTE_PENDING_LINE}</p>}
              </li>
            );
          })}
        </ul>

        {editable || item.note ? (
          <div className="space-y-1.5">
            <label htmlFor={`${item.id}-note`} className="block text-[12px] font-medium text-slate-700">
              {needsNote || shown.some((l) => l.result === "fail") ? "What was missing?" : "Note (optional)"}
            </label>
            {editable ? (
              <>
                <textarea
                  id={`${item.id}-note`}
                  rows={2}
                  value={draft}
                  maxLength={2000}
                  aria-invalid={needsNote}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={(e) => { if (!(e.relatedTarget instanceof HTMLElement && e.relatedTarget.dataset.noteSave)) void saveNote(); }}
                  className={cn("w-full rounded-lg border bg-white px-3 py-2 text-[13px] text-slate-900 focus-visible:outline-2 focus-visible:outline-[#007BFF]", needsNote ? "border-red-400" : "border-slate-300")}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    data-note-save="true"
                    onClick={() => void saveNote()}
                    disabled={!dirty || !canSaveNote(draft, pending) || saving === "note"}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-[13px] font-medium text-white transition-colors hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007BFF] disabled:opacity-50 md:min-h-9"
                  >
                    {saving === "note" && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
                    Save
                  </button>
                  {needsNote && <span className="text-[12px] text-red-800">A note is required when a line fails.</span>}
                </div>
              </>
            ) : (
              <p className="whitespace-pre-wrap text-[13px] text-slate-700">{item.note}</p>
            )}
          </div>
        ) : null}

        {error && <p role="alert" className="text-[12px] text-red-700">{error}</p>}

        {item.href && (
          <Link href={item.href} className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-[#0063D6] hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">
            Open {item.display_id ?? "item"} <ExternalLink size={13} aria-hidden="true" />
          </Link>
        )}
      </div>
    </details>
  );
}
