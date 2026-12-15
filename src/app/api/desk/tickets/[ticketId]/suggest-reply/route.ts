import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { deskCan } from "@/lib/desk/permissions";
import { suggestReply } from "@/lib/desk/suggest-reply";
import { BUDGET } from "@/lib/desk/suggest-reply-context";

// Task 629 — POST /api/desk/tickets/[ticketId]/suggest-reply: an AI draft for the Reply composer. Staff only (desk.suggest_reply AND desk.reply).
// Read-only on the ticket: it returns text and writes nothing but the llm_invocation_logs row. Routes by inbox.id (uuid), like reply/route.ts.
export async function POST(request: NextRequest, { params }: { params: Promise<{ ticketId: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await adminClient.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!(await deskCan(profile?.role, "desk.suggest_reply")) || !(await deskCan(profile?.role, "desk.reply"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { ticketId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticketId)) return NextResponse.json({ error: "Invalid ticket id" }, { status: 400 });

  const body = await request.json().catch(() => ({}));
  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  if (instruction.length > BUDGET.instructionChars) return NextResponse.json({ error: `Instruction must be ${BUDGET.instructionChars} characters or fewer` }, { status: 400 });

  const result = await suggestReply({ supabase, inboxId: ticketId, userId: user.id, instruction, regenerate: body.regenerate === true });
  return result.ok
    ? NextResponse.json({ draftHtml: result.draftHtml, draftText: result.draftText, used: result.used })
    : NextResponse.json({ error: result.error }, { status: result.status });
}
