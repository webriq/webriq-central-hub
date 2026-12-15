import { NextRequest, NextResponse } from "next/server";
import { deliverScheduledReply } from "@/lib/desk/deliver-scheduled";
import { cancelMessage } from "@/lib/qstash";
import { loadRow, scheduledCtx } from "@/lib/desk/scheduled-api";

// Task 628 — Send now: anyone with desk.reply. Same atomic claim and send as the scheduled delivery, minus the "is it due" condition.
export const maxDuration = 60;

export async function POST(_req: NextRequest, { params }: { params: Promise<{ ticketId: string; id: string }> }) {
  const { ticketId, id } = await params;
  const a = await scheduledCtx(ticketId);
  if ("denied" in a) return a.denied;
  const r = await loadRow(a.ctx, id); // the session read proves the caller can see this row (RLS, test-data hiding)
  if ("denied" in r) return r.denied;
  if (r.row.status !== "scheduled") return NextResponse.json({ error: "This message is no longer scheduled" }, { status: 409 });
  const result = await deliverScheduledReply(r.row.id, { requireDue: false });
  // "skipped" with an error = the ticket lookup failed and the claim was released (it will be retried); without one, someone else already owns it.
  if (result.outcome === "skipped") {
    return result.error
      ? NextResponse.json({ error: result.error }, { status: 503 })
      : NextResponse.json({ error: "This message was already sent or cancelled" }, { status: 409 });
  }
  await cancelMessage(r.row.qstash_message_id);
  if (result.outcome !== "sent") return NextResponse.json({ error: result.error ?? "Failed to send" }, { status: 502 });
  return NextResponse.json({ ok: true });
}
