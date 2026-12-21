import { adminClient } from "@/lib/supabase/admin";
import { excludingDeleted } from "@/lib/desk/inbox-deleted";
import { sendNewEmail, sendReply, uploadAttachment, type UploadedAttachment } from "@/lib/zoho/mail";
import { replyOnDirectTicket } from "@/lib/stackshift-support/direct-reply";
import {
  buildForwardHtml,
  escapeHtml,
  forwardSubject,
  isHtmlBody,
  messageBodyHtml,
  parseRecipients,
  type ForwardedMessage,
} from "@/lib/desk/outbound-mail";
import { sendErrorText } from "@/lib/escalation/email-test";

// Task 628 — the send-and-record bodies of POST /api/desk/tickets/[ticketId]/reply and /forward, moved here VERBATIM so a
// scheduled send (QStash callback, cron, Send now) goes through exactly the code Send uses. The routes keep auth, the role
// gate and request validation; only the `NextResponse.json(...)` returns became `{ ok, status, error }` results the callers map back.

export type SendResult = { ok: true; id: string } | { ok: false; status: number; error: string };

// Mail-client-style quote ("On <date>, <author> wrote:" + blockquote) appended below the reply.
function withQuotedMessage(
  replyHtml: string,
  quoted: { body: string; createdAt: string; isHtml: boolean; author: string }
): string {
  const date = new Date(quoted.createdAt).toUTCString();
  const quotedHtml = messageBodyHtml(quoted.body, quoted.isHtml);
  return (
    `${replyHtml}<br><div>On ${escapeHtml(date)}, ${escapeHtml(quoted.author)} wrote:</div>` +
    `<blockquote style="margin:0 0 0 0.8ex;border-left:1px solid #ccc;padding-left:1ex">${quotedHtml}</blockquote>`
  );
}

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

type MessageRow = {
  id: string;
  author_type: string;
  author_id: string | null;
  body: string;
  visibility: string;
  created_at: string;
  source_meta: Record<string, unknown> | null;
};

// Threads-tab rule (page.tsx task 323): imported rows say so in source_meta.zohoSource; Hub rows by visibility.
function isThreadMessage(m: MessageRow): boolean {
  const zohoSource = m.source_meta?.zohoSource;
  return zohoSource === "thread" || (zohoSource !== "comment" && m.visibility === "public");
}

function identity(m: MessageRow): { name: string | null; email: string | null } {
  const idn = m.source_meta?.author as { name?: unknown; email?: unknown } | undefined;
  return {
    name: typeof idn?.name === "string" && idn.name.trim() ? idn.name.trim() : null,
    email: typeof idn?.email === "string" && idn.email.trim() ? idn.email.trim() : null,
  };
}

