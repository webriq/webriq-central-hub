"use client";

import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { TRIAGE_MODES, type TriageMode } from "@/lib/desk/triage";

// Task 596 — Settings › Desk triage (admins only): the AI triage switch for new Desk email threads and the non-ticket confidence threshold.
const MODE_TEXT: Record<TriageMode, { label: string; help: string }> = {
  off: { label: "Off", help: "No AI. New email and StackShift tickets come in exactly as before." },
  dry_run: { label: "Dry run", help: "The AI answers and the answer is stored, but nothing changes: priority stays Normal, nothing is tagged, no alerts. Run in dry run for 1 week, then compare with the report before switching to live." },
  live: { label: "Live", help: "The AI sets the priority, tags confident non-tickets (no “ticket created” email to the sender) and alerts the customer's PMs about an upset client." },
};

export function DeskTriage({ initial, migrated, missingText }: { initial: { mode: TriageMode; threshold: number }; migrated: boolean; missingText: string }) {
  const [mode, setMode] = useState<TriageMode>(initial.mode);
  const [threshold, setThreshold] = useState(String(initial.threshold));
  const [saving, setSaving] = useState<"mode" | "threshold" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Before migration 235 nothing can be saved: every control is disabled (the API answers 409 not_migrated anyway).
  const locked = !migrated || saving !== null;

  async function save(patch: { mode?: TriageMode; nonticket_threshold?: number }, which: "mode" | "threshold", undo: () => void) {
    if (!migrated) return;
    setSaving(which);
    setError(null);
    try {
      const res = await fetch("/api/v2/settings/desk-triage", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        undo();
        setError(data.error === "not_migrated" ? missingText : data.error ?? `HTTP ${res.status}`);
      } else toast.success("Desk triage saved");
    } catch {
      undo();
      setError("Network error. Try again.");
    }
    setSaving(null);
  }

  function changeMode(next: TriageMode) {
    const prev = mode;
    setMode(next);
    void save({ mode: next }, "mode", () => setMode(prev));
  }

  function saveThreshold() {
    const n = Number(threshold);
    if (!Number.isInteger(n) || n < 50 || n > 100) {
      setError("Use a whole number from 50 to 100.");
      return;
    }
    if (n === initial.threshold) return;
    void save({ nonticket_threshold: n }, "threshold", () => setThreshold(String(initial.threshold)));
  }

  return (
    <section aria-labelledby="desk-triage" className="rounded-xl border border-[#E2E7F2] bg-white p-5">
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
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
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
                onChange={(e) => setThreshold(e.target.value)}
                onBlur={saveThreshold}
                onKeyDown={(e) => { if (e.key === "Enter") saveThreshold(); }}
                disabled={locked}
                className="h-8 w-20 rounded-[8px] border border-[#E2E7F2] px-2 text-[13px] text-[#0B1533] outline-none focus:border-[#007BFF] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-60"
              />
              <span className="text-[13px] text-[#5F6A88]">%</span>
              {saving === "threshold" && <span className="text-[12px] text-[#5F6A88]">Saving…</span>}
            </div>
          </div>
          {error && <p role="alert" className="text-[12px] text-[#C0392B]">{error}</p>}
      </div>
    </section>
  );
}
