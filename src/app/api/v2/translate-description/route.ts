import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { translateDescription } from "@/lib/ai/translate-description";

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS = { empty: 400, too_long: 413, not_configured: 503, altered_links: 502, truncated: 502, failed: 502 } as const;

// POST /api/v2/translate-description  { kind: "task" | "ticket", id: uuid }  (task 509)
// Takes only the item id: the description is loaded here with the caller's session client (RLS and
// test-data hiding apply), never from the request body. Nothing is written to tasks/tickets.
// Returns { html } on success, { error, code } otherwise.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const kind = body?.kind;
  const id = body?.id;
  if ((kind !== "task" && kind !== "ticket") || typeof id !== "string" || !UUID.test(id)) {
    return NextResponse.json({ error: "kind (task|ticket) and a valid id are required" }, { status: 400 });
  }

  const { data: item } = kind === "task"
    ? await supabase.from("tasks").select("description, project_id").eq("id", id).maybeSingle()
    : await supabase.from("tickets").select("description, project_id").eq("id", id).maybeSingle();
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { data: project } = item.project_id
    ? await supabase.from("projects").select("customer_id").eq("id", item.project_id).maybeSingle()
    : { data: null };

  const result = await translateDescription(item.description ?? "", {
    referenceId: id,
    referenceType: `${kind}_translate`,
    customerId: project?.customer_id ?? undefined,
  });
  if (!result.ok) return NextResponse.json({ error: result.message, code: result.code }, { status: STATUS[result.code] });
  return NextResponse.json({ html: result.html });
}
