// Task 664 — tickets carry their own copies of Desk inline images.
//
// A Desk email's inline images are served by /api/desk/tickets/<inboxId>/messages/<messageId>/inline-images/<attachmentId>
// (task 321, src/lib/email/inline-images.ts). That route reads the Desk thread with the viewer's session, so only people
// with `desk.view_inbox` can load it. "File a Ticket from message" copies the email HTML into the ticket as it is, which
// left Developers (no Desk access) with broken images. This copies each such image into `task-content` (the bucket pasted
// description images already use) and points the HTML at the copy.
//
// Reads go through the client passed in: a session client lets RLS decide whether the caller may see the Desk image
// (ticket create/PATCH); adminClient is only for the admin backfill. Any failure leaves that image's URL as it was.
import type { SupabaseClient } from "@supabase/supabase-js";

// Same as INLINE_IMAGE_BUCKET in src/lib/email/inline-images.ts (not imported: that module loads adminClient,
// and this one must stay importable by the task 664 check script).
const INLINE_IMAGE_BUCKET = "ticket-attachments";
const DESCRIPTION_IMAGE_BUCKET = "task-content";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// Relative or absolute (a pasted image can carry the full origin).
const DESK_INLINE_IMAGE_RE = new RegExp(
  `(?:https?://[^"'\\s<>/]+)?/api/desk/tickets/(${UUID})/messages/(${UUID})/inline-images/(${UUID})`,
  "gi"
);

export type DeskInlineImageRef = { url: string; inboxId: string; messageId: string; attachmentId: string };

// Unique Desk inline-image URLs in an HTML string, in order of first appearance.
export function findDeskInlineImageRefs(html: string | null | undefined): DeskInlineImageRef[] {
  if (!html || !html.includes("/inline-images/")) return [];
  const seen = new Map<string, DeskInlineImageRef>();
  for (const m of html.matchAll(DESK_INLINE_IMAGE_RE)) {
    if (!seen.has(m[0])) seen.set(m[0], { url: m[0], inboxId: m[1], messageId: m[2], attachmentId: m[3] });
  }
  return [...seen.values()];
}

// Replaces every occurrence of each `from` URL (plain string match, no regex built from data).
export function replaceUrls(html: string, replacements: Map<string, string>): string {
  let out = html;
  for (const [from, to] of replacements) out = out.split(from).join(to);
  return out;
}

export function deskInlineCopyPath(projectUuid: string, attachmentId: string, filename: string): string {
  return `${projectUuid}/desk-inline/${attachmentId}_${filename.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
}

export type LocalizeResult = {
  html: string | null;
  copied: number;
  failed: { url: string; reason: string }[];
};

async function copyOne(client: SupabaseClient, ref: DeskInlineImageRef, projectUuid: string): Promise<string> {
  const { data: message } = await client
    .from("inbox_messages")
    .select("id")
    .eq("id", ref.messageId)
    .eq("inbox_id", ref.inboxId)
    .maybeSingle();
  if (!message) throw new Error("Desk message not found or not visible");

  const { data: attachment } = await client
    .from("attachments")
    .select("storage_path, filename")
    .eq("id", ref.attachmentId)
    .eq("entity_type", "inbox_message")
    .eq("entity_id", ref.messageId)
    .not("cid", "is", null)
    .maybeSingle();
  if (!attachment) throw new Error("inline image attachment not found");

  const { data: blob, error: downloadError } = await client.storage.from(INLINE_IMAGE_BUCKET).download(attachment.storage_path);
  if (downloadError || !blob) throw new Error(`download failed: ${downloadError?.message ?? "no data"}`);

  const path = deskInlineCopyPath(projectUuid, ref.attachmentId, attachment.filename ?? "image");
  const { error: uploadError } = await client.storage
    .from(DESCRIPTION_IMAGE_BUCKET)
    .upload(path, blob, { upsert: true, contentType: blob.type || undefined });
  if (uploadError) throw new Error(`upload failed: ${uploadError.message}`);

  return client.storage.from(DESCRIPTION_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
}

// Copies every Desk inline image referenced in `html` into the project's description-image storage and rewrites the
// URLs. Never throws: an image that can't be copied keeps its old URL and is reported in `failed`.
export async function localizeDeskInlineImages(
  client: SupabaseClient,
  html: string | null,
  projectUuid: string
): Promise<LocalizeResult> {
  const refs = findDeskInlineImageRefs(html);
  if (!html || refs.length === 0) return { html, copied: 0, failed: [] };

  const replacements = new Map<string, string>();
  const failed: LocalizeResult["failed"] = [];
  await Promise.all(
    refs.map(async (ref) => {
      try {
        replacements.set(ref.url, await copyOne(client, ref, projectUuid));
      } catch (e) {
        failed.push({ url: ref.url, reason: e instanceof Error ? e.message : String(e) });
      }
    })
  );
  if (failed.length > 0) console.warn("[desk/localize-inline-images] images left unchanged:", failed);

  return { html: replaceUrls(html, replacements), copied: replacements.size, failed };
}
