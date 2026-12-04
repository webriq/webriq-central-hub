// Task 541 — one rule for "can this user log time on this task/ticket", shared by the GET `canAdd`
// flag and the POST guard of both time-logs routes so the button and the API can't drift apart.
// Any internal (non-client) role may log time, but only as an assignee: `employee_id` is always the
// caller's own id, so logging time for someone else is structurally impossible.
export function roleCanLogTime(role: string | null | undefined): boolean {
  return !!role && role !== "client";
}

export function canLogTime(role: string | null | undefined, assigneeIds: string[], userId: string): boolean {
  return roleCanLogTime(role) && assigneeIds.includes(userId);
}
