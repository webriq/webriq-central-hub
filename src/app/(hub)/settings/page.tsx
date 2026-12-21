import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Lock } from "lucide-react";
import { V2_ROUTES } from "@/config/constants";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { historyActor } from "@/lib/settings/history-actor";
import { getSettingsViewer, MIGRATION_MISSING } from "@/lib/test-data";
import { SettingsFields } from "./_settings-fields";
import type { PickerItem } from "./_chip-picker";
import { EscalationRules, type RuleRow, type SettingsRow } from "./_escalation-rules";
import { parseTestTo, TEST_TO_ENV } from "@/lib/escalation/email-test";
import type { SharePerson } from "@/components/share-picker";
import { ProjectScopeEditor } from "../performance/_components/project-scope-editor";
import { RolePermissions, type GridValues, type HistoryEntry } from "./_role-permissions";
import { ROLE_PERMISSIONS_MISSING, TABLE_MISSING, rlsConvertedAreas } from "@/lib/permissions/load";
import type { Scope } from "@/lib/permissions/catalog";
import { DeskTriage } from "./_desk-triage";
import { TicketCheckSettings } from "./_ticket-check";
import { DeskDueTodaySettings } from "./_desk-due-today";
import { getInactiveHubUserIds } from "@/lib/users/status";
import { deskCan } from "@/lib/desk/permissions";
import { parseSettingsRow as parseDueToday, SETTINGS_COLS as DUE_TODAY_COLS, type DueTodaySettings as DueTodayValue } from "@/lib/desk/due-today";
import { DeskReplySettings } from "./_desk-reply";
import { SlaDeadlines, type SlaDeadlinesState } from "./_sla-deadlines";
import { loadSlaVersions } from "@/lib/scorecard/sla-policies";
import { historyLines, latestVersion, type SlaVersion } from "@/lib/scorecard/sla-versions";
import { SLA_SEVERITIES } from "@/lib/scorecard/severity";
import { DEFAULT_SETTINGS as DEFAULT_REPLY_SETTINGS, loadReplySettings } from "@/lib/desk/reply-settings";
import { parseSettingsRow as parseTicketCheck, SETTINGS_COLS as TICKET_CHECK_COLS, type TicketCheckSettings as TicketCheckValue } from "@/lib/desk/ticket-check";
import { ALERT_COLS, DEFAULT_ALERT_RECIPIENTS, isAlertColumnMissing, parseAlertRow, type AlertRecipients } from "@/lib/desk/alert-recipients";
import { DEFAULT_DIGEST_RECIPIENTS, DIGEST_COLS, isDigestColumnMissing, parseDigestRow, type DigestRecipients } from "@/lib/desk/digest-recipients";
import { DEFAULT_THRESHOLD, isTriageMissing, parseMode, parseSwitch, parseThreshold, readTriageSettingsRow, type TriageMode } from "@/lib/desk/triage";
import { resolveSection, SECTION_DESCRIPTION, visibleSections, type SectionKey } from "./_sections";
import { SettingsNav } from "./_settings-nav";

export const metadata: Metadata = { title: "Settings" };

// Task 476 — mark existing users (admins) and companies/projects (admins + Test Users) as test.
// Test records are visible only to Test Users and never count in dashboards or metrics.
// Task 616 — a left sidebar with one section at a time (/settings?section=<key>, see _sections.ts). Only the active section's loader runs.
// A non-admin Test User sees Test data only, also when they ask for an admin section by URL.
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ section?: string | string[] }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const viewer = user ? await getSettingsViewer(user.id) : null;

  if (!viewer || (!viewer.isAdmin && !viewer.isTestUser)) {
    return (
      <div className="px-4 py-6.5 sm:px-8">
        <div className="flex flex-col items-center gap-2 rounded-xl border border-[#E2E7F2] bg-white p-10 text-center">
          <Lock size={20} className="text-[#5F6A88]" aria-hidden />
          <p className="text-[13px] text-[#3A4565]">Settings is available to admins and test users.</p>
        </div>
      </div>
    );
  }

  const sections = visibleSections(viewer.isAdmin);
  const active = resolveSection((await searchParams).section, viewer.isAdmin);

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl px-4 py-6.5 sm:px-8">
      <header className="mb-5">
        <h1 className="text-xl font-bold text-[#0B1533]">Settings</h1>
        <p className="mt-1 text-[13px] text-[#5F6A88]">{SECTION_DESCRIPTION[active]}</p>
      </header>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
        {sections.length > 1 && <SettingsNav sections={sections} active={active} />}
        <div className="min-w-0 flex-1 space-y-5">
          <ActiveSection section={active} isAdmin={viewer.isAdmin} migrated={viewer.migrated} />
        </div>
      </div>
    </div>
  );
}

