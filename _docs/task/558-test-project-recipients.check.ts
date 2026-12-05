// Task 558 — notification recipients on test projects. Run: npx tsx _docs/task/558-test-project-recipients.check.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { entityLookupUsable, filterRecipients, flagsAppliedFromProbe, type RecipientDeps } from "@/lib/test-recipients";

const TESTERS = new Set(["t1", "t2"]);
let calls = { flags: 0, project: 0, users: 0 };
const deps = (over: Partial<RecipientDeps> & { testProjects?: string[]; applied?: boolean } = {}): RecipientDeps => ({
  flagsApplied: async () => { calls.flags++; return over.applied ?? true; },
  isTestProject: over.isTestProject ?? (async (id) => { calls.project++; return (over.testProjects ?? ["PT"]).includes(id); }),
  testUserIds: over.testUserIds ?? (async (ids) => { calls.users++; return ids.filter((i) => TESTERS.has(i.toLowerCase())); }),
});
const reset = () => { calls = { flags: 0, project: 0, users: 0 }; };
const silence = async <T>(fn: () => Promise<T>) => { const e = console.error; let n = 0; console.error = () => { n++; }; try { return [await fn(), n] as const; } finally { console.error = e; } };

(async () => {
  const mixed = ["t1", "a1", "t2", "b2"];
  // Test project: only Test Users, order kept, one project read + one profiles read.
  reset();
  assert.deepEqual(await filterRecipients(mixed, "PT", deps()), ["t1", "t2"]);
  assert.deepEqual(calls, { flags: 1, project: 1, users: 1 }, "single lookup per event, no N+1");
  // Only non-test recipients on a test project → nobody.
  assert.deepEqual(await filterRecipients(["a1", "b2"], "PT", deps()), []);
  // Only Test Users → all of them.
  assert.deepEqual(await filterRecipients(["t2", "t1"], "PT", deps()), ["t2", "t1"]);
  // Ids compare case-insensitively (mention ids are lower-cased elsewhere).
  assert.deepEqual(await filterRecipients(["T1", "A1"], "PT", deps()), ["T1"]);
  // Real project: unchanged, and no profiles lookup.
  reset();
  assert.deepEqual(await filterRecipients(mixed, "PR", deps()), mixed);
  assert.equal(calls.users, 0, "real project never reads profiles");
  // No project (entity without one) / no recipients: unchanged, no lookups at all.
  reset();
  assert.deepEqual(await filterRecipients(mixed, null, deps()), mixed);
  assert.deepEqual(await filterRecipients(mixed, undefined, deps()), mixed);
  assert.deepEqual(await filterRecipients([], "PT", deps()), []);
  assert.deepEqual(calls, { flags: 0, project: 0, users: 0 });
  // Migration 181 not applied: no-op (the only unfiltered path besides real projects).
  reset();
  assert.deepEqual(await filterRecipients(mixed, "PT", deps({ applied: false })), mixed);
  assert.equal(calls.project, 0, "181 absent: no project read");

  // Fail closed: 181 applied but a lookup errors → nobody, and it is logged.
  let [out, logged] = await silence(() => filterRecipients(mixed, "PT", deps({ isTestProject: async () => { throw new Error("projects read failed"); } })));
  assert.deepEqual(out, []); assert.equal(logged, 1, "project lookup error is logged");
  [out, logged] = await silence(() => filterRecipients(mixed, "PT", deps({ testUserIds: async () => { throw new Error("profiles read failed"); } })));
  assert.deepEqual(out, []); assert.equal(logged, 1, "profiles lookup error is logged");
  [out, logged] = await silence(() => filterRecipients(mixed, "PR", deps({ testUserIds: async () => { throw new Error("unused"); } })));
  assert.deepEqual(out, mixed, "a real project never touches the failing profiles lookup");
  [out] = await silence(() => filterRecipients(mixed, "PT", { ...deps(), flagsApplied: async () => { throw new Error("probe failed"); } }));
  assert.deepEqual(out, [], "a throwing 181 probe also fails closed");

  // Edge A: the 181 probe is strict. Only "column/table missing" means unapplied; other errors fail closed.
  assert.equal(flagsAppliedFromProbe(null), true);
  for (const code of ["42703", "42P01", "PGRST204", "PGRST205"]) assert.equal(flagsAppliedFromProbe({ code }), false, `${code} = unapplied`);
  for (const code of ["57014", "08006", "PGRST301", "XX000", undefined]) assert.throws(() => flagsAppliedFromProbe({ code }), `${code} is not "unapplied"`);
  [out] = await silence(() => filterRecipients(mixed, "PT", { ...deps(), flagsApplied: async () => flagsAppliedFromProbe({ code: "57014" }) }));
  assert.deepEqual(out, [], "a transient probe error (timeout) does NOT make the filter a no-op");
  assert.deepEqual(await filterRecipients(mixed, "PT", { ...deps(), flagsApplied: async () => flagsAppliedFromProbe({ code: "42703" }) }), mixed, "column missing = unapplied = no-op");

  // Edge B: a failed or empty entity lookup sends nothing; an entity with no project passes through.
  assert.equal(entityLookupUsable({ project_id: null }, null), true, "entity without a project is usable");
  assert.equal(entityLookupUsable({ project_id: "PT" }, null), true);
  assert.equal(entityLookupUsable(null, { message: "boom" }), false, "lookup error → send nothing");
  assert.equal(entityLookupUsable(null, null), false, "missing entity → send nothing");
  assert.equal(entityLookupUsable({ project_id: "PT" }, { message: "boom" }), false);
  const mention = readFileSync("src/lib/comments/notify-mentions.ts", "utf8");
  assert.ok(mention.indexOf("entityLookupUsable(") < mention.indexOf("filterRecipientsForProject("), "lookup gate runs before the filter");

  // Wiring: every recipient pool named in the task goes through the helper before createNotification.
  for (const f of ["src/lib/comments/notify-mentions.ts", "src/lib/notifications/index.ts", "src/app/api/projects/[projectId]/members/route.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(src.includes("filterRecipientsForProject("), `${f} filters recipients`);
    assert.ok(src.indexOf("filterRecipientsForProject(") < src.lastIndexOf("createNotification("), `${f} filters before its last createNotification call`);
  }

  console.log("558 test-project recipients: all checks passed");
})();
