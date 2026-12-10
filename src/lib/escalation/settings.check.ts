// Task 592 — the escalation_settings row before and after migration 232, and the Settings PATCH validation. Run: npx tsx src/lib/escalation/settings.check.ts
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, parseSettingsRow, SETTINGS_COLS, SETTINGS_COLS_LEGACY } from "./settings";
import { validateSettingsPatch } from "./validate";

// The exact shape the run gets BEFORE migration 232 (the 42703 retry reads only the original three columns): the run must still work.
const before = { go_live_date: "2026-12-21", email_mode: "dry_run" as const, email_send_cap: 30 };
assert.deepEqual(parseSettingsRow(before), { go_live_date: "2026-12-21", email_mode: "dry_run", email_send_cap: 30, ticket_pm_fallback: { mode: "all_pm", profileIds: [] }, email_recipients: "normal", email_only_to: [] }); // 614: before 240 = normal
assert.equal(parseSettingsRow(before).go_live_date, "2026-12-21");
assert.deepEqual(parseSettingsRow(null), DEFAULT_SETTINGS);
assert.deepEqual(parseSettingsRow(undefined).ticket_pm_fallback, { mode: "all_pm", profileIds: [] });
assert.ok(SETTINGS_COLS.startsWith(SETTINGS_COLS_LEGACY) && SETTINGS_COLS.includes("ticket_pm_fallback_profile_ids"));
assert.equal(SETTINGS_COLS_LEGACY, "go_live_date, email_mode, email_send_cap");

// After the migration.
const after = (o: Record<string, unknown>) => parseSettingsRow({ ...before, ...o } as never);
assert.deepEqual(after({ ticket_pm_fallback: "none", ticket_pm_fallback_profile_ids: [] }).ticket_pm_fallback, { mode: "none", profileIds: [] });
assert.deepEqual(after({ ticket_pm_fallback: "named", ticket_pm_fallback_profile_ids: ["a", "b"] }).ticket_pm_fallback, { mode: "named", profileIds: ["a", "b"] });
assert.deepEqual(after({ ticket_pm_fallback: "all_pm", ticket_pm_fallback_profile_ids: ["a"] }).ticket_pm_fallback, { mode: "all_pm", profileIds: [] }, "ids only matter for named");
assert.deepEqual(after({ ticket_pm_fallback: "bogus" }).ticket_pm_fallback, { mode: "all_pm", profileIds: [] });
assert.deepEqual(after({ ticket_pm_fallback: null, ticket_pm_fallback_profile_ids: null }).ticket_pm_fallback, { mode: "all_pm", profileIds: [] });
assert.equal(parseSettingsRow({ go_live_date: null, email_mode: "off", email_send_cap: 5 }).email_send_cap, 5);

// Settings PATCH.
const U = "0b1a2c3d-1111-4222-8333-444455556666";
assert.equal(validateSettingsPatch({ ticket_pm_fallback: "none" }).ok, true);
assert.equal(validateSettingsPatch({ ticket_pm_fallback: "all_pm" }).ok, true);
assert.deepEqual(validateSettingsPatch({ ticket_pm_fallback: "named", ticket_pm_fallback_profile_ids: [U.toUpperCase(), U] }), { ok: true, value: { ticket_pm_fallback: "named", ticket_pm_fallback_profile_ids: [U] } }, "ids are lower-cased then de-duplicated");
assert.equal(validateSettingsPatch({ ticket_pm_fallback: "everyone" }).ok, false);
assert.equal(validateSettingsPatch({ ticket_pm_fallback: 3 }).ok, false);
assert.equal(validateSettingsPatch({ ticket_pm_fallback_profile_ids: ["nope"] }).ok, false);
assert.equal(validateSettingsPatch({ ticket_pm_fallback_profile_ids: "x" }).ok, false);
assert.equal(validateSettingsPatch({ ticket_pm_fallback: "named", ticket_pm_fallback_profile_ids: [] }).ok, false, "named needs someone");
assert.equal(validateSettingsPatch({ ticket_pm_fallback_profile_ids: Array.from({ length: 51 }, (_, i) => `0b1a2c3d-1111-4222-8333-${String(i).padStart(12, "0")}`) }).ok, false);
assert.equal(validateSettingsPatch({ email_mode: "live", email_send_cap: 10 }).ok, true, "the original fields still validate alone");
assert.equal(validateSettingsPatch({}).ok, false);
console.log("escalation settings: all checks passed");