/** Renders one section and runs only its loader. resolveSection already sent a non-admin to test-data; the isAdmin checks are a second guard. */
async function ActiveSection({ section, isAdmin, migrated }: { section: SectionKey; isAdmin: boolean; migrated: boolean }) {
  if (section === "test-data" || !isAdmin) {
    if (!migrated) return <p role="alert" className="rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">{MIGRATION_MISSING}</p>;
    // Saved selections. adminClient: RLS hides test rows from admins (see api/v2/settings/_gate.ts).
    const [users, companies, projects] = await loadSelections(isAdmin);
    return <SettingsFields isAdmin={isAdmin} users={users} companies={companies} projects={projects} />;
  }
  switch (section) {
    case "permissions": {
      const [grid, rlsDone] = await Promise.all([loadRolePermissions(), rlsConvertedAreas()]);
      return <RolePermissions initial={grid.values} history={grid.history} migrated={grid.migrated} missingText={ROLE_PERMISSIONS_MISSING} rlsConverted={rlsDone} />;
    }
    case "escalation": {
      const escalation = await loadEscalation();
      // Task 613 — test mode for escalation emails (server-only env var), shown to admins next to the email mode. Only the parsed result is passed.
      const emailTest = parseTestTo(process.env[TEST_TO_ENV]);
      return <EscalationRules emailTest={emailTest} recipientsReady={escalation.recipientsReady} rules={escalation.rules} settings={escalation.settings} people={escalation.people} migrated={escalation.migrated} fallbackReady={escalation.fallbackReady} missingText="Migration 228 (escalation) is not applied yet." />;
    }
    case "projects":
      return <ProjectScopeEditor canEdit />;
    case "desk-triage": {
      const triage = await loadDeskTriage();
      return <DeskTriage initial={triage.settings} migrated={triage.migrated} switchesReady={triage.switchesReady} digest={{ ready: triage.digestReady, value: triage.digest, people: triage.people, blocked: triage.blocked }} alerts={{ ready: triage.alertReady, value: triage.alerts, people: triage.people, blocked: triage.blocked }} missingText="Migration 235 (email triage) is not applied yet." />;
    }
    case "ticket-check": {
      const check = await loadTicketCheck();
      return <TicketCheckSettings initial={check.settings} people={check.people} migrated={check.migrated} missingText="Needs migration 245 (ticket check)." />;
    }
    case "desk-reminder": {
      const due = await loadDeskDueToday();
      return <DeskDueTodaySettings initial={due.settings} people={due.people} blocked={due.blocked} migrated={due.migrated} missingText="Needs migration 260 (Desk reminder)." />;
    }
    case "ai-reply": {
      // Task 631 — Settings › AI reply. Session client (migration 256: admins read). Before 256 the controls show the defaults, disabled.
      const reply = await loadReplySettings(await createClient() as never);
      return <DeskReplySettings initial={reply.state === "unavailable" ? DEFAULT_REPLY_SETTINGS : reply.settings} status={reply.state} missingText={reply.state === "unavailable" ? "The AI reply settings could not be read. Reload to try again." : "Needs migration 256 (AI reply settings)."} />;
    }
    case "sla-deadlines":
      return <SlaDeadlines state={await loadSlaDeadlines()} />;
    case "stackshift":
      return <StackShiftTools />;
  }
}

// Task 534 — the admin-only StackShift tools moved here from the Desk sidebar group (routes unchanged;
// each page keeps its own admin guard).
const STACKSHIFT_TOOLS = [
  { label: "StackShift outbox", href: V2_ROUTES.DESK_STACKSHIFT_OUTBOX, description: "Event delivery and replay." },
  { label: "StackShift parity", href: V2_ROUTES.DESK_STACKSHIFT_PARITY, description: "Parity gate evidence and sign-off." },
  { label: "StackShift step-down", href: V2_ROUTES.DESK_STACKSHIFT_STEPDOWN, description: "Desk step-down status and reconcile misses." },
] as const;

