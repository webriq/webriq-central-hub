// Task 596 — AI triage of incoming Desk email: the server side (settings, the model call, storing the answer, the live tag, the mood alert).
// Called by the email poll for NEW threads only. Nothing here throws: every failure is logged and the email becomes a normal ticket, exactly as
// before 596. adminClient throughout: the poll is a cron route with no user session (same documented exception as the poll itself).
import { generateObject } from "ai";
import { adminClient } from "@/lib/supabase/admin";
import type { Json } from "@/types/database";
import { getModelConfig } from "@/lib/ai/model-config";
import { getLanguageModel, type AIProvider } from "@/lib/ai/providers";
import { logLLMInvocation } from "@/lib/ai/logger";
import { createNotification } from "@/lib/notifications";
import { V2_ROUTES } from "@/config/constants";
import { setTicketKind } from "./ticket-kind-server";
import { sendMoodAlertEmail } from "@/lib/email/mood-alert-email";
import { loadEmailDelivery, loadFullNames } from "@/lib/escalation/email-delivery";
import { sendErrorForConsole } from "@/lib/escalation/email-test";
import { loadThreadStaff, loadTicketPmFallback } from "@/lib/escalation/run";
import { loadDeskDirectory, loadReachable } from "./recipients-server";
import { ALERT_COLS, alertAudience, DEFAULT_ALERT_RECIPIENTS, isAlertColumnMissing, parseAlertRow, type AlertRecipients } from "./alert-recipients";
import { normalizeRoles } from "./recipients";
import {
  buildTriagePrompt, DEFAULT_THRESHOLD, isStaffDomain, isTriageMissing, MOOD_LABEL, needsInfoColumns, parseMode, parseSwitch, parseThreshold, parseTriage, prepareTriageText,
  readTriageSettingsRow, routeTriage, senderDomainOf, TRIAGE_SYSTEM_PROMPT, TriageSchema, withNeedsInfoFallback, type Triage, type TriageMode, type TriageRoute,
} from "./triage";

const LAYER = "email_triage" as const;
const CALL_TIMEOUT_MS = 8_000;
/** Per poll run: once this much time went into triage, the remaining new threads skip the AI (fail open). */
export const RUN_BUDGET_MS = 60_000;

/** Task 630: aiPriority / moodAlerts are the two Live switches; absent (an older caller or fixture) counts as on. */
export type TriageSettings = { mode: TriageMode; threshold: number; aiPriority?: boolean; moodAlerts?: boolean };

/**
 * The triage switch. Any failure, or migration 235 not applied, means `off` (the poll behaves as before 596). Task 630: migration 255 not applied
 * (the switch columns are missing) is NOT a failure: the old columns are re-read and both switches count as on, so Live keeps working.
 */
export async function loadTriageSettings(): Promise<TriageSettings> {
  try {
    const { row, error } = await readTriageSettingsRow(
      async (cols) => (await adminClient.from("desk_triage_settings").select(cols).maybeSingle()) as unknown as { data: unknown; error: unknown },
    );
    if (error) {
      if (!isTriageMissing(error)) console.error("[triage] settings read failed; triage off:", (error as { message?: string }).message);
      return { mode: "off", threshold: DEFAULT_THRESHOLD };
    }
    const r = row ?? {};
    return { mode: parseMode(r.mode), threshold: parseThreshold(r.nonticket_threshold), aiPriority: parseSwitch(r.ai_priority), moodAlerts: parseSwitch(r.mood_alerts) };
  } catch (err) {
    console.error("[triage] settings read threw; triage off:", err);
    return { mode: "off", threshold: DEFAULT_THRESHOLD };
  }
}

type CallLog = { model: string | null; inputTokens: number; outputTokens: number; durationMs: number; status: "success" | "error" | "timeout"; error?: string };

/** One new thread's triage: the answer (null = fail open), what to do with it, and the pending LLM log row. */
export type ThreadTriage = {
  mode: TriageMode;
  triage: Triage | null;
  route: TriageRoute;
  model: string | null;
  /** Why the AI was not called or its answer not used (for the console line), else null. */
  skipped: string | null;
  log: CallLog | null;
  customerId: string | null;
};

export type TriageInput = {
  subject: string;
  senderAddress: string;
  html: string | null;
  text: string | null;
  customerId: string | null;
  /** Task 620: attachment file names when the caller already has them (the email poll); never fetched for this. */
  attachmentNames?: readonly string[] | null;
};

/** A run-wide budget so a slow model can't push the poll past its time limit. */
export function createTriageBudget(limitMs: number = RUN_BUDGET_MS) {
  let spent = 0;
  return {
    exhausted: () => spent >= limitMs,
    add: (ms: number) => { spent += ms; },
  };
}
export type TriageBudget = ReturnType<typeof createTriageBudget>;

