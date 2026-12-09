// Task 586 — escalation_log rows for ONE batch insert. supabase-js sends the union of all rows' keys and (by default) fills the missing ones
// with NULL, which breaks the NOT NULL columns. Every row is therefore normalised to the same full key set with the table defaults
// (migration 228). run_at and id are never sent: the table defaults them.

export type LogRow = Record<string, unknown>;

const NULLABLE = ["entity_type", "entity_id", "old_level", "new_level", "email_mode", "recipient_id", "digest_day"] as const;

export function normaliseLogRow(row: LogRow): LogRow {
  const out: LogRow = {
    scope: row.scope,
    kind: row.kind,
    recipient_ids: row.recipient_ids ?? [],
    channels: row.channels ?? [],
    status: row.status ?? "ok",
    dry_run: row.dry_run ?? false,
    detail: row.detail ?? {},
  };
  for (const k of NULLABLE) out[k] = row[k] ?? null;
  return out;
}
