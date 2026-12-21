import { adminClient } from "@/lib/supabase/admin";
import { channelPostAllowed, filterRecipients, flagsAppliedFromProbe, testScopeFrom, TestScopeError, type ChannelTarget } from "@/lib/test-recipients";

export { TestScopeError };

// Task 476 — Test Users / Test Companies / Test Projects. Server-only (uses adminClient).
// RLS (migration 181) already hides test rows from non-test users. Dashboards and metrics exclude
// them for everyone, Test Users included, and adminClient reads bypass RLS, so those queries filter
// explicitly with loadTestScope().

export const MIGRATION_MISSING = "Migration 476 (181_test_users_and_test_data.sql) is not applied yet.";

export type SettingsViewer = { role: string | null; isAdmin: boolean; isTestUser: boolean; migrated: boolean };

// Probe once per server process; only a confirmed "applied" is cached, so applying the migration
// takes effect without a redeploy.
let applied = false;
export async function testFlagsApplied(): Promise<boolean> {
  if (applied) return true;
  const { error } = await adminClient.from("projects").select("is_test").limit(0);
  applied = !error;
  return applied;
}

export async function getSettingsViewer(userId: string): Promise<SettingsViewer> {
  const migrated = await testFlagsApplied();
  const { data } = await adminClient
    .from("profiles")
    .select(migrated ? "role, is_test_user" : "role")
    .eq("id", userId)
    .maybeSingle();
  const row = data as { role?: string; is_test_user?: boolean } | null;
  const role = row?.role ?? null;
  return {
    role,
    isAdmin: role === "admin" || role === "super_admin",
    // Task 666 — a Helpdesk client of a test customer is flagged is_test_user so test-data RLS shows them their own
    // test requests, but must never get a Test User's staff powers (pm on test data, Settings, sidebar): client isolation
    // is a locked rule. Migration 259's restrictive client policies do the same in the database.
    isTestUser: row?.is_test_user === true && role !== "client",
    migrated,
  };
}

// A Test User acts as "pm" on a test project (decision D4); everywhere else the real role applies.
export function effectiveProjectRole(viewer: Pick<SettingsViewer, "role" | "isTestUser">, projectIsTest: boolean): string | null {
  return viewer.isTestUser && projectIsTest ? "pm" : viewer.role;
}

