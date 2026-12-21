"use client";

import { useState } from "react";
import { MAX_ONLY_TO, parseAddressList, testModeNotice, type EmailRecipients } from "@/lib/escalation/email-test";
import { BellOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SharePicker, type SharePerson, type ShareRoleOption, type ShareSelection } from "@/components/share-picker";
import { neverReaches } from "@/lib/escalation/list";
import type { Channel, EmailMode, RecipientRole, Rule } from "@/lib/escalation/plan";
import { ESCALATION_RULES, type RiskLevel } from "@/lib/scorecard/escalation";

// Task 524 — Settings › Escalation: who is told at each risk level (recipient roles + named people through the Share Picker, channels,
// on/off) and the run settings (go-live date, email mode, send cap). Every change PATCHes /api/v2/settings/escalation-rules at once.

export type RuleRow = Rule;
export type TicketFallback = "all_pm" | "none" | "named";
// Task 592: ticket_pm_fallback* come with migration 232 (`fallbackReady` false = not applied yet: the control is shown disabled).
export type SettingsRow = {
  go_live_date: string | null; email_mode: EmailMode; email_send_cap: number;
  ticket_pm_fallback?: TicketFallback; ticket_pm_fallback_profile_ids?: string[];
  /** Task 614 (migration 240): "Send to". */
  email_recipients?: EmailRecipients; email_only_to?: string[];
};
const FALLBACK_LABEL: Record<TicketFallback, string> = { all_pm: "All PMs", none: "Nobody", named: "Named people" };
const FALLBACK_HELP: Record<TicketFallback, string> = {
  all_pm: "Every PM is told.",
  none: "Nobody extra is told. The ticket may show \"No one to notify\" on the Escalations page.",
  named: "Only the people you pick are told.",
};

const LEVELS = ESCALATION_RULES; // task 588: the rule text is built from the thresholds the run uses
const ROLE_OPTIONS: ShareRoleOption[] = [
  { value: "assignees", label: "Assignees" },
  { value: "assigned_pm", label: "Assigned PMs" },
  { value: "project_owner_pm", label: "Project owner PM" },
  { value: "all_pm", label: "All PMs" },
  { value: "all_developers", label: "All developers" },
];
const MODE_LABEL: Record<EmailMode, string> = { off: "Off: no emails", dry_run: "Dry run: log who would be emailed", live: "Live: send emails" };

