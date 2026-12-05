import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isWorkingCopySchemaMissing } from "@/lib/wiki/working-copy";
import type { WikiWorkingSaveSummary } from "@/types/wiki";

// Task 552 — the caller's OWN private working-copy saves for a page, newest first (metadata only;
// content per save via ./[saveId]). Session client only: `wiki_page_working_saves` is owner-only
// RLS (migration 197), and the query also filters on the caller's id, so another user's saves can
// never be listed. A database without migration 197 returns an empty list.

export async function GET(_request: NextRequest, { params }: { params: Promise<{ pageId: string }> }) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { pageId } = await params;
    const { data, error } = await supabase
      .from("wiki_page_working_saves")
      .select("id, kind, title, tags, base_revision, created_at")
      .eq("page_id", pageId)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      if (isWorkingCopySchemaMissing(error)) return NextResponse.json([] satisfies WikiWorkingSaveSummary[]);
      console.error("GET /api/wiki/pages/[pageId]/working-saves error:", error);
      return NextResponse.json({ error: "Failed to fetch saves" }, { status: 500 });
    }

    const saves: WikiWorkingSaveSummary[] = (data ?? []).map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      tags: r.tags,
      baseRevision: r.base_revision,
      createdAt: r.created_at,
    }));
    return NextResponse.json(saves);
  } catch (err) {
    console.error("GET /api/wiki/pages/[pageId]/working-saves unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
