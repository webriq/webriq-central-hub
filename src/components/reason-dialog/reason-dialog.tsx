"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

// Task 533 — the shared "pick a reason, add a note" dialog (designed to 514's component spec; 514 adds its date variant on top).
// Generic on purpose: title, subject line, reason options with help text, a per-reason note rule, optional warning and footer
// slots, and `onConfirm` returning an error message (null = saved, the dialog closes). Nothing is saved or shown optimistically
// until the user confirms; Cancel / Escape / ✕ / backdrop close it without calling `onConfirm`.
//   * role="dialog" aria-modal, labelled by the title, described by the warning + footer lines
//   * reasons are a fieldset/legend radio group; focus goes to the first radio (or the pre-selected one) and returns on close
//   * under 560px the panel is a full-width sheet pinned to the bottom, buttons stacked, 44px targets
//   * confirm is disabled until a reason is chosen and a required note has enough characters; a spinner shows while saving
//   * the dialog itself is light/dark through `isDark` (no `dark:` variants), like the v2 pages

export type ReasonOption<K extends string = string> = {
  value: K;
  label: string;
  /** What choosing it means, in words (never by colour or icon alone). */
  description: string;
  /** Note rule: required notes need `noteMin` trimmed characters. */
  noteRequired: boolean;
  /** Heading shown above the first option of a run of options with the same group (e.g. "Can be excused"). */
  group?: string;
};

export type ReasonDialogProps<K extends string = string> = {
  open: boolean;
  title: string;
  /** e.g. "TKT-398 · Hosting migration for Bayview Law" */
  subject?: ReactNode;
  options: ReasonOption<K>[];
  /** Pre-selected reason (only when changing an existing one; otherwise none is pre-selected). */
  initialReason?: K | null;
  initialNote?: string;
  noteLabel: (reason: K | null) => string;
  notePlaceholder?: string;
  noteMin: number;
  /** Non-dismissable line above the reasons (icon + text, not colour only). */
  warning?: ReactNode;
  /** Rendered under the note (a generic slot for an extra field, e.g. a linked task). */
  extraField?: (reason: K | null) => ReactNode;
  /** Note-only mode (no reason list): the reason is this fixed value and only the note is asked (e.g. a baseline correction). */
  noteOnlyReason?: K;
  /** Line above the buttons (e.g. "The pause starts now. It can't be backdated."); a function sees the chosen reason. */
  footerNote?: ReactNode | ((reason: K | null) => ReactNode);
  /** A function sees the chosen reason (e.g. "Submit for approval" vs "Record change"). */
  confirmLabel: string | ((reason: K | null) => string);

  isDark?: boolean;
  /** Returns an error message to show inline (keeping the input), or null once saved. */
  onConfirm: (value: { reason: K; note: string }) => Promise<string | null>;
  onClose: () => void;
};

export function ReasonDialog<K extends string = string>(props: ReasonDialogProps<K>) {
  // Remount per opening so the form state starts fresh without an effect that resets it.
  if (!props.open) return null;
  return <ReasonDialogBody {...props} />;
}

