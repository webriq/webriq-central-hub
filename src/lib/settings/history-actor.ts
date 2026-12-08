// Task 576 — who to show for a Role permissions history row. A null `changed_by` means the row was written without
// auth.uid() (a migration or the SQL editor, e.g. the 222 seed); an id we can't resolve is a real person we can't name.
export const SYSTEM_ACTOR = "System (migration or SQL editor)";
export const UNKNOWN_ACTOR = "Unknown user";

export function historyActor(changedBy: string | null, nameById: ReadonlyMap<string, string | null>): string {
  if (!changedBy) return SYSTEM_ACTOR;
  return nameById.get(changedBy)?.trim() || UNKNOWN_ACTOR;
}
