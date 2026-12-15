import { NextRequest, NextResponse } from "next/server";
import { parseRecipients } from "@/lib/desk/outbound-mail";
import { validateScheduledInput } from "@/lib/desk/schedule-rules";
import { cancelMessage, publishAt } from "@/lib/qstash";
import { SCHEDULED_COLS, type ScheduledRow } from "@/lib/desk/deliver-scheduled";
import { CALLBACK_PATH, loadRow, scheduledCtx } from "@/lib/desk/scheduled-api";

// Task 628 — PATCH edits (author only, only while still scheduled), DELETE cancels (anyone with desk.reply; a failed row is dismissed).
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ ticketId: string; id: string }> }) {
  const { ticketId, id } = await params;
  const a = await scheduledCtx(ticketId);
  if ("denied" in a) return a.denied;
  const { ctx } = a;
  const r = await loadRow(ctx, id);
  if ("denied" in r) return r.denied;
  const { row } = r;
  if (row.created_by !== ctx.userId) return NextResponse.json({ error: "Only the author can edit a scheduled message" }, { status: 403 });
  if (row.status !== "scheduled") return NextResponse.json({ error: "This message is no longer scheduled" }, { status: 409 });

  const body = await request.json().catch(() => ({}));
  const direct = ctx.ticket.channel === "stackshift";
  const parsed = parseRecipients(direct && row.mode === "reply" ? { body: body.body } : body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const v = validateScheduledInput({ ...body, mode: row.mode, messageId: row.forward_message_id }, parsed, new Date(), direct);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  const { bodyHtml, sendAt, recipients } = v.value;

  // version + 1: a QStash delivery of the previous version finds a different version in the claim and does nothing.
  const { data, error } = await ctx.supabase
    .from("desk_scheduled_replies")
    .update({
      body_html: bodyHtml,
      to_emails: recipients.to ?? [],
      cc_emails: recipients.cc,
      bcc_emails: recipients.bcc,
      send_at: sendAt.toISOString(),
      version: row.version + 1,
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id)
    .eq("status", "scheduled")
    .eq("version", row.version)
    .select(SCHEDULED_COLS);
  if (error) {
    console.error("[api/desk/scheduled] edit failed:", error.message);
    return NextResponse.json({ error: "Failed to save the change" }, { status: 500 });
  }
  const updated = (data ?? [])[0] as ScheduledRow | undefined;
  if (!updated) return NextResponse.json({ error: "This message is no longer scheduled" }, { status: 409 });
  const messageId = await publishAt(CALLBACK_PATH, { id: updated.id, version: updated.version }, sendAt);
  await ctx.supabase.from("desk_scheduled_replies").update({ qstash_message_id: messageId }).eq("id", updated.id);
  await cancelMessage(row.qstash_message_id);
  return NextResponse.json({ ok: true, id: updated.id, sendAt: updated.send_at, viaQstash: !!messageId });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ ticketId: string; id: string }> }) {
  const { ticketId, id } = await params;
  const a = await scheduledCtx(ticketId);
  if ("denied" in a) return a.denied;
  const r = await loadRow(a.ctx, id);
  if ("denied" in r) return r.denied;
  const { data, error } = await a.ctx.supabase
    .from("desk_scheduled_replies")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", r.row.id)
    .in("status", ["scheduled", "failed"])
    .select("id");
  if (error) {
    console.error("[api/desk/scheduled] cancel failed:", error.message);
    return NextResponse.json({ error: "Failed to cancel" }, { status: 500 });
  }
  if (!data || data.length === 0) return NextResponse.json({ error: "This message was already sent or cancelled" }, { status: 409 });
  await cancelMessage(r.row.qstash_message_id); // best effort: the callback re-checks the status anyway
  return NextResponse.json({ ok: true });
}
