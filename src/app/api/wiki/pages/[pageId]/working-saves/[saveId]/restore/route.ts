import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isRpcError } from "@/lib/wiki/save-errors";
import { isWorkingCopySchemaMissing } from "@/lib/wiki/working-copy";

// Task 552 — restore one of the caller's private working-copy saves back into their working copy
// (a new `restore` save, so it is itself undoable). Nothing live changes, so there is nothing to
// broadcast and no 409: `baseRevision` is only recorded. Owner-only: another user's save id → 404.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ pageId: string; saveId: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { pageId, saveId } = await params;
    const body = await request.json().catch(() => null);
    const baseRevision = (body as { baseRevision?: unknown } | null)?.baseRevision;
    if (typeof baseRevision !== "number" || !Number.isInteger(baseRevision)) {
      return NextResponse.json({ error: "baseRevision is required" }, { status: 400 });
    }

    const { data: save, error: readError } = await supabase
      .from("wiki_page_working_saves")
      .select("title, content_html, tags")
      .eq("id", saveId)
      .eq("page_id", pageId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (readError && !isWorkingCopySchemaMissing(readError)) {
      console.error("POST working-saves restore: read error:", readError);
      return NextResponse.json({ error: "Failed to restore save" }, { status: 500 });
    }
    if (!save) return NextResponse.json({ error: "Save not found" }, { status: 404 });

    const { data: page, error } = await supabase.rpc("wiki_save_working_copy", {
      p_page_id: pageId,
      p_base_revision: baseRevision,
      p_title: save.title,
      p_content_html: save.content_html,
      p_tags: save.tags,
      p_kind: "restore",
    });
    if (error || !page) {
      if (isRpcError(error, "P0404")) return NextResponse.json({ error: "Page not found" }, { status: 404 });
      if (isRpcError(error, "42501")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      console.error("POST working-saves restore error:", error);
      return NextResponse.json({ error: "Failed to restore save" }, { status: 500 });
    }

    return NextResponse.json({ id: page.id, version: page.version, revision: page.revision, workingCopy: true });
  } catch (err) {
    console.error("POST /api/wiki/pages/[pageId]/working-saves/[saveId]/restore unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
