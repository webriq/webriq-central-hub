// Task 513 — severity mapping covers every value of the three source vocabularies (A2).
// Run: npx tsx src/lib/scorecard/severity.check.ts
import assert from "node:assert/strict";
import { SLA_SEVERITIES, toSlaSeverity } from "./severity";

const INBOX = [["low", "low"], ["normal", "normal"], ["high", "high"], ["critical", "critical"]] as const; // inbox.priority check constraint
const TICKET = [["None", "low"], ["Minor", "normal"], ["Major", "high"], ["Critical", "critical"], ["Show stopper", "critical"]] as const; // tickets.severity
const TASK = [["LOW", "low"], ["NORMAL", "normal"], ["HIGH", "high"], ["CRITICAL", "critical"]] as const; // tasks.priority

let n = 0;
for (const [v, want] of INBOX) { assert.equal(toSlaSeverity("inbox", v), want, `inbox ${v}`); n++; }
for (const [v, want] of TICKET) { assert.equal(toSlaSeverity("ticket", v), want, `ticket ${v}`); n++; }
for (const [v, want] of TASK) { assert.equal(toSlaSeverity("task", v), want, `task ${v}`); n++; }
// Every output is one of the four, and every SLA severity is reachable from the inbox values.
for (const [, want] of [...INBOX, ...TICKET, ...TASK]) assert.ok(SLA_SEVERITIES.includes(want));
assert.deepEqual([...new Set(INBOX.map(([, w]) => w))].sort(), [...SLA_SEVERITIES].sort());
// Unknown / null / empty → normal; case and spaces don't matter; sources don't leak into each other.
for (const src of ["inbox", "ticket", "task"] as const) {
  for (const v of [null, undefined, "", "  ", "medium", "urgent", "Blocker"]) { assert.equal(toSlaSeverity(src, v as string | null | undefined), "normal", `${src} unknown ${String(v)}`); n++; }
}
assert.equal(toSlaSeverity("ticket", " show STOPPER "), "critical");
assert.equal(toSlaSeverity("ticket", "high"), "normal", "ticket map does not accept inbox words");
assert.equal(toSlaSeverity("inbox", "Major"), "normal", "inbox map does not accept ticket words");
console.log(`513 severity: all checks passed (${n} cases)`);
