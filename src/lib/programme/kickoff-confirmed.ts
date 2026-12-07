import { createClient } from "@/lib/supabase/client";

// Task 514 — whether the programme's kickoff has been confirmed (projects.kickoff_confirmed_at, migration 221), read with the
// caller's own session. After confirmation a later kickoff or deliverable end date is logged with a reason, so the UI asks first.
// null = unknown (migration 221 not applied, or the read failed): callers save as before and rely on the server's 422.
export async function isKickoffConfirmed(projectId: string): Promise<boolean | null> {
  try {
    const { data, error } = await createClient().from("projects").select("kickoff_confirmed_at").eq("id", projectId).maybeSingle();
    if (error || !data) return null;
    return !!(data as { kickoff_confirmed_at?: string | null }).kickoff_confirmed_at;
  } catch {
    return null;
  }
}
