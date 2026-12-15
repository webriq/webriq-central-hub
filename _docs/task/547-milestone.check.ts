import { milestoneForNewTask, milestoneForTasklist } from "../../src/lib/tasks/phase-tasklist";

// task 430 C2: the list read is project_deliverables.phase_id, then isPhaseHidden() asks project_phases whether that phase is a programme Phase 1
type Row = { id: string; project_id: string; phase_id: string | null };
const lists: Row[] = [
  { id: "L-phase", project_id: "P1", phase_id: "M1" },
  { id: "L-general", project_id: "P1", phase_id: null },
  { id: "L-other-project", project_id: "P2", phase_id: "M9" },
  { id: "L-hidden-phase1", project_id: "P1", phase_id: "M-hidden" },
];
const hiddenPhases = new Set(["M-hidden"]);
let calls = 0;
// Minimal fake of supabase.from("project_deliverables" | "project_phases").select().eq()...maybeSingle()
function fake(fail = false) {
  return {
    from: (table: string) => ({
      select: () => {
        const f: Record<string, string> = {};
        const q = {
          eq: (k: string, v: string) => { f[k] = v; return q; },
          maybeSingle: async () => {
            calls++;
            if (fail) return { data: null, error: { message: "boom" } };
            if (table === "project_phases") return { data: hiddenPhases.has(f.id) && f.source === "programme" && String(f.phase_number) === "1" ? { id: f.id } : null, error: null };
            return { data: lists.find((l) => l.id === f.id && l.project_id === f.project_id) ?? null, error: null };
          },
        };
        return q;
      },
    }),
  } as never;
}
let bad = 0;
const eq = (name: string, got: unknown, want: unknown) => { const ok = got === want; if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", name, "->", got); };

(async () => {
  eq("list in phase, no explicit", await milestoneForNewTask(fake(), "P1", undefined, "L-phase"), "M1");
  eq("list in a hidden programme Phase 1 -> null (the old view hid it)", await milestoneForNewTask(fake(), "P1", undefined, "L-hidden-phase1"), null);
  eq("explicit wins over list phase", await milestoneForNewTask(fake(), "P1", "M-explicit", "L-phase"), "M-explicit");
  const before = calls;
  await milestoneForNewTask(fake(), "P1", "M-explicit", "L-phase");
  eq("explicit skips the lookup", calls, before);
  eq("list without phase -> null", await milestoneForNewTask(fake(), "P1", null, "L-general"), null);
  eq("no list, no explicit -> null", await milestoneForNewTask(fake(), "P1", undefined, undefined), null);
  eq("list from another project -> null", await milestoneForTasklist(fake(), "P1", "L-other-project"), null);
  eq("unknown list -> null", await milestoneForTasklist(fake(), "P1", "nope"), null);
  eq("read error -> null (non-fatal)", await milestoneForTasklist(fake(true), "P1", "L-phase"), null);
  console.log(bad === 0 ? "ALL PASS" : `${bad} FAILED`);
  process.exit(bad === 0 ? 0 : 1);
})();
