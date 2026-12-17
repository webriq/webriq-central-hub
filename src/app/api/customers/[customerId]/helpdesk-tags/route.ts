import { NextRequest, NextResponse } from "next/server";
import { requireHelpdeskManager } from "@/lib/helpdesk/staff-guard";
import { HELPDESK_NOT_APPLIED, HELPDESK_TABLE_MISSING } from "@/lib/helpdesk/client-users";

// Task 666 (R4) — GET the customer's Helpdesk tags with how many requests use each (staff section). Clients create tags
// from the Helpdesk (helpdesk_create_tag); staff rename/delete them via ./[tagId].
export async function GET(_req: NextRequest, { params }: { params: Promise<{ customerId: string }> }) {
  const { customerId } = await params;
  const guard = await requireHelpdeskManager(customerId);
  if (!guard.ok) return guard.response;
  const db = guard.manager.supabase;

  const { data: tags, error } = await db
    .from("helpdesk_tags").select("id, name, created_at").eq("customer_id", customerId).order("name");
  if (error) {
    if (HELPDESK_TABLE_MISSING.has(error.code)) return NextResponse.json({ tags: [], notApplied: true, message: HELPDESK_NOT_APPLIED });
    console.error("[helpdesk-tags] list failed:", error.message);
    return NextResponse.json({ error: "Couldn't load tags." }, { status: 500 });
  }

  // Usage counts. ≤ 100 tags per customer, but tag links can pass PostgREST's 1000-row page, so page through them.
  const counts = new Map<string, number>();
  const ids = (tags ?? []).map((t) => t.id);
  for (let from = 0; ids.length > 0; from += 1000) {
    const { data: links, error: linkErr } = await db.from("ticket_tags").select("tag_id").in("tag_id", ids).order("tag_id").range(from, from + 999);
    if (linkErr) {
      console.error("[helpdesk-tags] counts failed:", linkErr.message);
      break;
    }
    for (const l of links ?? []) counts.set(l.tag_id, (counts.get(l.tag_id) ?? 0) + 1);
    if (!links || links.length < 1000) break;
  }

  return NextResponse.json({ tags: (tags ?? []).map((t) => ({ id: t.id, name: t.name, uses: counts.get(t.id) ?? 0 })) });
}
