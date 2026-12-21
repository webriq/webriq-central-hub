// Task 650 — resend the mood alerts that failed. alertMood (triage-server.ts) claims inbox_triage.alerted_at and, since 649 PR4, releases the claim
// when a lookup fails before anything was sent; nothing re-called it for that ticket. This pass finds those rows and calls alertMood again.
// The rule is never copied: the route is rebuilt with routeTriage() (which holds the mood rule and the Settings switch), and alertMood's own claim keeps
// it to one alert per ticket even if this overlaps a normal triage. adminClient: cron path with no session (the poll's documented exception).
import { adminClient } from "@/lib/supabase/admin";
import { alertMood, loadTriageSettings, type ThreadTriage, type TriageSettings } from "./triage-server";
import { routeTriage, type Triage } from "./triage";

export const RETRY_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const RETRY_LIMIT = 10;
export const RETRY_BUDGET_MS = 20_000;
/** Candidates read per run: more than RETRY_LIMIT so deleted or tagged rows cannot starve the ones behind them. */
const CANDIDATE_READ = RETRY_LIMIT * 5;

export type RetryTriageRow = {
  inbox_id: string; ticket: string; reason: string | null; severity: string | null; mood: string; mood_current: string | null;
  evidence: unknown; confidence: number; model: string | null;
};
export type RetryInboxRow = { id: string; ticket_number: number; subject: string; customer_id: string | null; deleted_at: string | null; not_a_ticket_kind: string | null };

/** The ThreadTriage + ticket alertMood needs, or null when the row can no longer alert. A PM-corrected mood (mood_current) is what the rule sees. */
export function rebuildThreadTriage(row: RetryTriageRow, inbox: RetryInboxRow, settings: Pick<TriageSettings, "threshold" | "aiPriority" | "moodAlerts">):
  { t: ThreadTriage; ticket: { ticketNumber: number; subject: string } } | null {
  if (inbox.deleted_at || inbox.not_a_ticket_kind) return null;
  const ev = (row.evidence ?? {}) as { ticket?: string; severity?: string; mood?: string; ok?: { ticket: boolean; severity: boolean; mood: boolean } };
  const triage = {
    ticket: row.ticket, reason: row.reason, severity: row.severity, mood: row.mood_current ?? row.mood, confidence: row.confidence,
    evidence: { ticket: ev.ticket ?? "", severity: ev.severity ?? "", mood: ev.mood ?? "", ok: ev.ok ?? { ticket: true, severity: true, mood: true } },
  } as Triage;
  const route = routeTriage(triage, "live", settings.threshold, { aiPriority: settings.aiPriority, moodAlerts: settings.moodAlerts });
  if (!route.alert) return null;
  return {
    t: { mode: "live", triage, route, model: row.model, skipped: null, log: null, customerId: inbox.customer_id },
    ticket: { ticketNumber: inbox.ticket_number, subject: inbox.subject },
  };
}

/** One pass. Never throws; logs only counts (no subjects or quotes). Returns how many rows it called alertMood for. */
export async function retryMoodAlerts(now: Date = new Date()): Promise<number> {
  try {
    const settings = await loadTriageSettings();
    if (settings.mode !== "live" || settings.moodAlerts === false) return 0;
    const started = Date.now();
    const { data: rows, error } = await adminClient
      .from("inbox_triage")
      .select("inbox_id, ticket, reason, severity, mood, mood_current, evidence, confidence, model")
      .eq("mode", "live").eq("would_alert", true).eq("ticket", "TICKET").is("alerted_at", null)
      .gte("classified_at", new Date(now.getTime() - RETRY_MAX_AGE_MS).toISOString())
      .order("classified_at", { ascending: true })
      .limit(CANDIDATE_READ);
    if (error) { console.error("[triage] mood alert retry read failed:", error.message); return 0; }
    const list = (rows ?? []) as unknown as RetryTriageRow[];
    if (list.length === 0) return 0;
    const { data: inboxRows, error: inboxError } = await adminClient
      .from("inbox").select("id, ticket_number, subject, customer_id, deleted_at, not_a_ticket_kind").in("id", list.map((r) => r.inbox_id));
    if (inboxError) { console.error("[triage] mood alert retry inbox read failed:", inboxError.message); return 0; }
    const byId = new Map(((inboxRows ?? []) as unknown as RetryInboxRow[]).map((i) => [i.id, i]));
    let tried = 0;
    for (const row of list) {
      if (tried >= RETRY_LIMIT || Date.now() - started > RETRY_BUDGET_MS) break;
      const inbox = byId.get(row.inbox_id);
      const built = inbox ? rebuildThreadTriage(row, inbox, settings) : null;
      if (!built) continue;
      tried++;
      await alertMood(row.inbox_id, built.t, built.ticket); // never throws; its claim keeps this to one alert per ticket
    }
    if (tried > 0) console.log(`[triage] mood alert retry: tried ${tried}`);
    return tried;
  } catch (err) {
    console.error("[triage] mood alert retry threw:", err instanceof Error ? err.message : "unknown error");
    return 0;
  }
}
