// Task 534 — pure-logic checks for src/lib/projects/at-risk.ts. Run: npx tsx _docs/task/534-at-risk.check.ts
import assert from "node:assert/strict";
import { isProjectAtRisk, isTicketStale, riskReasons, type ProjectRiskSignals } from "../../src/lib/projects/at-risk";

const base: ProjectRiskSignals = { status: "in_progress", overdueTasks: 0, staleTickets: 0, recentActivity: true, createdRecently: false };

assert.equal(isProjectAtRisk(base), false, "healthy project");
assert.deepEqual(riskReasons({ ...base, overdueTasks: 2 }), ["overdue_tasks"]);
assert.deepEqual(riskReasons({ ...base, staleTickets: 1 }), ["stale_tickets"]);
assert.deepEqual(riskReasons({ ...base, recentActivity: false }), ["inactive"]);
assert.deepEqual(riskReasons({ ...base, recentActivity: false, createdRecently: true }), [], "new project is not inactive");
assert.deepEqual(riskReasons({ ...base, status: "draft", recentActivity: false }), [], "draft is never inactive");
assert.deepEqual(riskReasons({ ...base, status: "draft", overdueTasks: 1 }), ["overdue_tasks"], "draft with overdue task");
for (const status of ["completed", "on_hold", "archived"] as const) {
  assert.equal(isProjectAtRisk({ ...base, status, overdueTasks: 5, staleTickets: 5, recentActivity: false }), false, `${status} not monitored`);
}
assert.deepEqual(riskReasons({ ...base, overdueTasks: 1, staleTickets: 1, recentActivity: false }), ["overdue_tasks", "stale_tickets", "inactive"]);

const now = new Date("2026-12-04T12:00:00Z");
const today = "2026-12-04";
assert.equal(isTicketStale({ due_date: "2026-12-03", updated_at: now.toISOString(), created_at: now.toISOString() }, today, now), true, "overdue ticket");
assert.equal(isTicketStale({ due_date: "2026-12-04", updated_at: "2026-12-03T12:00:00Z", created_at: "2026-11-01T00:00:00Z" }, today, now), false, "due today, updated yesterday");
assert.equal(isTicketStale({ due_date: null, updated_at: "2026-11-30T11:00:00Z", created_at: "2026-11-01T00:00:00Z" }, today, now), true, "untouched > 3 days");
assert.equal(isTicketStale({ due_date: null, updated_at: null, created_at: "2026-12-02T00:00:00Z" }, today, now), false, "falls back to created_at");

console.log("534 at-risk checks: PASS");
