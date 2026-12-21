import { adminClient } from "@/lib/supabase/admin";
import { excludingDeleted } from "@/lib/desk/inbox-deleted";
import { createNotification } from "@/lib/notifications";
import { deskCan } from "@/lib/desk/permissions";
import { V2_ROUTES } from "@/config/constants";
import { maskEmailAddresses, sendErrorText } from "@/lib/escalation/email-test";
import { sendDeskForward, sendDeskReply, type SendResult } from "@/lib/desk/send-reply";
import { SENDING_STALE_MS, CRON_BATCH } from "@/lib/desk/schedule-rules";
import type { Database } from "@/types/database";

// Task 628 — delivery of a scheduled Desk reply/forward. Three callers, one function: the QStash callback (exact time), the 5-minute
// cron (fallback) and "Send now". The claim is a single conditional UPDATE, so a QStash double delivery, a QStash/cron overlap or a
// double click can never send twice. A row stuck in 'sending' is never retried (the mail may already be out): the sweep fails it.

export type ScheduledRow = Database["public"]["Tables"]["desk_scheduled_replies"]["Row"];
export const SCHEDULED_COLS =
  "id, inbox_id, created_by, mode, body_html, to_emails, cc_emails, bcc_emails, forward_message_id, expected_attachments, send_at, version, status, error, sent_message_id, qstash_message_id, claimed_at, created_at, updated_at";
export const TABLE_MISSING = new Set(["PGRST205", "42P01"]);

export type DeliverOutcome = { outcome: "sent" | "skipped" | "failed" | "cancelled"; error?: string };

async function notifyAuthor(row: ScheduledRow, reason: string): Promise<void> {
  try {
    const { data: ticket } = await adminClient.from("inbox").select("ticket_number, subject, customer_id").eq("id", row.inbox_id).maybeSingle();
    // Test tickets: only a Test User author is told (fail closed on a lookup error), same posture as the triage alerts.
    let isTest = false;
    if (ticket?.customer_id) {
      const { data: c, error } = await adminClient.from("customers").select("is_test").eq("customer_id", ticket.customer_id).maybeSingle();
      if (error) return;
      isTest = (c as { is_test?: boolean } | null)?.is_test === true;
    }
    if (isTest) {
      const { data: p, error } = await adminClient.from("profiles").select("is_test_user").eq("id", row.created_by).maybeSingle();
      if (error || (p as { is_test_user?: boolean } | null)?.is_test_user !== true) return;
    }
    const label = ticket ? `TKT-${ticket.ticket_number}` : "a ticket";
    await createNotification(row.created_by, {
      type: "desk_scheduled_failed",
      title: `Scheduled ${row.mode} not sent: ${label}`,
      body: `${ticket?.subject ?? ""} — ${reason}`.slice(0, 500),
      url: `${V2_ROUTES.DESK_INBOX}/${row.inbox_id}`,
    });
  } catch (e) {
    console.error("[desk-scheduled] failure notice failed:", e instanceof Error ? e.message : e);
  }
}

async function finish(row: ScheduledRow, patch: Database["public"]["Tables"]["desk_scheduled_replies"]["Update"]): Promise<void> {
  const { error } = await adminClient
    .from("desk_scheduled_replies")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("status", "sending");
  if (error) console.error(`[desk-scheduled] could not record the outcome of ${row.id}:`, error.message);
}

