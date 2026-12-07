import { adminClient } from "@/lib/supabase/admin";

// Task 561 — a comment's files are polymorphic `attachments` rows (entity_type 'comment', entity_id = comment id)
// plus `project-assets` objects under `comments/<commentId>/`. No foreign key ties them to the comment, so the
// comment DELETE routes call this after their own delete has succeeded. adminClient on purpose: a developer may
// delete their own comment, but `attachments` writes (048) and `project-assets` deletes (115) are pm+ only, and
// the caller's right to delete the comment was already checked. Never throws: a failure is logged and returned.
const BUCKET = "project-assets";
const LOG = "[comment-attachments]";

export type CommentAttachmentCleanup = { removed: number; failed: string[] };

export async function deleteCommentAttachments(commentId: string): Promise<CommentAttachmentCleanup> {
  try {
    const { data: rows, error } = await adminClient
      .from("attachments")
      .select("id, storage_path")
      .eq("entity_type", "comment")
      .eq("entity_id", commentId);
    if (error) {
      console.error(LOG, `lookup failed for comment ${commentId}:`, error.message);
      return { removed: 0, failed: [commentId] };
    }
    if (!rows?.length) return { removed: 0, failed: [] };

    const paths = rows.map((r) => r.storage_path).filter((p): p is string => !!p);
    if (paths.length) {
      // remove() succeeds for paths that are already gone, so those rows are cleared too.
      const { error: rmError } = await adminClient.storage.from(BUCKET).remove(paths);
      if (rmError) {
        // Keep the rows so a later sweep (_docs/task/561-orphan-cleanup.mjs) can still find the files.
        console.error(LOG, `storage remove failed for comment ${commentId}:`, rmError.message);
        return { removed: 0, failed: paths };
      }
    }

    const { error: delError } = await adminClient.from("attachments").delete().in("id", rows.map((r) => r.id));
    if (delError) {
      console.error(LOG, `row delete failed for comment ${commentId}:`, delError.message);
      return { removed: 0, failed: rows.map((r) => r.id) };
    }
    return { removed: rows.length, failed: [] };
  } catch (e) {
    console.error(LOG, `unexpected error for comment ${commentId}:`, e instanceof Error ? e.message : e);
    return { removed: 0, failed: [commentId] };
  }
}
