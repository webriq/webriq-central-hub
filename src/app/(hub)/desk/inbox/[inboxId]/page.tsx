import { isKindColumnMissing, parseKind } from "@/lib/desk/ticket-kind";
import { isTriageMissing, toTriageView, TRIAGE_SELECT, TRIAGE_SELECT_WITH_NEEDS_INFO, withNeedsInfoFallback } from "@/lib/desk/triage";
import { redirect, notFound } from "next/navigation";
import { isHoldReason } from "@/lib/desk/hold";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { excludingDeleted } from "@/lib/desk/inbox-deleted";
import { isMissingUnreadColumn } from "@/lib/desk/inbox-unread";
import { V2_ROUTES } from "@/config/constants";
import TicketDetail, { type TicketDetailData } from "./_ticket-detail";
import type { MessageItem } from "./_conversation-thread";
import { parseDuplicateOf } from "../_duplicate";
import { deskCan, loadDeskAbilities } from "@/lib/desk/permissions";
import { alreadyAnswered } from "@/lib/desk/suggest-reply-context";
import { loadReplySettings } from "@/lib/desk/reply-settings";
import { loadTicketSlaView } from "@/lib/scorecard/ticket-sla-server";
import {
  resolveContactName,
  resolveOwnerName,
  resolveDisplayId,
  normalizeName,
  type ContactRow,
  type DeskAgentRow,
} from "../_resolve";

// Ticket Detail (task 303) — routed by inbox.id (UUID) as of task 382 (was inbox.ticket_id,
// "TKT-<n>", since task 326 — that display key stays a UI label only now, no longer the
// routing key; see _resolve.ts's resolveDisplayId()). Same role gate as the list page.
export const dynamic = "force-dynamic";

type TicketDetailRow = {
  id: string;
  ticket_number: number;
  ticket_id: string;
  subject: string;
  status: TicketDetailData["status"];
  priority: TicketDetailData["priority"];
  channel: string;
  requester_email: string | null;
  external_contact_id: string | null;
  source_meta: Record<string, unknown> | null;
  created_at: string;
  resolved_at: string | null;
  first_response_at: string | null;
  updated_at: string;
  customer_id: string | null;
  customers: { company_name: string; llm_excluded: boolean } | null;
};

type MessageRow = {
  id: string;
  author_type: MessageItem["authorType"];
  author_id: string | null;
  body: string;
  visibility: MessageItem["visibility"];
  source_meta: Record<string, unknown> | null;
  created_at: string;
  email_message_id: string | null;
};

type AttachmentRow = {
  id: string;
  entity_id: string;
  filename: string;
  size: number | null;
};

// Zoho's unselected-picklist placeholder for the StackShift Site custom field — leaks into
// source_meta as a literal value on some imported tickets (task 330). Treated as empty.
const STACKSHIFT_PLACEHOLDER = "select stackshift site";

// source_meta custom-field values are typed `unknown` (source_meta is Record<string, unknown>);
// narrow to a trimmed non-empty string or null.
function cfString(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

// source_meta.recipients is stamped by POST /reply on outbound replies; older rows have none.
function recipientsOf(v: unknown): MessageItem["recipients"] {
  if (!v || typeof v !== "object") return null;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((e): e is string => typeof e === "string") : []);
  const r = v as Record<string, unknown>;
  return { to: list(r.to), cc: list(r.cc), bcc: list(r.bcc) };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ inboxId: string }>;
}): Promise<Metadata> {
  const { inboxId } = await params;
  const supabase = await createClient();
  const { data } = await supabase.from("inbox").select("ticket_number").eq("id", inboxId).maybeSingle();
  return { title: data ? `Ticket #${data.ticket_number} · Desk` : "Ticket · Desk" };
}

