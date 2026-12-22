import type { SupabaseClient } from "@supabase/supabase-js";
import { verifyUploadedObject } from "./attachment-storage";
import { verifyFile, type VerifyFileResult } from "./verify-file";

// Task 669 (373 option D) — the ONE content check every customer-asset entry point goes through.
// It is `verifyFile()` in customer-asset mode (heuristic: refuses programs whatever their name,
// binary types that aren't their real format, text types that aren't text, hard-blocked names).
// NOT virus scanning.
//
//   checkCustomerAssetBytes     bytes are already in the server (legacy multipart upload, public
//                               onboarding upload, Zoho import): check BEFORE storing.
//   verifyStoredCustomerAsset   browser-direct upload (signed URL -> Storage -> register): the
//                               register step reads only the first 64 KB back from Storage and
//                               deletes the object on failure — never the whole 200 MB file.

export function checkCustomerAssetBytes(buffer: Buffer, filename: string, mimeType: string | null | undefined): Promise<VerifyFileResult> {
  return verifyFile(buffer, filename, { customerAsset: { mimeType } });
}

// `supabase` must be able to read and delete in the bucket (the callers pass adminClient).
// `alreadyRegistered`: a row already points at this path (a repeated register call), so a failure
// must not delete the file that row uses.
export function verifyStoredCustomerAsset(
  supabase: SupabaseClient,
  bucket: string,
  storagePath: string,
  filename: string,
  mimeType: string | null | undefined,
  alreadyRegistered = false
): Promise<VerifyFileResult> {
  return verifyUploadedObject(supabase, storagePath, filename, bucket, {
    customerAsset: { mimeType },
    deleteOnFail: !alreadyRegistered,
  });
}

// Task 670 — remove a stored customer-asset object, but only when no `customer_assets` row still points
// at the path (copies and imports can share one). One read first; a failed read means "can't tell", so the
// object stays. A Storage error is logged and never thrown: callers have already done their DB work.
// `supabase` must be the service client (adminClient) so the lookup sees every row, whatever RLS allows.
export async function removeCustomerAssetObjectIfUnused(supabase: SupabaseClient, storagePath: string, context: string): Promise<boolean> {
  const { data: users, error: lookupError } = await supabase.from("customer_assets").select("id").eq("file_path", storagePath).limit(1);
  if (lookupError) {
    console.error(`${context}: shared-path lookup failed, keeping the stored file:`, lookupError);
    return false;
  }
  if (users && users.length > 0) return false;
  const { error } = await supabase.storage.from("customer-assets").remove([storagePath]);
  if (error) {
    console.error(`${context}: storage cleanup failed:`, error);
    return false;
  }
  return true;
}

// Several paths at once (folder delete): own-folder guard, de-duplicated, a few at a time. Never throws.
export async function removeCustomerAssetObjectsIfUnused(supabase: SupabaseClient, customerId: string, paths: (string | null | undefined)[], context: string): Promise<number> {
  const unique = [...new Set(paths)].filter((p): p is string => isOwnCustomerAssetPath(customerId, p));
  let removed = 0;
  for (let i = 0; i < unique.length; i += 10) {
    const results = await Promise.all(unique.slice(i, i + 10).map((p) => removeCustomerAssetObjectIfUnused(supabase, p, context)));
    removed += results.filter(Boolean).length;
  }
  return removed;
}

// A path the server generated for this customer: under `${customerId}/`, no traversal segments.
export function isOwnCustomerAssetPath(customerId: string, filePath: unknown): filePath is string {
  return typeof filePath === "string" && filePath.startsWith(`${customerId}/`) && !filePath.split("/").some((seg) => seg === ".." || seg === "." || seg === "");
}

// Legacy multipart route only: the old onboarding wizard sends the project's display id (`project.project_id ?? project.id`),
// so besides a uuid it accepts one safe path segment (no dots, no slashes). Keeps `cust/<display id>/<ts>_<name>` paths working.
export function isLegacyProjectSegment(value: unknown): value is string {
  return isProjectIdForAssetPath(value) || (typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value));
}

// Strict shape of a path buildCustomerAssetPath() issues: `cust/<digits>_<name>` or `cust/<project uuid>/<digits>_<name>`,
// name limited to [A-Za-z0-9._-]. Used where the caller names the path (a refused register): older shapes, such as
// `cust/<project display id>/…`, and anything else are never removed there.
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
// Task 670 — the project id that gets nested into an issued path must be a plain uuid (never `..`, `/` or a display id).
export function isProjectIdForAssetPath(value: unknown): value is string {
  return typeof value === "string" && new RegExp(`^${UUID}$`).test(value);
}
export function isIssuedCustomerAssetPath(customerId: string, filePath: unknown): filePath is string {
  if (!isOwnCustomerAssetPath(customerId, filePath)) return false;
  const rest = filePath.slice(customerId.length + 1);
  return new RegExp(`^(?:${UUID}/)?\\d+_[A-Za-z0-9._-]+$`).test(rest);
}
