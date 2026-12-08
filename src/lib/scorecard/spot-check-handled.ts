import { adminClient } from "@/lib/supabase/admin";

// Task 581 — the Desk threads (inbox ids) on which `userId` wrote a staff message: a reply or an internal note, soft-deleted ones included,
// so deleting a reply never clears the block. Same rule as migration 230's spot_check_mark_line (own_ticket). adminClient inside
// src/lib/scorecard/** (CLAUDE.md exception): the row filter is the caller's own id, nothing else is returned. Throws on a read error;
// callers fail closed (the item is treated as handled).
export async function threadsHandledBy(userId: string, inboxIds: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const ids = [...new Set(inboxIds)];
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await adminClient.from("inbox_messages").select("inbox_id")
        .eq("author_type", "staff").eq("author_id", userId).in("inbox_id", chunk).order("id").range(from, from + 999);
      if (error) throw new Error(`inbox_messages: ${error.message}`);
      for (const r of data ?? []) out.add(r.inbox_id);
      if ((data?.length ?? 0) < 1000) break;
    }
  }
  return out;
}
