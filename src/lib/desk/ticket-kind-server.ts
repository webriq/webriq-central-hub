// Task 594 — the one write path for the ticket type tag. The Hub route (source 'manual') and task 596's AI triage (source 'ai', by null) both call
// this. Server-only (adminClient, like the status route, which does its own role check first). Migration 233's trigger keeps the sibling columns
// consistent for every writer.
import { adminClient } from "@/lib/supabase/admin";
import { isKindColumnMissing, kindPatch, type KindSource, type TicketKind } from "./ticket-kind";

export type SetKindResult = { ok: true } | { ok: false; reason: "not_migrated" | "not_found" | "error"; message?: string };

export async function setTicketKind(
  inboxId: string,
  kind: TicketKind | null,
  opts: { source: KindSource; by: string | null; now?: Date },
): Promise<SetKindResult> {
  const { data, error } = await adminClient
    .from("inbox")
    .update(kindPatch(kind, { ...opts, now: opts.now ?? new Date() }) as never)
    .eq("id", inboxId)
    .select("id")
    .maybeSingle();
  if (error) return isKindColumnMissing(error) ? { ok: false, reason: "not_migrated" } : { ok: false, reason: "error", message: error.message };
  return data ? { ok: true } : { ok: false, reason: "not_found" };
}
