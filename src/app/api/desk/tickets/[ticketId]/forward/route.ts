import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { deskCan } from "@/lib/desk/permissions";
import { sendDeskForward } from "@/lib/desk/send-reply";
import { parseRecipients } from "@/lib/desk/outbound-mail";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

  // Task 628 — the send-and-record body lives in lib/desk/send-reply.ts (shared with the scheduled-send delivery).
  const result = await sendDeskForward({ ticketId, staffUserId: user.id, noteHtml, messageId, recipients: { to, cc, bcc } });
  return result.ok ? NextResponse.json({ ok: true, id: result.id }) : NextResponse.json({ error: result.error }, { status: result.status });
}
