import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { conflictResponse, isRpcError } from "@/lib/wiki/save-errors";
import { isWorkingCopySchemaMissing } from "@/lib/wiki/working-copy";

// Task 408 — publish the caller's working copy: promotes it to the live columns through the
// `wiki_publish_page` RPC (migration 197). Same conflict contract as PATCH: a stale
// `baseRevision` → 409 `{ error:"conflict", current }`. P0405 = nothing to publish.

export async function POST(request: NextRequest, { params }: { params: Promise<{ pageId: string }> }) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { pageId } = await params;
    const body = await request.json().catch(() => null);
    const baseRevision = (body as { baseRevision?: unknown } | null)?.baseRevision;
    if (typeof baseRevision !== "number" || !Number.isInteger(baseRevision)) {
      return NextResponse.json({ error: "baseRevision is required" }, { status: 400 });
    }

    const { data: saved, error } = await supabase.rpc("wiki_publish_page", {
      p_page_id: pageId,
      p_base_revision: baseRevision,
    });

    if (error || !saved) {
      if (isRpcError(error, "P0409")) return conflictResponse(supabase, pageId);
      if (isRpcError(error, "P0404")) return NextResponse.json({ error: "Page not found" }, { status: 404 });
      if (isRpcError(error, "P0405")) return NextResponse.json({ error: "No working copy to publish" }, { status: 409 });
      if (isRpcError(error, "42501")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (isWorkingCopySchemaMissing(error)) {
        return NextResponse.json({ error: "Working copies are not available yet" }, { status: 503 });
      }
      console.error("POST /api/wiki/pages/[pageId]/publish error:", error);
      return NextResponse.json({ error: "Failed to publish page" }, { status: 500 });
    }

    return NextResponse.json({ id: saved.id, version: saved.version, revision: saved.revision });
  } catch (err) {
    console.error("POST /api/wiki/pages/[pageId]/publish unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
