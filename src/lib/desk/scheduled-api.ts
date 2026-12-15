import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { deskCan } from "@/lib/desk/permissions";
import type { Database } from "@/types/database";
import { SCHEDULED_COLS, TABLE_MISSING, type ScheduledRow } from "@/lib/desk/deliver-scheduled";
import { scheduledAbilities, warningsFor } from "@/lib/desk/schedule-rules";

// Task 628 — shared plumbing of the /api/desk/tickets/[ticketId]/scheduled routes: session + desk.reply gate (the same deskCan the Send
// routes use, which reads role_permissions like my_permission() in the RLS policies), the uuid check, and the ticket visibility check through
// the SESSION client so migration 215's test-data hiding applies to the schedule routes exactly as it does to the inbox.

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CALLBACK_PATH = "/api/desk/scheduled-replies/qstash-deliver";

export type ScheduledCtx = {
  supabase: SupabaseClient<Database>;
  userId: string;
  ticket: { id: string; channel: string | null; status: string | null };
};

export function notMigrated() {
  return NextResponse.json({ error: "not_migrated" }, { status: 409 });
}

export async function scheduledCtx(ticketId: string): Promise<{ ctx: ScheduledCtx } | { denied: NextResponse }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { denied: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data: profile } = await adminClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!(await deskCan(profile?.role, "desk.reply"))) return { denied: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  if (!UUID_RE.test(ticketId)) return { denied: NextResponse.json({ error: "Invalid ticket id" }, { status: 400 }) };
  const { data: ticket } = await supabase.from("inbox").select("id, channel, status").eq("id", ticketId).maybeSingle();
  if (!ticket) return { denied: NextResponse.json({ error: "Ticket not found" }, { status: 404 }) };
  return { ctx: { supabase, userId: user.id, ticket: ticket as ScheduledCtx["ticket"] } };
}

/** One row as the card needs it: stored fields, the author's name, the two warnings and what the viewer may do. */
export async function toCard(ctx: ScheduledCtx, rows: ScheduledRow[]) {
  if (rows.length === 0) return [];
  const { data: latest } = await ctx.supabase
    .from("inbox_messages")
    .select("created_at")
    .eq("inbox_id", ctx.ticket.id)
    .eq("author_type", "client")
    .eq("visibility", "public")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const ids = [...new Set(rows.map((r) => r.created_by))];
  const { data: people } = await ctx.supabase.from("profiles").select("id, full_name").in("id", ids);
  const nameOf = new Map((people ?? []).map((p) => [p.id, p.full_name as string | null]));
  return rows.map((r) => ({
    id: r.id,
    mode: r.mode,
    status: r.status,
    error: r.error,
    sendAt: r.send_at,
    createdAt: r.created_at,
    createdBy: r.created_by,
    authorName: nameOf.get(r.created_by) ?? null,
    bodyHtml: r.body_html,
    to: r.to_emails,
    cc: r.cc_emails,
    bcc: r.bcc_emails,
    forwardMessageId: r.forward_message_id,
    warnings: warningsFor(r.created_at, latest?.created_at ?? null, ctx.ticket.status),
    abilities: scheduledAbilities(r, ctx.userId, true), // the route already required desk.reply
  }));
}

export async function loadRow(ctx: ScheduledCtx, id: string): Promise<{ row: ScheduledRow } | { denied: NextResponse }> {
  if (!UUID_RE.test(id)) return { denied: NextResponse.json({ error: "Invalid id" }, { status: 400 }) };
  const { data, error } = await ctx.supabase.from("desk_scheduled_replies").select(SCHEDULED_COLS).eq("id", id).eq("inbox_id", ctx.ticket.id).maybeSingle();
  if (error) return { denied: TABLE_MISSING.has(error.code ?? "") ? notMigrated() : NextResponse.json({ error: "Failed to load the scheduled message" }, { status: 500 }) };
  if (!data) return { denied: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { row: data as ScheduledRow };
}