// What a role-gated route acts on. A project may be addressed by UUID or display id (`project_id`).
type TestTarget = { projectId: string } | { customerId: string } | { taskId: string } | { ticketId: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function projectIsTest(idOrDisplayId: string): Promise<boolean> {
  const { data } = await adminClient
    .from("projects").select("is_test").eq(UUID_RE.test(idOrDisplayId) ? "id" : "project_id", idOrDisplayId).maybeSingle();
  return (data as { is_test?: boolean } | null)?.is_test === true;
}

async function isTestTarget(target: TestTarget): Promise<boolean> {
  if ("projectId" in target) return projectIsTest(target.projectId);
  if ("customerId" in target) {
    const { data } = await adminClient.from("customers").select("is_test").eq("customer_id", target.customerId).maybeSingle();
    return (data as { is_test?: boolean } | null)?.is_test === true;
  }
  const { data } = "taskId" in target
    ? await adminClient.from("tasks").select("project_id").eq("id", target.taskId).maybeSingle()
    : await adminClient.from("tickets").select("project_id").eq("id", target.ticketId).maybeSingle();
  return data?.project_id ? projectIsTest(data.project_id) : false;
}

// For role-gated project routes: the caller's role, upgraded to "pm" when they are a Test User and
// the project is a test project.
export async function projectRoleFor(userId: string, projectId: string): Promise<string | null> {
  const viewer = await getSettingsViewer(userId);
  if (!viewer.isTestUser) return viewer.role;
  return effectiveProjectRole(viewer, await projectIsTest(projectId));
}

// Drop-in for routes that read `profile.role` and gate on it: returns the profile with role "pm"
// when the caller is a Test User and the target is test data (D4); otherwise the profile unchanged.
export async function asTestRole<T extends { role: string }>(profile: T | null, userId: string, target: TestTarget): Promise<T | null> {
  // A client is never promoted (task 666); getSettingsViewer() already answers isTestUser = false for them.
  if (!profile || ["admin", "super_admin", "pm", "client"].includes(profile.role)) return profile;
  if (!(await getSettingsViewer(userId)).isTestUser || !(await isTestTarget(target))) return profile;
  return { ...profile, role: "pm" as T["role"] };
}

type TestScope = { projectIds: string[]; customerIds: string[] };

// shortcut: loads every test id into memory, fine while test data is a handful of rows; switch to a
// SQL-side filter (view or RPC) if test projects ever number in the hundreds.
// Task 581 — FAILS CLOSED: a read error (or a 181 probe error other than "column missing") throws TestScopeError, so a
// score, list or digest that excludes test data fails instead of counting test rows. Only a missing column means "not applied".
export async function loadTestScope(): Promise<TestScope> {
  let applied: boolean;
  try {
    applied = await testFlagsAppliedStrict();
  } catch (e) {
    throw new TestScopeError(`migration 181 probe: ${e instanceof Error ? e.message : (e as { message?: string })?.message ?? "failed"}`);
  }
  if (!applied) return { projectIds: [], customerIds: [] };
  const [p, c] = await Promise.all([
    adminClient.from("projects").select("id").eq("is_test", true),
    adminClient.from("customers").select("customer_id").eq("is_test", true),
  ]);
  return testScopeFrom(p, c);
}

// Task 581 — for callers that GRANT a Test User access to test projects (D4): on a scope read error they grant nothing
// extra (still fail closed, no page error) and log it. Never use this to EXCLUDE test data: use loadTestScope().
export async function testProjectIdsToGrant(where: string): Promise<string[]> {
  try {
    return (await loadTestScope()).projectIds;
  } catch (e) {
    console.error(`[test-data] ${where}: test scope unavailable, no test projects granted:`, e instanceof Error ? e.message : e);
    return [];
  }
}

// `.not("id", "in", notInList(ids))` excludes the given ids; with none it excludes a dummy id, so the
// filter can always be chained (and works before migration 181, when the scope is empty).
export function notInList(ids: string[]): string {
  return inList(ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
}

// PostgREST `in` list for `.not(col, "in", inList(ids))`. Values are quoted so text ids are safe.
function inList(ids: string[]): string {
  return `(${ids.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`;
}

// Task 558 — drop notification recipients who may not see the project: for an is_test project only
// Test Users stay. `projectId` is the project's UUID. See test-recipients.ts for the fail-closed rule; the 181 probe is strict too (testFlagsAppliedStrict).
// Strict probe for notification filtering: `testFlagsApplied()` turns any error into "not applied", which
// would make the filter a no-op on a transient failure. Here only a missing column/table means unapplied;
// any other error throws (see flagsAppliedFromProbe).
let flagsConfirmed = false;
async function testFlagsAppliedStrict(): Promise<boolean> {
  if (flagsConfirmed) return true;
  const { error } = await adminClient.from("projects").select("is_test").limit(0);
  const applied = flagsAppliedFromProbe(error);
  if (applied) flagsConfirmed = true;
  return applied;
}

async function projectIsTestStrict(id: string): Promise<boolean> {
  const { data, error } = await adminClient.from("projects").select("is_test").eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as { is_test?: boolean } | null)?.is_test === true;
}

export function filterRecipientsForProject(userIds: string[], projectId: string | null | undefined): Promise<string[]> {
  return filterRecipients(userIds, projectId, {
    flagsApplied: testFlagsAppliedStrict,
    isTestProject: projectIsTestStrict,
    testUserIds: async (ids) => {
      const { data, error } = await adminClient.from("profiles").select("id").in("id", ids).eq("is_test_user", true);
      if (error) throw error;
      return (data ?? []).map((r) => r.id);
    },
  });
}

// Task 559 — may a Cliq channel post about this project/customer go out? False for is_test rows and
// when a lookup fails (fail closed). See channelPostAllowed in test-recipients.ts.
export function cliqChannelPostAllowed(target: ChannelTarget): Promise<boolean> {
  return channelPostAllowed(target, {
    flagsApplied: testFlagsAppliedStrict,
    projectIsTest: projectIsTestStrict,
    projectIdForExternal: async (externalId) => {
      const { data, error } = await adminClient.from("projects").select("id").eq("external_project_id", externalId).limit(1).maybeSingle();
      if (error) throw error;
      return (data as { id?: string } | null)?.id ?? null;
    },
    customerIsTest: async (customerId) => {
      const { data, error } = await adminClient.from("customers").select("is_test").eq("customer_id", customerId).maybeSingle();
      if (error) throw error;
      return (data as { is_test?: boolean } | null)?.is_test === true;
    },
  });
}
