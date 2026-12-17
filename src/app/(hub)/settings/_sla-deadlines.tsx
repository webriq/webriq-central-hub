"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { DAYS_MAX, PAIR_PROBLEM, SLA_SEVERITY_LABEL, SLA_SEVERITY_ORDER, STALE_MESSAGE, boxProblems, dayWord, daysText, differs, saveOutcome, type HistoryLine, type SlaVersion } from "@/lib/scorecard/sla-versions";
import type { SlaSeverity } from "@/lib/scorecard/severity";

// Task 638 — Settings › SLA deadlines (admins only): the days each severity gets for the first reply and for closing a Desk ticket. 0 = the same Manila day.
// Save is disabled until a value differs and is valid; it opens a confirmation listing each change, and only then posts to /api/v2/settings/sla-deadlines (changed
// severities only, each tagged with the version it was based on, so a save that lost a race is refused instead of overwriting). A change applies only to
// tickets created after it. Before migration 257 the section says so and has no inputs; if the days cannot be read it shows an error, never the starting values.
// What is typed is never altered: no maxLength, no trimming on send beyond the surrounding spaces the check already allows (a number the admin did not type is never sent).
// Focus: the confirmation takes it on open; Cancel / Escape give it back to Save changes; an error, a 409 or a successful save move it to the message (a status line that lives in the
// parent, so it survives the form being re-keyed by the refresh). After a save the form stays locked until the new values arrive (or 8 s pass).
export type SlaDeadlinesState =
  | { kind: "not_migrated" }
  | { kind: "unavailable" }
  | { kind: "ok"; current: SlaVersion[]; history: HistoryLine[]; historyTotal: number };

// `stuck` = the refresh did not arrive in time: the form stays locked and the message offers a full reload. If the refresh arrives late after all, the form resets and unlocks as
// usual and the message goes back to the normal one (SAVED_TEXT / STALE_MESSAGE).
type Notice = { kind: "stale" | "saved"; text: string; stuck?: boolean };
const SAVED_TEXT = "Saved. The new days apply to tickets created from now on.";
const STUCK_TEXT = {
  saved: "Your changes were saved, but the page could not load the latest values.",
  stale: "Someone else changed these deadlines, but the page could not load the latest values. Reload, then make your change again.",
} as const;
const normalNotice = (kind: Notice["kind"]): Notice => ({ kind, text: kind === "saved" ? SAVED_TEXT : STALE_MESSAGE });
const NOTICE = "mt-3 rounded-lg border px-4 py-3 text-[13px] scroll-mt-4 outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40";
const SYNC_LIMIT_MS = 8000;
const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Manila", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export function SlaDeadlines({ state }: { state: SlaDeadlinesState }) {
  // Held here, not in the form: after a save or "someone else saved first" the form is re-keyed (it starts again from the latest values) and the message must survive that.
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const versionKey = state.kind === "ok" ? state.current.map((v) => v.id).join("-") : "";
  // The latest values arrived late: the form has been re-keyed (reset and unlocked), so the "could not load" message goes back to the normal one.
  const [seenKey, setSeenKey] = useState(versionKey);
  if (seenKey !== versionKey) { setSeenKey(versionKey); setNotice((n) => (n?.stuck ? normalNotice(n.kind) : n)); }
  useEffect(() => {
    if (!notice) return;
    noticeRef.current?.focus({ preventScroll: true });
    noticeRef.current?.scrollIntoView({ block: "center" }); // phones and narrow layouts: the message is never left off screen
  }, [notice]);
  return (
    <section aria-labelledby="sla-deadlines" className="@container min-w-0 rounded-xl border border-[#E2E7F2] bg-white p-5">
      <h2 id="sla-deadlines" className="text-[15px] font-semibold text-[#0B1533]">SLA deadlines</h2>
      <p className="mt-1 text-[13px] text-[#5F6A88]">
        How many days each severity gets for the first reply and for closing a Desk ticket. Days are Manila calendar days; weekends and holidays count. 0 means the same day.
      </p>
      {state.kind === "not_migrated" && <p role="alert" className={cn(NOTICE, "border-[#FFE3A3] bg-[#FFF3D6] text-[#8A5A00]")}>Needs migration 257 (SLA deadlines). Until then the scores use the days they use today.</p>}
      {state.kind === "unavailable" && <p role="alert" className={cn(NOTICE, "border-[#F5C2C0] bg-[#FDECEC] text-[#B42318]")}>The SLA days could not be read. Reload to try again.</p>}
      {notice && (
        <div ref={noticeRef} tabIndex={-1} role={notice.kind === "saved" && !notice.stuck ? "status" : "alert"}
          className={cn(NOTICE, notice.kind === "saved" && !notice.stuck ? "border-[#BFE3CC] bg-[#EAF7EF] text-[#1E6B3A]" : "border-[#FFE3A3] bg-[#FFF3D6] text-[#8A5A00]")}>
          <p>{notice.text}</p>
          {notice.stuck && (
            <button type="button" onClick={() => window.location.reload()}
              className="mt-2 inline-flex h-8 items-center whitespace-nowrap rounded-[8px] bg-[#007BFF] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#0069D9] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 max-md:min-h-11">
              Reload page
            </button>
          )}
        </div>
      )}
      {state.kind === "ok" && <Form onNotice={setNotice} key={versionKey} current={state.current} history={state.history} historyTotal={state.historyTotal} />}
    </section>
  );
}

