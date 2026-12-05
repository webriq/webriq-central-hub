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

/** A failed or empty task/ticket lookup is not "no project": notify nobody. An entity without a project is fine. */
export function entityLookupUsable(entity: unknown, error: unknown): boolean {
  return !error && !!entity;
}
