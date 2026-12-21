"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { DigestRecipientsPicker, type DigestProps } from "./_desk-triage-digest";
import { AlertRecipientsPicker, type AlertProps } from "./_desk-triage-alerts";
import { TRIAGE_MODES, thresholdDecision, type TriageMode } from "@/lib/desk/triage";

// Task 596 — Settings › Desk triage (admins only): the AI triage switch for new Desk email threads and the non-ticket confidence threshold.
const MODE_TEXT: Record<TriageMode, { label: string; help: string }> = {
  off: { label: "Off", help: "No AI. New email and StackShift tickets come in exactly as before." },
  dry_run: { label: "Dry run", help: "The AI answers and the answer is stored, but nothing changes: priority stays Normal, nothing is tagged, no alerts. Run in dry run for 1 week, then compare with the report before switching to live." },
  live: { label: "Live", help: "The AI tags confident non-tickets (no “ticket created” email to the sender). The two switches below decide whether it also sets the priority and alerts the people picked under Mood alerts about an upset client." },
};

// Task 630: the two parts of Live that can be switched off on their own. They apply only in Live and only to new tickets.
type SwitchKey = "ai_priority" | "mood_alerts";
const SWITCH_TEXT: Record<SwitchKey, { label: string; on: string; off: string }> = {
  ai_priority: {
    label: "AI sets the priority",
    on: "A new ticket gets the AI's severity as its priority.",
    off: "The AI's answer is still stored and shown, but the priority is left alone: Normal for email, the help desk's own priority for StackShift tickets.",
  },
  mood_alerts: {
    label: "Alert about upset clients",
    on: "The people picked under Mood alerts (by default the customer's PMs) get an in-app, push and email alert when a client is irate, or frustrated on a High or Critical ticket.",
    off: "No alert is sent. The client's mood is still stored and shown.",
  },
};
const SWITCHES_MISSING = "The two switches need migration 255, which is not applied yet. Until then both count as on.";

