// Task 616 — Settings sidebar sections. Run: node_modules/.bin/tsx _docs/task/616-settings-sections.check.ts (pure: no database, no AI)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveSection, SECTION_DESCRIPTION, sectionHref, SETTINGS_SECTIONS, visibleSections } from "../../src/app/(hub)/settings/_sections";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("PASS", name); };

ok("order and keys", () => {
  assert.deepEqual(SETTINGS_SECTIONS.map((s) => s.key), ["test-data", "permissions", "escalation", "projects", "desk-triage", "ticket-check", "desk-reminder", "sla-deadlines", "ai-reply", "stackshift"]);
  for (const s of SETTINGS_SECTIONS) assert.ok(SECTION_DESCRIPTION[s.key], s.key);
  assert.equal(sectionHref("projects"), "/settings?section=projects");
});
ok("admins see every section; a non-admin Test User sees Test data only", () => {
  assert.equal(visibleSections(true).length, 10);
  assert.deepEqual(visibleSections(false).map((s) => s.key), ["test-data"]);
});
ok("resolveSection: requested, missing, unknown, array, and admin-only for a non-admin", () => {
  assert.equal(resolveSection("escalation", true), "escalation");
  assert.equal(resolveSection(undefined, true), "test-data", "no section: the first");
  assert.equal(resolveSection("", true), "test-data");
  assert.equal(resolveSection("nope", true), "test-data", "unknown: the first");
  assert.equal(resolveSection(["desk-triage", "escalation"], true), "desk-triage", "repeated param: the first");
  for (const k of ["permissions", "escalation", "projects", "desk-triage", "ticket-check", "desk-reminder", "sla-deadlines", "ai-reply", "stackshift"]) assert.equal(resolveSection(k, false), "test-data", `non-admin asking for ${k}`);
  assert.equal(resolveSection("test-data", false), "test-data");
});
ok("page: only the active section's loader runs, and admin sections are guarded twice", () => {
  const page = readFileSync("src/app/(hub)/settings/page.tsx", "utf8");
  const main = page.slice(page.indexOf("export default async function SettingsPage"), page.indexOf("async function ActiveSection"));
  for (const fn of ["loadSelections(", "loadRolePermissions(", "loadEscalation(", "loadDeskTriage(", "loadTicketCheck(", "loadDeskDueToday(", "rlsConvertedAreas("]) {
    assert.ok(!main.includes(fn), `${fn} is not called by the page itself`);
    assert.equal(page.split(fn).length - 1, fn === "rlsConvertedAreas(" ? 1 : 2, `${fn} called once (plus its definition)`);
  }
  assert.ok(page.includes('if (section === "test-data" || !isAdmin) {'), "a non-admin always gets Test data");
  assert.ok(page.includes("resolveSection((await searchParams).section, viewer.isAdmin)"));
});
ok("nav: links with aria-current, sticky on lg (task 648), scrollable pills below it", () => {
  const nav = readFileSync("src/app/(hub)/settings/_settings-nav.tsx", "utf8");
  assert.equal(nav.split('aria-current={on ? "page" : undefined}').length - 1, 2);
  assert.ok(nav.includes("lg:sticky lg:top-6"));
  assert.ok(nav.includes("overflow-x-auto") && nav.includes("lg:hidden") && nav.includes("hidden space-y-1"));
  assert.ok(!/bg-background|dark:/.test(nav));
});
ok("Team Performance link goes to Projects that count", () => {
  const ed = readFileSync("src/app/(hub)/performance/_components/project-scope-editor.tsx", "utf8");
  assert.ok(ed.includes('href="/settings?section=projects"'));
});
console.log(`616 settings sections check: ${n} ok`);
