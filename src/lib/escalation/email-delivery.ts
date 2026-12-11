// Task 615 — the escalation email rule for the other senders that follow escalation_settings (the AI triage digest, task 603, and mood alerts,
// task 596): read the mode and the "Send emails to" redirect once per run, and the names for "[TEST for <name>]". The decision itself is pure
// (emailDelivery in email-test.ts, checked by email-test.check.ts). adminClient: cron service jobs (documented exception for src/lib/escalation/**).
import { adminClient } from "@/lib/supabase/admin";
import { emailDelivery, TEST_TO_ENV, type EmailDelivery } from "./email-test";

const COLS_240 = "email_mode, email_recipients, email_only_to";

/** The email mode and redirect. Before migration 240 (42703) the mode alone (= normal recipients; the env override still applies). Any other
 *  failure or no row = off, as before 615. Never throws. A set but invalid env value warns once (never the value) and is ignored. */
export async function loadEmailDelivery(tag: string): Promise<EmailDelivery> {
  let row: Record<string, unknown> | null = null;
  try {
    let { data, error } = await adminClient.from("escalation_settings").select(COLS_240).maybeSingle();
    if (error && error.code === "42703") ({ data, error } = await adminClient.from("escalation_settings").select("email_mode").maybeSingle());
    if (error) console.error(`[${tag}] escalation email settings read failed; email off:`, error.message);
    else row = (data as Record<string, unknown> | null) ?? null;
  } catch (err) {
    console.error(`[${tag}] escalation email settings read threw; email off:`, err instanceof Error ? err.message : err);
  }
  const d = emailDelivery(process.env[TEST_TO_ENV], row);
  if (d.envInvalid) console.warn(`[${tag}] ${TEST_TO_ENV} is set but is not a valid email address: it is ignored.`);
  return d;
}

/** profiles.full_name by id, for the test marks. A failed read is an empty map (each email then names the person by their email). */
export async function loadFullNames(ids: readonly string[], tag: string): Promise<Map<string, string | null>> {
  if (!ids.length) return new Map();
  try {
    const out = new Map<string, string | null>();
    for (let i = 0; i < ids.length; i += 500) {
      const { data, error } = await adminClient.from("profiles").select("id, full_name").in("id", ids.slice(i, i + 500) as string[]);
      if (error) throw new Error(error.message);
      for (const r of data ?? []) out.set(r.id, r.full_name);
    }
    return out;
  } catch (err) {
    console.error(`[${tag}] profile names for test mode failed:`, err instanceof Error ? err.message : err);
    return new Map();
  }
}
