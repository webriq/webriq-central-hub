import { committedDate, manilaDate, type DeadlineChangeRow } from "./deadline";

// Task 512 (rule B follow-up) — the deadline a deadline-change request is judged against. Pure: no server imports, run by
// exceptions-inforce.check.ts. Rule B (migration 224, decided by Allen): the reason must be logged on or before the deadline IN FORCE when
// the change was made = the baseline moved by the entity's EARLIER approved scope_change / client_delay extensions. The chain logic itself
// is committedDate() in deadline.ts; this only picks the earlier rows of one entity and compares the Manila dates.

export type ChainRow = DeadlineChangeRow & { id: number; entity_type: string; entity_id: string };

export const entityKey = (type: string, id: string) => `${type}:${id}`;

const before = (a: Pick<ChainRow, "id" | "recorded_at">, b: Pick<ChainRow, "id" | "recorded_at">) => {
  const ta = Date.parse(a.recorded_at);
  const tb = Date.parse(b.recorded_at);
  return ta !== tb ? ta < tb : a.id < b.id;
};

/** Rows grouped per entity, oldest first (recorded_at, then id: the order the SQL replay in migration 224 uses). */
export function chainsByEntity(rows: readonly ChainRow[]): Map<string, ChainRow[]> {
  const map = new Map<string, ChainRow[]>();
  for (const r of rows) {
    const key = entityKey(r.entity_type, r.entity_id);
    const list = map.get(key) ?? [];
    list.push(r);
    map.set(key, list);
  }
  for (const list of map.values()) list.sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0));
  return map;
}

/** The deadline in force just before `row` was recorded: the baseline moved by the entity's earlier approved extensions. null without a baseline. */
export function deadlineInForce(baseline: string | null, chain: readonly ChainRow[] | undefined, row: Pick<ChainRow, "id" | "recorded_at">): string | null {
  return committedDate(baseline, (chain ?? []).filter((c) => before(c, row)));
}

/** R6: the reason was logged on or before the deadline in force (Manila date, the day itself counts). null = no reason logged yet. */
export function loggedBeforeDeadline(reasonSetAt: string | null, inForce: string | null): boolean | null {
  if (!reasonSetAt) return null;
  return !!inForce && manilaDate(reasonSetAt) <= inForce;
}

/** Task 581 — whole Manila days a ticket has been on hold (the current hold: hold_since → now). 0 on the day it went on hold; null without a start. */
export function pausedDays(holdSince: string | null, now: Date): number | null {
  if (!holdSince) return null;
  const a = Date.parse(`${manilaDate(holdSince)}T00:00:00Z`);
  const b = Date.parse(`${manilaDate(now.toISOString())}T00:00:00Z`);
  return Math.max(0, Math.round((b - a) / 86_400_000));
}
