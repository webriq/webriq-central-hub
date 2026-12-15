import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { deskCan } from "@/lib/desk/permissions";
import { sendDeskReply } from "@/lib/desk/send-reply";

// Customer-facing reply (task 316, migrated from Resend to the Zoho Mail API by task 318) —
// sends a real email via Zoho Mail's native reply endpoint (or, task 458, a fresh "Re:" email
// quoting the last message when the ticket has no mail message to thread off) to the
// staff-chosen To/Cc/Bcc and, only on send success, records
// it as a public ticket_messages row. Staff-only, same role gate and adminClient-write
// precedent as notes/route.ts. Not AI-drafted (see src/lib/ai/reply.ts for that, unrelated flow).
export async function POST(request: NextRequest, { params }: { params: Promise<{ ticketId: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await adminClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!(await deskCan(profile?.role, "desk.reply"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Task 382 — routes by inbox.id (UUID), not the "TKT-<n>" display key. See _resolve.ts.
  const { ticketId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticketId)) {
    return NextResponse.json({ error: "Invalid ticket id" }, { status: 400 });
  }

  const body = await request.json().catch(() => ({}));
  const replyBody = typeof body.body === "string" ? body.body.trim() : "";
  // Task 320 — body is now Tiptap HTML; an "empty" editor still serializes to "<p></p>", which
  // is a non-empty string, so a plain truthiness check no longer rejects an empty reply.
  if (!replyBody || replyBody.replace(/<[^>]*>/g, "").trim().length === 0) {
    return NextResponse.json({ error: "Reply body is required" }, { status: 400 });
  }

  // Task 628 — the send-and-record body lives in lib/desk/send-reply.ts (shared with the scheduled-send delivery).
  const result = await sendDeskReply({ ticketId, staffUserId: user.id, bodyHtml: replyBody, recipientsBody: body });
  return result.ok ? NextResponse.json({ ok: true, id: result.id }) : NextResponse.json({ error: result.error }, { status: result.status });
}
