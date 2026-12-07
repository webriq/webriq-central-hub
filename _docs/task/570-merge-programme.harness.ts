// Task 570 — helper for 570-merge-programme.sql-check.sh: runs the REAL buildPlan + runContainers + runTasks over rows loaded from the
// throwaway database and prints the UPDATE statements the executor would send (writes go through service_role, so RLS never applies).
//   npx tsx _docs/task/570-merge-programme.harness.ts <load.json> <old|new> <out.sql>      env DECISIONS='{"milestone:<id>":"keep-both"}'
// old = what merge loaded before task 570 (the milestones/tasklists compat views, count of customer_phases, no programme index);
// new = what it loads now (project_phases/project_deliverables without source='programme', plus the programme index).
import { readFileSync, writeFileSync } from "node:fs";
import { buildPlan, type ProjectData } from "../../src/lib/projects/merge/plan";
import { buildProgrammeMaps } from "../../src/lib/projects/merge/programme";
import { runContainers, runTasks } from "../../src/lib/projects/merge/execute-tasks";
import type { Ctx } from "../../src/lib/projects/merge/execute-ctx";

const [file, mode, out] = process.argv.slice(2);
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const rows: Row[] = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const mk = (r: Row): ProjectData => ({
  id: r.id, name: r.name, customerId: r.customerId, tasks: r.tasks, tickets: [], folders: [], files: [], logs: [], memberIds: [], noteCount: 0, runningTimers: [],
  tasklists: mode === "old" ? r.viewTasklists : r.tasklists, milestones: mode === "old" ? r.viewMilestones : r.milestones,
  hasProgramme: mode === "old" ? r.oldHasProgramme : r.newHasProgramme, programme: mode === "old" ? undefined : r.programme,
});
const tgt = mk(rows.find((r) => r.name === "TGT site")!), src = mk(rows.find((r) => r.name === "SRC site")!);
const plan = buildPlan(src, tgt);
const sql: string[] = [];
const lit = (v: unknown) => (v === null ? "null" : `'${String(v).replace(/'/g, "''")}'`);
const q = (t: string, patch: Record<string, unknown>, col: string, vals: string[]) => {
  sql.push(`update ${t} set ${Object.entries(patch).map(([k, v]) => `${k}=${lit(v)}`).join(", ")} where ${col} in (${vals.map(lit).join(",")});`);
  return Promise.resolve({ error: null });
};
const db = { from: (t: string) => ({ update: (patch: Record<string, unknown>) => ({ in: (c: string, v: string[]) => q(t, patch, c, v), eq: (c: string, v: string) => q(t, patch, c, [v]) }) }) };
const decisions: Record<string, string> = JSON.parse(process.env.DECISIONS ?? "{}");
const ctx = { db, src, tgt, plan, decisions, emit: () => {}, sum: { moved: 0, merged: 0, skipped: 0 }, findings: new Map(plan.findings.map((f) => [f.id, f])), foldTasks: new Map(), tasksLeft: new Set<string>(), programme: buildProgrammeMaps(src.programme, tgt.programme) } as unknown as Ctx;
(async () => {
  const lists = await runContainers(ctx, "tasklists", "tasklists", "tasklist", src.tasklists);
  const ms = await runContainers(ctx, "milestones", "milestones", "milestone", src.milestones);
  await runTasks(ctx, lists, ms);
  console.log(`HEADSUP ${JSON.stringify(plan.headsUp.map((h) => h.text))}`);
  console.log(`FINDINGS ${plan.findings.filter((f) => f.entity === "milestone" || f.entity === "tasklist").length} container`);
  console.log(`SUMMARY ${JSON.stringify(ctx.sum)} statements=${sql.length}`);
  writeFileSync(out, sql.join("\n") + "\n");
})();