async function patch(body: unknown): Promise<string | null> {
  const res = await fetch("/api/v2/settings/escalation-rules", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (res?.ok) return null;
  return (res ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null) ?? "Couldn't save. Check your connection and try again.";
}

export function EscalationRules({ rules, settings, people, migrated, missingText, fallbackReady = true, emailTest, recipientsReady = true }: {
  rules: RuleRow[]; settings: SettingsRow | null; people: SharePerson[]; migrated: boolean; missingText: string; fallbackReady?: boolean;
  /** Task 613 — ESCALATION_EMAIL_TEST_TO, parsed on the server: `to` = test mode on; `invalid` = set but not an address (test mode off). */
  emailTest?: { to: string | null; invalid: boolean };
  /** Task 614: false = migration 240 not applied (the "Send to" option is hidden and never sent). */
  recipientsReady?: boolean;
}) {
  const testNotice = testModeNotice(emailTest?.to ?? null);
  const [rows, setRows] = useState(() => new Map(rules.map((r) => [r.level, r])));
  const [saving, setSaving] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [run, setRun] = useState<SettingsRow>({ ticket_pm_fallback: "all_pm", ticket_pm_fallback_profile_ids: [], ...(settings ?? { go_live_date: null, email_mode: "off", email_send_cap: 30 }) });
  const [savedRun, setSavedRun] = useState(run);
  // Task 614 — the "only these addresses" box as typed (comma-separated); parsed on save.
  const [onlyText, setOnlyText] = useState(() => (settings?.email_only_to ?? []).join(", "));
  const [savedOnlyText, setSavedOnlyText] = useState(onlyText);

  const fail = (key: string, msg: string | null) => setErrors((e) => (msg ? { ...e, [key]: msg } : Object.fromEntries(Object.entries(e).filter(([k]) => k !== key))));

  async function saveRule(level: RiskLevel, next: RuleRow) {
    const prev = rows.get(level);
    setRows((m) => new Map(m).set(level, next));
    setSaving(level);
    const msg = await patch({ rule: { level, recipient_roles: next.recipient_roles, recipient_profile_ids: next.recipient_profile_ids, channels: next.channels, is_active: next.is_active } });
    setSaving(null);
    fail(level, msg);
    if (msg && prev) setRows((m) => new Map(m).set(level, prev));
    else toast.success(`${LEVELS.find((l) => l.level === level)?.label}: saved`);
  }

  async function saveRun() {
    // Task 614: "only these addresses" needs at least one valid address (refused inline, nothing saved).
    const only = parseAddressList(onlyText);
    if (recipientsReady && !only.ok) { fail("run", only.error); return; }
    if (recipientsReady && run.email_recipients === "only" && only.ok && only.list.length === 0) { fail("run", "Add at least one email address, or choose the normal recipients."); return; }
    setSaving("run");
    // Before migration 232 the fallback columns don't exist: send only the original three so saving the rest still works.
    // Before migration 240 the Send to columns don't exist: they are never sent.
    const { email_recipients: _r, email_only_to: _o, ...rest } = run;
    void _r; void _o;
    const base = fallbackReady ? rest : { go_live_date: run.go_live_date, email_mode: run.email_mode, email_send_cap: run.email_send_cap };
    const list = only.ok ? only.list : [];
    const body = recipientsReady ? { ...base, email_recipients: run.email_recipients ?? "normal", email_only_to: list } : base;
    const msg = await patch({ settings: body });
    setSaving(null);
    fail("run", msg);
    if (!msg) {
      const next = recipientsReady ? { ...run, email_only_to: list } : run;
      setRun(next); setSavedRun(next);
      setOnlyText(list.join(", ")); setSavedOnlyText(list.join(", "));
      toast.success("Escalation settings saved");
    }
  }

  const fbIds = run.ticket_pm_fallback_profile_ids ?? [];
  const fbSavedIds = savedRun.ticket_pm_fallback_profile_ids ?? [];
  const fallbackDirty = fallbackReady && (run.ticket_pm_fallback !== savedRun.ticket_pm_fallback || fbIds.join() !== fbSavedIds.join());
  const namedEmpty = fallbackReady && run.ticket_pm_fallback === "named" && fbIds.length === 0;
  const recipientsDirty = recipientsReady && ((run.email_recipients ?? "normal") !== (savedRun.email_recipients ?? "normal") || onlyText !== savedOnlyText);
  const dirty = run.go_live_date !== savedRun.go_live_date || run.email_mode !== savedRun.email_mode || run.email_send_cap !== savedRun.email_send_cap || fallbackDirty || recipientsDirty;
  const off = !run.go_live_date;

  return (
    <section aria-labelledby="escalation-heading" className="@container min-w-0 space-y-4 rounded-xl border border-[#E2E7F2] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <header>
        <h2 id="escalation-heading" className="text-[15px] font-semibold text-[#0B1533]">Escalation</h2>
        <p className="mt-1 text-[13px] text-[#5F6A88]">
          Who hears when a task or Desk ticket moves up the risk ladder. Admin and Super Admin only. A ticket has no assignee or project: for a ticket,
          Assignees are the staff who replied on the thread, Assigned PMs are the PMs on its customer&apos;s projects (or the fallback below when the customer has none),
          and Project owner PM reaches nobody. Add a named person (for example the desk lead) to tell someone about every ticket.
        </p>
      </header>

      {!migrated && <p role="alert" className="rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">{missingText}</p>}

      <div className="space-y-3 rounded-lg border border-[#E2E7F2] p-4">
        <h3 className="text-[13px] font-semibold text-[#0B1533]">Run settings</h3>
        <div className="grid gap-3 @2xl:grid-cols-3">
          <label className="space-y-1 text-[12px] text-[#3A4565]">
            <span className="font-medium">Go-live date</span>
            <input type="date" value={run.go_live_date ?? ""} disabled={!migrated || saving === "run"} onChange={(e) => setRun({ ...run, go_live_date: e.target.value || null })}
              className="w-full rounded-md border border-[#D5DBE8] bg-white px-2 py-1.5 text-[13px] text-[#0B1533] transition-colors hover:border-[#B8C1D6] focus-visible:outline-2 focus-visible:outline-[#3B5BDB] disabled:opacity-60" />
            <span className="block text-[11px] text-[#5F6A88]">{off ? "Escalation is OFF: nothing runs until a date is set." : "Only items due on or after this date escalate; the stale clock starts here."}</span>
          </label>
          <label className="space-y-1 text-[12px] text-[#3A4565]">
            <span className="font-medium">Email</span>
            <select value={run.email_mode} disabled={!migrated || saving === "run"} onChange={(e) => setRun({ ...run, email_mode: e.target.value as EmailMode })}
              className="w-full rounded-md border border-[#D5DBE8] bg-white px-2 py-1.5 text-[13px] text-[#0B1533] transition-colors hover:border-[#B8C1D6] focus-visible:outline-2 focus-visible:outline-[#3B5BDB] disabled:opacity-60">
              {(Object.keys(MODE_LABEL) as EmailMode[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
            </select>
            <span className="block text-[11px] text-[#5F6A88]">In-app notifications are not affected.</span>
            {testNotice && (
              <span role="status" className="block rounded-md border border-[#F0D896] bg-[#FFF3D6] px-2 py-1.5 text-[11px] font-medium text-[#8A5A00]">
                {testNotice} Each email is still one per person, marked with who it was for. This server setting (ESCALATION_EMAIL_TEST_TO) overrides Send to.
              </span>
            )}
            {emailTest?.invalid && (
              <span role="status" className="block text-[11px] font-medium text-[#B42318]">The test address (ESCALATION_EMAIL_TEST_TO) is not a valid email, so test mode is off: Live sends to the real recipients.</span>
            )}
          </label>
          <label className="space-y-1 text-[12px] text-[#3A4565]">
            <span className="font-medium">Email send cap per run</span>
            <input type="number" min={0} max={1000} step={1} value={run.email_send_cap} disabled={!migrated || saving === "run"}
              onChange={(e) => setRun({ ...run, email_send_cap: e.target.value === "" ? 0 : Math.trunc(Number(e.target.value)) })}
              className="w-full rounded-md border border-[#D5DBE8] bg-white px-2 py-1.5 text-[13px] text-[#0B1533] transition-colors hover:border-[#B8C1D6] focus-visible:outline-2 focus-visible:outline-[#3B5BDB] disabled:opacity-60" />
            <span className="block text-[11px] text-[#5F6A88]">More people to email than this: no emails go out and it is logged.</span>
          </label>
        </div>
        {/* Task 614 — Send to, shown when the email mode is Live (migration 240). */}
        {run.email_mode === "live" && (recipientsReady ? (
          <fieldset className="space-y-2 rounded-md border border-[#E2E7F2] p-3 text-[12px] text-[#3A4565]">
            <legend className="px-1 font-medium">Send emails to</legend>
            <label className="flex min-h-9 items-center gap-2">
              <input type="radio" name="email-recipients" value="normal" checked={(run.email_recipients ?? "normal") === "normal"} disabled={!migrated || saving === "run"}
                onChange={() => setRun({ ...run, email_recipients: "normal" })} className="focus-visible:outline-2 focus-visible:outline-[#3B5BDB]" />
              The normal recipients (as the rules above say)
            </label>
            <label className="flex min-h-9 items-center gap-2">
              <input type="radio" name="email-recipients" value="only" checked={run.email_recipients === "only"} disabled={!migrated || saving === "run"}
                onChange={() => setRun({ ...run, email_recipients: "only" })} className="focus-visible:outline-2 focus-visible:outline-[#3B5BDB]" />
              Only these addresses
            </label>
            {run.email_recipients === "only" && (
              <label className="block space-y-1 pl-6">
                <span className="sr-only">Email addresses, comma-separated</span>
                <input type="text" inputMode="email" autoComplete="off" value={onlyText} disabled={!migrated || saving === "run"} onChange={(e) => setOnlyText(e.target.value)}
                  placeholder={`name@webriq.com, other@webriq.com (up to ${MAX_ONLY_TO})`}
                  className="w-full rounded-md border border-[#D5DBE8] bg-white px-2 py-1.5 text-[13px] text-[#0B1533] transition-colors hover:border-[#B8C1D6] focus-visible:outline-2 focus-visible:outline-[#3B5BDB] disabled:opacity-60" />
              </label>
            )}
            <span className="block text-[11px] text-[#5F6A88]">
              Each email is still one per person it was meant for, marked &lsquo;[TEST for Name]&rsquo;, so you can see what everyone would get. In-app alerts still go to the real people.
            </span>
          </fieldset>
        ) : (
          <p className="text-[11px] text-[#5F6A88]">Send to (normal recipients or only chosen addresses): needs migration 240. Emails go to the normal recipients.</p>
        ))}
        <div className="space-y-2 text-[12px] text-[#3A4565]">
          <label className="block space-y-1">
            <span className="font-medium">If a ticket&apos;s customer has no PM, alert:</span>
            <select value={run.ticket_pm_fallback ?? "all_pm"} disabled={!migrated || !fallbackReady || saving === "run"}
              onChange={(e) => setRun({ ...run, ticket_pm_fallback: e.target.value as TicketFallback })}
              className="w-full max-w-xs rounded-md border border-[#D5DBE8] bg-white px-2 py-1.5 text-[13px] text-[#0B1533] transition-colors hover:border-[#B8C1D6] focus-visible:outline-2 focus-visible:outline-[#3B5BDB] disabled:opacity-60">
              {(Object.keys(FALLBACK_LABEL) as TicketFallback[]).map((m) => <option key={m} value={m}>{FALLBACK_LABEL[m]}</option>)}
            </select>
            <span className="block text-[11px] text-[#5F6A88]">
              {fallbackReady ? `Applies to levels that tell Assigned PMs. ${FALLBACK_HELP[run.ticket_pm_fallback ?? "all_pm"]}` : "Available once migration 232 is applied. Until then every PM is told."}
            </span>
          </label>
          {fallbackReady && run.ticket_pm_fallback === "named" && (
            <div className="space-y-1">
              <SharePicker
                aria-label="People told when a ticket's customer has no PM"
                roles={[]}
                people={people}
                value={{ roles: [], userIds: fbIds }}
                disabled={!migrated || saving === "run"}
                placeholder="Add people…"
                emptyLabel="Nobody picked"
                onChange={(next) => setRun({ ...run, ticket_pm_fallback_profile_ids: next.userIds })}
              />
              {namedEmpty && <p className="text-[11px] text-[#8A5A00]">Pick at least one person, or choose All PMs or Nobody.</p>}
            </div>
          )}
        </div>
        {errors.run && <p role="alert" className="text-[12px] text-[#C92A2A]">{errors.run}</p>}
        <button type="button" onClick={saveRun} disabled={!migrated || !dirty || namedEmpty || saving === "run"}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#FB914E] px-4 py-1.5 text-[13px] font-semibold text-[#471F02] transition-colors hover:bg-[#F9812F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B5BDB] disabled:opacity-50">
          {saving === "run" && <Loader2 size={13} className="animate-spin" aria-hidden />} Save run settings
        </button>
      </div>

      {rows.size === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-[#E2E7F2] p-8 text-center">
          <BellOff size={20} className="text-[#5F6A88]" aria-hidden />
          <p className="text-[13px] text-[#3A4565]">{migrated ? "No escalation rules found. Re-apply migration 228 to seed the defaults." : "Escalation rules appear here once migration 228 is applied."}</p>
        </div>
      )}
      <ul className="divide-y divide-[#EEF1F7] rounded-lg border border-[#E2E7F2]">
        {LEVELS.map(({ level, label, when }) => {
          const rule = rows.get(level);
          if (!rule) return null;
          const value: ShareSelection = { roles: rule.recipient_roles, userIds: rule.recipient_profile_ids };
          const nobody = [
            ...(level !== "stale" && neverReaches(rule, "inbox") ? ["tickets"] : []),
            ...(level !== "all_hands" && neverReaches(rule, "task") ? ["tasks"] : []),
          ];
          const channel = (c: Channel) => (rule.channels.includes(c) ? rule.channels.filter((x) => x !== c) : [...rule.channels, c]);
          return (
            <li key={level} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="text-[13px] font-semibold text-[#0B1533]">{label}</h3>
                <p className="min-w-0 flex-1 text-[12px] text-[#5F6A88]">{when}</p>
                {saving === level && <Loader2 size={14} className="animate-spin text-[#5F6A88]" aria-label="Saving" />}
              </div>
              <SharePicker
                aria-label={`Who is told at ${label}`}
                roles={ROLE_OPTIONS}
                people={people}
                value={value}
                disabled={!migrated || saving === level}
                placeholder="Add roles or people…"
                emptyLabel="Nobody"
                onChange={(next) => saveRule(level, { ...rule, recipient_roles: next.roles as RecipientRole[], recipient_profile_ids: next.userIds })}
              />
              <div className="flex flex-wrap items-center gap-4 text-[12px] text-[#3A4565]">
                {(["in_app", "email"] as const).map((c) => (
                  <label key={c} className="flex items-center gap-1.5">
                    <input type="checkbox" className="accent-[#3B5BDB]" checked={rule.channels.includes(c)} disabled={!migrated || saving === level}
                      onChange={() => saveRule(level, { ...rule, channels: channel(c) })} />
                    {c === "in_app" ? "In-app" : "Email"}
                  </label>
                ))}
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" className="accent-[#3B5BDB]" checked={rule.is_active} disabled={!migrated || saving === level}
                    onChange={() => saveRule(level, { ...rule, is_active: !rule.is_active })} />
                  Active
                </label>
                {!rule.is_active && <span className="text-[#8A5A00]">Off: nobody is told at this level.</span>}
                {rule.is_active && rule.channels.length === 0 && <span className="text-[#8A5A00]">No channel selected: nobody is told.</span>}
                {rule.is_active && nobody.length > 0 && <span className="text-[#8A5A00]">No recipients for {nobody.join(" and ")}.</span>}
              </div>
              {errors[level] && <p role="alert" className="text-[12px] text-[#C92A2A]">{errors[level]}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