function Form({ current, history, historyTotal, onNotice }: { current: SlaVersion[]; history: HistoryLine[]; historyTotal: number; onNotice: (n: Notice | null) => void }) {
  const router = useRouter();
  const uid = useId();
  const by = new Map(current.map((v) => [v.severity, v]));
  const [vals, setVals] = useState<Record<SlaSeverity, { reply: string; close: string }>>(
    () => Object.fromEntries(SLA_SEVERITY_ORDER.map((s) => [s, { reply: String(by.get(s)!.reply_days), close: String(by.get(s)!.close_days) }])) as Record<SlaSeverity, { reply: string; close: string }>,
  );
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState<"saved" | "stale" | null>(null); // saved / lost a race; waiting for the refresh to bring the new values (the form is re-keyed when they arrive)
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [backToSave, setBackToSave] = useState(0); // bumped by Cancel / Escape: after the re-render (Save changes is enabled again) the focus goes there
  const locked = saving || syncing !== null;

  const rows = SLA_SEVERITY_ORDER.map((s) => {
    const cur = by.get(s)!;
    const v = vals[s];
    const problems = boxProblems(v.reply, v.close);
    const bad = !!(problems.reply || problems.close);
    const next = { reply: Number(v.reply.trim()), close: Number(v.close.trim()) };
    const changed = !bad && syncing === null && differs({ reply: cur.reply_days, close: cur.close_days }, next); // not "Unsaved" while locked after a save or a lost race
    return { s, cur, v, problems, bad, next, changed };
  });
  const changes = rows.filter((r) => r.changed);
  const hasProblem = rows.some((r) => r.bad);
  const canSave = changes.length > 0 && !hasProblem && !locked;

  // Focus: the confirmation takes it when it opens; an error takes it when it appears.
  useEffect(() => { if (confirming) confirmRef.current?.focus(); }, [confirming]);
  useEffect(() => { if (backToSave > 0) saveRef.current?.focus(); }, [backToSave]);
  useEffect(() => { if (error) { errorRef.current?.focus({ preventScroll: true }); errorRef.current?.scrollIntoView({ block: "center" }); } }, [error]);
  // The refresh normally re-keys this form (new version ids), which resets it and unlocks it. If it has not arrived after SYNC_LIMIT_MS the form STAYS locked (a number typed now
  // would be replaced when the values do arrive, and saving it would be refused as "someone else changed"): the message offers a full reload instead.
  useEffect(() => {
    if (!syncing) return;
    const t = setTimeout(() => { setWaitedTooLong(true); onNotice({ kind: syncing, text: STUCK_TEXT[syncing], stuck: true }); }, SYNC_LIMIT_MS);
    return () => clearTimeout(t);
  }, [syncing, onNotice]);

  function cancel() {
    if (saving) return;
    setConfirming(false);
    setBackToSave((n) => n + 1);
  }
  // Escape closes the confirmation (anywhere on the page), but not while a save is running.
  useEffect(() => {
    if (!confirming) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) { e.preventDefault(); cancel(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  function set(s: SlaSeverity, field: "reply" | "close", value: string) {
    if (locked) return;
    setError(null);
    onNotice(null); // typing the next change clears "Saved" / "Someone else changed"
    setConfirming(false);
    setVals((c) => ({ ...c, [s]: { ...c[s], [field]: value } }));
  }

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    onNotice(null);
    try {
      const res = await fetch("/api/v2/settings/sla-deadlines", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes: changes.map((r) => ({ severity: r.s, reply_days: r.next.reply, close_days: r.next.close, based_on: r.cur.id })) }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        const out = saveOutcome(res.status, data.error);
        if (out.reset) { onNotice({ kind: "stale", text: out.message }); setConfirming(false); setSyncing("stale"); router.refresh(); } // someone saved first: restart from the latest values
        else setError(out.message); // anything else keeps what was typed
      } else {
        toast.success("SLA deadlines saved");
        setConfirming(false);
        setSyncing("saved"); // locked until the refresh brings the new values; the form is keyed by the latest version ids, so it then resets to what was saved
        onNotice(normalNotice("saved"));
        router.refresh();
      }
    } catch {
      setError("Network error. Try again.");
    }
    setSaving(false);
  }

  return (
    <div className="mt-4 space-y-5">
      <p className="rounded-lg border border-[#C7DDFB] bg-[#F0F6FF] px-3 py-2 text-[13px] text-[#0B1533]">
        A change applies only to tickets created after you save it. Earlier tickets keep the days they started with, so past results don&apos;t change.
      </p>

      <div className="space-y-3">
        <div className="hidden grid-cols-[8rem_1fr_1fr] gap-3 px-3 text-[12px] font-semibold text-[#3A4565] @xl:grid">
          <span>Severity</span><span>First reply within</span><span>Closed within</span>
        </div>
        {rows.map(({ s, v, cur, problems, bad, changed }) => {
          // Which box is wrong, by name: both when both are; the one pair message (it names both) when closing days are below reply days.
          const pair = problems.reply === PAIR_PROBLEM;
          const lower = (t: string) => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
          const errors = pair
            ? [{ id: `${uid}-${s}-pair-err`, text: PAIR_PROBLEM }]
            : [
                ...(problems.reply ? [{ id: `${uid}-${s}-reply-err`, text: `First reply: ${lower(problems.reply)}` }] : []),
                ...(problems.close ? [{ id: `${uid}-${s}-close-err`, text: `Closed: ${lower(problems.close)}` }] : []),
              ];
          const errId = (f: "reply" | "close") => (pair ? `${uid}-${s}-pair-err` : `${uid}-${s}-${f}-err`);
          return (
            <div key={s} className={cn("min-w-0 rounded-lg border p-3 transition-colors", changed ? "border-[#007BFF] bg-[#F0F6FF]" : "border-[#E2E7F2]")}>
              <div className="grid min-w-0 gap-3 @xl:grid-cols-[8rem_1fr_1fr] @xl:items-start">
                <div className="text-[13px] font-semibold text-[#0B1533]">
                  {SLA_SEVERITY_LABEL[s]}
                  {changed && <span className="ml-2 text-[12px] font-semibold text-[#8A5A00]">Unsaved</span>}
                </div>
                {(["reply", "close"] as const).map((f) => {
                  const id = `${uid}-${s}-${f}`;
                  const label = f === "reply" ? "First reply within" : "Closed within";
                  const invalid = !!problems[f];
                  return (
                    <div key={f} className="min-w-0">
                      <label htmlFor={id} className="text-[12px] font-semibold text-[#3A4565] @xl:sr-only">{label}</label>
                      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @xl:mt-0">
                        <input
                          id={id} type="text" inputMode="numeric" autoComplete="off" value={v[f]} disabled={locked}
                          aria-label={`${SLA_SEVERITY_LABEL[s]}: ${label.toLowerCase()}`}
                          aria-invalid={invalid} aria-describedby={invalid ? errId(f) : undefined}
                          onChange={(e) => set(s, f, e.target.value)}
                          className="h-8 w-20 shrink-0 rounded-[8px] border border-[#E2E7F2] px-2 text-[13px] text-[#0B1533] outline-none focus:border-[#007BFF] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-60 aria-[invalid=true]:border-[#C0392B] max-md:h-11"
                        />
                        <span className="min-w-0 break-words text-[13px] text-[#5F6A88]">{dayWord(v[f])} <span className="text-[#5F6A88]">(now {daysText(f === "reply" ? cur.reply_days : cur.close_days)})</span></span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {bad && errors.map((e) => <p key={e.id} id={e.id} role="alert" className="mt-2 break-words text-[12px] text-[#C0392B]">{e.text}</p>)}
            </div>
          );
        })}
        <p className="text-[12px] text-[#5F6A88]">Whole numbers from 0 to {DAYS_MAX}. Closed within can&apos;t be fewer days than the first reply.</p>
      </div>

      {confirming && changes.length > 0 && (
        <div ref={confirmRef} tabIndex={-1} role="alertdialog" aria-label="Confirm SLA deadline changes" className="min-w-0 break-words rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] p-3 text-[13px] text-[#0B1533] outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40">
          <p className="font-semibold">Save these changes?</p>
          <ul className="mt-1 space-y-0.5">
            {changes.map((r) => {
              const parts = [
                r.cur.reply_days !== r.next.reply ? `first reply ${daysText(r.cur.reply_days)} → ${daysText(r.next.reply)}` : null,
                r.cur.close_days !== r.next.close ? `closed ${daysText(r.cur.close_days)} → ${daysText(r.next.close)}` : null,
              ].filter(Boolean);
              return <li key={r.s}><span className="font-semibold">{SLA_SEVERITY_LABEL[r.s]}</span>: {parts.join(", ")}</li>;
            })}
          </ul>
          <p className="mt-1 text-[12px] text-[#5F6A88]">Applies only to tickets created from now on.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => void save()} disabled={saving}
              className="inline-flex h-8 items-center whitespace-nowrap rounded-[8px] bg-[#007BFF] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#0069D9] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-50 max-md:h-11">
              {saving ? "Saving…" : "Yes, save"}
            </button>
            <button type="button" onClick={cancel} disabled={saving}
              className="inline-flex h-8 items-center whitespace-nowrap rounded-[8px] border border-[#E2E7F2] bg-white px-3 text-[13px] font-semibold text-[#3A4565] transition-colors hover:bg-[#F4F6FB] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-50 max-md:h-11">
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button ref={saveRef} type="button" onClick={() => setConfirming(true)} disabled={!canSave || confirming}
          className="inline-flex h-8 items-center whitespace-nowrap rounded-[8px] bg-[#007BFF] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#0069D9] focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 disabled:opacity-50 max-md:h-11">
          Save changes
        </button>
        {syncing && !waitedTooLong && <span role="status" className="text-[12px] text-[#5F6A88]">Updating…</span>}
        {!syncing && changes.length === 0 && !hasProblem && <span className="text-[12px] text-[#5F6A88]">Change a number to save.</span>}
      </div>
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="break-words text-[12px] text-[#C0392B] outline-none">{error}</p>}

      <div>
        <h3 className="text-[13px] font-semibold text-[#0B1533]">Change history</h3>
        {history.length === 0 ? (
          <p className="mt-1 text-[12px] text-[#5F6A88]">No changes yet.</p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-[#EDF0F7] rounded-lg border border-[#E2E7F2]">
              {history.map((h) => (
                <li key={h.id} className="break-words px-3 py-2 text-[12px] text-[#3A4565]">
                  <span className="font-semibold text-[#0B1533]">{SLA_SEVERITY_LABEL[h.severity]}</span>: first reply {h.reply}, closed {h.close}
                  <span className="block text-[#5F6A88]">{h.starting ? h.by : `${h.by} · ${fmt(h.at)}`}</span>
                </li>
              ))}
            </ul>
            {historyTotal > history.length && <p className="mt-1 text-[12px] text-[#5F6A88]">Showing the latest {history.length} changes.</p>}
          </>
        )}
      </div>
    </div>
  );
}
