"use client";

import { useState } from "react";
import { BellOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SharePicker, type SharePerson, type ShareRoleOption, type ShareSelection } from "@/components/share-picker";
import { neverReaches } from "@/lib/escalation/list";
import type { Channel, EmailMode, RecipientRole, Rule } from "@/lib/escalation/plan";
import type { RiskLevel } from "@/lib/scorecard/escalation";

// Task 524 — Settings › Escalation: who is told at each risk level (recipient roles + named people through the Share Picker, channels,
// on/off) and the run settings (go-live date, email mode, send cap). Every change PATCHes /api/v2/settings/escalation-rules at once.

export type RuleRow = Rule;
export type SettingsRow = { go_live_date: string | null; email_mode: EmailMode; email_send_cap: number };

const LEVELS: { level: RiskLevel; label: string; when: string }[] = [
  { level: "stale", label: "Stale", when: "In progress with no time log, comment or status change for 2 business days (tasks only)." },
  { level: "high_risk", label: "High risk", when: "2 business days or less to the committed date." },
  { level: "critical", label: "Critical", when: "1 business day or less to the committed date, or due today." },
  { level: "overdue", label: "Overdue", when: "Past the committed date. One digest per person per day while it stays overdue." },
  { level: "all_hands", label: "All hands", when: "A critical Desk ticket still unresolved 2 hours after it was created, at any time of day." },
];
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

export function EscalationRules({ rules, settings, people, migrated, missingText }: {
  rules: RuleRow[]; settings: SettingsRow | null; people: SharePerson[]; migrated: boolean; missingText: string;
}) {
  const [rows, setRows] = useState(() => new Map(rules.map((r) => [r.level, r])));
  const [saving, setSaving] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [run, setRun] = useState<SettingsRow>(settings ?? { go_live_date: null, email_mode: "off", email_send_cap: 30 });
  const [savedRun, setSavedRun] = useState(run);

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
    setSaving("run");
    const msg = await patch({ settings: run });
    setSaving(null);
    fail("run", msg);
    if (!msg) { setSavedRun(run); toast.success("Escalation settings saved"); }
  }

  const dirty = run.go_live_date !== savedRun.go_live_date || run.email_mode !== savedRun.email_mode || run.email_send_cap !== savedRun.email_send_cap;
  const off = !run.go_live_date;

  return (
    <section aria-labelledby="escalation-heading" className="space-y-4 rounded-xl border border-[#E2E7F2] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <header>
        <h2 id="escalation-heading" className="text-[15px] font-semibold text-[#0B1533]">Escalation</h2>
        <p className="mt-1 text-[13px] text-[#5F6A88]">
          Who hears when a task or Desk ticket moves up the risk ladder. Admin and Super Admin only. A ticket has no assignee or project: for a ticket,
          Assignees are the staff who replied on the thread, and Assigned PMs and Project owner PM reach nobody. Add a named person (for example the desk lead) to tell someone about every ticket.
        </p>
      </header>

      {!migrated && <p role="alert" className="rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">{missingText}</p>}

      <div className="space-y-3 rounded-lg border border-[#E2E7F2] p-4">
        <h3 className="text-[13px] font-semibold text-[#0B1533]">Run settings</h3>
        <div className="grid gap-3 sm:grid-cols-3">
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
          </label>
          <label className="space-y-1 text-[12px] text-[#3A4565]">
            <span className="font-medium">Email send cap per run</span>
            <input type="number" min={0} max={1000} step={1} value={run.email_send_cap} disabled={!migrated || saving === "run"}
              onChange={(e) => setRun({ ...run, email_send_cap: e.target.value === "" ? 0 : Math.trunc(Number(e.target.value)) })}
              className="w-full rounded-md border border-[#D5DBE8] bg-white px-2 py-1.5 text-[13px] text-[#0B1533] transition-colors hover:border-[#B8C1D6] focus-visible:outline-2 focus-visible:outline-[#3B5BDB] disabled:opacity-60" />
            <span className="block text-[11px] text-[#5F6A88]">More people to email than this: no emails go out and it is logged.</span>
          </label>
        </div>
        {errors.run && <p role="alert" className="text-[12px] text-[#C92A2A]">{errors.run}</p>}
        <button type="button" onClick={saveRun} disabled={!migrated || !dirty || saving === "run"}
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
