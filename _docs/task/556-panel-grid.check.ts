// Task 556 — track maths of the Subtasks tab's panel grid. Run: npx tsx _docs/task/556-panel-grid.check.ts
import { readFileSync } from "node:fs";

const dir = "src/app/(hub)/projects/_shared/";
const parts = readFileSync(dir + "_task-table-parts.tsx", "utf8");
const subtasks = readFileSync(dir + "_task-subtasks.tsx", "utf8");
const grid = /TASK_GRID_PANEL = "grid-cols-\[([^\]]+)\]"/.exec(parts)?.[1] ?? "";
const tracks = grid.split("_");
const fixed = tracks.filter((t) => /^\d+px$/.test(t)).reduce((s, t) => s + parseInt(t, 10), 0);
const GAP = 8, PAD = 24; // gap-2, px-3 (panel)
const chrome = fixed + GAP * (tracks.length - 1) + PAD;
const OUTER = 40; // QA-measured: a 634px panel resolves track 2 to 218px (card padding/border around the table)
const nameAt = (w: number) => w - OUTER - chrome;
const minW = Number(/min-w-(\d+)/.exec(subtasks.split("<TaskTableHeader")[0].split("overflow-x-auto")[1] ?? "")?.[1]) * 4;

let fail = 0;
const t = (name: string, ok: boolean) => { if (!ok) fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}`); };
t("6 tracks: checkbox, name, status, assignee, due, timer", tracks.length === 6 && tracks[1] === "minmax(0,1fr)");
t(`chrome = ${chrome}px (fixed ${fixed} + gaps + padding)`, chrome === 376);
t(`name cell at 634 (1280 panel) = ${nameAt(634)} (QA measured 218)`, nameAt(634) === 218);
t(`name cell at 794 (1440 panel) = ${nameAt(794)} >= 300`, nameAt(794) >= 300);
t(`min-w ${minW}px resolves to name ${nameAt(minW + OUTER)}`, minW > 0);
const row = readFileSync(dir + "_task-row.tsx", "utf8");
const panelIndent = [...(/DEPTH_INDENT_PANEL = \[([^\]]+)\]/.exec(row)?.[1] ?? "").matchAll(/pl-(\d+)/g)].map((m) => Number(m[1]) * 4);
const LEAD = 24; // 20px chevron/spacer + gap-1 (hover actions are out of flow in panel mode, so nothing else reserves width on a leaf row)
for (const d of [0, 3]) t(`title at 1280 (634 panel), depth ${d}, leaf = ${nameAt(634) - panelIndent[d] - LEAD} >= ${d === 0 ? 170 : 140}`, nameAt(634) - panelIndent[d] - LEAD >= (d === 0 ? 170 : 140));
t("min-w 536 name cell >= 120", nameAt(minW + OUTER) >= 120);
t("panel hover actions are absolute (out of flow) and shown on focus-within", /PANEL_ACTIONS = "absolute[^"]*focus-within:opacity-100/.test(row));
t("panel icons carry no opacity-0 (wrapper owns visibility)", !/PANEL_ICON = "[^"]*opacity/.test(row));
t(`panel indent per level: ${panelIndent.join("/")}px, 4 steps`, panelIndent.length === 4 && panelIndent[1] === 12 && panelIndent[3] === 36);
t("listing grid untouched", /TASK_GRID = "grid-cols-\[32px_1fr_148px_156px_108px_80px_64px_48px\]"/.test(parts));
process.exit(fail ? 1 : 0);
