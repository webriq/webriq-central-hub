// Task 628 — pure rules for a scheduled Desk reply/forward (no I/O, so _docs/task/628-schedule-send.check.ts can run them with tsx).

export const MIN_LEAD_MS = 60_000; // send_at must be at least 1 minute ahead
export const MAX_LEAD_MS = 60 * 24 * 60 * 60 * 1000; // and at most 60 days out
export const SENDING_STALE_MS = 15 * 60_000; // a row stuck in 'sending' this long is marked failed, never retried (it may have been sent)
export const CRON_BATCH = 25;

export type ScheduledMode = "reply" | "forward";
export type ScheduledStatus = "scheduled" | "sending" | "sent" | "cancelled" | "failed";

/** An ISO-8601 timestamp WITH an offset or Z (so the stored UTC instant is unambiguous). */
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export type SendAtResult = { ok: true; sendAt: Date } | { ok: false; error: string };

export function validateSendAt(raw: unknown, now: Date): SendAtResult {
  if (typeof raw !== "string" || !ISO_WITH_OFFSET.test(raw)) return { ok: false, error: "send_at must be an ISO timestamp with a time zone" };
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) return { ok: false, error: "send_at is not a valid date" };
  const lead = at.getTime() - now.getTime();
  if (lead < MIN_LEAD_MS) return { ok: false, error: "Pick a time at least 1 minute from now" };
  if (lead > MAX_LEAD_MS) return { ok: false, error: "Pick a time within the next 60 days" };
  return { ok: true, sendAt: at };
}

export type ScheduledInput = {
  mode: ScheduledMode;
  bodyHtml: string;
  forwardMessageId: string | null;
  sendAt: Date;
  /** Recipients exactly as parseRecipients() returns them (to is null when the composer didn't send one). */
  recipients: { to: string[] | null; cc: string[]; bcc: string[] };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stripTags = (html: string) => html.replace(/<[^>]*>/g, "").trim();

/**
 * The same rules Send applies, plus the schedule: a reply needs a non-empty body; a forward needs at least one To and may
 * carry an empty note; a forward's messageId is null (whole thread) or a uuid.
 * `parsed` is parseRecipients(body); `channelDirect` is true for a StackShift-direct ticket (recipients don't apply there).
 */
export function validateScheduledInput(
  body: Record<string, unknown>,
  parsed: { to: string[] | null; cc: string[]; bcc: string[] },
  now: Date,
  channelDirect: boolean
): { ok: true; value: ScheduledInput } | { ok: false; error: string } {
  const mode = body.mode;
  if (mode !== "reply" && mode !== "forward") return { ok: false, error: 'mode must be "reply" or "forward"' };
  const at = validateSendAt(body.send_at, now);
  if (!at.ok) return at;
  const raw = typeof body.body === "string" ? body.body.trim() : "";
  let forwardMessageId: string | null = null;
  if (mode === "reply") {
    if (!raw || stripTags(raw).length === 0) return { ok: false, error: "Reply body is required" };
    if (!channelDirect && parsed.to !== null && parsed.to.length === 0) return { ok: false, error: "Add at least one To recipient" };
  } else {
    if (!parsed.to || parsed.to.length === 0) return { ok: false, error: "Add at least one To recipient" };
    const id = body.messageId ?? null;
    if (id !== null && (typeof id !== "string" || !UUID_RE.test(id))) return { ok: false, error: "Invalid message id" };
    forwardMessageId = id as string | null;
  }
  return { ok: true, value: { mode, bodyHtml: mode === "forward" && stripTags(raw).length === 0 ? "" : raw, forwardMessageId, sendAt: at.sendAt, recipients: parsed } };
}

export type ClaimRow = { status: ScheduledStatus; version: number; send_at: string };

/**
 * May this delivery claim the row? `version` is the QStash payload's version (undefined for the cron, Send now).
 * `requireDue` is true for QStash and the cron (never before send_at), false for Send now.
 */
export function canClaim(row: ClaimRow, opts: { version?: number; requireDue: boolean; now: Date }): boolean {
  if (row.status !== "scheduled") return false;
  if (opts.version !== undefined && opts.version !== row.version) return false; // a stale delivery of an older edit
  if (opts.requireDue && new Date(row.send_at).getTime() > opts.now.getTime()) return false;
  return true;
}

/** Rows the cron should try, oldest first, capped. */
export function dueRows<T extends ClaimRow>(rows: T[], now: Date): T[] {
  return rows
    .filter((r) => canClaim(r, { requireDue: true, now }))
    .sort((a, b) => new Date(a.send_at).getTime() - new Date(b.send_at).getTime())
    .slice(0, CRON_BATCH);
}

/** A 'sending' row nobody finished: failed, not retried (the mail may already have gone out). */
export function isStuckSending(row: { status: ScheduledStatus; claimed_at: string | null }, now: Date): boolean {
  return row.status === "sending" && !!row.claimed_at && now.getTime() - new Date(row.claimed_at).getTime() > SENDING_STALE_MS;
}

export type Warnings = { customerRepliedSince: boolean; ticketClosed: boolean };

/** Decision 3: still sends; the card only warns. */
export function warningsFor(createdAt: string, latestClientPublicAt: string | null, ticketStatus: string | null): Warnings {
  return {
    customerRepliedSince: !!latestClientPublicAt && new Date(latestClientPublicAt).getTime() > new Date(createdAt).getTime(),
    ticketClosed: ticketStatus === "closed",
  };
}

/** Decision 4: anyone with desk.reply may Cancel / Send now; only the author may Edit. */
export function scheduledAbilities(row: { created_by: string; status: ScheduledStatus }, userId: string, canReply: boolean) {
  const open = row.status === "scheduled";
  // A failed row can be dismissed (Cancel) but not re-sent or edited: schedule a new one.
  return { cancel: canReply && (open || row.status === "failed"), sendNow: canReply && open, edit: canReply && open && row.created_by === userId };
}

/** "GMT +08:00" for the popover header, from a minutes-east-of-UTC offset (what -getTimezoneOffset() returns). */
export function gmtLabel(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  return `GMT ${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** A local date ("2026-12-15") and time ("09:30") from the popover → an ISO instant with the browser's offset, or null when incomplete. */
export function localToIso(date: string, time: string, offsetMinutes: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  const iso = `${date}T${time}:00${off}`;
  return Number.isNaN(new Date(iso).getTime()) ? null : iso;
}