/** Claim then send. `version` is set by the QStash callback (a stale edit's delivery no-ops); `requireDue` is false only for Send now. */
export async function deliverScheduledReply(id: string, opts: { version?: number; requireDue: boolean }): Promise<DeliverOutcome> {
  const nowIso = new Date().toISOString();
  let q = adminClient
    .from("desk_scheduled_replies")
    .update({ status: "sending", claimed_at: nowIso, updated_at: nowIso })
    .eq("id", id)
    .eq("status", "scheduled");
  if (opts.version !== undefined) q = q.eq("version", opts.version);
  if (opts.requireDue) q = q.lte("send_at", nowIso);
  const { data: claimed, error: claimError } = await q.select(SCHEDULED_COLS);
  if (claimError) {
    if (!TABLE_MISSING.has(claimError.code ?? "")) console.error(`[desk-scheduled] claim of ${id} failed:`, claimError.message);
    return { outcome: "skipped" };
  }
  const row = (claimed ?? [])[0] as ScheduledRow | undefined;
  if (!row) return { outcome: "skipped" };

  // A soft-deleted (or gone) ticket: don't send.
  const { data: live, error: liveError } = await excludingDeleted((exclude) => {
    let t = adminClient.from("inbox").select("id").eq("id", row.inbox_id);
    if (exclude) t = t.is("deleted_at", null);
    return t.maybeSingle();
  });
  if (liveError) {
    // Fail closed: if we can't tell whether the ticket still exists, don't send. Release the claim so the cron retries on its next tick.
    console.error(`[desk-scheduled] live-ticket lookup for ${row.id} failed:`, liveError.message);
    await adminClient
      .from("desk_scheduled_replies")
      .update({ status: "scheduled", claimed_at: null, updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "sending");
    return { outcome: "skipped", error: "ticket lookup failed; will retry" };
  }
  if (!live) {
    await finish(row, { status: "cancelled", error: "ticket deleted" });
    await notifyAuthor(row, "the ticket was deleted");
    return { outcome: "cancelled", error: "ticket deleted" };
  }

  // The author must still hold desk.reply (role changed or account deactivated since scheduling): same gate as Send.
  const { data: author } = await adminClient.from("profiles").select("role").eq("id", row.created_by).maybeSingle();
  if (!(await deskCan(author?.role, "desk.reply"))) {
    await finish(row, { status: "failed", error: "author can no longer reply" });
    await notifyAuthor(row, "you can no longer reply to this ticket");
    return { outcome: "failed", error: "author can no longer reply" };
  }

  let result: SendResult;
  try {
    result =
      row.mode === "reply"
        ? await sendDeskReply({
            ticketId: row.inbox_id,
            staffUserId: row.created_by,
            bodyHtml: row.body_html,
            // An empty To list means the composer sent none (a StackShift-direct ticket): omit it so the same default applies as in Send.
            recipientsBody: row.to_emails.length > 0 ? { to: row.to_emails, cc: row.cc_emails, bcc: row.bcc_emails } : { cc: row.cc_emails, bcc: row.bcc_emails },
          })
        : await sendDeskForward({
            ticketId: row.inbox_id,
            staffUserId: row.created_by,
            noteHtml: row.body_html,
            messageId: row.forward_message_id,
            recipients: { to: row.to_emails, cc: row.cc_emails, bcc: row.bcc_emails },
            minAttachments: row.expected_attachments ?? undefined,
          });
  } catch (e) {
    result = { ok: false, status: 500, error: e instanceof Error || (typeof e === "object" && e !== null && "message" in e) ? sendErrorText(e, null) : "Send failed" };
  }
  if (result.ok) {
    await finish(row, { status: "sent", sent_message_id: row.mode === "reply" ? result.id : null, error: null });
    return { outcome: "sent" };
  }
  // Task 667 — one masked reason for everything downstream (the stored error, the notice, the QStash log and response, send-now's 502, the red line):
  // the provider's text can quote a recipient's address.
  const reason = maskEmailAddresses(result.error);
  await finish(row, { status: "failed", error: reason.slice(0, 500) });
  await notifyAuthor(row, reason);
  return { outcome: "failed", error: reason };
}

/** Cron: fail rows stuck in 'sending' (never retried) and tell their authors. */
export async function sweepStuckSending(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - SENDING_STALE_MS).toISOString();
  const { data, error } = await adminClient
    .from("desk_scheduled_replies")
    .update({ status: "failed", error: "interrupted — check the thread before resending", updated_at: now.toISOString() })
    .eq("status", "sending")
    .lt("claimed_at", cutoff)
    .select(SCHEDULED_COLS);
  if (error) {
    if (!TABLE_MISSING.has(error.code ?? "")) console.error("[desk-scheduled] sweep failed:", error.message);
    return 0;
  }
  const rows = (data ?? []) as ScheduledRow[];
  for (const r of rows) await notifyAuthor(r, "it was interrupted mid-send — check the thread before resending");
  return rows.length;
}

/** Cron: ids of overdue scheduled rows, oldest first. */
export async function dueScheduledIds(now: Date): Promise<{ ids: string[]; missing: boolean }> {
  const { data, error } = await adminClient
    .from("desk_scheduled_replies")
    .select("id")
    .eq("status", "scheduled")
    .lte("send_at", now.toISOString())
    .order("send_at", { ascending: true })
    .limit(CRON_BATCH);
  if (error) {
    if (TABLE_MISSING.has(error.code ?? "")) return { ids: [], missing: true };
    console.error("[desk-scheduled] due lookup failed:", error.message);
    return { ids: [], missing: false };
  }
  return { ids: (data ?? []).map((r) => r.id), missing: false };
}
