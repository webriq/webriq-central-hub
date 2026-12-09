// Task 524 — run with `npx tsx src/lib/escalation/list.check.ts`.
import { countsByLevel, neverReaches, noChannels, stillRaised, visibleRows } from "./list";
import { validateRulePatch, validateSettingsPatch } from "./validate";
import type { Rule } from "./plan";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const rows = [
  { id: "a", projectId: "P1", isTest: false, level: "critical" as const },
  { id: "b", projectId: "P2", isTest: false, level: "overdue" as const },
  { id: "c", projectId: null, isTest: false, level: "all_hands" as const },
  { id: "d", projectId: "P1", isTest: true, level: "critical" as const },
];
const ids = (v: { rows: { id: string }[] }) => v.rows.map((r) => r.id);
eq("unrestricted viewer, not a test user: test row dropped and not counted", [ids(visibleRows(rows, null, false)), visibleRows(rows, null, false).hidden_count], [["a", "b", "c"], 0]);
eq("test user sees the test row too", ids(visibleRows(rows, null, true)), ["a", "b", "c", "d"]);
eq("developer on P1: P2 hidden and counted, ticket (no project) shown", [ids(visibleRows(rows, new Set(["P1"]), false)), visibleRows(rows, new Set(["P1"]), false).hidden_count], [["a", "c"], 1]);
eq("empty filter (client / unknown role): only projectless rows, rest hidden", [ids(visibleRows(rows, new Set(), false)), visibleRows(rows, new Set(), false).hidden_count], [["c"], 2]);
eq("counts per level come from the visible rows", countsByLevel(visibleRows(rows, new Set(["P1"]), false).rows), { stale: 0, high_risk: 0, critical: 1, overdue: 0, all_hands: 1 });

const rule = (o: Partial<Rule>): Rule => ({ level: "critical", recipient_roles: [], recipient_profile_ids: [], channels: ["in_app"], is_active: true, ...o });
eq("missing rule never reaches", neverReaches(undefined, "task"), true);
eq("inactive rule never reaches", neverReaches(rule({ is_active: false, recipient_roles: ["all_pm"] }), "task"), true);
// Task 592: a ticket's assigned_pm reaches the customer's PMs (or the fallback), so it is "possible"; project_owner_pm alone still reaches nobody.
eq("ticket + assigned_pm → possible (customer PMs)", neverReaches(rule({ recipient_roles: ["assigned_pm", "project_owner_pm"] }), "inbox"), false);
eq("ticket + project_owner_pm only → nobody", neverReaches(rule({ recipient_roles: ["project_owner_pm"] }), "inbox"), true);
eq("ticket + assignees → possible", neverReaches(rule({ recipient_roles: ["assignees"] }), "inbox"), false);
eq("ticket + all_pm → reaches", neverReaches(rule({ recipient_roles: ["assigned_pm", "all_pm"] }), "inbox"), false);
eq("ticket + a named person → reaches", neverReaches(rule({ recipient_profile_ids: ["x"] }), "inbox"), false);
eq("task + assigned_pm → possible", neverReaches(rule({ recipient_roles: ["assigned_pm"] }), "task"), false);
eq("empty rule → nobody", neverReaches(rule({}), "task"), true);
eq("no channels flagged", [noChannels(rule({ channels: [] })), noChannels(rule({}))], [true, false]);

const U = "11111111-1111-4111-8111-111111111111";
eq("rule patch: valid", validateRulePatch({ level: "stale", recipient_roles: ["all_pm"], recipient_profile_ids: [U.toUpperCase()], channels: ["email"], is_active: false }),
  { ok: true, value: { level: "stale", recipient_roles: ["all_pm"], recipient_profile_ids: [U], channels: ["email"], is_active: false } });
eq("rule patch: bad level", validateRulePatch({ level: "panic", is_active: true }).ok, false);
eq("rule patch: bad role", validateRulePatch({ level: "stale", recipient_roles: ["boss"] }).ok, false);
eq("rule patch: bad channel", validateRulePatch({ level: "stale", channels: ["cliq"] }).ok, false);
eq("rule patch: bad profile id", validateRulePatch({ level: "stale", recipient_profile_ids: ["nope"] }).ok, false);
eq("rule patch: too many people", validateRulePatch({ level: "stale", recipient_profile_ids: Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`) }).ok, false);
eq("rule patch: non-boolean is_active", validateRulePatch({ level: "stale", is_active: "yes" }).ok, false);
eq("rule patch: nothing to change", validateRulePatch({ level: "stale" }).ok, false);
eq("rule patch: not an object", validateRulePatch(null).ok, false);
eq("rule patch: duplicates collapse", (validateRulePatch({ level: "stale", recipient_roles: ["all_pm", "all_pm"] }) as { value: { recipient_roles: string[] } }).value.recipient_roles, ["all_pm"]);
eq("settings: valid", validateSettingsPatch({ go_live_date: "2027-01-04", email_mode: "dry_run", email_send_cap: 30 }), { ok: true, value: { go_live_date: "2027-01-04", email_mode: "dry_run", email_send_cap: 30 } });
eq("settings: null go-live turns it off", validateSettingsPatch({ go_live_date: null }), { ok: true, value: { go_live_date: null } });
eq("settings: impossible date", validateSettingsPatch({ go_live_date: "2027-02-30" }).ok, false);
eq("settings: not a date", validateSettingsPatch({ go_live_date: "soon" }).ok, false);
eq("settings: bad mode", validateSettingsPatch({ email_mode: "maybe" }).ok, false);
eq("settings: negative cap", validateSettingsPatch({ email_send_cap: -1 }).ok, false);
eq("settings: fractional cap", validateSettingsPatch({ email_send_cap: 1.5 }).ok, false);
eq("settings: huge cap", validateSettingsPatch({ email_send_cap: 100000 }).ok, false);
eq("settings: string cap", validateSettingsPatch({ email_send_cap: "30" }).ok, false);
eq("settings: empty", validateSettingsPatch({}).ok, false);

// ── stillRaised: items cleared since the run are neither listed nor counted (task 587) ──
{
  const mk = (id: string, entityType: "task" | "inbox", status: string, level: "critical" | "high_risk" | "overdue") => ({ id, entityType, status, level, projectId: null, isTest: false });
  const mixed = [
    mk("t-open", "task", "in_progress", "high_risk"), mk("t-qa", "task", "ready_for_qa", "high_risk"), mk("t-done", "task", "Done", "overdue"),
    mk("k-open", "inbox", "open", "critical"), mk("k-hold", "inbox", "on_hold", "high_risk"), mk("k-closed", "inbox", "closed", "critical"), mk("k-Closed", "inbox", "Closed", "high_risk"),
    mk("k-done", "inbox", "done", "high_risk"),
  ];
  const live = stillRaised(mixed);
  eq("stillRaised keeps open items, drops cleared tasks and closed tickets", live.map((r) => r.id), ["t-open", "k-open", "k-hold", "k-done"]);
  eq("counts come from the live rows only", countsByLevel(live), { stale: 0, high_risk: 3, critical: 1, overdue: 0, all_hands: 0 });
  eq("stillRaised on nothing", stillRaised([]), []);
}

if (failed) { console.log(`escalation list: ${failed} FAILED`); process.exit(1); }
console.log("escalation list: all checks passed");
