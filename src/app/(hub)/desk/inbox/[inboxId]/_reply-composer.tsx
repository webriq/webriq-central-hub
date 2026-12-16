"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Clock, Loader2, RotateCcw, Sparkles, Undo2, X } from "lucide-react";
import { RichTextEditor } from "./_rich-text-editor";
import { SchedulePopover } from "./_schedule-popover";

export type ReplyRecipients = { to: string[]; cc: string[]; bcc: string[] };

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

// One To/Cc/Bcc row: committed addresses as removable chips plus a free-text input. Enter,
// comma, semicolon, Tab or blur commits; a pasted list ("a@x.com, b@y.com") splits into chips;
// Backspace on an empty input removes the last chip. Invalid text stays in the input with an
// inline error so nothing is silently dropped.
function RecipientRow({
  label,
  emails,
  onChange,
  disabled,
  autoFocus,
  trailing,
}: {
  label: string;
  emails: string[];
  onChange: (next: string[]) => void;
  disabled: boolean;
  autoFocus?: boolean;
  // Task 518 — rendered after the input inside the chip row, so below md the Cc/Bcc toggles share the input's line.
  trailing?: React.ReactNode;
}) {
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);

  function commit(text: string): boolean {
    const parts = text
      .split(/[,;\s]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return true;
    const bad = parts.find((p) => !EMAIL_RE.test(p));
    if (bad) {
      setInvalid(bad);
      return false;
    }
    const existing = new Set(emails.map((e) => e.toLowerCase()));
    const added = parts.filter((p) => {
      const key = p.toLowerCase();
      if (existing.has(key)) return false;
      existing.add(key);
      return true;
    });
    if (added.length > 0) onChange([...emails, ...added]);
    setDraft("");
    setInvalid(null);
    return true;
  }

  return (
    <div className="flex items-start gap-2 text-[12px]">
      <span className="w-9 shrink-0 pt-1 font-medium text-[#5F6A88]">{label}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1 max-md:gap-x-2 max-md:gap-y-3">
          {emails.map((email) => (
            <span
              key={email}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#D6E4FB] bg-[#EEF4FF] py-0.5 pl-2 pr-1 text-[11px] text-[#0B1533]"
            >
              <span className="truncate">{email}</span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(emails.filter((e) => e !== email))}
                aria-label={`Remove ${email}`}
                className="relative rounded-full p-0.5 text-[#5F6A88] transition-colors hover:bg-[#D6E4FB] hover:text-[#0B1533] disabled:opacity-40 max-md:after:absolute max-md:after:-inset-x-1.5 max-md:after:-inset-y-3.5 max-md:after:content-['']"
              >
                <X size={11} />
              </button>
            </span>
          ))}
          <input
            type="text"
            value={draft}
            disabled={disabled}
            autoFocus={autoFocus}
            aria-label={`${label} recipients`}
            placeholder={emails.length === 0 ? "Add email address" : ""}
            onChange={(e) => {
              setDraft(e.target.value);
              if (invalid) setInvalid(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "," || e.key === ";" || (e.key === "Tab" && draft.trim())) {
                e.preventDefault();
                commit(draft);
              } else if (e.key === "Backspace" && draft === "" && emails.length > 0) {
                onChange(emails.slice(0, -1));
              }
            }}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (/[,;\s]/.test(text.trim())) {
                e.preventDefault();
                commit(draft + text);
              }
            }}
            onBlur={() => commit(draft)}
            className="min-w-32 max-md:min-w-16 flex-1 bg-transparent py-0.5 text-[12px] text-[#3A4565] outline-none placeholder:text-[#9AA3BC] disabled:cursor-not-allowed"
          />
          {trailing}
        </div>
        {invalid && <div className="mt-0.5 text-[11px] text-[#C0392B]">Not a valid email: {invalid}</div>}
      </div>
    </div>
  );
}

// Cc / Bcc reveal toggles (task 518). Rendered twice with the same state and setters: inline in the To
// row's chip line below md (`md:hidden` wrapper), and in the side block from md up (`max-md:hidden`).
function CcBccToggles({ showCc, showBcc, onShowCc, onShowBcc }: { showCc: boolean; showBcc: boolean; onShowCc: () => void; onShowBcc: () => void }) {
  const cls = "text-[#5F6A88] transition-colors hover:text-[#007BFF] max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center";
  return (
    <>
      {!showCc && <button type="button" onClick={onShowCc} className={cls}>Cc</button>}
      {!showBcc && <button type="button" onClick={onShowBcc} className={cls}>Bcc</button>}
    </>
  );
}