export default async function TicketDetailPage({ params }: { params: Promise<{ inboxId: string }> }) {
  // Task 382 — routes by inbox.id (UUID), not the "TKT-<n>" display key. See _resolve.ts.
  // Task 391 — param renamed from ticketId to inboxId to match what it actually identifies.
  const { inboxId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inboxId)) notFound();

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) redirect(V2_ROUTES.AUTH_LOGIN);

  const userId = claims.claims.sub as string;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userId).maybeSingle();
  const role = profile?.role ?? null;
  if (!(await deskCan(role, "desk.view_inbox"))) redirect(V2_ROUTES.DASHBOARD);
  const abilities = await loadDeskAbilities(role);
  // Task 631 — Settings › AI reply "off" hides the Suggest reply button. If the setting can't be read the button stays and the API decides.
  const replySettings = abilities.suggestReply ? await loadReplySettings(supabase as never) : null;
  if (replySettings?.state === "ok" && !replySettings.settings.enabled) abilities.suggestReply = false;

  const { data: ticketData, error } = await supabase
    .from("inbox")
    .select(
      "id, ticket_number, ticket_id, subject, status, priority, channel, requester_email, external_contact_id, source_meta, created_at, resolved_at, first_response_at, updated_at, customer_id, customers(company_name, llm_excluded)"
    )
    .eq("id", inboxId)
    .maybeSingle();

  if (error || !ticketData) notFound();
  const t = ticketData as TicketDetailRow;

  // Task 489 — soft-delete state, read separately so the main select above keeps working before migration 185.
  // A 42703 (column missing) just leaves deletedRow null — the thread shows as not deleted.
  const { data: deletedRow } = await supabase
    .from("inbox")
    .select("deleted_at, deleted_by")
    .eq("id", inboxId)
    .maybeSingle();
  // Task 490 — new customer messages since the thread was last opened; the client marks it read on mount.
  // Read separately so the page keeps working before migration 186 (42703 → treated as 0).
  const { data: unreadRow, error: unreadError } = await supabase
    .from("inbox")
    .select("unread_count")
    .eq("id", inboxId)
    .maybeSingle();
  if (unreadError && !isMissingUnreadColumn(unreadError)) {
    console.error("[desk/inbox/[inboxId]] unread lookup failed:", unreadError.message);
  }
  // Task 533 — why the ticket is on hold. A failed read is logged and shows no reason.
  const { data: holdRow, error: holdError } = await supabase
    .from("inbox")
    .select("hold_reason, hold_note, hold_since")
    .eq("id", inboxId)
    .maybeSingle();
  if (holdError) console.error("[desk/inbox/[inboxId]] hold lookup failed:", holdError.message);
  // Task 594 — the ticket type tag. A missing column (migration 233 not applied) means no tag and the control is disabled with a note.
  const { data: kindRow, error: kindError } = await supabase.from("inbox").select("not_a_ticket_kind").eq("id", inboxId).maybeSingle();
  const kindSupported = !isKindColumnMissing(kindError);
  if (kindError && kindSupported) console.error("[desk/inbox/[inboxId]] ticket type lookup failed:", kindError.message);
  // Task 596 — the AI triage (staff-only table, session client so its RLS applies). Missing table (migration 235) = no panel.
  // Task 618: with migration 244's needs-info columns when they exist, else without (the panel then shows no "Needs more info").
  const { data: triageRow, error: triageError } = await withNeedsInfoFallback((withNeedsInfo) =>
    supabase.from("inbox_triage").select(withNeedsInfo ? TRIAGE_SELECT_WITH_NEEDS_INFO : TRIAGE_SELECT).eq("inbox_id", inboxId).maybeSingle(),
  );
  if (triageError && !isTriageMissing(triageError)) console.error("[desk/inbox/[inboxId]] triage lookup failed:", triageError.message);
  // Task 640 — whether this ticket's customer is test data (the score leaves it out). A failed read makes the Deadlines card say "unavailable".
  let customerIsTest: boolean | null = false;
  if (t.customer_id) {
    const { data, error: testError } = await supabase.from("customers").select("is_test").eq("customer_id", t.customer_id).maybeSingle();
    customerIsTest = testError ? null : (data as { is_test?: boolean } | null)?.is_test === true;
  }
  let deletedByName: string | null = null;
  if (deletedRow?.deleted_by) {
    const { data } = await supabase.from("profiles").select("full_name").eq("id", deletedRow.deleted_by).maybeSingle();
    deletedByName = data?.full_name ?? null;
  }

  let contactRow: (ContactRow & { phone: string | null }) | null = null;
  if (t.external_contact_id) {
    const { data } = await supabase
      .from("contacts")
      .select("external_id, full_name, first_name, last_name, email, phone")
      .eq("external_id", t.external_contact_id)
      .maybeSingle();
    contactRow = data;
  }

  const assigneeIdMeta = t.source_meta?.assigneeId;
  let agentRow: DeskAgentRow | null = null;
  if (assigneeIdMeta != null) {
    const { data } = await supabase
      .from("desk_agents")
      .select("external_id, full_name, email")
      .eq("external_id", String(assigneeIdMeta))
      .maybeSingle();
    agentRow = data;
  }

  // Task 497 — soft-deleted messages are hidden; `messageDeleteSupported` is false until migration 190 is applied.
  const { data: messagesData, deletedSupported: messageDeleteSupported } = await excludingDeleted((exclude) => {
    let q = supabase
      .from("inbox_messages")
      .select("id, author_type, author_id, body, visibility, source_meta, created_at, email_message_id")
      .eq("inbox_id", t.id);
    if (exclude) q = q.is("deleted_at", null);
    return q.order("created_at", { ascending: true });
  });
  const messageRows = (messagesData ?? []) as MessageRow[];
  const messageIds = messageRows.map((m) => m.id);

  // Task 640 — the Deadlines card: the score's own per-ticket code, filtered for the viewer's role on the server. Never throws; clients get nothing.
  const slaView = await loadTicketSlaView({
    supabase: supabase as never, role,
    ticket: { id: t.id, ticket_id: t.ticket_id, subject: t.subject, priority: t.priority, status: t.status, created_at: t.created_at, updated_at: t.updated_at, first_response_at: t.first_response_at, resolved_at: t.resolved_at, customer_id: t.customer_id },
    deleted: !!deletedRow?.deleted_at, kindTagged: !!(kindRow as { not_a_ticket_kind?: string | null } | null)?.not_a_ticket_kind,
    customerIsTest, messages: messageRows,
  });

  // Task 328 — resolve each message's author to a Hub user for the exact display name + avatar.
  // The importers persist the raw Zoho identity in source_meta: `author` (threads) OR
  // `commenter` (comments), same { name, email, type } shape. `author_id` is only set when the
  // import could match an email to an auth.users row — null for every NON_DESK_USER comment
  // commenter (WebriQ devs commenting from Zoho Projects, no Desk email), which is why those
  // rows used to fall through to the literal "Staff".
  const identityOf = (m: MessageRow): { name: string | null; email: string | null } => {
    const idn = (m.source_meta?.author ?? m.source_meta?.commenter) as
      | { name?: unknown; email?: unknown }
      | null
      | undefined;
    const name = typeof idn?.name === "string" && idn.name.trim() ? idn.name.trim() : null;
    const email = typeof idn?.email === "string" && idn.email.trim() ? idn.email.toLowerCase().trim() : null;
    return { name, email };
  };
  const identities = messageRows.map(identityOf);

  const authorIds = [...new Set(messageRows.map((m) => m.author_id).filter((v): v is string => !!v))];
  const candidateEmails = [...new Set(identities.map((i) => i.email).filter((v): v is string => !!v))];
  const candidateNames = [...new Set(identities.map((i) => i.name).filter((v): v is string => !!v))];

  type ProfileLite = { id: string; full_name: string | null; avatar_url: string | null };
  const profileById = new Map<string, ProfileLite>();
  const profileByNormName = new Map<string, ProfileLite>();
  if (authorIds.length > 0) {
    const { data } = await supabase.from("profiles").select("id, full_name, avatar_url").in("id", authorIds);
    for (const p of (data ?? []) as ProfileLite[]) profileById.set(p.id, p);
  }
  if (candidateNames.length > 0) {
    // profiles has no email column (email lives in auth.users / the JWT), so an exact full_name
    // match is the only key available here for the import-unmatched rows (e.g. NON_DESK_USER
    // comment commenters). Bucketed by normalized key so lookup is case/accent-insensitive.
    const { data } = await supabase.from("profiles").select("id, full_name, avatar_url").in("full_name", candidateNames);
    for (const p of (data ?? []) as ProfileLite[]) {
      if (p.full_name) profileByNormName.set(normalizeName(p.full_name), p);
    }
  }

  // desk_agents is a flat lookup (no avatar column) — a name-only safety net for a staff row
  // whose Zoho identity name is somehow blank but whose email/author_id still resolves.
  const deskAgentByEmail = new Map<string, string>();
  const deskAgentByNormName = new Map<string, string>();
  if (candidateEmails.length > 0) {
    const { data } = await supabase.from("desk_agents").select("full_name, email").in("email", candidateEmails);
    for (const a of data ?? []) if (a.email && a.full_name) deskAgentByEmail.set(a.email.toLowerCase(), a.full_name);
  }
  if (candidateNames.length > 0) {
    const { data } = await supabase.from("desk_agents").select("full_name").in("full_name", candidateNames);
    for (const a of data ?? []) if (a.full_name) deskAgentByNormName.set(normalizeName(a.full_name), a.full_name);
  }

  const attachmentsByMessageId = new Map<string, AttachmentRow[]>();
  if (messageIds.length > 0) {
    // .is("cid", null) excludes inline (cid-referenced) images resolved via IMAP (task 321) —
    // those are embedded directly in the message HTML, not separate downloadable attachments,
    // so they must not show up as attachment chips or in the Attachments tab (task 320).
    const { data: attachmentRows } = await supabase
      .from("attachments")
      .select("id, entity_id, filename, size")
      .eq("entity_type", "inbox_message")
      .in("entity_id", messageIds)
      .is("cid", null);
    for (const a of (attachmentRows ?? []) as AttachmentRow[]) {
      const list = attachmentsByMessageId.get(a.entity_id) ?? [];
      list.push(a);
      attachmentsByMessageId.set(a.entity_id, list);
    }
  }

  const phoneMeta = t.source_meta?.phone;
  const contactPhone = contactRow?.phone ?? (typeof phoneMeta === "string" ? phoneMeta : null);
  const zohoNumberMeta = t.source_meta?.ticketNumber;
  const zohoTicketNumber = typeof zohoNumberMeta === "string" ? zohoNumberMeta : null;

  // Task 330 — ticket custom fields captured by task 329's import. `whiteLabel`
  // (Zoho cf_white_label) is shown in the ticket UI under the label "Business Name".
  const whiteLabel = cfString(t.source_meta?.whiteLabel);
  const stackShiftRaw = cfString(t.source_meta?.stackShiftSite);
  const stackShiftSite =
    stackShiftRaw && stackShiftRaw.toLowerCase() === STACKSHIFT_PLACEHOLDER ? null : stackShiftRaw;

  // Task 441/443 — set when this ticket is the same conversation as another Hub ticket.
  const duplicateOf = parseDuplicateOf(t.source_meta?.duplicateOf, t.id);

  const contactName = resolveContactName(t, contactRow ?? undefined);

  const ticket: TicketDetailData = {
    id: t.id,
    // Task 386 — must be the UUID: task 382 moved every /api/desk/tickets/[ticketId]/*
    // route (status/notes/reply/file-url) to validate by inbox.id, not the "TKT-<n>"
    // display key t.ticket_id used to be here. Task 391 renamed this field from ticketId to
    // inboxId for consistency with the page's own route param — the API route segment above
    // is still literally named [ticketId] (a separate, out-of-scope route tree).
    inboxId: t.id,
    displayId: resolveDisplayId(t),
    subject: t.subject,
    status: t.status,
    priority: t.priority,
    channel: t.channel,
    contactName,
    contactEmail: contactRow?.email ?? t.requester_email,
    contactPhone,
    accountName: t.customers?.company_name ?? null,
    owner: resolveOwnerName(agentRow ?? undefined),
    createdAt: t.created_at,
    resolvedAt: t.resolved_at,
    firstResponseAt: t.first_response_at,
    slaView,
    zohoTicketNumber,
    whiteLabel,
    stackShiftSite,
    duplicateOf,
    messageDeleteSupported,
    deletedAt: deletedRow?.deleted_at ?? null,
    deletedByName,
    unreadCount: unreadRow?.unread_count ?? 0,
    hold: isHoldReason(holdRow?.hold_reason)
      ? { reason: holdRow.hold_reason, note: holdRow.hold_note ?? null, since: holdRow.hold_since ?? null }
      : null,
    abilities,
    // Task 629 — AI drafting is off for an llm_excluded customer: the button stays, disabled with this reason
    // Task 632 — same pure rule as the server; the note is from the loaded thread and may be out of date if the client just wrote.
    suggestReplyAnswered: alreadyAnswered(messageRows),
    suggestReplyBlocked: t.customers?.llm_excluded ? "AI drafting is turned off for this customer." : null,
    ticketKind: parseKind((kindRow as { not_a_ticket_kind?: string | null } | null)?.not_a_ticket_kind ?? null) ?? null,
    kindSupported,
    triage: triageError ? null : toTriageView(triageRow as Parameters<typeof toTriageView>[0]),
  };

  const messages: MessageItem[] = messageRows.map((m, idx) => {
    const contentTypeMeta = m.source_meta?.contentType;
    // Task 323 — classify into the Threads vs Comments streams. Imported rows carry
    // source_meta.zohoSource ("thread" | "comment"); Hub-native replies/notes don't, so
    // fall back to visibility (internal note -> comment, public reply -> thread).
    const zohoSource = m.source_meta?.zohoSource;
    const kind: MessageItem["kind"] =
      zohoSource === "comment"
        ? "comment"
        : zohoSource === "thread"
          ? "thread"
          : m.visibility === "internal"
            ? "comment"
            : "thread";
    // Task 323/328 — prefer the name Zoho recorded on the imported thread/comment
    // (source_meta.author.name for threads, source_meta.commenter.name for comments —
    // both folded into identities[idx] by identityOf above) over the Hub profile the import
    // resolved by email (which can carry a stale full_name). Falls back to a matched Hub
    // profile / desk_agent, then the ticket contact.
    const { name: zohoName, email: zohoEmail } = identities[idx];
    const isStaff = m.author_type === "staff";
    const prof = isStaff
      ? (m.author_id ? profileById.get(m.author_id) : undefined) ??
        (zohoName ? profileByNormName.get(normalizeName(zohoName)) : undefined)
      : undefined;
    const agentName = isStaff
      ? (zohoEmail ? deskAgentByEmail.get(zohoEmail) : undefined) ??
        (zohoName ? deskAgentByNormName.get(normalizeName(zohoName)) : undefined)
      : undefined;
    const authorName = isStaff
      ? zohoName ?? prof?.full_name ?? agentName ?? "Staff"
      : zohoName ?? contactName;
    return {
      id: m.id,
      authorType: m.author_type,
      authorName,
      // Task 328 — avatar only from a matched Hub profile (re-hosted into the public
      // user-avatars bucket by task 288). Zoho's own photoURL is deliberately unused: those
      // URLs are auth-gated (desk.zoho.com/supportapi, profile.zoho.com) and render broken.
      avatarUrl: prof?.avatar_url ?? null,
      body: m.body,
      isHtml: contentTypeMeta === "text/html",
      visibility: m.visibility,
      kind,
      createdAt: m.created_at,
      attachments: (attachmentsByMessageId.get(m.id) ?? []).map((a) => ({
        id: a.id,
        filename: a.filename,
        size: a.size,
        // Task 514 — email attachments have no hub uploader: label with the message's sender.
        uploaderName: m.author_type === "system" ? null : authorName || null,
      })),
      emailMessageId: m.email_message_id,
      recipients: recipientsOf(m.source_meta?.recipients),
    };
  });

  // Not a secret — same value the reply route already sends the customer From — safe to expose
  // to the client for the reply composer's read-only From row (task 320).
  const fromAddress = process.env.ZOHO_MAIL_FROM_ADDRESS ?? null;

  return <TicketDetail ticket={ticket} messages={messages} fromAddress={fromAddress} />;
}