/** Reply (task 316/318/446/458): `recipientsBody` is the request body's { to?, cc?, bcc? } (parseRecipients reads it). */
export async function sendDeskReply(args: {
  ticketId: string;
  staffUserId: string;
  bodyHtml: string;
  recipientsBody: Record<string, unknown>;
}): Promise<SendResult> {
  const { ticketId, staffUserId } = args;
  const replyBody = args.bodyHtml;
  const body = args.recipientsBody;
  const user = { id: staffUserId };
  const { data: ticket } = await adminClient
    .from("inbox")
    .select("id, subject, requester_email, external_contact_id, channel")
    .eq("id", ticketId)
    .maybeSingle();
  if (!ticket) return { ok: false as const, status: 404, error: "Ticket not found" };

  // Task 446 — direct StackShift tickets have no Zoho Mail thread; the reply goes out through the outbox.
  // Every other channel falls through to the unchanged Zoho Mail path below.
  if (ticket.channel === "stackshift") {
    const direct = await replyOnDirectTicket({ ticket, staffUserId: user.id, bodyHtml: replyBody });
    return direct.ok ? { ok: true as const, id: direct.id } : { ok: false as const, status: 500, error: direct.error };
  }

  let contactEmail: string | null = null;
  if (ticket.external_contact_id) {
    const { data: contact } = await adminClient
      .from("contacts")
      .select("email")
      .eq("external_id", ticket.external_contact_id)
      .maybeSingle();
    contactEmail = contact?.email ?? null;
  }
  const recipient = contactEmail ?? ticket.requester_email;

  // Staff-editable To/CC/BCC from the composer. An absent `to` keeps the old behaviour (the
  // resolved ticket contact only); a sent `to` replaces it, so the contact can be removed.
  const parsed = parseRecipients(body);
  if ("error" in parsed) return { ok: false as const, status: 400, error: parsed.error };
  const to = parsed.to ?? (recipient ? [recipient] : []);
  const { cc, bcc } = parsed;
  if (to.length === 0) {
    return { ok: false as const, status: 400, error: "Add at least one To recipient" };
  }

  // Reply target: Zoho Mail's reply endpoint threads natively off a specific message ID (path
  // param), unlike Resend's manual In-Reply-To/References headers. Replying to the most recent
  // message in the thread keeps the conversation's tip growing correctly for multi-hop chains.
  // No such message (Desk-imported / Desk-polled ticket) -> fresh email fallback below.
  const { data: latestMessage } = await adminClient
    .from("inbox_messages")
    .select("email_message_id")
    .eq("inbox_id", ticket.id)
    .not("email_message_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const from = process.env.ZOHO_MAIL_FROM_ADDRESS;
  if (!from) {
    // Fail loudly — never silently fall back to an unconfigured From address for a
    // customer-facing send (same "missing secret -> reject, don't fall open" posture used
    // throughout this codebase's other provider integrations).
    return { ok: false as const, status: 500, error: "ZOHO_MAIL_FROM_ADDRESS is not configured — cannot send ticket reply" };
  }

  const subject = /^re:/i.test(ticket.subject) ? ticket.subject : `Re: ${ticket.subject}`;

  let messageId: string | null;
  try {
    let result: { messageId: string | null };
    if (latestMessage?.email_message_id) {
      result = await sendReply({
        replyToMessageId: latestMessage.email_message_id,
        from,
        to,
        cc,
        bcc,
        subject,
        content: replyBody,
      });
    } else {
      // No Zoho Mail message to thread off — Desk-imported / Desk-polled tickets never carry an
      // email_message_id. Send a fresh "Re:" email that quotes the last public message so it
      // still reads as a reply in the customer's inbox. The Hub row below is the same staff
      // reply row either way (body without the quote), so the thread shows it as a normal reply.
      // Task 497 — quote the last *visible* public message (unfiltered until migration 190 is applied).
      const { data: lastPublic } = await excludingDeleted((exclude) => {
        let q = adminClient
          .from("inbox_messages")
          .select("author_type, body, created_at, source_meta")
          .eq("inbox_id", ticket.id)
          .eq("visibility", "public");
        if (exclude) q = q.is("deleted_at", null);
        return q.order("created_at", { ascending: false }).limit(1).maybeSingle();
      });
      result = await sendNewEmail({
        from,
        to,
        cc,
        bcc,
        subject,
        content: lastPublic
          ? withQuotedMessage(replyBody, {
              body: lastPublic.body,
              createdAt: lastPublic.created_at,
              isHtml: isHtmlBody(lastPublic.source_meta),
              author: lastPublic.author_type === "client" ? (recipient ?? to[0]) : from,
            })
          : replyBody,
      });
    }
    messageId = result.messageId;
  } catch (e) {
    console.error("[api/desk/tickets/[ticketId]/reply] send failed:", sendErrorText(e, null));
    return { ok: false as const, status: 502, error: e instanceof Error ? e.message : "Failed to send reply" };
  }

  const { data, error } = await adminClient
    .from("inbox_messages")
    .insert({
      inbox_id: ticket.id,
      author_type: "staff",
      author_id: user.id,
      body: replyBody,
      visibility: "public",
      email_message_id: messageId,
      // Task 320 — body is now Tiptap HTML, not plain text. Without this the detail page's
      // isHtml check (contentTypeMeta === "text/html") stays false for our own outgoing
      // messages and they render as escaped raw tags instead of formatted HTML.
      // `recipients` is what the thread shows as To/Cc/Bcc on this reply.
      source_meta: { contentType: "text/html", recipients: { to, cc, bcc } },
    })
    .select("id")
    .single();

  if (error || !data) {
    // Email was already sent successfully at this point — a failure here means the reply
    // reached the customer but isn't recorded in the Hub thread. Surface distinctly so staff
    // know not to resend (that would email the customer twice), not just "reply failed".
    console.error("[api/desk/tickets/[ticketId]/reply] sent but insert failed:", error?.message);
    return { ok: false as const, status: 500, error: "Reply was sent to the customer but failed to save in the ticket thread — do not resend." };
  }

  return { ok: true as const, id: data.id };
}

/** Forward (task 572): recipients are already parsed and validated by the caller (To non-empty). */
export async function sendDeskForward(args: {
  ticketId: string;
  staffUserId: string;
  noteHtml: string;
  messageId: string | null;
  recipients: { to: string[]; cc: string[]; bcc: string[] };
  /** Scheduled forwards only: how many attachments the forward had when it was scheduled. Fewer now = one was removed, so nothing is sent. */
  minAttachments?: number;
}): Promise<SendResult> {
  const { ticketId, noteHtml, messageId } = args;
  const user = { id: args.staffUserId };
  const { to, cc, bcc } = args.recipients;
  const { data: ticket } = await adminClient
    .from("inbox")
    .select("id, subject, requester_email, external_contact_id")
    .eq("id", ticketId)
    .maybeSingle();
  if (!ticket) return { ok: false as const, status: 404, error: "Ticket not found" };

  const { data: rows, error: rowsError } = await excludingDeleted((exclude) => {
    let q = adminClient
      .from("inbox_messages")
      .select("id, author_type, author_id, body, visibility, created_at, source_meta")
      .eq("inbox_id", ticket.id);
    if (messageId) q = q.eq("id", messageId);
    if (exclude) q = q.is("deleted_at", null);
    return q.order("created_at", { ascending: true });
  });
  if (rowsError) return { ok: false as const, status: 500, error: "Failed to load messages" };
  const messages = ((rows ?? []) as MessageRow[]).filter(isThreadMessage);
  if (messages.length === 0) {
    return { ok: false as const, status: 404, error: messageId ? "Message not found" : "No messages to forward" };
  }

  const from = process.env.ZOHO_MAIL_FROM_ADDRESS;
  if (!from) {
    return { ok: false as const, status: 500, error: "ZOHO_MAIL_FROM_ADDRESS is not configured — cannot forward" };
  }

  // Authors: the identity Zoho recorded, else the Hub profile (staff) / the ticket contact (client).
  let contactEmail: string | null = null;
  if (ticket.external_contact_id) {
    const { data: contact } = await adminClient
      .from("contacts")
      .select("email")
      .eq("external_id", ticket.external_contact_id)
      .maybeSingle();
    contactEmail = contact?.email ?? null;
  }
  const authorIds = [...new Set(messages.map((m) => m.author_id).filter((v): v is string => !!v))];
  const nameById = new Map<string, string>();
  if (authorIds.length > 0) {
    const { data } = await adminClient.from("profiles").select("id, full_name").in("id", authorIds);
    for (const p of data ?? []) if (p.full_name) nameById.set(p.id, p.full_name);
  }
  const authorOf = (m: MessageRow): string => {
    const { name, email } = identity(m);
    if (m.author_type === "client") {
      const addr = email ?? contactEmail ?? ticket.requester_email;
      return name && addr ? `${name} <${addr}>` : (name ?? addr ?? "Customer");
    }
    const staffName = name ?? (m.author_id ? nameById.get(m.author_id) : undefined) ?? "WebriQ Support";
    return email ? `${staffName} <${email}>` : `${staffName} <${from}>`;
  };

  const { data: attachmentRows, error: attError } = await adminClient
    .from("attachments")
    .select("entity_id, filename, size, storage_path")
    .eq("entity_type", "inbox_message")
    .in("entity_id", messages.map((m) => m.id))
    .is("cid", null);
  if (attError) return { ok: false as const, status: 500, error: "Failed to load attachments" };
  const attachments = attachmentRows ?? [];
  // Task 628 (scheduled forwards only; not in the moved code): an attachment removed since scheduling fails the send cleanly, before anything goes out.
  if (args.minAttachments !== undefined && attachments.length < args.minAttachments) {
    return { ok: false as const, status: 409, error: "An attachment was removed since this forward was scheduled — nothing was sent" };
  }
  // shortcut: rows with a null size count as 0 toward the cap; Zoho rejects anything truly oversized.
  const totalBytes = attachments.reduce((sum, a) => sum + (a.size ?? 0), 0);
  if (totalBytes > MAX_ATTACHMENT_BYTES) {
    return { ok: false as const, status: 413, error: "Attachments total more than 20 MB — forward single messages instead" };
  }

  const forwarded: ForwardedMessage[] = messages.map((m) => {
    const recipients = m.source_meta?.recipients as { to?: unknown } | undefined;
    return {
      author: authorOf(m),
      createdAt: m.created_at,
      body: m.body,
      isHtml: isHtmlBody(m.source_meta),
      to: Array.isArray(recipients?.to) ? (recipients.to as string[]) : null,
      attachmentNames: attachments.filter((a) => a.entity_id === m.id).map((a) => a.filename),
    };
  });

  try {
    const uploaded: UploadedAttachment[] = [];
    for (const a of attachments) {
      const { data: file, error } = await adminClient.storage.from("ticket-attachments").download(a.storage_path);
      if (error || !file) throw new Error(`Could not read attachment ${a.filename}`);
      uploaded.push(await uploadAttachment(a.filename, await file.arrayBuffer()));
    }
    await sendNewEmail({
      from,
      to,
      cc,
      bcc,
      subject: forwardSubject(ticket.subject),
      content: buildForwardHtml({ noteHtml, subject: ticket.subject, messages: forwarded }),
      attachments: uploaded,
    });
  } catch (e) {
    console.error("[api/desk/tickets/[ticketId]/forward] send failed:", sendErrorText(e, null));
    return { ok: false as const, status: 502, error: e instanceof Error ? e.message : "Failed to forward" };
  }

  const what = messageId
    ? `the message from ${authorOf(messages[0])} (${new Date(messages[0].created_at).toUTCString()})`
    : `the whole conversation (${messages.length} message${messages.length === 1 ? "" : "s"})`;
  const recipientsText = [to.join(", "), cc.length ? `cc ${cc.join(", ")}` : "", bcc.length ? `bcc ${bcc.join(", ")}` : ""]
    .filter(Boolean)
    .join("; ");
  const { data, error } = await adminClient
    .from("inbox_messages")
    .insert({
      inbox_id: ticket.id,
      author_type: "staff",
      author_id: user.id,
      body: `<p>Forwarded ${escapeHtml(what)} to ${escapeHtml(recipientsText)}${attachments.length ? ` with ${attachments.length} attachment${attachments.length === 1 ? "" : "s"}` : ""}.</p>${noteHtml}`,
      visibility: "internal",
      source_meta: {
        contentType: "text/html",
        forward: { to, cc, bcc, messageId, messageCount: messages.length, attachmentCount: attachments.length },
      },
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[api/desk/tickets/[ticketId]/forward] sent but insert failed:", error?.message);
    return { ok: false as const, status: 500, error: "Forward was sent but failed to save in the thread — do not resend." };
  }

  return { ok: true as const, id: data.id };
}

/** Task 628 — how many attachments a forward would carry right now (stored with a scheduled forward as its floor). Null when the thread can't be read. */
export async function countForwardAttachments(ticketId: string, messageId: string | null): Promise<number | null> {
  const { data: rows, error } = await excludingDeleted((exclude) => {
    let q = adminClient
      .from("inbox_messages")
      .select("id, author_type, author_id, body, visibility, created_at, source_meta")
      .eq("inbox_id", ticketId);
    if (messageId) q = q.eq("id", messageId);
    if (exclude) q = q.is("deleted_at", null);
    return q.order("created_at", { ascending: true });
  });
  if (error) return null;
  const ids = ((rows ?? []) as MessageRow[]).filter(isThreadMessage).map((m) => m.id);
  if (ids.length === 0) return 0;
  const { data, error: attError } = await adminClient
    .from("attachments")
    .select("entity_id")
    .eq("entity_type", "inbox_message")
    .in("entity_id", ids)
    .is("cid", null);
  return attError ? null : (data ?? []).length;
}
