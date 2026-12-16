// Task 606 — AI triage (596) for NEW StackShift help desk tickets: the Desk poll (inbox.channel 'api') and the direct support API
// (channel 'stackshift'). Pure: the decisions and the shared after-insert orchestration take their side effects as injected functions, so
// `_docs/task/606-triage-stackshift.check.ts` runs them with fakes (no database, no model call). Only type imports from triage-server.
import type { ThreadTriage, TriageInput } from "./triage-server";
import type { TriageMode } from "./triage";

/** A ticket older than this when the Hub first sees it (Desk search lag, the created-pass seed, a reconcile-miss import) is not triaged. */
export const STACKSHIFT_TRIAGE_MAX_AGE_MS = 7 * 86_400_000;

export type PollTriageFacts = {
  mode: TriageMode;
  /** The Desk opening thread was inserted in THIS run (first sight of the ticket's first message). False for replies and updates. */
  openingInserted: boolean;
  /** The ticket has a StackShift-direct twin (inbox.desk_ticket_id = this Desk id): that row is, or was, triaged instead. */
  hasDirectTwin: boolean;
  /** Task 441's heuristic duplicate of an email-poll ticket (the email triage covered it). */
  hasMailDuplicate: boolean;
  /** Hub status of the row after the upsert. */
  status: string | null;
  /** Desk createdTime (ISO) or null. */
  createdAt: string | null;
  nowMs: number;
};

/** Whether the poll triages this ticket now, else why not. Off first: off means no work at all. */
export function pollTriageSkip(f: PollTriageFacts): string | null {
  if (f.mode === "off") return "off";
  if (!f.openingInserted) return "not new";
  if (f.hasDirectTwin) return "direct twin";
  if (f.hasMailDuplicate) return "email duplicate";
  if (f.status === "closed") return "closed";
  const created = Date.parse(String(f.createdAt ?? ""));
  if (Number.isFinite(created) && f.nowMs - created > STACKSHIFT_TRIAGE_MAX_AGE_MS) return "older than 7 days";
  return null;
}

/** The direct path triages unless its Desk copy is already in the Hub (the poll saw the ticket first). */
export const directTriageSkip = (mode: TriageMode, hasDeskTwin: boolean): string | null =>
  mode === "off" ? "off" : hasDeskTwin ? "desk twin" : null;

/**
 * Keep a live-applied AI priority when the poll re-upserts the row after a later Desk change (the upsert rewrites priority from Desk every
 * time). `applied` is inbox_triage.applied of the existing row, undefined when there is none or it could not be read.
 * Task 630: with AI priority off a filtered non-ticket still has applied=true, so later Desk priority changes don't reach it (accepted: it is hidden).
 */
export const keepsAiPriority = (applied: boolean | null | undefined): boolean => applied === true;

export type StoredTriageDeps = {
  alreadyTriaged: (inboxId: string) => Promise<boolean>;
  classify: (input: TriageInput) => Promise<ThreadTriage>;
  log: (t: ThreadTriage, inboxId: string) => Promise<void>;
  record: (inboxId: string, t: ThreadTriage) => Promise<void>;
  setPriority: (inboxId: string, priority: ThreadTriage["route"]["priority"]) => Promise<void>;
  alert: (inboxId: string, t: ThreadTriage, ticket: { ticketNumber: number; subject: string }) => Promise<void>;
};

export type StoredTriageTicket = {
  inboxId: string;
  ticketNumber: number;
  subject: string;
  requesterEmail: string | null;
  customerId: string | null;
  /** The opening thread's body (Desk HTML). */
  openingHtml: string;
};

/**
 * Triage of a stored ticket, for both paths: the poll calls it AFTER the upsert and the opening message (the body only exists then, and the
 * help desk sends its own confirmation, so nothing has to wait for the answer); the direct API calls it in after(), once the 201 is sent. Order: classify → log → store (+ live 594 tag) → live priority → mood alert.
 * Never throws: any failure is logged and the ticket stays exactly as the poll stored it. Returns why it skipped, or null when classified.
 */
export async function triageStoredTicket(deps: StoredTriageDeps, ticket: StoredTriageTicket, skip: string | null): Promise<string | null> {
  if (skip) return skip;
  try {
    if (await deps.alreadyTriaged(ticket.inboxId)) return "already triaged";
    const t = await deps.classify({
      subject: ticket.subject, senderAddress: ticket.requesterEmail ?? "", html: ticket.openingHtml, text: null, customerId: ticket.customerId,
    });
    await deps.log(t, ticket.inboxId);
    if (!t.triage) return t.skipped ?? "no answer";
    await deps.record(ticket.inboxId, t);
    if (t.route.setsPriority) await deps.setPriority(ticket.inboxId, t.route.priority);
    await deps.alert(ticket.inboxId, t, { ticketNumber: ticket.ticketNumber, subject: ticket.subject });
    return null;
  } catch (err) {
    console.error(`[triage] StackShift ticket ${ticket.inboxId}: triage failed; the ticket is unchanged:`, err);
    return "error";
  }
}
