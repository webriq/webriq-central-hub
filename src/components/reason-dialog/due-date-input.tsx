"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  committedOrBaseline,
  dateMove,
  isCommittableDate,
  needsReason,
} from "@/lib/scorecard/date-change-gate";
import {
  correctBaseline,
  loadDeadlineFacts,
  type DateChangeValue,
  type DeadlineFacts,
  type DueDateEntity,
  type DueDateSaveResult,
} from "@/lib/scorecard/date-change-client";
import { ReasonDialog } from "./reason-dialog";
import { DateChangeDialog, fmtDate as fmt } from "./date-change-dialog";

// Task 514 (D5, R12/R13) — the one due-date field. It keeps the typed value as a draft and commits it on blur, Enter, or 700ms
// idle on a complete valid date (year 2000+), once per distinct value, so typing the year digit by digit never saves or prompts.
// A later or cleared date on a row that has a baseline opens the reason dialog first; an earlier date, a first date or a row without
// a baseline saves straight away. Cancel reverts to the saved value. A server error shows inline and the field reverts, and a
// server 422 `date_change_required` (a path the client gate missed) opens the same dialog.
// `onSave` does the PATCH (see patchDueDate) and updates the caller's state when it returns null.

const IDLE_MS = 700;

type Ask = { next: string | null; facts: DeadlineFacts | null; committed: string | null };

