import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isWorkingCopySchemaMissing } from "@/lib/wiki/working-copy";
import type { WikiWorkingSaveDetail, WikiWorkingSaveSnapshot } from "@/types/wiki";

// Task 552 — one of the caller's private working-copy saves with its content, plus the previous
// private save as the diff baseline. Owner-only: another user's save id (or a missing table) is a
// 404, never a 403 that would confirm the row exists.

const SELECT = "id, title, content_html, tags, created_at";

type Row = { id: string; title: string; content_html: string; tags: string[]; created_at: string };

function snapshot(row: Row): WikiWorkingSaveSnapshot {
  return { id: row.id, title: row.title, contentHtml: row.content_html, tags: row.tags, createdAt: row.created_at };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ pageId: string; saveId: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { pageId, saveId } = await params;
    const { data: row, error } = await supabase
      .from("wiki_page_working_saves")
      .select(SELECT)
      .eq("id", saveId)
      .eq("page_id", pageId)
      .eq("user_id", user.id)
      .maybeSingle<Row>();

    if (error && !isWorkingCopySchemaMissing(error)) {
      console.error("GET /api/wiki/pages/[pageId]/working-saves/[saveId] error:", error);
      return NextResponse.json({ error: "Failed to fetch save" }, { status: 500 });
    }
    if (!row) return NextResponse.json({ error: "Save not found" }, { status: 404 });

    const { data: prev } = await supabase
      .from("wiki_page_working_saves")
      .select(SELECT)
      .eq("page_id", pageId)
      .eq("user_id", user.id)
      .lt("created_at", row.created_at)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<Row>();

    const detail: WikiWorkingSaveDetail = { save: snapshot(row), previous: prev ? snapshot(prev) : null };
    return NextResponse.json(detail);
  } catch (err) {
    console.error("GET /api/wiki/pages/[pageId]/working-saves/[saveId] unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