function StackShiftTools() {
  return (
    <section aria-labelledby="stackshift-tools" className="rounded-xl border border-[#E2E7F2] bg-white p-5">
      <h2 id="stackshift-tools" className="text-[15px] font-semibold text-[#0B1533]">StackShift tools</h2>
      <p className="mt-1 text-[13px] text-[#5F6A88]">Admin tools for the StackShift ↔ Desk support flow.</p>
      <ul className="mt-3 divide-y divide-[#EDF0F7]">
        {STACKSHIFT_TOOLS.map((t) => (
          <li key={t.href}>
            <Link href={t.href} className="flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-[#F4F6FB] outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/30">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold text-[#0B1533]">{t.label}</span>
                <span className="block text-[12px] text-[#5F6A88]">{t.description}</span>
              </span>
              <ChevronRight size={14} className="shrink-0 text-[#5F6A88]" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function loadSelections(isAdmin: boolean): Promise<[PickerItem[], PickerItem[], PickerItem[]]> {
  const [u, c, p] = await Promise.all([
    isAdmin
      ? adminClient.from("profiles").select("id, full_name").eq("is_test_user", true).order("full_name")
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    adminClient.from("customers").select("customer_id, company_name").eq("is_test", true).order("company_name"),
    adminClient.from("projects").select("id, name, project_id, customer_id").eq("is_test", true).neq("status", "deleted").order("name"),
  ]);
  const userIds = (u.data ?? []).map((r) => r.id);
  const projectCustomerIds = [...new Set((p.data ?? []).map((r) => r.customer_id))];
  const [emails, names] = await Promise.all([
    userIds.length ? adminClient.from("hub_users").select("id, email").in("id", userIds) : Promise.resolve({ data: [] as { id: string; email: string }[] }),
    projectCustomerIds.length
      ? adminClient.from("customers").select("customer_id, company_name").in("customer_id", projectCustomerIds)
      : Promise.resolve({ data: [] as { customer_id: string; company_name: string }[] }),
  ]);
  const emailById = new Map((emails.data ?? []).map((r) => [r.id, r.email]));
  const companyById = new Map((names.data ?? []).map((r) => [r.customer_id, r.company_name]));
  return [
    (u.data ?? []).map((r) => ({ id: r.id, label: r.full_name || emailById.get(r.id) || "Unnamed user", sub: emailById.get(r.id) ?? null })),
    (c.data ?? []).map((r) => ({ id: r.customer_id, label: r.company_name, sub: r.customer_id })),
    (p.data ?? []).map((r) => ({ id: r.id, label: r.name, sub: [r.project_id, companyById.get(r.customer_id)].filter(Boolean).join(" · ") || null })),
  ];
}

// Task 508 — Role permissions grid (admins only). Session client: role_permissions is readable by
// every signed-in user and its history by admins (migration 196 RLS).
async function loadRolePermissions(): Promise<{ values: GridValues; history: HistoryEntry[]; migrated: boolean }> {
  const supabase = await createClient();
  const [rows, hist] = await Promise.all([
    supabase.from("role_permissions").select("role, action, scope, params"),
    supabase.from("role_permissions_history").select("id, role, action, old_scope, new_scope, changed_by, changed_at")
      .order("changed_at", { ascending: false }).limit(50),
  ]);
  if (rows.error) {
    if (!TABLE_MISSING.has(rows.error.code)) console.warn("[settings] role_permissions read failed:", rows.error.message);
    return { values: {}, history: [], migrated: false };
  }
  const values: GridValues = {};
  for (const r of rows.data ?? []) {
    const statuses = (r.params as { statuses?: string[] } | null)?.statuses ?? null;
    (values[r.action] ??= {})[r.role] = { scope: r.scope as Scope, statuses };
  }
  const byIds = [...new Set((hist.data ?? []).map((h) => h.changed_by).filter((id): id is string => !!id))];
  const { data: people } = byIds.length
    ? await supabase.from("profiles").select("id, full_name").in("id", byIds)
    : { data: [] as { id: string; full_name: string | null }[] };
  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  return {
    values,
    history: (hist.data ?? []).map((h) => ({
      id: h.id, role: h.role, action: h.action, oldScope: h.old_scope, newScope: h.new_scope,
      by: historyActor(h.changed_by, nameById), at: h.changed_at,
    })),
    migrated: true,
  };
}

// Task 638 — Settings › SLA deadlines. Session client (migration 257 RLS: staff read). A missing table = "not set up yet"; any other read error is shown as an
// error, never as the starting values.
async function loadSlaDeadlines(): Promise<SlaDeadlinesState> {
  const supabase = await createClient();
  let versions: SlaVersion[] | null;
  try { versions = await loadSlaVersions(supabase as never); } catch (e) {
    console.error("[settings] sla_policy_versions read failed:", e instanceof Error ? e.message : e);
    return { kind: "unavailable" };
  }
  if (versions === null) return { kind: "not_migrated" };
  const current = SLA_SEVERITIES.map((s) => latestVersion(versions, s));
  if (current.some((v) => v === null)) return { kind: "unavailable" };
  const ids = [...new Set(versions.map((v) => v.set_by).filter((id): id is string => !!id))];
  const { data: people } = ids.length ? await supabase.from("profiles").select("id, full_name").in("id", ids) : { data: [] as { id: string; full_name: string | null }[] };
  const names = new Map((people ?? []).filter((p) => p.full_name?.trim()).map((p) => [p.id, p.full_name as string]));
  const lines = historyLines(versions, names);
  return { kind: "ok", current: current as SlaVersion[], history: lines.slice(0, 50), historyTotal: lines.length };
}

// Task 524 — Escalation rules (admins only). Session client: escalation_rules / escalation_settings are readable by staff (migration 228 RLS).
// The people list for the Share Picker is every non-client profile (adminClient: profiles RLS limits other staff's rows; id, name, role, avatar only).
const SHARE_ROLE: Record<string, { role: string; label: string }> = {
  pm: { role: "all_pm", label: "PM" }, developer: { role: "all_developers", label: "Developer" },
  admin: { role: "admin", label: "Admin" }, super_admin: { role: "super_admin", label: "Super Admin" }, hr: { role: "hr", label: "HR" }, marketing: { role: "marketing", label: "Marketing" },
};
async function loadEscalation(): Promise<{ rules: RuleRow[]; settings: SettingsRow | null; people: SharePerson[]; migrated: boolean; fallbackReady: boolean; recipientsReady: boolean }> {
  const supabase = await createClient();
  // Task 592: migration 232's columns may not exist yet (42703 / PGRST204): read the original three and show the fallback control disabled.
  // Task 614: the same for migration 240 (email_recipients / email_only_to): the "Send to" option is hidden with "Needs migration 240".
  let fallbackReady = true;
  let recipientsReady = true;
  const missingCol = (e: { code: string } | null) => !!e && ["42703", "PGRST204"].includes(e.code);
  const [rules, settings240] = await Promise.all([
    supabase.from("escalation_rules").select("level, recipient_roles, recipient_profile_ids, channels, is_active"),
    supabase.from("escalation_settings").select("go_live_date, email_mode, email_send_cap, ticket_pm_fallback, ticket_pm_fallback_profile_ids, email_recipients, email_only_to").maybeSingle(),
  ]);
  let settings: { data: unknown; error: { code: string; message: string } | null } = settings240;
  if (missingCol(settings.error)) {
    recipientsReady = false;
    settings = await supabase.from("escalation_settings").select("go_live_date, email_mode, email_send_cap, ticket_pm_fallback, ticket_pm_fallback_profile_ids").maybeSingle();
  }
  if (missingCol(settings.error)) {
    fallbackReady = false;
    settings = await supabase.from("escalation_settings").select("go_live_date, email_mode, email_send_cap").maybeSingle();
  }
  if (rules.error || settings.error) {
    const err = rules.error ?? settings.error;
    if (!err || !["42P01", "PGRST205"].includes(err.code)) console.warn("[settings] escalation read failed:", err?.message);
    return { rules: [], settings: null, people: [], migrated: false, fallbackReady, recipientsReady };
  }
  const { data: profiles } = await adminClient.from("profiles").select("id, full_name, role, avatar_url").neq("role", "client").order("full_name");
  const order = ["stale", "high_risk", "critical", "overdue", "all_hands"];
  return {
    rules: ((rules.data ?? []) as RuleRow[]).sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level)),
    settings: settings.data as SettingsRow | null,
    migrated: true,
    fallbackReady,
    recipientsReady,
    people: (profiles ?? []).map((p) => ({
      id: p.id, name: p.full_name ?? "Unnamed user", role: SHARE_ROLE[p.role]?.role ?? p.role, roleLabel: SHARE_ROLE[p.role]?.label ?? p.role, avatarUrl: p.avatar_url,
    })),
  };
}

// Task 596 — Desk triage switch (admins only). Session client: desk_triage_settings is readable by staff with desk.view_inbox (migration 235 RLS).
// Task 630: the two Live switches come with migration 255. When their columns are missing the mode and threshold are still read and saved
// (`switchesReady` false = the two switches are shown disabled, both on).
type DeskTriageSettings = { mode: TriageMode; threshold: number; aiPriority: boolean; moodAlerts: boolean };
// Task 646: the digest recipients (migration 262) are read on their own; before 262 `digestReady` is false and the picker is disabled showing the default.
type DigestState = { digestReady: boolean; digest: DigestRecipients; alertReady: boolean; alerts: AlertRecipients; people: SharePerson[]; blocked: Record<string, "deactivated" | "no_access"> };
async function loadDeskTriage(): Promise<{ settings: DeskTriageSettings; migrated: boolean; switchesReady: boolean } & DigestState> {
  const supabase = await createClient();
  const { row, error, switchesReady } = await readTriageSettingsRow(
    async (cols) => (await supabase.from("desk_triage_settings").select(cols).maybeSingle()) as unknown as { data: unknown; error: unknown },
  );
  if (error) {
    if (!isTriageMissing(error)) console.warn("[settings] desk triage read failed:", (error as { message?: string }).message);
    return { settings: { mode: "off", threshold: DEFAULT_THRESHOLD, aiPriority: true, moodAlerts: true }, migrated: false, switchesReady: false, digestReady: false, digest: DEFAULT_DIGEST_RECIPIENTS, alertReady: false, alerts: DEFAULT_ALERT_RECIPIENTS, people: [], blocked: {} };
  }
  const { data: digestRow, error: digestError } = await (supabase as unknown as { from: (t: string) => { select: (c: string) => { maybeSingle: () => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> } } })
    .from("desk_triage_settings").select(DIGEST_COLS).maybeSingle();
  if (digestError && !isDigestColumnMissing(digestError)) console.warn("[settings] desk triage digest recipients read failed:", digestError.message);
  const digestReady = !digestError;
  // Task 649: the mood alert recipients (migration 263) are read on their own too; before 263 `alertReady` is false and that picker is disabled showing the default.
  const { data: alertRow, error: alertError } = await (supabase as unknown as { from: (t: string) => { select: (c: string) => { maybeSingle: () => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> } } })
    .from("desk_triage_settings").select(ALERT_COLS).maybeSingle();
  if (alertError && !isAlertColumnMissing(alertError)) console.warn("[settings] desk triage alert recipients read failed:", alertError.message);
  const alertReady = !alertError;
  const { people, blocked } = digestReady || alertReady ? await loadDeskPeople() : { people: [], blocked: {} };
  return {
    settings: { mode: parseMode(row?.mode), threshold: parseThreshold(row?.nonticket_threshold), aiPriority: parseSwitch(row?.ai_priority), moodAlerts: parseSwitch(row?.mood_alerts) },
    migrated: true,
    switchesReady,
    digestReady,
    alertReady,
    alerts: alertReady ? parseAlertRow(alertRow as Record<string, unknown> | null) : DEFAULT_ALERT_RECIPIENTS,
    digest: digestReady ? parseDigestRow(digestRow as Record<string, unknown> | null) : DEFAULT_DIGEST_RECIPIENTS,
    people,
    blocked,
  };
}

// Task 625 — Ticket check settings (admins only). Session client: ticket_check_settings is readable by admins (migration 245 RLS). Before 245 the
// section shows "Needs migration 245" with every control disabled. People for the Share Picker: every non-client profile (adminClient: profiles RLS
// limits other staff's rows; id, name, role, avatar only), with PMs and admins carrying this section's own role values.
const TICKET_CHECK_ROLE: Record<string, { role: string; label: string }> = {
  pm: { role: "all_pm", label: "PM" }, developer: { role: "developer", label: "Developer" }, admin: { role: "admins", label: "Admin" },
  super_admin: { role: "admins", label: "Super Admin" }, hr: { role: "hr", label: "HR" }, marketing: { role: "marketing", label: "Marketing" },
};
async function loadTicketCheck(): Promise<{ settings: TicketCheckValue; people: SharePerson[]; migrated: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("ticket_check_settings").select(TICKET_CHECK_COLS).maybeSingle();
  if (error) {
    if (!["42P01", "42703", "PGRST205", "PGRST204"].includes(error.code)) console.warn("[settings] ticket check read failed:", error.message);
    return { settings: parseTicketCheck(null), people: [], migrated: false };
  }
  const { data: profiles } = await adminClient.from("profiles").select("id, full_name, role, avatar_url").neq("role", "client").order("full_name");
  return {
    settings: parseTicketCheck(data as Record<string, unknown> | null),
    migrated: true,
    people: (profiles ?? []).map((p) => ({
      id: p.id, name: p.full_name ?? "Unnamed user", role: TICKET_CHECK_ROLE[p.role]?.role ?? p.role, roleLabel: TICKET_CHECK_ROLE[p.role]?.label ?? p.role, avatarUrl: p.avatar_url,
    })),
  };
}

// Task 641 — Desk reminder settings (admins only). Session client: desk_due_today_settings is readable by admins (migration 260 RLS). Before 260 the section shows
// "Needs migration 260" with every control disabled. People for the Share Picker as in Ticket check (adminClient: id, name, role, avatar only); deactivated staff are
// marked inactive (never offered), and `blocked` lists people the run skips: deactivated (hub_users.status, as the run reads it) or a role that can't open Desk › Inbox (can(), through loadPermissions);
// the section says so next to their name.
async function loadDeskDueToday(): Promise<{ settings: DueTodayValue; people: SharePerson[]; blocked: Record<string, "deactivated" | "no_access">; migrated: boolean }> {
  const supabase = await createClient();
  const { data, error } = await (supabase as unknown as { from: (t: string) => { select: (c: string) => { maybeSingle: () => PromiseLike<{ data: unknown; error: { code: string; message: string } | null }> } } })
    .from("desk_due_today_settings").select(DUE_TODAY_COLS).maybeSingle();
  if (error) {
    if (!["42P01", "42703", "PGRST205", "PGRST204"].includes(error.code)) console.warn("[settings] desk reminder read failed:", error.message);
    return { settings: parseDueToday(null), people: [], blocked: {}, migrated: false };
  }
  const { people, blocked } = await loadDeskPeople();
  return { settings: parseDueToday(data as Record<string, unknown> | null), migrated: true, blocked, people };
}
// Task 646 — the Share Picker people and the "won't receive it" map, shared by Desk reminder (641) and Desk triage (the digest recipients). Moved out of loadDeskDueToday unchanged.
async function loadDeskPeople(): Promise<{ people: SharePerson[]; blocked: Record<string, "deactivated" | "no_access"> }> {
  const { data: profiles } = await adminClient.from("profiles").select("id, full_name, role, avatar_url").neq("role", "client").order("full_name");
  const inactive = await getInactiveHubUserIds();
  const canByRole = new Map<string, boolean>();
  for (const role of new Set((profiles ?? []).map((p) => p.role))) canByRole.set(role, await deskCan(role, "desk.view_inbox"));
  return {
    blocked: Object.fromEntries((profiles ?? []).flatMap((p): [string, "deactivated" | "no_access"][] => inactive.has(p.id) ? [[p.id, "deactivated"]] : canByRole.get(p.role) !== true ? [[p.id, "no_access"]] : [])),
    people: (profiles ?? []).map((p) => ({
      id: p.id, name: p.full_name ?? "Unnamed user", role: DUE_TODAY_ROLE[p.role]?.role ?? p.role, roleLabel: DUE_TODAY_ROLE[p.role]?.label ?? p.role, avatarUrl: p.avatar_url, inactive: inactive.has(p.id),
    })),
  };
}
const DUE_TODAY_ROLE: Record<string, { role: string; label: string }> = {
  pm: { role: "all_pm", label: "PM" }, developer: { role: "developer", label: "Developer" }, admin: { role: "admins", label: "Admin" },
  super_admin: { role: "admins", label: "Super Admin" }, hr: { role: "hr", label: "HR" }, marketing: { role: "marketing", label: "Marketing" },
};
