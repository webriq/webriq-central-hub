// Task 558 — who may be notified about a project's events. Test data is visible only to Test Users
// (task 476), so a notification (title, id, push) about a test project must go only to Test Users.
// Pure core with injected lookups so it can be checked without a database; the adminClient-backed
// wrapper is filterRecipientsForProject() in test-data.ts.

export type RecipientDeps = {
  /** Whether migration 181 (the is_test flags) is applied. */
  flagsApplied: () => Promise<boolean>;
  isTestProject: (projectId: string) => Promise<boolean>;
  /** Of the given profile ids, the ones with is_test_user = true. */
  testUserIds: (ids: string[]) => Promise<string[]>;
};

/**
 * One call per event. Migration 181 not applied, or no project → the list unchanged. A test project →
 * only Test Users. Fails closed: when 181 is applied but a lookup throws, returns [] (notifications are
 * best-effort; sending none beats leaking a test record) and logs.
 */
export async function filterRecipients(userIds: string[], projectId: string | null | undefined, deps: RecipientDeps): Promise<string[]> {
  if (userIds.length === 0 || !projectId) return userIds;
  try {
    if (!(await deps.flagsApplied())) return userIds;
    if (!(await deps.isTestProject(projectId))) return userIds;
    const testers = new Set((await deps.testUserIds(userIds)).map((id) => id.toLowerCase()));
    return userIds.filter((id) => testers.has(id.toLowerCase()));
  } catch (err) {
    console.error(`[test-recipients] lookup failed for project ${projectId}; sending no notifications for this event:`, err);
    return [];
  }
}

const UNAPPLIED_CODES = new Set(["42703", "42P01", "PGRST204", "PGRST205"]);

/**
 * Reads the result of probing `projects.is_test`: no error → applied; "column/table does not exist"
 * (Postgres 42703 / 42P01, PostgREST PGRST204 / PGRST205) → not applied; any other error throws, so the
 * caller fails closed instead of treating a transient failure as "migration 181 is absent".
 */
export function flagsAppliedFromProbe(error: { code?: string } | null): boolean {
  if (!error) return true;
  if (error.code && UNAPPLIED_CODES.has(error.code)) return false;
  throw error;
}

/** Task 581 — the test scope could not be read. Callers that exclude test data must fail (no score, no list) rather than count it. */
export class TestScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TestScopeError";
  }
}

type ScopeRead<T> = { data: T[] | null; error: { message?: string } | null };

/** Task 581 — the test project / customer ids from the two reads; an error in either throws TestScopeError (fail closed). */
export function testScopeFrom(p: ScopeRead<{ id: string }>, c: ScopeRead<{ customer_id: string }>): { projectIds: string[]; customerIds: string[] } {
  if (p.error) throw new TestScopeError(`test projects: ${p.error.message ?? "read failed"}`);
  if (c.error) throw new TestScopeError(`test customers: ${c.error.message ?? "read failed"}`);
  return { projectIds: (p.data ?? []).map((r) => r.id), customerIds: (c.data ?? []).map((r) => r.customer_id) };
}

/** A failed or empty task/ticket lookup is not "no project": notify nobody. An entity without a project is fine. */
export function entityLookupUsable(entity: unknown, error: unknown): boolean {
  return !error && !!entity;
}

// Task 559 — Cliq channel broadcasts name a project/company in a shared channel, so a test (is_test)
// project must never be posted. Same fail-closed rule as filterRecipients: when 181 is applied but a
// lookup throws, don't post. A target that resolves to no Hub project is a real Zoho project: post.
export type ChannelTarget = { projectId?: string | null; externalProjectId?: string | null; customerId?: string | null };

export type ChannelDeps = {
  flagsApplied: () => Promise<boolean>;
  projectIsTest: (projectId: string) => Promise<boolean>;
  /** Hub project UUID for a Zoho `external_project_id`, or null when there is none. */
  projectIdForExternal: (externalProjectId: string) => Promise<string | null>;
  customerIsTest: (customerId: string) => Promise<boolean>;
};

export async function channelPostAllowed(target: ChannelTarget, deps: ChannelDeps): Promise<boolean> {
  const { projectId, externalProjectId, customerId } = target;
  if (!projectId && !externalProjectId && !customerId) return true;
  try {
    if (!(await deps.flagsApplied())) return true;
    if (projectId) return !(await deps.projectIsTest(projectId));
    if (externalProjectId) {
      const id = await deps.projectIdForExternal(externalProjectId);
      return id ? !(await deps.projectIsTest(id)) : true;
    }
    return !(await deps.customerIsTest(customerId as string));
  } catch (err) {
    console.error("[test-recipients] channel lookup failed; not posting to the Cliq channel:", err);
    return false;
  }
}