export function DueDateInput({
  entity,
  entityId,
  label,
  value,
  onSave,
  disabled = false,
  className,
  wrapperClassName,
  ariaLabel = "Due date",
  showCorrection = false,
  isDark = false,
}: {
  entity: DueDateEntity;
  entityId: string;
  /** Subject line of the dialog, e.g. "TSK-1150 · Booking widget". */
  label: string;
  /** The saved due date (YYYY-MM-DD) or empty. */
  value: string | null | undefined;
  onSave: (next: string | null, dateChange: DateChangeValue | null) => Promise<DueDateSaveResult>;
  disabled?: boolean;
  className?: string;
  wrapperClassName?: string;
  ariaLabel?: string;
  /** Shows "Correct original date" (admin / PM, only while a baseline exists and differs from the current date). */
  showCorrection?: boolean;
  isDark?: boolean;
}) {
  const saved = value && value.trim() ? value.trim().slice(0, 10) : "";
  const [draft, setDraft] = useState(saved);
  const [prevSaved, setPrevSaved] = useState(saved);
  if (saved !== prevSaved) {
    setPrevSaved(saved);
    setDraft(saved);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [facts, setFacts] = useState<DeadlineFacts | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handled = useRef<string>(saved); // the last distinct value the gate acted on
  const busyRef = useRef(false);

  useEffect(() => {
    handled.current = saved;
  }, [saved]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  // "Correct original date": needs the baseline up front, so load it on mount (detail pages only).
  useEffect(() => {
    if (!showCorrection) return;
    let live = true;
    void loadDeadlineFacts(entity, entityId).then((f) => {
      if (live) setFacts(f);
    });
    return () => {
      live = false;
    };
  }, [showCorrection, entity, entityId]);

  function revert() {
    setDraft(saved);
    handled.current = saved;
  }

  async function runSave(next: string | null, dc: DateChangeValue | null): Promise<DueDateSaveResult> {
    busyRef.current = true;
    setBusy(true);
    try {
      return await onSave(next, dc);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function commit(raw: string, badInput: boolean) {
    if (timer.current) clearTimeout(timer.current);
    if (busyRef.current || disabled) return;
    if (badInput || (raw !== "" && !isCommittableDate(raw))) {
      // An incomplete or out-of-range date (the browser reports "" for it): never treated as a clear.
      revert();
      return;
    }
    if (raw === handled.current) return;
    handled.current = raw;
    const next = raw || null;
    const move = dateMove(saved, next);
    if (move === "same") return;
    setError(null);
    if (move === "later" || move === "cleared") {
      setBusy(true);
      busyRef.current = true;
      const f = await loadDeadlineFacts(entity, entityId);
      busyRef.current = false;
      setBusy(false);
      if (f && needsReason(move, f.baseline)) {
        setAsk({ next, facts: f, committed: committedOrBaseline(f.committed, f.baseline) });
        return;
      }
    }
    const r = await runSave(next, null);
    if (r === null) return;
    if ("reasonRequired" in r) {
      setAsk({ next, facts: null, committed: r.committedDate });
      return;
    }
    setError(r.error);
    revert();
  }

  function onChange(v: string) {
    setDraft(v);
    setError(null);
    if (timer.current) clearTimeout(timer.current);
    if (isCommittableDate(v)) timer.current = setTimeout(() => void commit(v, false), IDLE_MS);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      void commit(e.currentTarget.value, e.currentTarget.validity.badInput);
    }
  }

  const ownsProject = !!ask?.facts?.viewerOwnsProject;
  const showLink = showCorrection && facts?.canCorrectBaseline && facts.baseline && saved && facts.baseline !== saved;

  return (
    <div className={cn("min-w-0", wrapperClassName)}>
      <div className="relative">
        <input
          type="date"
          value={draft}
          aria-label={ariaLabel}
          aria-invalid={!!error}
          aria-describedby={error ? `${entityId}-due-err` : undefined}
          disabled={disabled || busy}
          onChange={(e) => onChange(e.target.value)}
          onBlur={(e) => void commit(e.currentTarget.value, e.currentTarget.validity.badInput)}
          onKeyDown={onKeyDown}
          className={className}
        />
        {busy && <Loader2 size={12} className="pointer-events-none absolute right-8 top-1/2 -translate-y-1/2 animate-spin text-[#5F6A88]" aria-hidden="true" />}
      </div>
      {error && (
        <div id={`${entityId}-due-err`} role="alert" className="mt-1 text-[11px] text-[#C0392B]">
          {error}
        </div>
      )}
      {showLink && (
        <button
          type="button"
          onClick={() => setCorrecting(true)}
          className="mt-1 inline-flex min-h-11 items-center text-[11px] font-semibold text-[#0063D6] underline underline-offset-2 transition-colors hover:text-[#004FAB] focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0"
        >
          Correct original date
        </button>
      )}

      <DateChangeDialog
        open={ask !== null}
        isDark={isDark}
        label={label}
        from={saved || null}
        to={ask?.next ?? null}
        committed={ask?.committed ?? null}
        ownsProject={ownsProject}
        onConfirm={async (dc) => {
          if (!ask) return null;
          const r = await runSave(ask.next, dc);
          if (r === null) {
            setAsk(null);
            return null;
          }
          if ("reasonRequired" in r) return "A reason is required for this change.";
          return r.error;
        }}
        onClose={() => {
          if (ask) revert();
          setAsk(null);
        }}
      />

      <ReasonDialog<"baseline_correction">
        open={correcting}
        isDark={isDark}
        title="Correct the original date"
        subject={
          facts?.baseline && saved ? (
            <>
              <span className="block truncate">{label}</span>
              <span className="block font-mono text-[12px]">
                Original date {fmt(facts.baseline)} → {fmt(saved)}
              </span>
            </>
          ) : (
            label
          )
        }
        options={[]}
        noteOnlyReason="baseline_correction"
        noteLabel={() => "Why is the original date wrong? (required)"}
        notePlaceholder="e.g. The date was typed wrong when the task was created"
        noteMin={10}
        warning="This changes the date on-time is judged against. Use it only for a date entered by mistake."
        confirmLabel="Correct original date"
        onConfirm={async ({ note }) => {
          if (!saved) return "Set a due date first.";
          const err = await correctBaseline(entity, entityId, saved, note);
          if (err) return err;
          toast.success("Original date corrected");
          void loadDeadlineFacts(entity, entityId).then(setFacts);
          return null;
        }}
        onClose={() => setCorrecting(false)}
      />
    </div>
  );
}
