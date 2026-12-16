"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { afterDaysSave, afterRulesSave, daysDirty, daysState, leavesPage, rulesDirty } from "@/lib/desk/reply-settings-form";
import { DRAFT_LENGTHS, HOUSE_RULES_MAX, LENGTH_WORDS, PAST_DAYS_MAX, PAST_DAYS_MIN, type DraftLength, type ReplySettings } from "@/lib/desk/reply-settings";

// Task 631 — Settings › AI reply (admins only): the global settings behind Desk "Suggest reply". Switches and draft length save at once through
// PATCH /api/v2/settings/desk-reply; the house rules box and the days have an explicit Save button. Nothing typed is stored anywhere: "unsaved" is worked out from the
// typed value and the last saved value (src/lib/desk/reply-settings-form.ts), and while something is unsaved, leaving asks first (beforeunload for a real unload, plus a
// capture-phase click handler for in-app links; browser Back and Forward are not covered). Before migration 256 every control is disabled (the API answers 409). If the
// settings cannot be read the controls are hidden (never shown as On). Two admins editing at once is last-save-wins, like the rest of Settings.
type SwitchKey = "enabled" | "use_kb" | "use_past_replies";
const SWITCHES: { key: SwitchKey; field: "enabled" | "useKb" | "usePastReplies"; label: string; on: string; off: string }[] = [
  { key: "enabled", field: "enabled", label: "Suggest reply", on: "Staff with the Suggest reply permission see the button in the Reply box.", off: "The button is hidden for everyone and the server refuses requests. Nothing else changes." },
  { key: "use_kb", field: "useKb", label: "Use knowledge base articles", on: "Matching help articles are read and used as background.", off: "Articles are not read at all." },
  { key: "use_past_replies", field: "usePastReplies", label: "Use past replies", on: "The team's earlier replies to the same customer are used for style and facts.", off: "Past replies are not read at all." },
];
const LENGTH_TEXT: Record<DraftLength, string> = { short: "Short", medium: "Medium", long: "Long" };
const EXAMPLE = "Always greet the client by first name. Keep sentences short. Never promise a delivery date.";
const LEAVE_TEXT = "You have unsaved changes. Leave without saving?";

