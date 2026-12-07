// Task 519 — checks for the pure part of visibility.ts (R19).   npx tsx src/lib/scorecard/visibility.check.ts
import { limitAttention, limitItems, viewerScope } from "./limit-rows";
import type { MeasureItem } from "./measures/types";

let failed = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); } else console.log(`ok   ${name}`);
}
const item = (id: string, project_id: string | null): MeasureItem => ({
  type: "task", id, display_id: `D-${id}`, title: `secret ${id}`, project: project_id ? `Project ${project_id}` : null, project_id,
  committed: "2027-01-15", done: null, outcome: "late", outcome_note: null, exception_id: null, href: `/projects/v2/${project_id}/tasks/${id}`,
});

function main() {
  const items = [item("1", "P"), item("2", "Q"), item("3", null)];
  const open = limitItems(items, null);
  eq("unrestricted viewer sees all, none hidden", [open.items.length, open.hidden_count], [3, 0]);
  const dev = limitItems(items, new Set(["Q"]));
  eq("developer on Q: sees Q and the no-project row", dev.items.map((i) => i.id), ["2", "3"]);
  eq("hidden_count", dev.hidden_count, 1);
  const json = JSON.stringify(dev);
  eq("nothing of the hidden row leaks (title, display id, project, href)", ["secret 1", "D-1", "Project P", "/projects/v2/P"].filter((s) => json.includes(s)), []);
  eq("project_id is stripped from returned rows", dev.items.some((i) => "project_id" in i), false);
  const att = limitAttention([{ type: "task", kind: "r8_flag", id: "1", display_id: "D-1", title: "t", project: "Project P", project_id: "P", due: null, href: "/x" }], new Set());
  eq("attention rows are filtered too", [att.rows.length, att.hidden_count], [0, 1]);
  // Fail closed: only the allow-listed staff roles are unrestricted; client, unknown and empty roles see no rows at all.
  eq("unrestricted roles", ["admin", "super_admin", "pm", "marketing", "hr"].map(viewerScope), ["all", "all", "all", "all", "all"]);
  eq("developer is limited to membership", viewerScope("developer"), "member");
  eq("client, unknown, empty, null and undefined see nothing", ["client", "intern", "", null, undefined].map(viewerScope), ["none", "none", "none", "none", "none"]);
  const none = limitItems(items, new Set());
  eq("an empty filter hides every project row but keeps the no-project row", [none.items.map((i) => i.id), none.hidden_count], [["3"], 2]);
  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log("visibility: all checks passed");
}
main();