// Task 629 — "Suggest reply" (Reply composer only). The AI draft is fetched from POST /suggest-reply and handed to the parent through `onApply`
// (it remounts the editor with the new HTML, like opening a scheduled message). Nothing is ever sent from here; an empty editor is filled at once,
// existing text is only replaced after "Replace", and Undo restores the text from before the last applied draft. Errors stay inline and never touch the editor.
export type SuggestConfig = {
  ticketId: string;
  /** Viewer has desk.suggest_reply; the parent doesn't pass `suggest` at all otherwise. */
  disabledReason?: string | null;
  /** Task 632: our reply is the newest public message; shows a note (only while the button is enabled). */
  answered?: boolean;
  currentHtml: string;
  empty: boolean;
  onApply: (html: string) => void;
};

const suggestBtn = "inline-flex items-center justify-center gap-1.5 px-3 py-1.5 max-md:min-h-11 max-md:min-w-11 rounded-full border border-[#E2E7F2] bg-white text-[#3A4565] text-[12px] font-medium hover:bg-[#F4F6FB] transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40";

const ANSWERED_NOTE = "Our reply is the latest message. Without an instruction, the suggestion will be a short follow-up, not a new answer.";

function SuggestBar({ suggest, saving }: { suggest: SuggestConfig; saving: boolean }) {
  const answeredId = useId();
  const [instruction, setInstruction] = useState("");
  const [showInstruction, setShowInstruction] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null); // a draft waiting for "Replace"
  const [applied, setApplied] = useState<{ html: string; previous: string } | null>(null);
  const live = useRef(suggest);
  useEffect(() => { live.current = suggest; }); // the async handlers read the latest props through the ref
  const blocked = !!suggest.disabledReason;

  function apply(html: string) {
    const previous = live.current.empty ? "" : live.current.currentHtml;
    live.current.onApply(html);
    setApplied({ html, previous });
    setPending(null);
  }

  async function run(regenerate: boolean) {
    if (loading || blocked) return;
    setLoading(true);
    setError(null);
    setPending(null);
    try {
      const res = await fetch(`/api/desk/tickets/${suggest.ticketId}/suggest-reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: instruction.trim(), regenerate }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data.error === "not_migrated" ? "Suggest reply needs migration 254 (not applied yet)."
            : data.error === "llm_excluded" ? "AI drafting is turned off for this customer."
            : data.error === "suggest_reply_off" ? "AI reply is switched off in Settings."
            : data.error === "settings_unavailable" ? "Couldn't read the AI reply settings. Try again in a moment."
            : data.error === "customer_unavailable" ? "Couldn't check this customer's AI setting, so no draft was made."
            : data.error ?? `Couldn't draft a reply (HTTP ${res.status}).`,
        );
        return;
      }
      const html = String(data.draftHtml ?? "");
      if (!html) { setError("The model returned an empty draft."); return; }
      const cur = live.current;
      // empty editor, or the text is still exactly the last suggestion (a regenerate): replace at once; otherwise ask first
      if (cur.empty || (applied && cur.currentHtml === applied.html)) apply(html);
      else setPending(html);
    } catch {
      setError("Couldn't reach the server. Your text is untouched.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-2 rounded-[10px] border border-[#E2E7F2] bg-[#FAFBFE] px-3 py-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => run(false)} disabled={loading || saving || blocked} className={suggestBtn} aria-busy={loading} aria-describedby={!blocked && suggest.answered ? answeredId : undefined}>
          {loading ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
          {loading ? "Drafting…" : "Suggest reply"}
        </button>
        {!blocked && (
          <button type="button" onClick={() => setShowInstruction((v) => !v)} aria-expanded={showInstruction}
            className="inline-flex items-center px-2 py-1 max-md:min-h-11 text-[12px] font-medium text-[#007BFF] hover:underline rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40">
            {showInstruction ? "Hide instruction" : "Add instruction"}
          </button>
        )}
        {applied && !loading && (
          <>
            <button type="button" onClick={() => run(true)} disabled={saving || blocked} className={suggestBtn}>
              <RotateCcw size={13} aria-hidden="true" /> Regenerate
            </button>
            <button type="button" onClick={() => { live.current.onApply(applied.previous); setApplied(null); setPending(null); }} disabled={saving} className={suggestBtn}>
              <Undo2 size={13} aria-hidden="true" /> Undo
            </button>
          </>
        )}
      </div>
      {blocked && <p className="text-[11px] text-[#5F6A88]">{suggest.disabledReason}</p>}
      {!blocked && suggest.answered && <p id={answeredId} className="min-w-0 text-[11px] text-[#5F6A88]">{ANSWERED_NOTE}</p>}
      {showInstruction && !blocked && (
        <input
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          maxLength={300}
          placeholder="Optional: e.g. decline politely, ask for login details"
          aria-label="Instruction for the suggested reply"
          className="w-full px-3 py-2 max-md:min-h-11 rounded-[10px] border border-[#E2E7F2] bg-white text-[13px] text-[#3A4565] outline-none focus:border-[#007BFF] focus:ring-[3px] focus:ring-[#007BFF]/[0.14]"
        />
      )}
      {pending && (
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[#F2D58A] bg-[#FFF8E6] px-3 py-2 text-[12px] text-[#6B5200]" role="alert">
          <span className="min-w-0 flex-1 max-md:basis-full">Replace your text with the suggestion?</span>
          <button type="button" onClick={() => apply(pending)} className={suggestBtn}>Replace</button>
          <button type="button" onClick={() => setPending(null)} className={suggestBtn}>Keep mine</button>
        </div>
      )}
      {error && <p className="text-[11px] text-[#C0392B]" role="alert">{error}</p>}
    </div>
  );
}

// Reply composer (task 320; simplified in task 324) — rich-text composer with From and
// editable To/Cc/Bcc rows. To is pre-filled with the resolved ticket contact; POST /reply
// sends exactly what's in these rows. Direct StackShift tickets reply through the outbox, not
// email, so their recipients are read-only. Dynamically imported with ssr:false from
// _ticket-detail.tsx because RichTextEditor (Tiptap) needs `window`.
export default function ReplyComposer({
  fromAddress,
  recipients,
  onRecipientsChange,
  recipientsEditable,
  editorKey,
  onChange,
  onEmptyChange,
  saving,
  error,
  sendDisabled,
  onSend,
  onCancel,
  placeholder = "Write a reply to send to the customer…",
  hint = "Threads onto the latest message — the customer receives it as a reply.",
  sendLabel = "Send",
  onSchedule,
  scheduleInitialIso,
  scheduleLabel = "Schedule",
  hideSend = false,
  initialHtml,
  suggest,
}: {
  fromAddress: string | null;
  recipients: ReplyRecipients;
  onRecipientsChange: (next: ReplyRecipients) => void;
  recipientsEditable: boolean;
  editorKey: number;
  onChange: (html: string) => void;
  onEmptyChange: (isEmpty: boolean) => void;
  saving: boolean;
  error: string | null;
  sendDisabled: boolean;
  onSend: () => void;
  onCancel: () => void;
  // Task 572 — the Forward composer reuses this one with its own copy.
  placeholder?: string;
  hint?: React.ReactNode;
  sendLabel?: string;
  // Task 628 — Schedule next to Send (Reply and Forward). Resolves to an error message, or null when scheduled. `hideSend` is for editing a
  // scheduled message (the primary action is then the popover's "Update"); `initialHtml` is the stored body.
  onSchedule?: (sendAtIso: string) => Promise<string | null>;
  scheduleInitialIso?: string | null;
  scheduleLabel?: string;
  hideSend?: boolean;
  initialHtml?: string;
  // Task 629 — AI "Suggest reply"; only the Reply composer passes it (Forward does not).
  suggest?: SuggestConfig;
}) {
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [showCc, setShowCc] = useState(recipients.cc.length > 0);
  const [showBcc, setShowBcc] = useState(recipients.bcc.length > 0);

  // Only lock the editor while sending — NOT while empty, otherwise the editor starts disabled
  // (replyEmpty defaults true) and can never become non-empty, since a disabled Tiptap instance
  // can't receive input to fire onUpdate at all. sendDisabled (below) reacts to emptiness and
  // to an empty To list.
  const editorDisabled = saving;

  return (
    <div>
      <div className="rounded-t-[10px] border border-b-0 border-[#E2E7F2] bg-[#FAFBFE] px-3 py-2 space-y-1.5">
        <div className="flex items-center gap-2 text-[12px]">
          <span className="w-9 text-[#5F6A88] font-medium">From</span>
          <span className="text-[#3A4565] truncate">{fromAddress ?? "Not configured"}</span>
        </div>
        {recipientsEditable ? (
          <>
            <div className="flex items-start gap-2 max-md:flex-wrap">
              <div className="min-w-0 flex-1 max-md:basis-full">
                <RecipientRow
                  label="To"
                  emails={recipients.to}
                  onChange={(to) => onRecipientsChange({ ...recipients, to })}
                  disabled={saving}
                  trailing={
                    <span className="flex shrink-0 gap-2 text-[11px] font-medium empty:hidden md:hidden">
                      <CcBccToggles showCc={showCc} showBcc={showBcc} onShowCc={() => setShowCc(true)} onShowBcc={() => setShowBcc(true)} />
                    </span>
                  }
                />
              </div>
              <div className="flex shrink-0 gap-2 pt-1 text-[11px] font-medium max-md:hidden">
                <CcBccToggles showCc={showCc} showBcc={showBcc} onShowCc={() => setShowCc(true)} onShowBcc={() => setShowBcc(true)} />
              </div>
            </div>
            {showCc && (
              <RecipientRow
                label="Cc"
                emails={recipients.cc}
                onChange={(cc) => onRecipientsChange({ ...recipients, cc })}
                disabled={saving}
                autoFocus={recipients.cc.length === 0}
              />
            )}
            {showBcc && (
              <RecipientRow
                label="Bcc"
                emails={recipients.bcc}
                onChange={(bcc) => onRecipientsChange({ ...recipients, bcc })}
                disabled={saving}
                autoFocus={recipients.bcc.length === 0}
              />
            )}
          </>
        ) : (
          <div className="flex items-center gap-2 text-[12px]">
            <span className="w-9 text-[#5F6A88] font-medium">To</span>
            <span className="text-[#3A4565] truncate">
              {recipients.to.join(", ") || "No recipient email on file for this ticket"}
            </span>
          </div>
        )}
      </div>

      <RichTextEditor
        key={editorKey}
        onChange={onChange}
        onEmptyChange={onEmptyChange}
        placeholder={placeholder}
        disabled={editorDisabled}
        initialHtml={initialHtml}
      />
      {suggest && <SuggestBar suggest={suggest} saving={saving} />}

      <div className="flex items-center justify-between mt-2 gap-3 max-md:flex-col max-md:items-stretch">
        {error ? (
          <span className="text-[11px] text-[#C0392B]">{error}</span>
        ) : recipientsEditable && recipients.to.length === 0 ? (
          <span className="text-[11px] text-[#5F6A88]">Add at least one To recipient.</span>
        ) : (
          <span className="text-[11px] text-[#5F6A88]">{hint}</span>
        )}
        <div className="flex items-center gap-2 shrink-0 max-md:justify-end">
          <button
            onClick={onCancel}
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 max-md:min-h-11 max-md:min-w-11 rounded-full border border-[#E2E7F2] bg-white text-[#3A4565] text-[12px] font-medium hover:border-[#A8C6F5] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            Cancel
          </button>
          {onSchedule && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setScheduleOpen((o) => !o)}
                disabled={sendDisabled}
                aria-label={hideSend ? "Update the scheduled time" : "Schedule send"}
                aria-expanded={scheduleOpen}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 max-md:min-h-11 max-md:min-w-11 rounded-full border border-[#E2E7F2] bg-white text-[#3A4565] text-[12px] font-medium hover:border-[#A8C6F5] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Clock size={13} aria-hidden="true" /> {scheduleLabel}
              </button>
              {scheduleOpen && (
                <SchedulePopover
                  initialIso={scheduleInitialIso}
                  confirmLabel={hideSend ? "Update" : "Schedule"}
                  onClose={() => setScheduleOpen(false)}
                  onConfirm={async (iso) => {
                    const err = await onSchedule(iso);
                    if (!err) setScheduleOpen(false);
                    return err;
                  }}
                />
              )}
            </div>
          )}
          {!hideSend && (
            <button
              onClick={onSend}
              disabled={sendDisabled}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 max-md:min-h-11 max-md:min-w-11 rounded-full bg-[#007BFF] text-white text-[12px] font-medium hover:bg-[#0066D6] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {saving ? "Sending…" : sendLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
