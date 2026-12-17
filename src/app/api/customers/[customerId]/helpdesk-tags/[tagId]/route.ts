import { NextRequest, NextResponse } from "next/server";
import { requireHelpdeskManager } from "@/lib/helpdesk/staff-guard";
import { normalizeTagName, tagNameError } from "@/lib/helpdesk/tags";

// Task 666 (R4) — staff rename (PATCH { name }) or delete (DELETE; removes it from every request) a customer's Helpdesk tag.
// Writes go through the session (helpdesk_tags_staff_write), scoped to this customer.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ customerId: string; tagId: string }> }) {
  const { customerId, tagId } = await params;
  const guard = await requireHelpdeskManager(customerId);
  if (!guard.ok) return guard.response;

  const { name } = (await req.json().catch(() => ({}))) as { name?: unknown };
  if (typeof name !== "string") return NextResponse.json({ error: "Enter a tag name." }, { status: 400 });
  const invalid = tagNameError(name);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const { data, error } = await guard.manager.supabase
    .from("helpdesk_tags").update({ name: normalizeTagName(name) }).eq("id", tagId).eq("customer_id", customerId).select("id, name").maybeSingle();
  if (error?.code === "23505") return NextResponse.json({ error: "This customer already has a tag with that name." }, { status: 409 });
  if (error) {
    console.error("[helpdesk-tags] rename failed:", error.message);
    return NextResponse.json({ error: "Couldn't rename the tag." }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "Tag not found" }, { status: 404 });
  return NextResponse.json({ tag: data });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ customerId: string; tagId: string }> }) {
  const { customerId, tagId } = await params;
  const guard = await requireHelpdeskManager(customerId);
  if (!guard.ok) return guard.response;

  const { data, error } = await guard.manager.supabase
    .from("helpdesk_tags").delete().eq("id", tagId).eq("customer_id", customerId).select("id");
  if (error) {
    console.error("[helpdesk-tags] delete failed:", error.message);
    return NextResponse.json({ error: "Couldn't delete the tag." }, { status: 500 });
  }
  if (!data?.length) return NextResponse.json({ error: "Tag not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
