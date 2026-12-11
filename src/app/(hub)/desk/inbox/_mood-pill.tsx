"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { MOODS, MOOD_LABEL, REASON_LABEL, isMoodShownOnRow, type Mood, type TriageView } from "@/lib/desk/triage";

// Task 596 — the AI triage of a new email thread, shown to staff only (inbox_triage is staff-only by RLS). MoodPill sits on the Inbox row
// (non-neutral moods only, to keep the list quiet) and on the ticket page; TriagePanel is the ticket page block next to 594's Ticket type.
// Task 618: RowNeedsInfoPill marks a ticket the AI said can't be started without more from the client; display only, in dry run and live.

const MOOD_CLASS: Record<Mood, string> = {
  SATISFIED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  NEUTRAL: "border-slate-200 bg-slate-100 text-slate-700",
  FRUSTRATED: "border-amber-200 bg-amber-50 text-amber-800",
  IRATE: "border-red-200 bg-red-50 text-red-800",
};

/** "Irate client" pill. The word is always shown, so color is never the only signal. */
export function MoodPill({ mood, title }: { mood: Mood; title?: string }) {
  return (
    <span title={title} className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold", MOOD_CLASS[mood])}>
      {MOOD_LABEL[mood]} client
    </span>
  );
}

export function RowMoodPill({ triage }: { triage: TriageView | null }) {
  if (!triage || !isMoodShownOnRow(triage)) return null;
  return <MoodPill mood={triage.mood} title={triage.evidence.mood ? `AI: “${triage.evidence.mood}”` : "Client mood (AI)"} />;
}

/** "Needs info" pill on the Inbox row; the tooltip lists what is missing. Only for a TICKET the AI flagged (TriageView.needsInfo). */
export function RowNeedsInfoPill({ triage }: { triage: TriageView | null }) {
  if (!triage?.needsInfo) return null;
  const { missing } = triage.needsInfo;
  return (
    <span
      title={missing.length ? `AI: needs ${missing.join(", ")}` : "AI: needs more information from the client"}
      className="shrink-0 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-800"
    >
      Needs info
    </span>
  );
}

async function patchMood(ticketId: string, mood: Mood): Promise<string | null> {
  try {
    const res = await fetch(`/api/desk/tickets/${ticketId}/mood`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mood }),
    });
    if (res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return data.error === "not_migrated" ? "AI triage is not available yet (migration 235 not applied)." : data.error ?? `HTTP ${res.status}`;
  } catch {
    return "Network error. Try again.";
  }
}

const Quote = ({ text }: { text: string }) =>
  text ? <span className="block border-l-2 border-[#E2E7F2] pl-2 text-[11px] italic text-[#5F6A88]">“{text}”</span> : null;

export function TriagePanel({ ticketId, triage, canEdit }: { ticketId: string; triage: TriageView; canEdit: boolean }) {
  const [mood, setMood] = useState<Mood>(triage.mood);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: Mood) {
    const prev = mood;
    setMood(next);
    setSaving(true);
    setError(null);
    const err = await patchMood(ticketId, next);
    if (err) {
      setMood(prev);
      setError(err);
    }
    setSaving(false);
  }

  const verdict = triage.ticket === "TICKET" ? "Ticket" : `Not a ticket${triage.reason ? ` (${REASON_LABEL[triage.reason]})` : ""}`;
  return (
    <div>
      <div className="mb-0.5 flex items-center gap-1 text-[11px] text-[#5F6A88]">
        <Sparkles size={11} aria-hidden />
        AI triage{triage.mode === "dry_run" ? " (dry run: nothing applied)" : ""}
      </div>
      <div className="space-y-1.5 rounded-[8px] border border-[#E2E7F2] bg-[#F8FAFD] p-2 text-[12px] text-[#3A4565]">
        <div>
          <span className="font-semibold text-[#0B1533]">{verdict}</span>
          <span className="text-[#5F6A88]"> · {triage.confidence}% sure</span>
          <Quote text={triage.evidence.ticket} />
        </div>
        {triage.severity && (
          <div>
            Severity <span className="font-semibold text-[#0B1533]">{triage.severity.charAt(0)}{triage.severity.slice(1).toLowerCase()}</span>
            <Quote text={triage.evidence.severity} />
          </div>
        )}
        {triage.needsInfo && (
          <div>
            <span className="font-semibold text-[#0B1533]">Needs more info</span>
            {triage.needsInfo.missing.length > 0 && (
              <ul className="mt-1 flex flex-wrap gap-1" aria-label="Missing from the client">
                {triage.needsInfo.missing.map((item) => (
                  <li key={item} className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-800">{item}</li>
                ))}
              </ul>
            )}
            <Quote text={triage.needsInfo.evidence} />
          </div>
        )}
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <MoodPill mood={mood} />
            {mood !== triage.aiMood && <span className="text-[11px] text-[#5F6A88]">AI said {MOOD_LABEL[triage.aiMood]}</span>}
          </div>
          <Quote text={triage.evidence.mood} />
          <label className="mt-1.5 block">
            <span className="sr-only">Correct the client mood</span>
            <select
              aria-label="Client mood"
              value={mood}
              onChange={(e) => change(e.target.value as Mood)}
              disabled={!canEdit || saving}
              className="h-8 w-full cursor-pointer rounded-[8px] border border-[#E2E7F2] bg-white px-2 text-[12px] text-[#3A4565] outline-none transition-colors hover:border-[#C9D2E6] focus:border-[#007BFF] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {MOODS.map((m) => (
                <option key={m} value={m}>{MOOD_LABEL[m]}</option>
              ))}
            </select>
          </label>
        </div>
        {error && <div className="text-[11px] text-[#C0392B]">{error}</div>}
      </div>
    </div>
  );
}
