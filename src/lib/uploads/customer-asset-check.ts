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
