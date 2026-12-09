// Task 594 — ticket type tag on Desk Inbox tickets. Pure (no server imports): the Desk UI, the scoring loaders and task 596's AI triage share it.
// null = a Request (counts as a ticket); anything else is a non-ticket and is left out of SLA, On-time, escalation and the spot-check draw.

export const TICKET_KINDS = ["spam", "marketing", "automated", "misdirected", "appreciation"] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];
export type KindSource = "manual" | "ai";

export const KIND_LABEL: Record<TicketKind, string> = {
  spam: "Spam", marketing: "Marketing", automated: "Automated", misdirected: "Misdirected", appreciation: "Appreciation",
};

/** The column the code degrades on until migration 233 is applied. */
export const KIND_COLUMN = "not_a_ticket_kind";

export function parseKind(value: unknown): TicketKind | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && (TICKET_KINDS as readonly string[]).includes(value) ? (value as TicketKind) : undefined;
}

export function isKind(value: unknown): value is TicketKind {
  return typeof value === "string" && (TICKET_KINDS as readonly string[]).includes(value);
}

/** The four columns to write. `null` clears the tag ("This is a ticket"); the 233 trigger also clears the three siblings for any writer. */
export function kindPatch(kind: TicketKind | null, opts: { source: KindSource; by: string | null; now: Date }) {
  return kind === null
    ? { not_a_ticket_kind: null, not_a_ticket_source: null, not_a_ticket_by: null, not_a_ticket_at: null }
    : { not_a_ticket_kind: kind, not_a_ticket_source: opts.source, not_a_ticket_by: opts.by, not_a_ticket_at: opts.now.toISOString() };
}

type Tagged = { not_a_ticket_kind?: string | null };

/** Rows that count as tickets (kind null or absent, e.g. before migration 233). Kept apart from other row filters so they compose. */
export function withoutNonTickets<T extends Tagged>(rows: readonly T[]): T[] {
  return rows.filter((r) => !r.not_a_ticket_kind);
}

/** Every 233 column starts with this; PostgREST names only ONE missing column, and a write patches four of them. */
const KIND_COLUMN_PREFIX = "not_a_ticket_";

/** True when an error (a Supabase error or a thrown Error) says a 233 column is missing: migration 233 is not applied. */
export function isKindColumnMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { message, code } = error as { message?: unknown; code?: unknown };
  const text = typeof message === "string" ? message : "";
  return text.includes(KIND_COLUMN_PREFIX) && (code === "42703" || /does not exist|schema cache|could not find/i.test(text));
}

/** Runs a read that selects the kind column; if migration 233 is not applied it runs again without it (`withKind` false). */
export async function withKindFallback<T>(run: (withKind: boolean) => Promise<T>): Promise<T> {
  try {
    return await run(true);
  } catch (e) {
    if (isKindColumnMissing(e)) return run(false);
    throw e;
  }
}

/** The escalation level a ticket can hold: a non-ticket has none (the daily run clears an existing level without alerting). */
export function levelForKind<L>(kind: string | null | undefined, level: L | null): L | null {
  return kind ? null : level;
}