export function DeskReplySettings({ initial, status, missingText }: { initial: ReplySettings; status: "ok" | "not_migrated" | "unavailable"; missingText: string }) {
  const migrated = status === "ok";
  const router = useRouter();
  const [s, setS] = useState<ReplySettings>(initial);
  const [saved, setSaved] = useState(initial.houseRules); // the rules last stored
  const [rules, setRules] = useState(initial.houseRules);
  const [days, setDays] = useState(String(initial.pastReplyDays));
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uid = useId();
  const busy = saving !== null;
  const rulesUnsaved = rulesDirty(rules, saved);
  // Days only count while past replies are on: switching them off resets the field, so a hidden change never triggers the leave warning.
  const daysUnsaved = s.usePastReplies && daysDirty(days, s.pastReplyDays);
  const unsaved = migrated && (rulesUnsaved || daysUnsaved);

  // Leaving with unsaved changes asks first. Removed when nothing is unsaved and on unmount.
  useEffect(() => {
    if (!unsaved) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      const anchor = a ? { href: (a as HTMLAnchorElement).href, target: a.getAttribute("target") ?? "", download: a.hasAttribute("download") } : null;
      if (!leavesPage({ defaultPrevented: e.defaultPrevented, button: e.button, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, anchor, currentUrl: window.location.href })) return;
      if (!window.confirm(LEAVE_TEXT)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => { window.removeEventListener("beforeunload", onUnload); document.removeEventListener("click", onClick, true); };
  }, [unsaved]);

  async function save(patch: Record<string, unknown>, which: string, onOk: () => void, undo: () => void) {
    if (!migrated) return;
    setSaving(which);
    setError(null);
    try {
      const res = await fetch("/api/v2/settings/desk-reply", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { undo(); setError(data.error === "not_migrated" ? missingText : data.error ?? `HTTP ${res.status}`); }
      else {
        onOk();
        toast.success("AI reply saved");
        // Drop the cached page so Back / a return visit shows what was just saved, not the old values. The component keeps its own state (text typed during the save stays, focus is not moved).
        router.refresh();
      }
    } catch {
      undo();
      setError("Network error. Try again.");
    }
    setSaving(null);
  }

  function toggle(sw: (typeof SWITCHES)[number], next: boolean) {
    if (busy || !migrated) return; // while a save runs the switch keeps focus; changes are ignored
    const prev = s[sw.field];
    if (sw.key === "use_past_replies" && !next) setDays(String(s.pastReplyDays)); // the days field is hidden by this switch: drop any unsaved change to it
    setS((c) => ({ ...c, [sw.field]: next }));
    void save({ [sw.key]: next }, sw.key, () => {}, () => setS((c) => ({ ...c, [sw.field]: prev })));
  }

  function changeLength(next: DraftLength) {
    if (busy || !migrated || next === s.draftLength) return;
    const prev = s.draftLength;
    setS((c) => ({ ...c, draftLength: next }));
    void save({ draft_length: next }, "draft_length", () => {}, () => setS((c) => ({ ...c, draftLength: prev })));
  }

  function saveDays() {
    if (busy) return;
    const st = daysState(days, s.pastReplyDays);
    if (st.kind === "same") { setDays(String(s.pastReplyDays)); return; } // equal as a number (e.g. "090"): normalise, nothing to save
    if (st.kind === "invalid") { setError(`Use a whole number from ${PAST_DAYS_MIN} to ${PAST_DAYS_MAX}.`); return; }
    const sentText = days;
    void save({ past_reply_days: st.n }, "past_reply_days", () => { setS((c) => ({ ...c, pastReplyDays: st.n })); setDays((cur) => afterDaysSave(cur, sentText, st.n)); }, () => {});
  }

  function saveRules() {
    if (busy || !rulesUnsaved) return;
    const text = rules.trim();
    if (text.length > HOUSE_RULES_MAX) { setError(`House rules must be ${HOUSE_RULES_MAX} characters or fewer.`); return; }
    // The saved value becomes what was SENT; text typed while the request runs stays in the box and stays unsaved.
    void save({ house_rules: text }, "house_rules", () => setSaved(afterRulesSave(rules, text).saved), () => {});
  }

  return (
    <section aria-labelledby="ai-reply" className="@container min-w-0 rounded-xl border border-[#E2E7F2] bg-white p-5">
      <h2 id="ai-reply" className="text-[15px] font-semibold text-[#0B1533]">AI reply</h2>
      <p className="mt-1 text-[13px] text-[#5F6A88]">
        Settings for the Suggest reply button in the Desk Reply box. The AI only writes a draft for a person to edit; it never sends anything. Customers who are excluded from AI, test-data rules and the
        rule that internal articles are never quoted or linked always apply, whatever is set here.
      </p>
      {status === "unavailable" && <p role="alert" className="mt-3 rounded-lg border border-[#F5C2C0] bg-[#FDECEC] px-4 py-3 text-[13px] text-[#B42318]">{missingText}</p>}
      {status === "not_migrated" && <p role="alert" className="mt-3 rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">{missingText}</p>}

      {status !== "unavailable" && <div className="mt-4 space-y-5">
        <div className="grid gap-2 @2xl:grid-cols-3">
          {SWITCHES.map((sw) => {
            const on = s[sw.field];
            return (
              <label
                key={sw.key}
                className={cn(
                  "flex min-w-0 items-start gap-3 rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-[#007BFF]/40 max-md:min-h-11",
                  !migrated ? "cursor-not-allowed opacity-60" : busy ? "cursor-wait opacity-80" : "cursor-pointer hover:bg-[#F4F6FB]",
                  on ? "border-[#007BFF] bg-[#F0F6FF]" : "border-[#E2E7F2]",
                )}
              >
                <input
                  type="checkbox" role="switch" checked={on} disabled={!migrated} aria-busy={busy} aria-disabled={!migrated || busy}
                  aria-labelledby={`${uid}-${sw.key}-label`} aria-describedby={`${uid}-${sw.key}-help`}
                  onChange={(e) => toggle(sw, e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#007BFF]"
                />
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-[#0B1533]">
                    <span id={`${uid}-${sw.key}-label`}>{sw.label}</span>
                    <span aria-hidden className="font-normal text-[#5F6A88]">: {on ? "On" : "Off"}</span>
                    {saving === sw.key && <span className="ml-2 text-[12px] font-normal text-[#5F6A88]">Saving…</span>}
                  </span>
                  <span id={`${uid}-${sw.key}-help`} className="block text-[12px] text-[#5F6A88]">{on ? sw.on : sw.off}</span>
                </span>
              </label>
            );
          })}
        </div>

        <div>
          <label htmlFor={`${uid}-days`} className="text-[12px] font-semibold text-[#3A4565]">Past replies: look back</label>
          <p id={`${uid}-days-help`} className="text-[12px] text-[#5F6A88]">How many days of earlier replies to the same customer count ({PAST_DAYS_MIN}–{PAST_DAYS_MAX}). At most 5 replies are used.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              id={`${uid}-days`} type="number" inputMode="numeric" min={PAST_DAYS_MIN} max={PAST_DAYS_MAX} step={1} value={days}
              onChange={(e) => setDays(e.target.value)} onBlur={() => { if (daysState(days, s.pastReplyDays).kind === "same") setDays(String(s.pastReplyDays)); }} onKeyDown={(e) => { if (e.key === "Enter") saveDays(); }}
              disabled={!migrated || !s.usePastReplies} aria-describedby={`${uid}-days-help`}
              className="h-8 w-24 rounded-[8px] border border-[#E2E7F2] px-2 text-[13px] text-[#0B1533] outline-none focus:border-[#007BFF] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-60 max-md:h-11"
            />
            <span className="text-[13px] text-[#5F6A88]">days</span>
            <button
              type="button" onClick={saveDays} disabled={!migrated || !s.usePastReplies || !daysUnsaved || busy}
              className="inline-flex h-8 items-center whitespace-nowrap rounded-[8px] border border-[#E2E7F2] px-3 text-[13px] font-semibold text-[#0B1533] transition-colors hover:bg-[#F4F6FB] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-50 max-md:h-11"
            >
              {saving === "past_reply_days" ? "Saving…" : "Save days"}
            </button>
            {daysUnsaved && s.usePastReplies && <span role="status" className="text-[12px] font-semibold text-[#8A5A00]">Unsaved</span>}
            {!s.usePastReplies && <span className="text-[12px] text-[#5F6A88]">Past replies are off.</span>}
          </div>
        </div>

        <fieldset disabled={!migrated} aria-disabled={!migrated}>
          <legend className="text-[12px] font-semibold text-[#3A4565]">Draft length</legend>
          <p className="text-[12px] text-[#5F6A88]">A guide for the AI, not a hard limit. A staff member can still ask for more in the one-off instruction.</p>
          <div className="mt-2 grid gap-2 @xl:grid-cols-3">
            {DRAFT_LENGTHS.map((len) => (
              <label
                key={len}
                className={cn(
                  "flex min-w-0 items-center gap-2 rounded-lg border p-3 transition-colors focus-within:ring-2 focus-within:ring-[#007BFF]/40 max-md:min-h-11",
                  !migrated ? "cursor-not-allowed opacity-60" : busy ? "cursor-wait opacity-80" : "cursor-pointer hover:bg-[#F4F6FB]",
                  s.draftLength === len ? "border-[#007BFF] bg-[#F0F6FF]" : "border-[#E2E7F2]",
                )}
              >
                <input type="radio" name={`${uid}-length`} value={len} checked={s.draftLength === len} disabled={!migrated} aria-disabled={busy} onChange={() => changeLength(len)} className="accent-[#007BFF]" />
                <span className="text-[13px] text-[#0B1533]"><span className="font-semibold">{LENGTH_TEXT[len]}</span> · about {LENGTH_WORDS[len]} words{len === "medium" ? " (default)" : ""}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor={`${uid}-rules`} className="text-[12px] font-semibold text-[#3A4565]">Tone and house rules</label>
          <p id={`${uid}-rules-help`} className="text-[12px] text-[#5F6A88]">
            Used in every draft, for style and wording only. They can&apos;t override the fixed rules or a staff member&apos;s own instruction. Everyone who can use Suggest reply can read these rules, so don&apos;t put secrets here.
          </p>
          <textarea
            id={`${uid}-rules`} value={rules} onChange={(e) => setRules(e.target.value)} rows={5} maxLength={HOUSE_RULES_MAX} disabled={!migrated}
            placeholder={`For example: ${EXAMPLE}`} aria-describedby={`${uid}-rules-help ${uid}-rules-count`}
            className="mt-2 w-full resize-y rounded-[8px] border border-[#E2E7F2] p-2 text-[13px] text-[#0B1533] outline-none focus:border-[#007BFF] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-60"
          />
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <span id={`${uid}-rules-count`} className="text-[12px] text-[#5F6A88]">{rules.length} / {HOUSE_RULES_MAX}</span>
            {rulesUnsaved && <span role="status" className="text-[12px] font-semibold text-[#8A5A00]">Unsaved changes</span>}
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              {rulesUnsaved && (
                <button
                  type="button" onClick={() => setRules(saved)} disabled={busy}
                  className="inline-flex h-8 items-center whitespace-nowrap rounded-[8px] border border-[#E2E7F2] px-3 text-[13px] font-semibold text-[#3A4565] transition-colors hover:bg-[#F4F6FB] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-50 max-md:h-11"
                >
                  Discard
                </button>
              )}
              <button
                type="button" onClick={saveRules} disabled={!migrated || !rulesUnsaved || busy}
                className="inline-flex h-8 items-center whitespace-nowrap rounded-[8px] bg-[#007BFF] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#0069D9] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-50 max-md:h-11"
              >
                {saving === "house_rules" ? "Saving…" : "Save rules"}
              </button>
            </div>
          </div>
        </div>

        {error && <p role="alert" className="text-[12px] text-[#C0392B]">{error}</p>}
      </div>}
    </section>
  );
}
