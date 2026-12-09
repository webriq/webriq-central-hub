// Task 600 — December 2026 trial only: a CLOSED ticket's resolution time is the earlier of its real close and its last public staff reply
// (never earlier than its first response). Team Performance was new and the closer did not know about it yet. From 2027-Q1 the real close
// time counts again. Pure: no Supabase here.

export const TRIAL_RESOLUTION_NOTE = "resolution counted at the last staff reply (trial rule)";

/** The rule runs only while the scored period is the trial month. Callers without a period kind (escalation, the spot-check draw) never get it. */
export const appliesTrialResolution = (period: { kind?: string }): boolean => period.kind === "trial";

/** source_meta keys that mark an automatic staff-side message (no writer sets them today; kept so a future auto-reply never counts as the last reply). */
const AUTO_KEYS = ["autoReply", "auto_reply", "autoSubmitted", "auto_submitted", "automated"];
export function isAutoReply(meta: Record<string, unknown> | null | undefined): boolean {
  return !!meta && AUTO_KEYS.some((k) => !!meta[k]);
}

const ms = (iso: string) => Date.parse(iso);

/**
 * `close` null (still open) or `lastStaffReply` null (no staff reply): unchanged. Otherwise min(close, lastStaffReply), raised to the first
 * response when the reply came before it, and never later than the real close.
 */
export function resolutionTimeForTrial(close: string | null, lastStaffReply: string | null, firstResponse: string | null): string | null {
  if (!close || !lastStaffReply) return close;
  const floor = firstResponse && ms(firstResponse) > ms(lastStaffReply) ? firstResponse : lastStaffReply;
  return ms(floor) < ms(close) ? floor : close;
}