export function DeskTriage({ initial, migrated, switchesReady, digest, alerts, missingText }: { initial: { mode: TriageMode; threshold: number; aiPriority: boolean; moodAlerts: boolean }; migrated: boolean; switchesReady: boolean; digest: DigestProps; alerts: AlertProps; missingText: string }) {
  const [mode, setMode] = useState<TriageMode>(initial.mode);
  const [threshold, setThreshold] = useState(String(initial.threshold));
  // savedRef = the last value the server confirmed (the prop `initial` never changes after load, so it can't be the comparison or the undo target).
  const savedRef = useRef(initial.threshold); // refs mirror the box text and the saved value so a deferred save never reads stale state
  const textRef = useRef(String(initial.threshold));
  const thresholdWaiting = useRef(false); // the box was committed (blur / Enter) while another save ran: save it when that one finishes
  const inFlight = useRef(false); // one change = one request (Enter, then the blur that follows, must not send twice)
  const [aiPriority, setAiPriority] = useState(initial.aiPriority);
  const [moodAlerts, setMoodAlerts] = useState(initial.moodAlerts);
  const [saving, setSaving] = useState<"mode" | "threshold" | SwitchKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Before migration 235 nothing can be saved: every control is disabled (the API answers 409 not_migrated anyway).
  const locked = !migrated || saving !== null;
  // Before migration 255 only the two switches are disabled (mode and threshold still save).
  // Task 630 N1: while a save runs the switches stay enabled and focusable (a keyboard user keeps focus), changes are ignored and aria-busy says why.
  const switchDisabled = !migrated || !switchesReady;
  const busy = saving !== null;
  const uid = useId();
  const router = useRouter();

  async function save(patch: { mode?: TriageMode; nonticket_threshold?: number; ai_priority?: boolean; mood_alerts?: boolean }, which: "mode" | "threshold" | SwitchKey, undo: () => void, onSaved?: () => void) {
    if (!migrated || inFlight.current) return;
    inFlight.current = true;
    setSaving(which);
    setError(null);
    try {
      const res = await fetch("/api/v2/settings/desk-triage", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        undo();
        setError(data.error === "not_migrated" ? (which === "ai_priority" || which === "mood_alerts" ? SWITCHES_MISSING : missingText) : data.error ?? `HTTP ${res.status}`);
      } else {
        onSaved?.();
        toast.success("Desk triage saved");
        // Browser Back must not show the old values from the cached page. refresh() re-renders the server page only (not this API route) and keeps this
        // component's state, focus and anything being typed: the useState initial values are read once, so nothing here is reset.
        router.refresh();
      }
    } catch {
      undo();
      setError("Network error. Try again.");
    }
    inFlight.current = false;
    setSaving(null);
    if (thresholdWaiting.current) {
      thresholdWaiting.current = false;
      saveThreshold();
    }
  }

  function changeMode(next: TriageMode) {
    const prev = mode;
    setMode(next);
    void save({ mode: next }, "mode", () => setMode(prev));
  }

  function changeSwitch(key: SwitchKey, next: boolean) {
    if (busy || switchDisabled) return;
    const [prev, set] = key === "ai_priority" ? [aiPriority, setAiPriority] : [moodAlerts, setMoodAlerts];
    set(next);
    void save({ [key]: next }, key, () => set(prev));
  }

  function saveThreshold() {
    if (inFlight.current) {
      thresholdWaiting.current = true;
      return;
    }
    const d = thresholdDecision(textRef.current, savedRef.current);
    if (d.action === "invalid") {
      setError("Use a whole number from 50 to 100.");
      return;
    }
    if (d.action === "none") return;
    const undo = () => { textRef.current = String(d.undoTo); setThreshold(String(d.undoTo)); };
    void save({ nonticket_threshold: d.value }, "threshold", undo, () => { savedRef.current = d.value; });
  }

  return (
    <section aria-labelledby="desk-triage" className="@container min-w-0 rounded-xl border border-[#E2E7F2] bg-white p-5">
      <h2 id="desk-triage" className="text-[15px] font-semibold text-[#0B1533]">Desk triage</h2>
      <p className="mt-1 text-[13px] text-[#5F6A88]">
        AI reads each new email thread and each new StackShift help desk ticket: ticket or not, severity, and client mood, each with a quote. If the AI fails or is unsure, it stays a normal ticket.
      </p>
      {!migrated && (
        <p role="alert" className="mt-3 rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">{missingText}</p>
      )}
      {/* Before 235 the controls show the default (Off, 80%) and are disabled, like the 594 / 597 sections. */}
      <div className="mt-4 space-y-4">
          <fieldset disabled={locked} aria-disabled={locked}>
            <legend className="text-[12px] font-semibold text-[#3A4565]">Mode</legend>
            <div className="mt-2 grid gap-2 @2xl:grid-cols-3">
              {TRIAGE_MODES.map((m) => (
                <label
                  key={m}
                  className={cn(
                    "rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-[#007BFF]/40",
                    locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-[#F4F6FB]",
                    mode === m ? "border-[#007BFF] bg-[#F0F6FF]" : "border-[#E2E7F2]",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <input type="radio" name="triage-mode" value={m} checked={mode === m} disabled={locked} onChange={() => changeMode(m)} className="accent-[#007BFF]" />
                    <span className="text-[13px] font-semibold text-[#0B1533]">{MODE_TEXT[m].label}</span>
                  </span>
                  <span className="mt-1 block text-[12px] text-[#5F6A88]">{MODE_TEXT[m].help}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="triage-threshold" className="text-[12px] font-semibold text-[#3A4565]">Non-ticket confidence (live mode)</label>
            <p className="text-[12px] text-[#5F6A88]">The AI must be at least this sure (50–100%) before it tags an email as not a ticket.</p>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="triage-threshold"
                type="number"
                min={50}
                max={100}
                step={1}
                value={threshold}
                onChange={(e) => { textRef.current = e.target.value; setThreshold(e.target.value); }}
                onBlur={saveThreshold}
                onKeyDown={(e) => { if (e.key === "Enter") saveThreshold(); }}
                disabled={!migrated}
                aria-busy={busy}
                readOnly={busy}
                className="h-8 w-20 rounded-[8px] border border-[#E2E7F2] px-2 text-[13px] text-[#0B1533] outline-none focus:border-[#007BFF] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-60"
              />
              <span className="text-[13px] text-[#5F6A88]">%</span>
              {saving === "threshold" && <span className="text-[12px] text-[#5F6A88]">Saving…</span>}
            </div>
          </div>
          <fieldset disabled={switchDisabled} aria-disabled={switchDisabled}>
            <legend className="text-[12px] font-semibold text-[#3A4565]">When Live</legend>
            <p className="text-[12px] text-[#5F6A88]">Choose what Live does besides filtering non-tickets. You can change these in any mode; they apply only in Live, and only to new tickets. Priorities already set are not changed.</p>
            {!switchesReady && migrated && (
              <p role="status" className="mt-2 rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-3 py-2 text-[12px] text-[#8A5A00]">{SWITCHES_MISSING}</p>
            )}
            <div className="mt-2 grid gap-2 @xl:grid-cols-2">
              {([["ai_priority", aiPriority], ["mood_alerts", moodAlerts]] as const).map(([key, on]) => (
                <label
                  key={key}
                  className={cn(
                    "flex items-start gap-3 rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-[#007BFF]/40",
                    switchDisabled ? "cursor-not-allowed opacity-60" : busy ? "cursor-wait opacity-80" : "cursor-pointer hover:bg-[#F4F6FB]",
                    on ? "border-[#007BFF] bg-[#F0F6FF]" : "border-[#E2E7F2]",
                  )}
                >
                  <input
                    type="checkbox"
                    role="switch"
                    checked={on}
                    disabled={switchDisabled}
                    aria-busy={busy}
                    aria-disabled={switchDisabled || busy}
                    aria-labelledby={`${uid}-${key}-label`}
                    aria-describedby={`${uid}-${key}-help`}
                    onChange={(e) => changeSwitch(key, e.target.checked)}
                    className="mt-0.5 size-4 shrink-0 accent-[#007BFF]"
                  />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-[#0B1533]">
                      <span id={`${uid}-${key}-label`}>{SWITCH_TEXT[key].label}</span>
                      <span aria-hidden className="font-normal text-[#5F6A88]">: {on ? "On" : "Off"}</span>
                      {saving === key && <span className="ml-2 text-[12px] font-normal text-[#5F6A88]">Saving…</span>}
                    </span>
                    <span id={`${uid}-${key}-help`} className="block text-[12px] text-[#5F6A88]">{on ? SWITCH_TEXT[key].on : SWITCH_TEXT[key].off}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <AlertRecipientsPicker ready={migrated && alerts.ready} value={alerts.value} people={alerts.people} blocked={alerts.blocked} />
          <DigestRecipientsPicker ready={migrated && digest.ready} value={digest.value} people={digest.people} blocked={digest.blocked} />
          {error && <p role="alert" className="text-[12px] text-[#C0392B]">{error}</p>}
      </div>
    </section>
  );
}
