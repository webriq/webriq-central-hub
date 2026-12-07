// Task 513 (D9) — one severity vocabulary for the scorecard: low / normal / high / critical.
// Only `inbox` rows feed the SLA (D11, severity = inbox.priority); the ticket and task maps serve the shared vocabulary and risk chips.
export type SlaSeverity = "low" | "normal" | "high" | "critical";
export type SeveritySource = "inbox" | "ticket" | "task";

export const SLA_SEVERITIES: readonly SlaSeverity[] = ["low", "normal", "high", "critical"];

// tickets.severity values (None / Minor / Major / Critical / Show stopper), matched case-insensitively.
const TICKET_MAP: Record<string, SlaSeverity> = {
  "show stopper": "critical",
  critical: "critical",
  major: "high",
  minor: "normal",
  none: "low",
};
// tasks.priority values (CRITICAL / HIGH / NORMAL / LOW) lower-case onto the same four.
const TASK_MAP: Record<string, SlaSeverity> = { critical: "critical", high: "high", normal: "normal", low: "low" };
const INBOX_MAP: Record<string, SlaSeverity> = { critical: "critical", high: "high", normal: "normal", low: "low" };

const MAPS: Record<SeveritySource, Record<string, SlaSeverity>> = { inbox: INBOX_MAP, ticket: TICKET_MAP, task: TASK_MAP };

/** Maps a source value onto the shared vocabulary. Unknown, empty or null → `normal`. */
export function toSlaSeverity(source: SeveritySource, value: string | null | undefined): SlaSeverity {
  const key = (value ?? "").trim().toLowerCase();
  return MAPS[source][key] ?? "normal";
}