function ReasonDialogBody<K extends string>({
  title, subject, options, initialReason = null, initialNote = "", noteLabel, notePlaceholder, noteMin, warning, footerNote,
  extraField, noteOnlyReason, confirmLabel, isDark = false, onConfirm, onClose,
}: ReasonDialogProps<K>) {
  const [reason, setReason] = useState<K | null>(initialReason);
  const [note, setNote] = useState(initialNote);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  const uid = useId();
  const titleId = `${uid}-title`;
  const descId = `${uid}-desc`;
  const footId = `${uid}-foot`;
  const noteId = `${uid}-note`;
  const errId = `${uid}-err`;

  // Focus into the dialog on open (the checked radio, else the first), back to the opener on close; Escape closes unless saving.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const radios = panelRef.current?.querySelectorAll<HTMLInputElement>("input[type=radio]");
    (panelRef.current?.querySelector<HTMLInputElement>("input[type=radio]:checked") ?? radios?.[0] ?? panelRef.current?.querySelector<HTMLElement>("textarea"))?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingRef.current) onCloseRef.current();
      if (e.key === "Tab" && panelRef.current) {
        const f = panelRef.current.querySelectorAll<HTMLElement>("input:not([disabled]), textarea:not([disabled]), button:not([disabled])");
        if (f.length === 0) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, []);

  const chosen = options.find((o) => o.value === reason) ?? null;
  const footerNode = typeof footerNote === "function" ? footerNote(reason) : footerNote;
  const confirmText = typeof confirmLabel === "function" ? confirmLabel(reason) : confirmLabel;
  const noteLen = note.trim().length;
  const noteRequired = noteOnlyReason ? true : !!chosen?.noteRequired;
  const valid = noteOnlyReason ? noteLen >= noteMin : !!chosen && (!chosen.noteRequired || noteLen >= noteMin);

  async function submit() {
    const picked = noteOnlyReason ?? chosen?.value;
    if (!valid || picked === undefined || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    let err: string | null = null;
    try {
      err = await onConfirm({ reason: picked, note: note.trim() });
    } catch (e) {
      err = e instanceof Error ? e.message : "Something went wrong. Try again.";
    }
    savingRef.current = false;
    setSaving(false);
    if (err) setError(err);
    else onCloseRef.current();
  }

  const panel = isDark ? "bg-[#10172B] border-white/10 text-slate-100" : "bg-white border-[#E2E7F2] text-[#3A4565]";
  const heading = isDark ? "text-white" : "text-[#0B1533]";
  const muted = isDark ? "text-slate-400" : "text-[#5F6A88]";
  const rule = isDark ? "border-white/10" : "border-[#EDF0F7]";
  const optionIdle = isDark ? "border-white/10 hover:bg-white/5" : "border-[#E2E7F2] hover:bg-[#F7F9FD]";
  const optionOn = isDark ? "border-[#4DA3FF] bg-[#4DA3FF]/10" : "border-[#007BFF] bg-[#F0F7FF]";
  const field = isDark
    ? "border-white/15 bg-[#0B1020] text-slate-100 placeholder:text-slate-500 focus:border-[#4DA3FF]"
    : "border-[#E2E7F2] bg-white text-[#0B1533] placeholder:text-[#8A93AD] focus:border-[#007BFF]";
  const cancelBtn = isDark ? "border-white/15 text-slate-200 hover:bg-white/5" : "border-[#E2E7F2] text-[#3A4565] hover:bg-[#F4F6FB]";
  const warnBox = isDark ? "bg-[#3A2A06] text-[#F5C451]" : "bg-[#FFF3D6] text-[#8A5A00]";
  const errText = isDark ? "text-[#FF8A7A]" : "text-[#C0392B]";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-[#0B1533]/40 min-[560px]:items-center min-[560px]:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !savingRef.current) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={footerNode ? `${descId} ${footId}` : descId}
        className={cn(
          "flex max-h-[92vh] w-full flex-col border shadow-[0_8px_24px_rgba(7,17,51,0.18)] max-[559px]:rounded-t-[14px] min-[560px]:max-w-[520px] min-[560px]:rounded-[14px]",
          panel
        )}
      >
        <div className={cn("flex items-start justify-between gap-3 border-b px-5 py-3.5", rule)}>
          <div className="min-w-0">
            <h2 id={titleId} className={cn("font-heading text-[15px] font-semibold", heading)}>{title}</h2>
            {subject && <div className={cn("mt-0.5 truncate text-[12px]", muted)}>{subject}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className={cn(
              "flex size-11 shrink-0 items-center justify-center rounded-full -mr-2 -mt-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-50 min-[560px]:size-8 min-[560px]:mt-0",
              isDark ? "text-slate-400 hover:bg-white/10 hover:text-white" : "text-[#5F6A88] hover:bg-[#EDF0F7] hover:text-[#0B1533]"
            )}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <div id={descId} className="space-y-3">
            {warning && (
              <div className={cn("flex items-start gap-2 rounded-[10px] px-3 py-2 text-[12px]", warnBox)}>
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div>{warning}</div>
              </div>
            )}
          </div>

          {!noteOnlyReason && (
          <fieldset className="mt-3 min-w-0 border-0 p-0">
            <legend className={cn("mb-2 text-[11px] font-bold uppercase tracking-[0.08em]", muted)}>Reason</legend>
            <div className="space-y-2">
              {options.map((o, i) => {
                const on = o.value === reason;
                const heading = o.group && o.group !== options[i - 1]?.group ? o.group : null;
                return (
                  <div key={o.value}>
                  {heading && <div className={cn("mb-1 mt-1 text-[11px] font-semibold", muted)}>{heading}</div>}
                  <label
                    className={cn(
                      "flex min-h-11 cursor-pointer items-start gap-2.5 rounded-[10px] border px-3 py-2.5 transition-colors focus-within:outline-2 focus-within:outline-[#007BFF]",
                      on ? optionOn : optionIdle
                    )}
                  >
                    <input
                      type="radio"
                      name={`${uid}-reason`}
                      value={o.value}
                      checked={on}
                      disabled={saving}
                      onChange={() => {
                        setReason(o.value);
                        setError(null);
                      }}
                      className="mt-0.5 size-4 shrink-0 accent-[#007BFF]"
                    />
                    <span className="min-w-0">
                      <span className={cn("block text-[13px] font-semibold", heading)}>{o.label}</span>
                      <span className={cn("block text-[12px]", muted)}>{o.description}</span>
                    </span>
                  </label>
                  </div>
                );
              })}
            </div>
          </fieldset>
          )}

          <div className="mt-4">
            <label htmlFor={noteId} className={cn("mb-1 block text-[12px] font-semibold", heading)}>
              {noteLabel(reason)}
            </label>
            <textarea
              id={noteId}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setError(null);
              }}
              disabled={saving}
              rows={3}
              placeholder={notePlaceholder}
              aria-invalid={!!error}
              aria-describedby={error ? errId : undefined}
              className={cn("w-full resize-y rounded-[10px] border px-3 py-2 text-[13px] outline-none disabled:opacity-60", field)}
            />
            {noteRequired && noteLen < noteMin && (
              <div className={cn("mt-1 text-[11px]", muted)}>
                {noteLen === 0 ? `At least ${noteMin} characters.` : `${noteMin - noteLen} more character${noteMin - noteLen === 1 ? "" : "s"} needed.`}
              </div>
            )}
            {extraField?.(reason)}
            {error && (
              <div id={errId} role="alert" className={cn("mt-1.5 text-[12px] font-medium", errText)}>
                {error}
              </div>
            )}
          </div>

          {footerNode && <div id={footId} className={cn("mt-4 text-[12px]", muted)}>{footerNode}</div>}
        </div>

        <div className={cn("flex gap-2 border-t px-5 py-3 max-[559px]:flex-col-reverse min-[560px]:items-center min-[560px]:justify-end", rule)}>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className={cn("inline-flex min-h-11 items-center justify-center rounded-[10px] border px-4 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-50", cancelBtn)}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!valid || saving}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-[#007BFF] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#0063D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007BFF] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
