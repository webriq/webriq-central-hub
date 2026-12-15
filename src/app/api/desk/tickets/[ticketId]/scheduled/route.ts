import { NextRequest, NextResponse } from "next/server";
import { parseRecipients } from "@/lib/desk/outbound-mail";
import { countForwardAttachments } from "@/lib/desk/send-reply";
import { validateScheduledInput } from "@/lib/desk/schedule-rules";
import { publishAt } from "@/lib/qstash";
import { SCHEDULED_COLS, TABLE_MISSING, type ScheduledRow } from "@/lib/desk/deliver-scheduled";
import { CALLBACK_PATH, notMigrated, scheduledCtx, toCard } from "@/lib/desk/scheduled-api";

// Task 628 — scheduled Desk Reply / Forward. GET lists the ticket's open scheduled messages (plus failed ones, so the author sees why);
// POST creates one. Everything needs desk.reply (403 otherwise); reads and writes use the session client, so RLS (desk.reply + the
// test-data hiding of migration 215) applies. Delivery is lib/desk/deliver-scheduled.ts.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ ticketId: string }> }) {
  const a = await scheduledCtx((await params).ticketId);
  if ("denied" in a) return a.denied;
  const { data, error } = await a.ctx.supabase
    .from("desk_scheduled_replies")
    .select(SCHEDULED_COLS)
    .eq("inbox_id", a.ctx.ticket.id)
    .in("status", ["scheduled", "sending", "failed"])
    .order("send_at", { ascending: true });
  if (error) {
    if (TABLE_MISSING.has(error.code ?? "")) return notMigrated();
    console.error("[api/desk/scheduled] list failed:", error.message);
    return NextResponse.json({ error: "Failed to load scheduled messages" }, { status: 500 });
  }
  return NextResponse.json({ items: await toCard(a.ctx, (data ?? []) as ScheduledRow[]) });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ ticketId: string }> }) {
  const a = await scheduledCtx((await params).ticketId);
  if ("denied" in a) return a.denied;
  const { ctx } = a;
  const body = await request.json().catch(() => ({}));
  const direct = ctx.ticket.channel === "stackshift";
  // A direct StackShift reply goes through the outbox, so recipients don't apply (Send ignores them there too); a forward always needs them.
  const parsed = parseRecipients(direct && body.mode === "reply" ? { body: body.body } : body);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const v = validateScheduledInput(body, parsed, new Date(), direct);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  const { mode, bodyHtml, forwardMessageId, sendAt, recipients } = v.value;
  const expected = mode === "forward" ? await countForwardAttachments(ctx.ticket.id, forwardMessageId) : null;

  const { data, error } = await ctx.supabase
    .from("desk_scheduled_replies")
    .insert({
      inbox_id: ctx.ticket.id,
      created_by: ctx.userId,
      mode,
      body_html: bodyHtml,
      to_emails: recipients.to ?? [],
      cc_emails: recipients.cc,
      bcc_emails: recipients.bcc,
      forward_message_id: forwardMessageId,
      expected_attachments: expected,
      send_at: sendAt.toISOString(),
    })
    .select(SCHEDULED_COLS)
    .single();
  if (error || !data) {
    if (error && TABLE_MISSING.has(error.code ?? "")) return notMigrated();
    console.error("[api/desk/scheduled] insert failed:", error?.message);
    return NextResponse.json({ error: "Failed to schedule the message" }, { status: 500 });
  }
  const row = data as ScheduledRow;
  // Exact-time delivery through QStash when configured; otherwise (or if the publish fails) the 5-minute cron delivers it.
  const messageId = await publishAt(CALLBACK_PATH, { id: row.id, version: row.version }, sendAt);
  if (messageId) await ctx.supabase.from("desk_scheduled_replies").update({ qstash_message_id: messageId }).eq("id", row.id);
  return NextResponse.json({ ok: true, id: row.id, sendAt: row.send_at, viaQstash: !!messageId });
}
