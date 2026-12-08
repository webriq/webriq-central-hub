import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { excludingDeleted } from "@/lib/desk/inbox-deleted";
import { deskCan } from "@/lib/desk/permissions";
import { sendNewEmail, uploadAttachment, type UploadedAttachment } from "@/lib/zoho/mail";
import {
  buildForwardHtml,
  escapeHtml,
  forwardSubject,
  isHtmlBody,
  parseRecipients,
  type ForwardedMessage,
} from "@/lib/desk/outbound-mail";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

// Task 572 — forward the ticket's public thread (or one thread message) as a fresh Zoho Mail email to
// staff-chosen To/Cc/Bcc, with the original attachments. Every channel, StackShift included: a forward
// never goes through the StackShift outbox. On send success a Private note records who it went to — it
// is internal, so it is neither a first response nor an unread customer message.
export async function POST(request: NextRequest, { params }: { params: Promise<{ ticketId: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await adminClient.from("profiles").select("role, full_name").eq("id", user.id).maybeSingle();
  // Forwarding sends customer email, so it follows the same setting as Reply (task 509c).
  if (!(await deskCan(profile?.role, "desk.reply"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { ticketId } = await params;
  if (!UUID_RE.test(ticketId)) return NextResponse.json({ error: "Invalid ticket id" }, { status: 400 });

  const body = await request.json().catch(() => ({}));
  const messageId: string | null = body.messageId ?? null;
  if (messageId !== null && (typeof messageId !== "string" || !UUID_RE.test(messageId))) {
    return NextResponse.json({ error: "Invalid message id" }, { status: 400 });
  }
  const noteHtml = typeof body.note === "string" && body.note.replace(/<[^>]*>/g, "").trim() ? body.note.trim() : "";

  const parsed = parseRecipients(body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { cc, bcc } = parsed;
  const to = parsed.to ?? [];
  if (to.length === 0) return NextResponse.json({ error: "Add at least one To recipient" }, { status: 400 });

  const { data: ticket } = await adminClient
    .from("inbox")
    .select("id, subject, requester_email, external_contact_id")
    .eq("id", ticketId)
    .maybeSingle();
  if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });

  const { data: rows, error: rowsError } = await excludingDeleted((exclude) => {
    let q = adminClient
      .from("inbox_messages")
      .select("id, author_type, author_id, body, visibility, created_at, source_meta")
      .eq("inbox_id", ticket.id);
    if (messageId) q = q.eq("id", messageId);
    if (exclude) q = q.is("deleted_at", null);
    return q.order("created_at", { ascending: true });
  });
  if (rowsError) return NextResponse.json({ error: "Failed to load messages" }, { status: 500 });
  const messages = ((rows ?? []) as MessageRow[]).filter(isThreadMessage);
  if (messages.length === 0) {
    return NextResponse.json({ error: messageId ? "Message not found" : "No messages to forward" }, { status: 404 });
  }

  const from = process.env.ZOHO_MAIL_FROM_ADDRESS;
  if (!from) {
    return NextResponse.json({ error: "ZOHO_MAIL_FROM_ADDRESS is not configured — cannot forward" }, { status: 500 });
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
  if (attError) return NextResponse.json({ error: "Failed to load attachments" }, { status: 500 });
  const attachments = attachmentRows ?? [];
  // shortcut: rows with a null size count as 0 toward the cap; Zoho rejects anything truly oversized.
  const totalBytes = attachments.reduce((sum, a) => sum + (a.size ?? 0), 0);
  if (totalBytes > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json(
      { error: "Attachments total more than 20 MB — forward single messages instead" },
      { status: 413 }
    );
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
    console.error("[api/desk/tickets/[ticketId]/forward] send failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed to forward" }, { status: 502 });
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
    return NextResponse.json(
      { error: "Forward was sent but failed to save in the thread — do not resend." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, id: data.id });
}
