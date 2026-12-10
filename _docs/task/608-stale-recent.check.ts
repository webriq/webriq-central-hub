// Task 608 — Stale only for tasks with activity in the last 30 days. Run with `npx tsx _docs/task/608-stale-recent.check.ts`.
// Pure: riskLevel() and shouldAlert() from src/lib/scorecard/escalation.ts, plus a source read of run.ts for the wiring.
import { readFileSync } from "node:fs";
import {
  ESCALATION_RULES, STALE_AFTER_BUSINESS_DAYS, STALE_IGNORE_AFTER_DAYS, activeWithinStaleWindow, riskLevel, shouldAlert, type TaskItem,
} from "../../src/lib/scorecard/escalation";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"} ${name}`); if (!cond) fails++; };
const M = (s: string) => new Date(`${s}+08:00`); // Manila wall time
const holidays = new Set<string>();

// run.ts floors the stale clock at go-live (2026-12-08 00:00 Manila) and, since 608, also passes the real last activity.
const GO_LIVE_FLOOR = M("2026-12-08T00:00:00").getTime();
const task = (real: string, o: Partial<TaskItem> = {}): TaskItem => {
  const r = M(real).getTime();
  return {
    kind: "task", status: "in_progress", committed: null, createdAt: M("2026-05-01T09:00:00").toISOString(),
    lastActivityAt: new Date(Math.max(r, GO_LIVE_FLOOR)).toISOString(), realLastActivityAt: new Date(r).toISOString(), ...o,
  };
};
const THU = M("2026-12-10T07:00:30"); // the run that flooded
const WED = M("2026-12-09T07:00:30");

ok("constants: 2 business days idle, 30 days window", STALE_AFTER_BUSINESS_DAYS === 2 && STALE_IGNORE_AFTER_DAYS === 30);

// ── The brief's cases ────────────────────────────────────────────────────────
ok("idle 3 business days, last activity 10 days ago → stale", riskLevel(task("2026-11-30T10:00:00"), THU, holidays) === "stale");
ok("activity Tue Dec 8 10:00 → stale exactly 2 business days later (Thu 10:00), not a minute before", riskLevel(task("2026-12-08T10:00:00"), M("2026-12-10T10:00:30"), holidays) === "stale" && riskLevel(task("2026-12-08T10:00:00"), M("2026-12-10T09:59:00"), holidays) === null);
ok("last activity 31 days ago → not stale", riskLevel(task("2026-11-09T10:00:00"), THU, holidays) === null);
ok("abandoned since June → not stale", riskLevel(task("2026-06-15T10:00:00"), THU, holidays) === null);
ok("overdue + 40 days idle → overdue (due levels unchanged)", riskLevel(task("2026-10-31T10:00:00", { committed: "2026-12-01" }), THU, holidays) === "overdue");
ok("due tomorrow + 40 days idle → critical", riskLevel(task("2026-10-31T10:00:00", { committed: "2026-12-11" }), THU, holidays) === "critical");

// ── The 30-day boundary (Manila calendar dates) ──────────────────────────────
ok("exactly 30 days ago (Nov 10, Manila) → still stale", riskLevel(task("2026-11-10T00:00:01"), THU, holidays) === "stale");
ok("31 days ago by a minute (Nov 9 23:59 Manila) → not stale", riskLevel(task("2026-11-09T23:59:00"), THU, holidays) === null);
ok("boundary uses the Manila date, not UTC (Nov 10 07:00 Manila = Nov 9 23:00 UTC) → 30 days", activeWithinStaleWindow(M("2026-11-10T07:00:00").toISOString(), THU));
ok("invalid time → not active", !activeWithinStaleWindow("not a date", THU));

// ── Why the real time matters: the go-live floor ─────────────────────────────
const juneFloorOnly = task("2026-06-15T10:00:00", { realLastActivityAt: undefined });
ok("the floored time alone (Dec 8) would look recent and flag a June task (the Dec 10 flood)", riskLevel(juneFloorOnly, THU, holidays) === "stale");
ok("Dec 9 07:00: the floored clock (Dec 8 00:00 + 2 business days = Dec 10 07:00) had not run out yet", riskLevel(juneFloorOnly, WED, holidays) === null);
ok("no realLastActivityAt and no floor: falls back to lastActivityAt ?? createdAt", riskLevel({ kind: "task", status: "in_progress", committed: null, lastActivityAt: null, createdAt: M("2026-12-01T09:00:00").toISOString() }, THU, holidays) === "stale");

// ── The next run: stored stale → null tells nobody ───────────────────────────
const before = "stale" as const;
const after = riskLevel(task("2026-06-15T10:00:00"), M("2026-12-11T07:00:30"), holidays);
ok("Fri run: a stored stale on a June task becomes null", after === null);
ok("stale → null is a change, not an alert (shouldAlert false)", before !== after && !shouldAlert(before, after));
ok("any level → null never alerts", (["stale", "high_risk", "critical", "overdue", "all_hands"] as const).every((l) => !shouldAlert(l, null)));

const run = readFileSync("src/lib/escalation/run.ts", "utf8");
ok("run.ts: notices come only from raises (shouldAlert) and the overdue digest", run.includes("const raises = changed.filter((e) => shouldAlert(e.old, e.next));")
  && ((a) => a.includes("...raises.filter(") && a.includes("e.overdueNow") && !a.includes("changed."))(run.slice(run.indexOf("const alertSet"), run.indexOf("if (opts.dryRun && alertSet"))));
ok("run.ts: the real, unfloored activity goes on the item", run.includes("realLastActivityAt = la;") && run.includes("lastActivityAt, realLastActivityAt, createdAt: t.created_at"));
ok("run.ts: a task holding a stored level is still evaluated (so its stale can clear)", run.includes("t.risk_level != null"));

// ── Rule text ────────────────────────────────────────────────────────────────
const stale = ESCALATION_RULES.find((r) => r.level === "stale")!;
ok("Settings / Escalations / Guide text name the 30 days", [stale.when, stale.short, stale.guide].every((t) => t.includes("2 business days") && t.includes("30 days")));

if (fails) { console.error(`\n${fails} check(s) failed`); process.exit(1); }
console.log("\n608: all checks passed");
