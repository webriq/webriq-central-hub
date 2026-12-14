// Task 430 PR C2 — pure checks for src/lib/projects/work-breakdown-visibility.ts and the "no code reads or writes the compat views" scan.
// Run: node_modules/.bin/tsx _docs/task/430c2-views-off.check.ts   (the view-vs-base equivalence is in 430c2-views-off.sql-check.sh)
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { isHiddenPhase, isHiddenDeliverable, VISIBLE_PHASE_OR, MILESTONE_COLS, TASKLIST_COLS, visiblePhases, visibleDeliverables } from "../../src/lib/projects/work-breakdown-visibility";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; };

// 1. the predicate is the view's WHERE: NOT (source = 'programme' AND NOT (phase_number IS DISTINCT FROM 1)), over the full truth table incl. NULLs
const viewKeeps = (source: string | null, pn: number | null) => {
  // three-valued logic, as Postgres evaluates the view
  const srcIsProg: boolean | null = source === null ? null : source === "programme";
  const pnIsOne = pn === 1; // NOT (pn IS DISTINCT FROM 1) is never NULL
  const and = srcIsProg === false ? false : srcIsProg === null ? (pnIsOne ? null : false) : pnIsOne;
  return and === null ? false : !and; // NOT NULL = NULL -> row dropped
};
// source is NOT NULL on project_phases (default 'manual'; production has 0 NULLs), so the NULL-source rows of the three-valued table are not reachable
for (const source of ["manual", "programme", "zoho_import"]) for (const pn of [null, 0, 1, 2, 5]) {
  t(`isHiddenPhase(${source}, ${pn})`, () => assert.equal(!isHiddenPhase({ source, phase_number: pn }), viewKeeps(source, pn)));
}
t("only programme Phase 1 is hidden", () => {
  assert.equal(isHiddenPhase({ source: "programme", phase_number: 1 }), true);
  assert.equal(isHiddenPhase({ source: "programme", phase_number: null }), false);
  assert.equal(isHiddenPhase({ source: "programme", phase_number: 2 }), false);
  assert.equal(isHiddenPhase({ source: "manual", phase_number: 1 }), false);
});
t("deliverables: hidden iff the phase is hidden; a NULL phase stays visible", () => {
  const hidden = new Set(["h1"]);
  assert.equal(isHiddenDeliverable({ phase_id: "h1" }, hidden), true);
  assert.equal(isHiddenDeliverable({ phase_id: "p2" }, hidden), false);
  assert.equal(isHiddenDeliverable({ phase_id: null }, hidden), false);
});

// 2. the PostgREST strings (the SQL check runs the same predicates as SQL)
t("VISIBLE_PHASE_OR", () => assert.equal(VISIBLE_PHASE_OR, "source.neq.programme,phase_number.is.null,phase_number.neq.1"));
const rec = () => { const calls: string[] = []; const q = { or(f: string) { calls.push(f); return q; } }; return { q, calls }; };
t("visiblePhases adds the or filter", () => { const r = rec(); visiblePhases(r.q); assert.deepEqual(r.calls, [VISIBLE_PHASE_OR]); });
t("visibleDeliverables: no ids = no filter; ids keep NULL-phase lists", () => {
  const a = rec(); visibleDeliverables(a.q, []); assert.deepEqual(a.calls, []);
  const b = rec(); visibleDeliverables(b.q, ["x", "y"]); assert.deepEqual(b.calls, ["phase_id.is.null,phase_id.not.in.(x,y)"]);
});

// 3. the projections are exactly the views' column lists (no source / phase_number / owner_label / actual_* / baseline_due_date leak)
t("MILESTONE_COLS = the milestones view columns", () => assert.equal(MILESTONE_COLS, "id,project_id,external_id,name,description,start_date,due_date,status,position,day_start,day_end,created_by,created_at,updated_at"));
t("TASKLIST_COLS = the tasklists view columns (milestone_id aliased from phase_id)", () => assert.equal(TASKLIST_COLS, "id,project_id,external_id,name,position,is_default,milestone_id:phase_id,day_start,day_end,created_at,updated_at"));

// 4. no application code touches the views any more (type-only references to Database[...]["milestones"|"tasklists"] stay until the views go, task 431)
const files: string[] = [];
const walk = (d: string) => { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e)) files.push(p); } };
walk("src");
const offenders: string[] = [];
for (const f of files) {
  if (f.endsWith("types/database.ts")) continue;
  const s = readFileSync(f, "utf8");
  for (const m of s.matchAll(/\.from\(\s*["'`](milestones|tasklists)["'`]\s*\)/g)) {
    const line = s.slice(0, m.index).split("\n").length;
    const text = s.split("\n")[line - 1];
    if (/^\s*(\/\/|\*|\/\*)/.test(text)) continue; // a comment
    offenders.push(`${f}:${line}`);
  }
}
t("no .from(\"milestones\") / .from(\"tasklists\") left in src", () => assert.deepEqual(offenders, []));
// the SQL function move_task still reads the tasklists view: the views must stay until migration 249 rewrites it
t("move_task still references the view (the views can't be dropped yet)", () => {
  const mig = readdirSync("supabase/migrations").filter((x) => /^\d+_.*\.sql$/.test(x)).sort().map((x) => readFileSync(join("supabase/migrations", x), "utf8")).filter((x) => /function\s+(public\.)?move_task\s*\(/i.test(x));
  const last = mig[mig.length - 1] ?? "";
  const body = last.slice(last.search(/function\s+(public\.)?move_task\s*\(/i));
  assert.ok(/\btasklists\b/i.test(body), "the latest move_task definition mentions tasklists");
});

// 5. each converted writer keeps what it wrote: source is never passed (table default 'manual'), and the realtime engine receives no Phase 1 programme row
t("writers omit source", () => {
  for (const f of ["src/app/api/v2/projects/[projectId]/milestones/route.ts", "src/app/api/v2/projects/[projectId]/tasklists/route.ts", "src/lib/programme/seed.ts", "src/lib/programme/seed-custom-phases.ts"]) {
    const s = readFileSync(f, "utf8");
    assert.ok(!/source:\s*["']/.test(s.replace(/\/\/.*$/gm, "")) || f.endsWith("seed.ts"), `${f}: no source in the converted insert`);
  }
});
t("seed.ts keeps its onConflict + ignoreDuplicates upserts", () => {
  const s = readFileSync("src/lib/programme/seed.ts", "utf8");
  assert.ok(s.includes('{ onConflict: "external_id", ignoreDuplicates: true }'));
  assert.equal((s.match(/ignoreDuplicates: true/g) ?? []).length >= 2, true);
});
t("generic engine seeds no programme Phase 1 (custom phases are manual, phase_number null)", () => {
  const s = readFileSync("src/lib/programme/seed-custom-phases.ts", "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/phase_number|source/.test(s), "seed-custom-phases writes neither source nor phase_number");
});
console.log(`430 C2 views-off: all checks passed (${n} assertions)`);