/**
 * Classifies a NEW email thread (never a reply). Never throws. `off` → not called. Empty text, a budget overrun, a timeout, a model error or an
 * unusable answer → triage null, which routes exactly as before 596.
 */
export async function triageNewThread(input: TriageInput, settings: TriageSettings, budget: TriageBudget): Promise<ThreadTriage> {
  const base = { mode: settings.mode, triage: null, model: null, log: null, customerId: input.customerId } as const;
  if (settings.mode === "off") return { ...base, route: routeTriage(null, "off"), skipped: "off" };
  const body = prepareTriageText({ html: input.html, text: input.text });
  if (!body) return { ...base, route: routeTriage(null, settings.mode), skipped: "empty body" };
  if (budget.exhausted()) return { ...base, route: routeTriage(null, settings.mode), skipped: "budget" };

  const domain = senderDomainOf(input.senderAddress);
  const start = Date.now();
  let model: string | null = null;
  try {
    const config = await getModelConfig(LAYER);
    model = config.model_id;
    const { object, usage } = await generateObject({
      model: getLanguageModel((config.provider ?? "anthropic") as AIProvider, config.model_id),
      schema: TriageSchema,
      system: TRIAGE_SYSTEM_PROMPT,
      prompt: buildTriagePrompt({ subject: input.subject, senderDomain: domain, senderIsStaff: isStaffDomain(domain), body, attachmentNames: input.attachmentNames }),
      temperature: 0,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const durationMs = Date.now() - start;
    budget.add(durationMs);
    const log: CallLog = { model, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, durationMs, status: "success" };
    const triage = parseTriage(object, `${input.subject}\n${body}`);
    const route = routeTriage(triage, settings.mode, settings.threshold, { senderIsStaff: isStaffDomain(domain), aiPriority: settings.aiPriority, moodAlerts: settings.moodAlerts });
    return { ...base, triage, model, log, route, skipped: triage ? null : "unusable answer" };
  } catch (err) {
    const durationMs = Date.now() - start;
    budget.add(durationMs);
    const message = err instanceof Error ? err.message : String(err);
    const timedOut = /abort|timeout/i.test(message) || (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError"));
    console.error(`[triage] model call failed (${timedOut ? "timeout" : "error"}); the email becomes a normal ticket:`, message);
    return {
      ...base, model, route: routeTriage(null, settings.mode), skipped: timedOut ? "timeout" : "model error",
      log: { model: model ?? "unknown", inputTokens: 0, outputTokens: 0, durationMs, status: timedOut ? "timeout" : "error", error: message.slice(0, 500) },
    };
  }
}

/** Writes the one llm_invocation_logs row for this call (after the inbox insert attempt, so it carries the ticket id when there is one). */
export async function logTriageCall(t: ThreadTriage, inboxId: string | null): Promise<void> {
  if (!t.log) return;
  try {
    await logLLMInvocation({
      customerId: t.customerId ?? undefined,
      layer: LAYER,
      modelUsed: t.log.model ?? "unknown",
      inputTokens: t.log.inputTokens,
      outputTokens: t.log.outputTokens,
      durationMs: t.log.durationMs,
      status: t.log.status,
      errorMessage: t.log.error,
      referenceId: inboxId ?? undefined,
      referenceType: inboxId ? "inbox" : undefined,
    });
  } catch (err) {
    console.error("[triage] LLM log failed:", err);
  }
}

/**
 * Right after the inbox insert (before the message insert, so a retried poll finds it): stores the triage row and, in live mode, 594's tag.
 * Task 618: the needs-info answer goes in migration 244's columns; before 244 is applied the row is stored without them (nothing else changes).
 * Never throws.
 */
export async function recordTriage(inboxId: string, t: ThreadTriage): Promise<void> {
  if (!t.triage || t.mode === "off") return;
  try {
    const row = {
      inbox_id: inboxId,
      ticket: t.triage.ticket,
      reason: t.triage.reason,
      severity: t.triage.severity,
      mood: t.triage.mood,
      mood_current: t.triage.mood,
      evidence: t.triage.evidence as unknown as Json,
      confidence: t.triage.confidence,
      model: t.model,
      mode: t.mode,
      applied: t.route.applied,
      would_alert: routeTriage(t.triage, "live").alert,
    };
    const needsInfo = needsInfoColumns(t.triage);
    const upsert = (withNeedsInfo: boolean) =>
      adminClient.from("inbox_triage").upsert(withNeedsInfo && needsInfo ? { ...row, ...needsInfo } : row, { onConflict: "inbox_id", ignoreDuplicates: true });
    const { error } = needsInfo ? await withNeedsInfoFallback(upsert) : await upsert(false);
    if (error) {
      if (!isTriageMissing(error)) console.error(`[triage] storing the answer for ${inboxId} failed:`, error.message);
      return;
    }
    if (t.route.kind) {
      const r = await setTicketKind(inboxId, t.route.kind, { source: "ai", by: null });
      if (!r.ok) console.error(`[triage] tagging ${inboxId} as ${t.route.kind} failed:`, r.reason, r.message ?? "");
    }
  } catch (err) {
    console.error(`[triage] recordTriage ${inboxId} threw:`, err);
  }
}

/** The audience chosen in Settings › Desk triage › Mood alerts (migration 263). NULL = never chosen = the customer's PMs, else the Escalation fallback (today). A missing column gives the default; any other read error throws (nobody is told). */
async function loadAlertRecipients(): Promise<AlertRecipients> {
  const { data, error } = await adminClient.from("desk_triage_settings").select(ALERT_COLS as "id").maybeSingle();
  if (error) {
    if (isAlertColumnMissing(error)) return DEFAULT_ALERT_RECIPIENTS;
    throw new Error(`alert recipients read failed: ${error.message}`);
  }
  return parseAlertRow(data as unknown as Parameters<typeof parseAlertRow>[0]);
}

/**
 * Allen's mood rule: IRATE, or FRUSTRATED on a HIGH/CRITICAL ticket → the people chosen in Settings (task 649; default: the customer's PMs, 592: the PMs of the customer's
 * projects, else the Settings fallback), minus deactivated people, clients and roles without desk.view_inbox; in-app plus email. A whole-group role pushes to everyone in it. Email follows escalation_settings.email_mode (off / dry_run / live) and, task 615, its "Send emails
 * to" redirect (loadEmailDelivery: test mode sends to the redirect list, marked "[TEST for <name>]"). At most once per ticket
 * (inbox_triage.alerted_at is claimed first). A test customer's ticket tells Test Users only, in-app only. Never throws.
 * Task 649 PR4: when a read fails BEFORE any delivery (settings, test-customer, directory, thread staff, reachable or Test User lookups; the PM fallback read never throws, it defaults) the claim is released
 * (alerted_at back to null, guarded to the value claimed), so alerted_at only marks alerts that went out (the digest's "Mood alerts sent" stays honest); nothing re-sends it today; once the first in-app notice goes out the claim stays, so nothing is
 * sent twice. "Nobody picked" and "nobody reachable" are not failures: the claim stays.
 */
export async function alertMood(inboxId: string, t: ThreadTriage, ticket: { ticketNumber: number; subject: string }): Promise<void> {
  const claimedAt = new Date().toISOString();
  let claimHeld = false;
  let delivering = false;
  if (!t.route.alert || !t.triage) return;
  try {
    const { data: claimed, error: claimError } = await adminClient
      .from("inbox_triage")
      .update({ alerted_at: claimedAt })
      .eq("inbox_id", inboxId)
      .is("alerted_at", null)
      .select("inbox_id");
    if (claimError || !claimed?.length) {
      if (claimError && !isTriageMissing(claimError)) console.error(`[triage] mood alert claim for ${inboxId} failed:`, claimError.message);
      return;
    }
    claimHeld = true;

    const customerId = t.customerId;
    const isTest = customerId ? await customerIsTest(customerId) : false;
    if (isTest === null) throw new Error("customer test lookup failed"); // fail closed: tell nobody, and release the claim below
    const chosen = await loadAlertRecipients();
    const roles = normalizeRoles(chosen.roles);
    const dir = await loadDeskDirectory([], roles.some((r) => r === "assigned_pm" || r === "project_owner_pm") && customerId ? [customerId] : []); // reads only what a chosen role needs; a read error is caught below: nobody is told
    const fallback = await loadTicketPmFallback();
    const assignees = roles.includes("assignees") ? (await loadThreadStaff([inboxId])).get(inboxId) ?? [] : [];
    let recipients = await loadReachable(alertAudience(chosen, { customerId, assignees }, dir, fallback));
    if (isTest) recipients = await testUsersAmong(recipients); // throws on a read error: nobody is told and the claim is released
    if (recipients.length === 0) {
      console.warn(`[triage] mood alert for ${inboxId}: no recipients`);
      return;
    }

    const label = `TKT-${ticket.ticketNumber}`;
    const mood = MOOD_LABEL[t.triage.mood];
    const quote = t.triage.evidence.mood;
    const href = `${V2_ROUTES.DESK_INBOX}/${inboxId}`;
    const title = `${mood} client: ${label}`;
    const body = `${ticket.subject}${quote ? ` — “${quote}”` : ""}`;
    delivering = true; // from here on the claim stays: a second call must not send it twice
    for (const id of recipients) {
      await createNotification(id, { type: "desk_mood_alert", title, body: body.slice(0, 500), url: href });
    }

    if (isTest) return; // test data: in-app only
    const { mode, redirect } = await loadEmailDelivery("triage");
    if (mode === "off") return;
    const emails = await emailsFor(recipients);
    const redirectTo = redirect?.to ?? null;
    const names = redirect && mode === "live" ? await loadFullNames([...emails.keys()], "triage") : new Map<string, string | null>();
    for (const [id, to] of emails) {
      if (mode === "dry_run") {
        console.log(`[triage] mood alert email (dry run) to ${id} for ${label}`);
        continue;
      }
      try {
        await sendMoodAlertEmail(to, { label, subject: ticket.subject, mood, severity: t.triage.severity, quote, href }, redirectTo ? { to: redirectTo, fullName: names.get(id) ?? null } : null);
      } catch (err) {
        console.error(`[triage] mood alert email to ${id} failed:`, sendErrorForConsole(err, redirectTo));
      }
    }
  } catch (err) {
    console.error(`[triage] mood alert for ${inboxId} threw:`, err);
    if (claimHeld && !delivering) await releaseAlertClaim(inboxId, claimedAt);
  }
}

/** Task 649 PR4: puts alerted_at back to null, only if it still holds the value this call claimed, so alerted_at only marks alerts that went out. Nothing re-sends the released alert today. Never throws (a failed release is logged: the ticket then keeps a mark for an alert nobody got). */
async function releaseAlertClaim(inboxId: string, claimedAt: string): Promise<void> {
  try {
    const { error } = await adminClient.from("inbox_triage").update({ alerted_at: null }).eq("inbox_id", inboxId).eq("alerted_at", claimedAt);
    if (error) console.error(`[triage] mood alert claim release for ${inboxId} failed:`, error.message);
  } catch (err) {
    console.error(`[triage] mood alert claim release for ${inboxId} threw:`, err);
  }
}

/** true / false, or null when the lookup failed (fail closed: nobody is told). */
async function customerIsTest(customerId: string): Promise<boolean | null> {
  const { data, error } = await adminClient.from("customers").select("is_test").eq("customer_id", customerId).maybeSingle();
  if (error) {
    console.error("[triage] customer test lookup failed:", error.message);
    return null;
  }
  return (data as { is_test?: boolean } | null)?.is_test === true;
}

async function testUsersAmong(ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const { data, error } = await adminClient.from("profiles").select("id").eq("is_test_user", true).in("id", ids as string[]);
  if (error) throw new Error(`test-user lookup failed: ${error.message}`); // the caller (alertMood) fails closed and releases its claim
  return (data ?? []).map((r) => r.id);
}

async function emailsFor(ids: readonly string[]): Promise<Map<string, string>> {
  const { data, error } = await adminClient.from("hub_users").select("id, email").in("id", ids as string[]);
  if (error) {
    console.error("[triage] staff email lookup failed:", error.message);
    return new Map();
  }
  return new Map((data ?? []).filter((r) => r.email).map((r) => [r.id, r.email as string]));
}

// ── Task 606: StackShift help desk tickets ────────────────────────────────────────────────────────────────────────────────────────────────

/** Loads the triage settings at most once per run, and only when a run actually has a new ticket to classify. */
export function lazyTriageSettings(): () => Promise<TriageSettings> {
  let pending: Promise<TriageSettings> | null = null;
  return () => (pending ??= loadTriageSettings());
}

/** true when the ticket already has its one inbox_triage row. A read failure says false (the store is idempotent: ignoreDuplicates). */
async function isAlreadyTriaged(inboxId: string): Promise<boolean> {
  const { data, error } = await adminClient.from("inbox_triage").select("inbox_id").eq("inbox_id", inboxId).maybeSingle();
  if (error) return false;
  return !!data;
}

async function setTriagePriority(inboxId: string, priority: TriageRoute["priority"]): Promise<void> {
  const { error } = await adminClient.from("inbox").update({ priority }).eq("id", inboxId);
  if (error) console.error(`[triage] setting the AI priority on ${inboxId} failed:`, error.message);
}

/** The real side effects for triageStoredTicket() (src/lib/desk/triage-stackshift.ts). */
export function storedTriageDeps(settings: TriageSettings, budget: TriageBudget) {
  return {
    alreadyTriaged: isAlreadyTriaged,
    classify: (input: TriageInput) => triageNewThread(input, settings, budget),
    log: (t: ThreadTriage, inboxId: string) => logTriageCall(t, inboxId),
    record: recordTriage,
    setPriority: setTriagePriority,
    alert: alertMood,
  };
}

/** inbox_triage.applied of an existing inbox row, or undefined (no row, or the table/read is unavailable). */
export async function triageAppliedFor(inboxId: string): Promise<boolean | undefined> {
  const { data, error } = await adminClient.from("inbox_triage").select("applied").eq("inbox_id", inboxId).maybeSingle();
  if (error || !data) return undefined;
  return (data as { applied?: boolean }).applied === true;
}
