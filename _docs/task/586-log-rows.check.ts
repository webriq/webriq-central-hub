// Task 586 — normaliseLogRow: run with `npx tsx _docs/task/586-log-rows.check.ts`.
import { normaliseLogRow, type LogRow } from "../../src/lib/escalation/log-rows";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };

const base = { scope: "daily", email_mode: "dry_run" };
const U = "00000000-0000-0000-0000-000000000001";
const batch: LogRow[] = [
  { ...base, kind: "raise", entity_type: "task", entity_id: U, old_level: null, new_level: "high_risk", recipient_ids: [U], channels: ["in_app"], dry_run: false },
  { ...base, kind: "email", recipient_ids: [U], channels: ["email"], dry_run: true, detail: { items: 2 } },
  { ...base, kind: "cap_exceeded", dry_run: false, detail: { recipients: 9, cap: 5 } },
  { ...base, kind: "run", dry_run: false, detail: { evaluated: 5 } },
  { ...base, kind: "raise", status: "failed", recipient_ids: [U], channels: ["in_app"], dry_run: false, detail: { error: "x" } },
  { ...base, kind: "run", status: "failed", dry_run: false, detail: { error: "y" } },
  { ...base, kind: "digest", recipient_id: U, digest_day: "2026-12-09", recipient_ids: [U], channels: ["in_app", "email"], dry_run: false, detail: { items: 3 } },
];
const out = batch.map(normaliseLogRow);
const keys = (r: LogRow) => Object.keys(r).sort().join(",");
ok("same key set on every row", out.every((r) => keys(r) === keys(out[0])));
ok("no undefined values", out.every((r) => Object.values(r).every((v) => v !== undefined)));
const NOT_NULL = ["scope", "kind", "recipient_ids", "channels", "status", "dry_run", "detail"];
ok("no null in NOT NULL columns", out.every((r) => NOT_NULL.every((k) => r[k] !== null && r[k] !== undefined)));
ok("raise without detail gets {}", JSON.stringify(out[0].detail) === "{}");
ok("run row gets recipient_ids [] and channels []", JSON.stringify(out[3].recipient_ids) === "[]" && JSON.stringify(out[3].channels) === "[]");
ok("status defaults ok, failed kept", out[0].status === "ok" && out[4].status === "failed" && out[5].status === "failed");
ok("nullable columns become null", out[3].entity_id === null && out[3].recipient_id === null && out[3].digest_day === null);
ok("explicit values kept", out[0].entity_id === U && out[0].new_level === "high_risk" && out[1].dry_run === true && JSON.stringify(out[2].detail) === '{"recipients":9,"cap":5}');
ok("digest row passes through unchanged", out[6].recipient_id === U && out[6].digest_day === "2026-12-09" && out[6].kind === "digest" && JSON.stringify(out[6].detail) === '{"items":3}' && JSON.stringify(out[6].channels) === '["in_app","email"]');
ok("never sends run_at or id", out.every((r) => !("run_at" in r) && !("id" in r)));
ok("input not mutated", !("detail" in batch[0]));
if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log("all ok");
